import type {
  CompositionBlendMode,
  CompositionItem,
  CompositionSpec,
  CompositionTrack,
  SceneDiagnosticError,
  SceneParams,
  SceneSpec,
  SfxLib,
  StageBackdropFit,
  VideoAudioClip
} from '../types.js';
import type { AssetMediaManager } from '../lib/audio.js';
import type { AudioAnalysisManager } from '../lib/audioAnalysis.js';
import type { SubtitleManager } from '../lib/subtitles.js';
import type { VideoMediaManager } from '../lib/video.js';
import { clamp } from '../lib/math.js';
import { SceneHost } from './sceneHost.js';

export interface CompositionRuntimeDeps {
  media: AssetMediaManager;
  video: VideoMediaManager;
  subtitles: SubtitleManager;
  audioAnalysis: AudioAnalysisManager;
  resolveClip: (scopeKey: string) => SceneSpec | null;
  onAsyncReady?: () => void;
  onError?: (err: SceneDiagnosticError) => void;
}

interface MountedClipHost {
  itemId: string;
  clipScopeKey: string;
  clipSpec: SceneSpec;
  host: SceneHost;
  mounted: boolean;
  mountPromise: Promise<void> | null;
  lastUsedSeq: number;
}

interface OffscreenLayerCanvas {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

const MAX_MOUNTED_CLIP_HOSTS = 8;
const AUDIO_SAMPLE_RATE = 48000;

export function resolveClipDefaultParams(spec: SceneSpec): SceneParams {
  const out: SceneParams = {};
  for (const f of spec.schema || []) {
    if (f.default !== undefined) {
      out[f.key] = f.default;
    }
  }
  return out;
}

export function mergeItemClipParams(spec: SceneSpec, overrides?: SceneParams): SceneParams {
  return {
    ...resolveClipDefaultParams(spec),
    ...(overrides || {})
  };
}

export function computeCompositionAutoDuration(composition: Pick<CompositionSpec, 'tracks' | 'duration'>): number {
  let maxEnd = 0;
  for (const tr of composition.tracks || []) {
    for (const item of tr.items || []) {
      const end = Math.max(0, (item.start || 0) + Math.max(0.05, item.duration || 0));
      if (end > maxEnd) maxEnd = end;
    }
  }
  return maxEnd > 0.1 ? Math.round(maxEnd * 100) / 100 : Math.max(1, composition.duration || 10);
}

function resolveClipTiming(
  item: CompositionItem,
  clipSpec: SceneSpec,
  t: number
): { localT: number; clipDuration: number } {
  const elapsed = Math.max(0, t - item.start);
  const mode = item.timingMode || 'stretch';
  const baseDur = Math.max(
    0.1,
    typeof item.loopDuration === 'number' && item.loopDuration > 0
      ? item.loopDuration
      : clipSpec.meta.defaultDuration || item.duration || 5
  );

  if (mode === 'loop') {
    return {
      localT: elapsed % baseDur,
      clipDuration: baseDur
    };
  }
  if (mode === 'hold') {
    return {
      localT: Math.min(elapsed, Math.max(0, baseDur - 0.0001)),
      clipDuration: baseDur
    };
  }
  // 'stretch' (default): item.duration IS the clip's duration so outro animations align cleanly with item end
  const stretchedDur = Math.max(0.1, item.duration);
  return {
    localT: clamp(elapsed, 0, stretchedDur),
    clipDuration: stretchedDur
  };
}

function getSourceDims(source: CanvasImageSource): { w: number; h: number } {
  if (typeof HTMLVideoElement !== 'undefined' && source instanceof HTMLVideoElement) {
    return { w: source.videoWidth || 0, h: source.videoHeight || 0 };
  }
  if (typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement) {
    return { w: source.naturalWidth || source.width || 0, h: source.naturalHeight || source.height || 0 };
  }
  const anySrc = source as { width?: number; height?: number };
  return { w: Number(anySrc.width || 0), h: Number(anySrc.height || 0) };
}

function drawFittedMedia(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  logicalW: number,
  logicalH: number,
  fit: StageBackdropFit = 'contain'
): void {
  const { w: sw, h: sh } = getSourceDims(source);
  if (sw <= 0 || sh <= 0) return;

  if (fit === 'fill') {
    ctx.drawImage(source, 0, 0, logicalW, logicalH);
    return;
  }
  const scale = fit === 'cover' ? Math.max(logicalW / sw, logicalH / sh) : Math.min(logicalW / sw, logicalH / sh);
  const dw = sw * scale;
  const dh = sh * scale;
  ctx.drawImage(source, (logicalW - dw) * 0.5, (logicalH - dh) * 0.5, dw, dh);
}

function applyItemTransformAndDraw(
  ctx: CanvasRenderingContext2D,
  item: CompositionItem,
  trackOpacity: number,
  logicalW: number,
  logicalH: number,
  drawFn: () => void
): void {
  const alpha = clamp((item.opacity ?? 1) * clamp(trackOpacity, 0, 1), 0, 1);
  if (alpha <= 0.0005) return;

  const tx = Number.isFinite(item.x) ? Number(item.x) : 0;
  const ty = Number.isFinite(item.y) ? Number(item.y) : 0;
  const scale = Number.isFinite(item.scale) && (item.scale ?? 1) > 0 ? Number(item.scale) : 1;
  const blend: CompositionBlendMode = item.blendMode || 'source-over';

  ctx.save();
  ctx.globalAlpha *= alpha;
  if (blend !== 'source-over') {
    ctx.globalCompositeOperation = blend;
  }
  if (tx !== 0 || ty !== 0 || Math.abs(scale - 1) > 0.0001) {
    ctx.translate(logicalW * 0.5 + tx, logicalH * 0.5 + ty);
    ctx.scale(scale, scale);
    ctx.translate(-logicalW * 0.5, -logicalH * 0.5);
  }
  drawFn();
  ctx.restore();
}

function computeParamsHash(params: SceneParams): string {
  const compact: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params || {})) {
    if (typeof v === 'string' && v.length > 120) {
      compact[k] = `${v.slice(0, 48)}#${v.length}#${v.slice(-24)}`;
    } else {
      compact[k] = v;
    }
  }
  return JSON.stringify(compact);
}

function collectClipAudioRefs(spec: SceneSpec, params: SceneParams): string[] {
  const out = new Set<string>();
  for (const f of spec.schema || []) {
    if (f.type === 'audio') {
      const v = params[f.key];
      if (typeof v === 'string' && v.trim()) out.add(v);
    }
  }
  for (const a of spec.meta.audioAssets || []) {
    if (a) out.add(a);
  }
  const dyn = spec.collectMediaRefs?.(params);
  for (const a of dyn?.audio || []) {
    if (a) out.add(a);
  }
  return Array.from(out);
}

function applyFadeEnvelope(
  gainNode: GainNode,
  gainLevel: number,
  itemStart: number,
  itemEnd: number,
  segStart: number,
  segEnd: number,
  playAt: number,
  fadeInSec: number,
  fadeOutSec: number
): void {
  const segDur = Math.max(0.0001, segEnd - segStart);
  gainNode.gain.setValueAtTime(gainLevel, playAt);

  const fadeIn = Math.max(0, fadeInSec || 0);
  if (fadeIn > 0 && segStart < itemStart + fadeIn) {
    const p0 = clamp((segStart - itemStart) / fadeIn, 0, 1);
    const fadeInEnd = Math.min(segEnd, itemStart + fadeIn);
    const p1 = clamp((fadeInEnd - itemStart) / fadeIn, 0, 1);
    gainNode.gain.setValueAtTime(Math.max(0.0001, gainLevel * p0), playAt);
    gainNode.gain.linearRampToValueAtTime(Math.max(0.0001, gainLevel * p1), playAt + (fadeInEnd - segStart));
  }

  const fadeOut = Math.max(0, fadeOutSec || 0);
  const fadeOutStart = itemEnd - fadeOut;
  if (fadeOut > 0 && segEnd > fadeOutStart) {
    const fStart = Math.max(segStart, fadeOutStart);
    const p0 = clamp((itemEnd - fStart) / fadeOut, 0, 1);
    const p1 = clamp((itemEnd - segEnd) / fadeOut, 0, 1);
    gainNode.gain.setValueAtTime(Math.max(0.0001, gainLevel * p0), playAt + (fStart - segStart));
    gainNode.gain.linearRampToValueAtTime(Math.max(0.0001, gainLevel * p1), playAt + segDur);
  }
}

/**
 * Compiles a declarative `CompositionSpec` (`Track -> Item`) into a standard `SceneSpec`,
 * allowing the Studio stage, Dirty-Flag engine, HMR, AI snapshot loop, and all 7 export formats
 * (MP4, WebM Alpha, ProRes 4444, GIF, PNG Still/Sequence, WAV) to run without duplication.
 */
export function createCompositionScene(
  compositionSource: CompositionSpec | (() => CompositionSpec | null),
  deps: CompositionRuntimeDeps
): SceneSpec {
  const { media, video, subtitles, audioAnalysis, resolveClip, onAsyncReady, onError } = deps;
  const initialComp = typeof compositionSource === 'function' ? compositionSource() : compositionSource;
  if (!initialComp) {
    throw new Error('Initial composition spec is required');
  }
  const getComp = (): CompositionSpec =>
    (typeof compositionSource === 'function' ? compositionSource() : compositionSource) || initialComp;

  let logicalW = initialComp.width || 1920;
  let logicalH = initialComp.height || 1080;
  let touchSeq = 0;

  // Lazy-mounted child SceneHost LRU (keeps RAM & WebGL contexts bounded on long multi-card episodes)
  const mountedHosts = new Map<string, MountedClipHost>();
  // Reusable offscreen 2D canvases (isolates destination-out cutouts & clearRect per clip layer!)
  const offscreenPool: OffscreenLayerCanvas[] = [];
  // Pre-rendered AudioBuffer cache for legacy `scheduleAudio`-only clip items (chunk-boundary safe)
  const clipAudioBufferCache = new Map<string, AudioBuffer | null>();

  const hasVisualSolo = () => getComp().tracks.some(tr => tr.kind === 'visual' && tr.solo);
  const hasAudioSolo = () => getComp().tracks.some(tr => tr.kind === 'audio' && tr.solo);

  const isVisualTrackVisible = (tr: CompositionTrack): boolean => {
    if (tr.kind !== 'visual' || !tr.enabled) return false;
    if (hasVisualSolo() && !tr.solo) return false;
    return true;
  };

  const isTrackAudible = (tr: CompositionTrack): boolean => {
    if (!tr.enabled || tr.muted) return false;
    if (hasAudioSolo()) {
      return tr.kind === 'audio' && Boolean(tr.solo);
    }
    return true;
  };

  const isItemActiveAt = (item: CompositionItem, t: number): boolean => {
    if (item.enabled === false) return false;
    const end = item.start + Math.max(0.05, item.duration);
    return t >= item.start - 0.0001 && t < end - 0.0001;
  };

  const getOffscreenLayer = (slotIndex: number, bw: number, bh: number): OffscreenLayerCanvas | null => {
    if (typeof document === 'undefined') return null;
    while (offscreenPool.length <= slotIndex) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(2, bw);
      canvas.height = Math.max(2, bh);
      const ctx = canvas.getContext('2d', { alpha: true });
      if (!ctx) return null;
      offscreenPool.push({ canvas, ctx });
    }
    const entry = offscreenPool[slotIndex];
    if (entry.canvas.width !== bw || entry.canvas.height !== bh) {
      entry.canvas.width = Math.max(2, bw);
      entry.canvas.height = Math.max(2, bh);
    }
    return entry;
  };

  const evictIdleHosts = (activeItemIds: Set<string>) => {
    if (mountedHosts.size <= MAX_MOUNTED_CLIP_HOSTS) return;
    const candidates = Array.from(mountedHosts.values())
      .filter(h => !activeItemIds.has(h.itemId))
      .sort((a, b) => a.lastUsedSeq - b.lastUsedSeq);
    while (mountedHosts.size > MAX_MOUNTED_CLIP_HOSTS && candidates.length > 0) {
      const victim = candidates.shift()!;
      mountedHosts.delete(victim.itemId);
      try {
        victim.host.dispose();
      } catch {
        // ignore
      }
    }
  };

  const getOrMountHost = (item: CompositionItem, clipSpec: SceneSpec): MountedClipHost => {
    const existing = mountedHosts.get(item.id);
    if (existing && existing.clipSpec === clipSpec && existing.clipScopeKey === item.clipScopeKey) {
      existing.lastUsedSeq = touchSeq;
      return existing;
    }

    if (existing) {
      mountedHosts.delete(item.id);
      try {
        existing.host.dispose();
      } catch {
        // ignore
      }
    }

    const host = new SceneHost(media, video, subtitles, audioAnalysis);
    if (onError) {
      host.onError(onError);
    }

    const rec: MountedClipHost = {
      itemId: item.id,
      clipScopeKey: item.clipScopeKey || '',
      clipSpec,
      host,
      mounted: false,
      mountPromise: null,
      lastUsedSeq: touchSeq
    };

    const p = host
      .mountScene(clipSpec, logicalW, logicalH)
      .then(() => {
        rec.mounted = true;
        rec.mountPromise = null;
        onAsyncReady?.();
      })
      .catch(err => {
        rec.mountPromise = null;
        console.warn('[SnoAkari Compose] Child clip mount error:', item.clipScopeKey, err);
      });
    rec.mountPromise = p;
    mountedHosts.set(item.id, rec);
    return rec;
  };

  const getClipAudioCacheKey = (item: CompositionItem, clipSpec: SceneSpec, clipDur: number, params: SceneParams): string =>
    `${item.clipScopeKey || clipSpec.meta.id}|${clipDur.toFixed(3)}|${computeParamsHash(params)}`;

  const ensureLegacyClipAudioBuffer = async (
    item: CompositionItem,
    clipSpec: SceneSpec,
    clipDur: number,
    params: SceneParams
  ): Promise<AudioBuffer | null> => {
    const key = getClipAudioCacheKey(item, clipSpec, clipDur, params);
    if (clipAudioBufferCache.has(key)) {
      return clipAudioBufferCache.get(key) ?? null;
    }
    if (typeof OfflineAudioContext === 'undefined' || typeof clipSpec.scheduleAudio !== 'function') {
      clipAudioBufferCache.set(key, null);
      return null;
    }
    const safeDur = clamp(clipDur, 0.05, 180);
    const totalSamples = Math.max(1, Math.round(AUDIO_SAMPLE_RATE * safeDur));
    try {
      const offline = new OfflineAudioContext(2, totalSamples, AUDIO_SAMPLE_RATE);
      const audioSources = collectClipAudioRefs(clipSpec, params);
      if (audioSources.length) {
        await media.predecodeAudioForContext(offline, audioSources);
      }
      const bus = offline.createGain();
      bus.gain.setValueAtTime(1, 0);
      if (safeDur > 0.01) {
        bus.gain.setValueAtTime(0.0001, 0);
        bus.gain.linearRampToValueAtTime(1, 0.002);
        const fadeStart = Math.max(0.002, safeDur - 0.002);
        bus.gain.setValueAtTime(1, fadeStart);
        bus.gain.linearRampToValueAtTime(0, safeDur);
      }
      bus.connect(offline.destination);
      clipSpec.scheduleAudio(offline, bus, 0, safeDur, { ...params }, media.createSfxLib());
      const buf = await offline.startRendering();
      clipAudioBufferCache.set(key, buf);
      return buf;
    } catch (err) {
      console.warn('[SnoAkari Compose] Clip audio pre-render failed:', item.name, err);
      clipAudioBufferCache.set(key, null);
      return null;
    }
  };

  const scheduleBufferSlice = (
    audioCtx: BaseAudioContext,
    dest: AudioNode,
    buffer: AudioBuffer,
    item: CompositionItem,
    itemVol: number,
    windowStart: number,
    windowEnd: number,
    ctxTimeOffset: number
  ) => {
    const itemStart = Math.max(0, item.start);
    const itemDur = Math.max(0.05, item.duration);
    const itemEnd = itemStart + itemDur;
    const segStart = Math.max(windowStart, itemStart);
    const segEnd = Math.min(windowEnd, itemEnd);
    if (segEnd - segStart <= 0.001) return;

    const gainNode = audioCtx.createGain();
    const playAt = ctxTimeOffset + (segStart - windowStart);
    applyFadeEnvelope(
      gainNode,
      itemVol,
      itemStart,
      itemEnd,
      segStart,
      segEnd,
      playAt,
      item.fadeIn ?? 0,
      item.fadeOut ?? 0
    );
    gainNode.connect(dest);

    const bufDur = buffer.duration;
    if (bufDur <= 0.001) return;
    const isLoop = item.timingMode === 'loop';

    if (!isLoop) {
      const offsetInBuf = segStart - itemStart;
      if (offsetInBuf >= bufDur - 0.001) return;
      const playDur = Math.min(segEnd - segStart, bufDur - offsetInBuf);
      if (playDur <= 0.001) return;
      const src = audioCtx.createBufferSource();
      src.buffer = buffer;
      src.connect(gainNode);
      src.start(playAt, offsetInBuf, playDur);
      return;
    }

    // Loop mode: repeat buffer cleanly across any window boundary
    let cur = segStart;
    while (cur < segEnd - 0.001) {
      const elapsed = cur - itemStart;
      const offsetInBuf = elapsed % bufDur;
      const step = Math.min(segEnd - cur, bufDur - offsetInBuf);
      if (step <= 0.001) break;
      const src = audioCtx.createBufferSource();
      src.buffer = buffer;
      src.connect(gainNode);
      src.start(ctxTimeOffset + (cur - windowStart), offsetInBuf, step);
      cur += step;
    }
  };

  return {
    meta: {
      id: `compose_${initialComp.id}`,
      name: { en: initialComp.name, zh: initialComp.name },
      category: { en: 'Composition', zh: '合成' },
      description: initialComp.description
        ? { en: initialComp.description, zh: initialComp.description }
        : undefined,
      defaultDuration: Math.max(0.5, initialComp.duration || 10),
      minDuration: 0.5,
      maxDuration: 7200,
      markers: initialComp.markers
    },
    schema: [],

    async init(env) {
      const comp = getComp();
      logicalW = env.width || comp.width || 1920;
      logicalH = env.height || comp.height || 1080;
    },

    collectMediaRefs() {
      const comp = getComp();
      const images = new Set<string>();
      const videos = new Set<string>();
      const audio = new Set<string>();
      const subtitlesSet = new Set<string>();

      for (const tr of comp.tracks) {
        if (!tr.enabled) continue;
        for (const item of tr.items) {
          if (item.enabled === false) continue;
          if (item.kind === 'image' && item.assetRef) {
            images.add(item.assetRef);
          } else if (item.kind === 'video' && item.assetRef) {
            videos.add(item.assetRef);
          } else if (item.kind === 'audio' && item.assetRef) {
            audio.add(item.assetRef);
          } else if (item.kind === 'clip' && item.clipScopeKey) {
            const clipSpec = resolveClip(item.clipScopeKey);
            if (!clipSpec) continue;
            const merged = mergeItemClipParams(clipSpec, item.params);
            for (const f of clipSpec.schema || []) {
              const v = merged[f.key];
              if (typeof v !== 'string' || !v.trim()) continue;
              if (f.type === 'image') images.add(v);
              else if (f.type === 'video') videos.add(v);
              else if (f.type === 'audio') audio.add(v);
              else if (f.type === 'subtitle') subtitlesSet.add(v);
            }
            for (const v of clipSpec.meta.videoAssets || []) if (v) videos.add(v);
            for (const a of clipSpec.meta.audioAssets || []) if (a) audio.add(a);
            for (const a of clipSpec.meta.audioAnalysisSources || []) if (a) audio.add(a);
            for (const s of clipSpec.meta.subtitleAssets || []) if (s) subtitlesSet.add(s);
            const dyn = clipSpec.collectMediaRefs?.(merged);
            if (dyn) {
              for (const img of dyn.images || []) if (img) images.add(img);
              for (const v of dyn.videos || []) if (v) videos.add(v);
              for (const a of dyn.audio || []) if (a) audio.add(a);
              for (const s of dyn.subtitles || []) if (s) subtitlesSet.add(s);
            }
          }
        }
      }

      return {
        images: Array.from(images),
        videos: Array.from(videos),
        audio: Array.from(audio),
        subtitles: Array.from(subtitlesSet)
      };
    },

    collectVideoAudioClips(): VideoAudioClip[] {
      const comp = getComp();
      const clips: VideoAudioClip[] = [];
      for (const tr of comp.tracks) {
        if (tr.kind !== 'visual' || !isTrackAudible(tr)) continue;
        for (const item of tr.items) {
          if (item.enabled === false || item.kind !== 'video' || !item.assetRef || item.muted) continue;
          const vol = clamp((tr.volume ?? 1) * (item.volume ?? 1), 0, 2);
          if (vol <= 0.0001) continue;
          clips.push({
            source: item.assetRef,
            startSec: Math.max(0, item.start),
            durationSec: Math.max(0.05, item.duration),
            offsetSec: Math.max(0, item.mediaOffset ?? 0),
            loop: Boolean(item.loop),
            volume: vol
          });
        }
      }
      return clips;
    },

    async prepareAudio() {
      const comp = getComp();
      const tasks: Promise<unknown>[] = [];
      for (const tr of comp.tracks) {
        if (!isTrackAudible(tr)) continue;
        for (const item of tr.items) {
          if (item.enabled === false || item.muted || item.kind !== 'clip' || !item.clipScopeKey) continue;
          const vol = clamp((tr.volume ?? 1) * (item.volume ?? 1), 0, 2);
          if (vol <= 0.0001) continue;
          const clipSpec = resolveClip(item.clipScopeKey);
          if (!clipSpec) continue;
          // Clips with scheduleAudioWindow run directly in the chunk window without pre-rendering
          if (typeof clipSpec.scheduleAudioWindow === 'function') continue;
          if (typeof clipSpec.scheduleAudio !== 'function') continue;

          const { clipDuration } = resolveClipTiming(item, clipSpec, item.start);
          const merged = mergeItemClipParams(clipSpec, item.params);
          tasks.push(ensureLegacyClipAudioBuffer(item, clipSpec, clipDuration, merged));
        }
      }
      if (tasks.length) {
        await Promise.all(tasks);
      }
    },

    async prepareFrame(t, _duration, _params, lib) {
      const comp = getComp();
      logicalW = lib.width || comp.width || logicalW;
      logicalH = lib.height || comp.height || logicalH;
      touchSeq++;
      const activeIds = new Set<string>();
      const prepTasks: Promise<unknown>[] = [];

      for (const tr of comp.tracks) {
        if (!isVisualTrackVisible(tr)) continue;
        for (const item of tr.items) {
          if (!isItemActiveAt(item, t)) continue;
          activeIds.add(item.id);

          if (item.kind === 'image' && item.assetRef) {
            prepTasks.push(media.ensureImage(item.assetRef));
          } else if (item.kind === 'video' && item.assetRef) {
            const localT = Math.max(0, t - item.start);
            if (video.getMode() === 'offline') {
              prepTasks.push(
                video.prepareVideoFrame(item.assetRef, localT, {
                  offsetSec: item.mediaOffset ?? 0,
                  loop: Boolean(item.loop)
                })
              );
            } else {
              prepTasks.push(video.ensureVideo(item.assetRef));
            }
          } else if (item.kind === 'clip' && item.clipScopeKey) {
            const clipSpec = resolveClip(item.clipScopeKey);
            if (!clipSpec) continue;
            const rec = getOrMountHost(item, clipSpec);
            const { localT, clipDuration } = resolveClipTiming(item, clipSpec, t);
            const merged = mergeItemClipParams(clipSpec, item.params);

            prepTasks.push(
              (async () => {
                if (rec.mountPromise) await rec.mountPromise;
                if (video.getMode() === 'offline') {
                  const vTasks: Promise<unknown>[] = [];
                  for (const f of clipSpec.schema || []) {
                    if (f.type === 'video') {
                      const val = merged[f.key];
                      if (typeof val === 'string' && val.trim()) {
                        vTasks.push(video.prepareVideoFrame(val, localT));
                      }
                    }
                  }
                  for (const v of clipSpec.meta.videoAssets || []) {
                    if (v) vTasks.push(video.prepareVideoFrame(v, localT));
                  }
                  if (vTasks.length) await Promise.all(vTasks);
                }
                if (typeof clipSpec.prepareFrame === 'function') {
                  const childLib = rec.host.createLib(logicalW, logicalH);
                  await clipSpec.prepareFrame(localT, clipDuration, merged, childLib);
                }
              })()
            );
          }
        }
      }

      if (prepTasks.length) {
        await Promise.all(prepTasks);
      }
      evictIdleHosts(activeIds);
    },

    render(ctx, t, _duration, _params, lib) {
      const comp = getComp();
      logicalW = lib.width || comp.width || logicalW;
      logicalH = lib.height || comp.height || logicalH;
      touchSeq++;
      const bw = ctx.canvas.width || logicalW;
      const bh = ctx.canvas.height || logicalH;
      const activeIds = new Set<string>();
      let offscreenSlot = 0;

      // Render visual tracks bottom-to-top (index 0 = background, highest index = foreground)
      for (const tr of comp.tracks) {
        if (!isVisualTrackVisible(tr)) continue;
        const trackOpacity = tr.opacity ?? 1;
        const trackAudible = isTrackAudible(tr);

        for (const item of tr.items) {
          if (!isItemActiveAt(item, t)) continue;
          activeIds.add(item.id);

          if (item.kind === 'image' && item.assetRef) {
            const img = media.getImage(item.assetRef);
            if (!img) {
              void media.ensureImage(item.assetRef).then(() => onAsyncReady?.());
              continue;
            }
            applyItemTransformAndDraw(ctx, item, trackOpacity, logicalW, logicalH, () => {
              drawFittedMedia(ctx, img, logicalW, logicalH, item.fit || 'contain');
            });
            continue;
          }

          if (item.kind === 'video' && item.assetRef) {
            const localT = Math.max(0, t - item.start);
            const effectiveVol = clamp((tr.volume ?? 1) * (item.volume ?? 1), 0, 2);
            const previewMuted = !trackAudible || Boolean(item.muted) || effectiveVol <= 0.0001;
            const frame = video.getVideoFrame(item.assetRef, localT, {
              offsetSec: item.mediaOffset ?? 0,
              loop: Boolean(item.loop),
              instanceKey: item.id,
              previewMuted,
              previewVolume: effectiveVol
            });
            if (!frame) continue;
            applyItemTransformAndDraw(ctx, item, trackOpacity, logicalW, logicalH, () => {
              drawFittedMedia(ctx, frame, logicalW, logicalH, item.fit || 'contain');
            });
            continue;
          }

          if (item.kind === 'clip' && item.clipScopeKey) {
            const clipSpec = resolveClip(item.clipScopeKey);
            if (!clipSpec) continue;

            const rec = getOrMountHost(item, clipSpec);
            const layerBuf = getOffscreenLayer(offscreenSlot++, bw, bh);
            if (!layerBuf) continue;

            const { localT, clipDuration } = resolveClipTiming(item, clipSpec, t);
            const merged = mergeItemClipParams(clipSpec, item.params);

            // Render clip into its isolated offscreen canvas first so `clearRect` / `destination-out`
            // cutouts (e.g. commentary frame holes) never erase underlying video/background layers!
            rec.host.renderFrameSync({
              canvas: layerBuf.canvas,
              ctx: layerBuf.ctx,
              logicalWidth: logicalW,
              logicalHeight: logicalH,
              t: localT,
              duration: clipDuration,
              params: merged,
              exportBgFill: null,
              backdrop: null,
              isExport: video.getMode() === 'offline'
            });

            applyItemTransformAndDraw(ctx, item, trackOpacity, logicalW, logicalH, () => {
              ctx.drawImage(layerBuf.canvas, 0, 0, bw, bh, 0, 0, logicalW, logicalH);
            });
          }
        }
      }

      evictIdleHosts(activeIds);
    },

    scheduleAudioWindow(audioCtx, dest, windowStart, windowEnd, _totalDuration, _params, sfx: SfxLib, ctxTimeOffset = 0) {
      const comp = getComp();
      for (const tr of comp.tracks) {
        if (!isTrackAudible(tr)) continue;
        for (const item of tr.items) {
          if (item.enabled === false || item.muted) continue;
          const itemVol = clamp((tr.volume ?? 1) * (item.volume ?? 1), 0, 2);
          if (itemVol <= 0.0001) continue;

          const itemStart = Math.max(0, item.start);
          const itemDur = Math.max(0.05, item.duration);
          const itemEnd = itemStart + itemDur;
          const segStart = Math.max(windowStart, itemStart);
          const segEnd = Math.min(windowEnd, itemEnd);
          if (segEnd - segStart <= 0.001) continue;

          // 1. Standalone audio resource items
          if (item.kind === 'audio' && item.assetRef) {
            const segDur = segEnd - segStart;
            const playAt = ctxTimeOffset + (segStart - windowStart);
            const baseOffset = Math.max(0, item.mediaOffset ?? 0);
            const elapsedAtSegStart = segStart - itemStart;

            const gainNode = audioCtx.createGain();
            applyFadeEnvelope(
              gainNode,
              itemVol,
              itemStart,
              itemEnd,
              segStart,
              segEnd,
              playAt,
              item.fadeIn ?? 0,
              item.fadeOut ?? 0
            );
            gainNode.connect(dest);

            const node = sfx.playAudioData(audioCtx, gainNode, item.assetRef, {
              start: playAt,
              offset: baseOffset + elapsedAtSegStart,
              dur: segDur,
              gain: 1.0
            });
            if (node && item.loop && node.buffer && node.buffer.duration > 0.05) {
              node.loop = true;
              node.loopStart = baseOffset;
              node.loopEnd = node.buffer.duration;
              const loopLen = Math.max(0.05, node.buffer.duration - baseOffset);
              if (elapsedAtSegStart >= loopLen) {
                try {
                  node.stop();
                  node.disconnect();
                } catch {
                  // ignore
                }
                const wrappedOffset = baseOffset + (elapsedAtSegStart % loopLen);
                const looped = sfx.playAudioData(audioCtx, gainNode, item.assetRef, {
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
            continue;
          }

          // 2. Clip items with Web Audio SFX / audioTracks
          if (item.kind === 'clip' && item.clipScopeKey) {
            const clipSpec = resolveClip(item.clipScopeKey);
            if (!clipSpec) continue;
            const { clipDuration } = resolveClipTiming(item, clipSpec, itemStart);
            const merged = mergeItemClipParams(clipSpec, item.params);

            if (typeof clipSpec.scheduleAudioWindow === 'function') {
              const gainNode = audioCtx.createGain();
              const playAt = ctxTimeOffset + (segStart - windowStart);
              applyFadeEnvelope(
                gainNode,
                itemVol,
                itemStart,
                itemEnd,
                segStart,
                segEnd,
                playAt,
                item.fadeIn ?? 0,
                item.fadeOut ?? 0
              );
              gainNode.connect(dest);

              if (item.timingMode === 'loop' && clipDuration > 0.05) {
                let cur = segStart;
                while (cur < segEnd - 0.001) {
                  const elapsed = cur - itemStart;
                  const cyclePos = elapsed % clipDuration;
                  const step = Math.min(segEnd - cur, clipDuration - cyclePos);
                  if (step <= 0.001) break;
                  clipSpec.scheduleAudioWindow(
                    audioCtx,
                    gainNode,
                    cyclePos,
                    cyclePos + step,
                    clipDuration,
                    merged,
                    sfx,
                    ctxTimeOffset + (cur - windowStart)
                  );
                  cur += step;
                }
              } else {
                const localStart = segStart - itemStart;
                const localEnd = Math.min(clipDuration, segEnd - itemStart);
                if (localEnd > localStart + 0.001) {
                  clipSpec.scheduleAudioWindow(
                    audioCtx,
                    gainNode,
                    localStart,
                    localEnd,
                    clipDuration,
                    merged,
                    sfx,
                    playAt
                  );
                }
              }
            } else if (typeof clipSpec.scheduleAudio === 'function') {
              const cacheKey = getClipAudioCacheKey(item, clipSpec, clipDuration, merged);
              const cachedBuf = clipAudioBufferCache.get(cacheKey);
              if (cachedBuf) {
                scheduleBufferSlice(audioCtx, dest, cachedBuf, item, itemVol, windowStart, windowEnd, ctxTimeOffset);
              } else if (itemStart >= windowStart - 0.005) {
                // Fallback direct schedule when clip starts inside current window
                const gainNode = audioCtx.createGain();
                const playAt = ctxTimeOffset + Math.max(0, itemStart - windowStart);
                gainNode.gain.setValueAtTime(itemVol, playAt);
                gainNode.connect(dest);
                clipSpec.scheduleAudio(audioCtx, gainNode, playAt, clipDuration, merged, sfx);
              }
            }
          }
        }
      }
    },

    dispose() {
      for (const rec of mountedHosts.values()) {
        try {
          rec.host.dispose();
        } catch {
          // ignore
        }
      }
      mountedHosts.clear();
      for (const buf of offscreenPool) {
        buf.canvas.width = 1;
        buf.canvas.height = 1;
      }
      offscreenPool.length = 0;
      clipAudioBufferCache.clear();
    }
  };
}
