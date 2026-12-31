import type {
  ResolvedShotInfo,
  SceneInitContext,
  SceneParams,
  SceneSpec,
  SequenceAudioTrack,
  SequenceMetadata,
  SequenceSpec,
  ShotModule,
  ShotRenderContext,
  SfxLib,
  StudioLib
} from '../types.js';
import { clamp, ease } from '../lib/math.js';
import { WebGLResourceScope } from '../lib/webgl.js';

interface InternalShotEntry<TParams extends SceneParams> {
  module: ShotModule<TParams>;
  info: ResolvedShotInfo;
}

interface ActiveShotRuntime<TParams extends SceneParams> {
  entry: InternalShotEntry<TParams>;
  scope: WebGLResourceScope;
  initialized: boolean;
  initPromise: Promise<void> | null;
}

function resolveParamSource(source: string, params: SceneParams): string {
  if (!source) return '';
  if (source.startsWith('param:')) {
    const key = source.slice('param:'.length).trim();
    const val = params[key];
    return typeof val === 'string' ? val.trim() : '';
  }
  return source.trim();
}

function resolveShotsTimeline<TParams extends SceneParams>(
  shots: Array<ShotModule<TParams>>
): { resolved: Array<InternalShotEntry<TParams>>; totalDuration: number } {
  const resolved: Array<InternalShotEntry<TParams>> = [];
  let cursor = 0;

  for (let i = 0; i < shots.length; i++) {
    const mod = shots[i];
    const trans = mod.transitionIn;
    const prevDur = resolved.length > 0 ? resolved[resolved.length - 1].info.duration : 0;

    let start: number;
    if (typeof mod.start === 'number' && Number.isFinite(mod.start)) {
      start = Math.max(0, mod.start);
    } else if (trans?.type === 'crossfade' && trans.duration > 0 && resolved.length > 0) {
      const overlap = Math.min(trans.duration, prevDur * 0.5);
      start = Math.max(0, cursor - overlap);
    } else {
      start = cursor;
    }

    let end: number;
    if (typeof mod.end === 'number' && Number.isFinite(mod.end)) {
      end = Math.max(start + 0.05, mod.end);
    } else {
      const dur = typeof mod.duration === 'number' && Number.isFinite(mod.duration) ? Math.max(0.05, mod.duration) : 5;
      end = start + dur;
    }

    const duration = Math.max(0.05, end - start);
    cursor = Math.max(cursor, end);

    resolved.push({
      module: mod,
      info: {
        id: mod.id || `shot-${i + 1}`,
        name: mod.name,
        index: i,
        start,
        end,
        duration,
        transitionIn: trans
      }
    });
  }

  return {
    resolved,
    totalDuration: Math.max(0.5, cursor)
  };
}

/**
 * Defines a lightweight long-form Sequence composed of lazily-mounted Shot modules.
 *
 * Features:
 * - Lazy shot activation: only mounts shots intersecting `t` (typically 1~2 shots even in a 60-min video),
 *   automatically disposing WebGL2 contexts/resources when shots leave the active window.
 * - Native `cut` / `crossfade` / `fade-black` transitions between shots.
 * - Global audio tracks (BGM / voiceover / stems) with windowed scheduling for chunked long-form export
 *   and arbitrary-offset live seek playback.
 * - Automatic SRT subtitle & deterministic offline audio analysis (`lib.audio`) integration.
 */
export function defineSequence<TParams extends SceneParams = SceneParams>(
  spec: SequenceSpec<TParams>
): SceneSpec<TParams> {
  const { resolved, totalDuration } = resolveShotsTimeline(spec.shots || []);
  const audioTracks = spec.audioTracks || [];

  const sequenceMeta: SequenceMetadata = {
    shots: resolved.map(r => r.info),
    totalDuration,
    audioTrackCount: audioTracks.length,
    hasSubtitles: Boolean(spec.subtitles)
  };

  const activeShots = new Map<string, ActiveShotRuntime<TParams>>();
  let sceneEnv: SceneInitContext = {
    width: spec.meta.width ?? 1920,
    height: spec.meta.height ?? 1080
  };
  let isExportMode = false;
  let transitionCanvas: HTMLCanvasElement | null = null;
  let transitionCtx: CanvasRenderingContext2D | null = null;

  const createShotLib = (baseLib: StudioLib, scope: WebGLResourceScope, shotCtx?: ShotRenderContext): StudioLib => ({
    ...baseLib,
    shot: shotCtx,
    createWebGLLayer: opts => scope.createWebGLLayer(opts),
    createShaderLayer: (fragSrc, opts) => scope.createShaderLayer(fragSrc, opts)
  });

  const makeShotContext = (info: ResolvedShotInfo, t: number, duration: number): ShotRenderContext => {
    const localTime = clamp(t - info.start, 0, info.duration);
    return {
      id: info.id,
      name: info.name,
      index: info.index,
      start: info.start,
      end: info.end,
      duration: info.duration,
      localTime,
      progress: clamp(localTime / info.duration, 0, 1),
      globalTime: t,
      totalDuration: duration
    };
  };

  const disposeShotRuntime = (runtime: ActiveShotRuntime<TParams>): void => {
    try {
      runtime.entry.module.dispose?.();
    } catch (err) {
      console.warn(`[SnoAkari] Shot "${runtime.entry.info.id}" dispose error:`, err);
    }
    runtime.scope.disposeAll();
  };

  const findIntersectingShots = (t: number, pad = 0.001): Array<InternalShotEntry<TParams>> => {
    const hits: Array<InternalShotEntry<TParams>> = [];
    for (const entry of resolved) {
      const { start, end } = entry.info;
      const isLast = entry.info.index === resolved.length - 1;
      const inRange = isLast ? t >= start - pad && t <= end + pad : t >= start - pad && t < end + pad;
      if (inRange) hits.push(entry);
    }
    return hits;
  };

  const ensureActiveForTime = (t: number, baseLib: StudioLib): Array<ActiveShotRuntime<TParams>> => {
    const hits = findIntersectingShots(t);
    const keepBehind = isExportMode ? 0.05 : 1.5;
    const keepAhead = isExportMode ? 0.1 : 1.5;

    // 1. Lazy evict shots outside hysteresis window
    for (const [id, runtime] of activeShots.entries()) {
      const { start, end } = runtime.entry.info;
      const stillNear = t >= start - keepAhead && t <= end + keepBehind;
      if (!stillNear) {
        activeShots.delete(id);
        disposeShotRuntime(runtime);
      }
    }

    // 2. Lazy mount shots intersecting current `t`
    const runtimes: Array<ActiveShotRuntime<TParams>> = [];
    for (const entry of hits) {
      let runtime = activeShots.get(entry.info.id);
      if (!runtime) {
        const scope = new WebGLResourceScope();
        runtime = {
          entry,
          scope,
          initialized: false,
          initPromise: null
        };
        activeShots.set(entry.info.id, runtime);

        const shotLib = createShotLib(baseLib, scope);
        if (typeof entry.module.init === 'function') {
          try {
            const ret = entry.module.init(sceneEnv, shotLib);
            if (ret && typeof (ret as Promise<void>).then === 'function') {
              const rt = runtime;
              rt.initPromise = (ret as Promise<void>)
                .then(() => {
                  rt.initialized = true;
                  rt.initPromise = null;
                })
                .catch(err => {
                  console.error(`[SnoAkari] Shot "${entry.info.id}" init error:`, err);
                  rt.initialized = true;
                  rt.initPromise = null;
                });
            } else {
              runtime.initialized = true;
            }
          } catch (err) {
            console.error(`[SnoAkari] Shot "${entry.info.id}" init error:`, err);
            runtime.initialized = true;
          }
        } else {
          runtime.initialized = true;
        }
      }
      runtimes.push(runtime);
    }

    return runtimes;
  };

  const getTransitionBuffer = (w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null => {
    if (typeof document === 'undefined') return null;
    if (!transitionCanvas) {
      transitionCanvas = document.createElement('canvas');
      transitionCtx = transitionCanvas.getContext('2d', { alpha: true });
    }
    if (!transitionCtx) return null;
    const nw = Math.max(2, Math.round(w));
    const nh = Math.max(2, Math.round(h));
    if (transitionCanvas.width !== nw || transitionCanvas.height !== nh) {
      transitionCanvas.width = nw;
      transitionCanvas.height = nh;
    }
    return { canvas: transitionCanvas, ctx: transitionCtx };
  };

  const scheduleSingleAudioTrack = (
    track: SequenceAudioTrack,
    audioCtx: BaseAudioContext,
    dest: AudioNode,
    windowStart: number,
    windowEnd: number,
    totalDur: number,
    params: TParams,
    sfx: SfxLib,
    ctxTimeOffset: number
  ): void => {
    const src = resolveParamSource(track.source, params);
    if (!src) return;

    const trackStart = Math.max(0, track.start ?? 0);
    const trackDur =
      typeof track.duration === 'number' && Number.isFinite(track.duration) && track.duration > 0
        ? track.duration
        : Math.max(0, totalDur - trackStart);
    const trackEnd = trackStart + trackDur;

    const segStart = Math.max(windowStart, trackStart);
    const segEnd = Math.min(windowEnd, trackEnd);
    if (segEnd - segStart <= 0.001) return;

    const segDur = segEnd - segStart;
    const playAt = ctxTimeOffset + (segStart - windowStart);
    const baseOffset = Math.max(0, track.offset ?? 0);
    const trackElapsedAtSegStart = segStart - trackStart;
    const gainLevel = clamp(track.gain ?? 1, 0, 2);

    const trackGain = audioCtx.createGain();
    trackGain.gain.setValueAtTime(gainLevel, playAt);

    // Apply fadeIn / fadeOut envelopes accurately across chunk boundaries
    const fadeIn = Math.max(0, track.fadeIn ?? 0);
    if (fadeIn > 0 && segStart < trackStart + fadeIn) {
      const p0 = clamp((segStart - trackStart) / fadeIn, 0, 1);
      const fadeInEnd = Math.min(segEnd, trackStart + fadeIn);
      const p1 = clamp((fadeInEnd - trackStart) / fadeIn, 0, 1);
      trackGain.gain.setValueAtTime(Math.max(0.0001, gainLevel * p0), playAt);
      trackGain.gain.linearRampToValueAtTime(Math.max(0.0001, gainLevel * p1), playAt + (fadeInEnd - segStart));
    }

    const fadeOut = Math.max(0, track.fadeOut ?? 0);
    const fadeOutStart = trackEnd - fadeOut;
    if (fadeOut > 0 && segEnd > fadeOutStart) {
      const fStart = Math.max(segStart, fadeOutStart);
      const p0 = clamp((trackEnd - fStart) / fadeOut, 0, 1);
      const p1 = clamp((trackEnd - segEnd) / fadeOut, 0, 1);
      trackGain.gain.setValueAtTime(Math.max(0.0001, gainLevel * p0), playAt + (fStart - segStart));
      trackGain.gain.linearRampToValueAtTime(Math.max(0.0001, gainLevel * p1), playAt + segDur);
    }

    trackGain.connect(dest);

    const node = sfx.playAudioData(audioCtx, trackGain, src, {
      start: playAt,
      offset: baseOffset + trackElapsedAtSegStart,
      dur: track.loop ? segDur : segDur,
      gain: 1.0
    });

    if (node && track.loop && node.buffer && node.buffer.duration > 0.05) {
      node.loop = true;
      node.loopStart = baseOffset;
      node.loopEnd = node.buffer.duration;
      // Re-compute wrapped offset if looping past buffer end
      const loopLen = Math.max(0.05, node.buffer.duration - baseOffset);
      if (trackElapsedAtSegStart >= loopLen) {
        try {
          node.stop();
          node.disconnect();
        } catch {
          // ignore
        }
        const wrappedOffset = baseOffset + (trackElapsedAtSegStart % loopLen);
        const looped = sfx.playAudioData(audioCtx, trackGain, src, {
          start: playAt,
          offset: wrappedOffset,
          dur: segDur,
          gain: 1.0
        });
        if (looped && looped.buffer) {
          looped.loop = true;
          looped.loopStart = baseOffset;
          looped.loopEnd = looped.buffer.duration;
        }
      }
    }
  };

  const hasAnyAudio =
    audioTracks.length > 0 ||
    typeof spec.scheduleAudio === 'function' ||
    resolved.some(r => typeof r.module.scheduleAudio === 'function');

  const scheduleAudioWindow: NonNullable<SceneSpec<TParams>['scheduleAudioWindow']> = (
    audioCtx,
    dest,
    windowStart,
    windowEnd,
    duration,
    params,
    sfx,
    audioCtxTimeOffset = 0
  ) => {
    for (const track of audioTracks) {
      scheduleSingleAudioTrack(track, audioCtx, dest, windowStart, windowEnd, duration, params, sfx, audioCtxTimeOffset);
    }

    for (const entry of resolved) {
      if (typeof entry.module.scheduleAudio !== 'function') continue;
      const { start, end, duration: shotDur } = entry.info;
      if (end <= windowStart || start >= windowEnd) continue;
      const shotStartInCtx = audioCtxTimeOffset + (start - windowStart);
      try {
        entry.module.scheduleAudio(audioCtx, dest, shotStartInCtx, shotDur, params, sfx, windowStart, windowEnd);
      } catch (err) {
        console.error(`[SnoAkari] Shot "${entry.info.id}" scheduleAudio error:`, err);
      }
    }

    if (typeof spec.scheduleAudio === 'function' && windowStart <= 0.001) {
      try {
        spec.scheduleAudio(audioCtx, dest, audioCtxTimeOffset, duration, params, sfx);
      } catch (err) {
        console.error('[SnoAkari] Sequence scheduleAudio error:', err);
      }
    }
  };

  const sceneSpec: SceneSpec<TParams> = {
    meta: {
      ...spec.meta,
      defaultDuration: spec.meta.defaultDuration ?? totalDuration,
      minDuration: spec.meta.minDuration ?? 0.5,
      maxDuration: spec.meta.maxDuration ?? Math.max(3600, totalDuration)
    },
    schema: spec.schema,
    sequence: sequenceMeta,

    async init(env) {
      sceneEnv = { ...env };
    },

    setExportMode(exporting: boolean) {
      isExportMode = exporting;
    },

    collectMediaRefs(params) {
      const audio = new Set<string>();
      const videos = new Set<string>();
      const subtitles = new Set<string>();

      for (const track of audioTracks) {
        const src = resolveParamSource(track.source, params);
        if (src) audio.add(src);
      }
      if (spec.subtitles) {
        const src = resolveParamSource(spec.subtitles, params);
        if (src) subtitles.add(src);
      }
      for (const entry of resolved) {
        const a = entry.module.assets;
        if (!a) continue;
        for (const v of a.videos || []) {
          const src = resolveParamSource(v, params);
          if (src) videos.add(src);
        }
        for (const au of a.audio || []) {
          const src = resolveParamSource(au, params);
          if (src) audio.add(src);
        }
        for (const sub of a.subtitles || []) {
          const src = resolveParamSource(sub, params);
          if (src) subtitles.add(src);
        }
      }

      return {
        audio: Array.from(audio),
        videos: Array.from(videos),
        subtitles: Array.from(subtitles)
      };
    },

    async prepareFrame(t, duration, params, lib) {
      // Ensure sequence subtitles & primary audio analysis are ready
      if (spec.subtitles) {
        const subSrc = resolveParamSource(spec.subtitles, params);
        if (subSrc) await lib.subtitles.ensureSubtitles(subSrc);
      }
      for (let i = 0; i < audioTracks.length; i++) {
        const tr = audioTracks[i];
        const wantsAnalyze = tr.analyze === true || (tr.analyze !== false && i === 0);
        if (!wantsAnalyze) continue;
        const src = resolveParamSource(tr.source, params);
        if (src && !lib.audio.hasData(tr.analysisKey || tr.id)) {
          await lib.audio.ensureAnalyzed(src, tr.analysisKey || tr.id);
        }
      }

      const runtimes = ensureActiveForTime(t, lib);
      for (const rt of runtimes) {
        if (rt.initPromise) await rt.initPromise;

        const shotCtx = makeShotContext(rt.entry.info, t, duration);
        const shotLib = createShotLib(lib, rt.scope, shotCtx);

        // Preload shot-declared images, videos, subtitles
        const assets = rt.entry.module.assets;
        if (assets) {
          const tasks: Promise<unknown>[] = [];
          for (const img of assets.images || []) {
            const src = resolveParamSource(img, params);
            if (src) tasks.push(shotLib.ensureImage(src));
          }
          for (const vid of assets.videos || []) {
            const src = resolveParamSource(vid, params);
            if (src) tasks.push(shotLib.prepareVideoFrame(src, shotCtx.localTime));
          }
          for (const sub of assets.subtitles || []) {
            const src = resolveParamSource(sub, params);
            if (src) tasks.push(shotLib.subtitles.ensureSubtitles(src));
          }
          if (tasks.length) await Promise.all(tasks);
        }

        if (typeof rt.entry.module.prepareFrame === 'function') {
          await rt.entry.module.prepareFrame(shotCtx.localTime, shotCtx.duration, params, shotLib, shotCtx);
        }
      }
    },

    render(ctx, t, duration, params, lib) {
      const runtimes = ensureActiveForTime(t, lib);
      if (runtimes.length === 1) {
        const rt = runtimes[0];
        const shotCtx = makeShotContext(rt.entry.info, t, duration);
        const shotLib = createShotLib(lib, rt.scope, shotCtx);
        ctx.save();
        try {
          rt.entry.module.render(ctx, shotCtx.localTime, shotCtx.duration, params, shotLib, shotCtx);
        } catch (err) {
          console.error(`[SnoAkari] Shot "${rt.entry.info.id}" render error:`, err);
        }
        ctx.restore();

        const trans = rt.entry.info.transitionIn;
        if (trans?.type === 'fade-black' && trans.duration > 0 && shotCtx.localTime < trans.duration) {
          const k = 1 - ease.outCubic(clamp(shotCtx.localTime / trans.duration, 0, 1));
          ctx.save();
          ctx.fillStyle = `rgba(0, 0, 0, ${k})`;
          ctx.fillRect(0, 0, lib.width, lib.height);
          ctx.restore();
        }
      } else if (runtimes.length > 1) {
        // Multi-shot overlap (crossfade transition)
        const outgoing = runtimes[0];
        const incoming = runtimes[runtimes.length - 1];
        const outCtx = makeShotContext(outgoing.entry.info, t, duration);
        const inCtx = makeShotContext(incoming.entry.info, t, duration);
        const trans = incoming.entry.info.transitionIn;
        const mixDur = trans && trans.duration > 0 ? trans.duration : Math.max(0.05, outgoing.entry.info.end - incoming.entry.info.start);
        const alphaIn = ease.inOutSine(clamp(inCtx.localTime / mixDur, 0, 1));

        // Render outgoing directly onto main canvas
        ctx.save();
        try {
          outgoing.entry.module.render(
            ctx,
            outCtx.localTime,
            outCtx.duration,
            params,
            createShotLib(lib, outgoing.scope, outCtx),
            outCtx
          );
        } catch (err) {
          console.error(`[SnoAkari] Shot "${outgoing.entry.info.id}" render error:`, err);
        }
        ctx.restore();

        // Render incoming onto transition buffer (preserving clean alpha compositing)
        const curMat = typeof ctx.getTransform === 'function' ? ctx.getTransform() : null;
        const scaleX = curMat ? Math.hypot(curMat.a, curMat.b) || 1 : 1;
        const scaleY = curMat ? Math.hypot(curMat.c, curMat.d) || 1 : 1;
        const buf = getTransitionBuffer(lib.width * scaleX, lib.height * scaleY);
        if (buf) {
          buf.ctx.setTransform(1, 0, 0, 1, 0, 0);
          buf.ctx.clearRect(0, 0, buf.canvas.width, buf.canvas.height);
          buf.ctx.save();
          buf.ctx.setTransform(buf.canvas.width / lib.width, 0, 0, buf.canvas.height / lib.height, 0, 0);
          try {
            incoming.entry.module.render(
              buf.ctx,
              inCtx.localTime,
              inCtx.duration,
              params,
              createShotLib(lib, incoming.scope, inCtx),
              inCtx
            );
          } catch (err) {
            console.error(`[SnoAkari] Shot "${incoming.entry.info.id}" render error:`, err);
          }
          buf.ctx.restore();

          ctx.save();
          ctx.globalAlpha = alphaIn;
          ctx.drawImage(buf.canvas, 0, 0, lib.width, lib.height);
          ctx.restore();
        } else {
          ctx.save();
          ctx.globalAlpha = alphaIn;
          incoming.entry.module.render(
            ctx,
            inCtx.localTime,
            inCtx.duration,
            params,
            createShotLib(lib, incoming.scope, inCtx),
            inCtx
          );
          ctx.restore();
        }
      }

      if (typeof spec.renderOverlay === 'function') {
        ctx.save();
        try {
          spec.renderOverlay(ctx, t, duration, params, lib);
        } catch (err) {
          console.error('[SnoAkari] Sequence renderOverlay error:', err);
        }
        ctx.restore();
      }
    },

    dispose() {
      for (const runtime of activeShots.values()) {
        disposeShotRuntime(runtime);
      }
      activeShots.clear();
      if (transitionCanvas) {
        transitionCanvas.width = 1;
        transitionCanvas.height = 1;
        transitionCanvas = null;
        transitionCtx = null;
      }
    }
  };

  if (hasAnyAudio) {
    sceneSpec.scheduleAudioWindow = scheduleAudioWindow;
    sceneSpec.scheduleAudio = (audioCtx, dest, startTime, duration, params, sfx) => {
      scheduleAudioWindow(audioCtx, dest, 0, duration, duration, params, sfx, startTime);
    };
  }

  return sceneSpec;
}
