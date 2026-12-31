import type {
  SceneAudioTrack,
  SceneParams,
  SceneSpec,
  SfxLib
} from '../types.js';
import { clamp } from '../lib/math.js';

function resolveParamSource(source: string, params: SceneParams): string {
  if (!source) return '';
  if (source.startsWith('param:')) {
    const key = source.slice('param:'.length).trim();
    const val = params[key];
    return typeof val === 'string' ? val.trim() : '';
  }
  return source.trim();
}

function scheduleSingleAudioTrack<TParams extends SceneParams>(
  track: SceneAudioTrack,
  audioCtx: BaseAudioContext,
  dest: AudioNode,
  windowStart: number,
  windowEnd: number,
  totalDur: number,
  params: TParams,
  sfx: SfxLib,
  ctxTimeOffset: number
): void {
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

  // Apply fadeIn / fadeOut envelopes accurately across 30s chunk boundaries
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
    dur: segDur,
    gain: 1.0
  });

  if (node && track.loop && node.buffer && node.buffer.duration > 0.05) {
    node.loop = true;
    node.loopStart = baseOffset;
    node.loopEnd = node.buffer.duration;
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
}

/**
 * Defines a motion clip or film on the pure native Canvas 2D / WebGL2 / Web Audio engine.
 * - Parameter layer (`meta` + `schema`) drives the Studio Inspector, presets & persistence.
 * - Optional `audioTracks` automatically enables 30s chunked streaming offline export, arbitrary-offset
 *   live seeking, and deterministic offline audio analysis (`lib.audio`) without imposing any visual structure.
 */
export function defineScene<TParams extends SceneParams = SceneParams>(
  spec: SceneSpec<TParams>
): SceneSpec<TParams> {
  const audioTracks = spec.audioTracks;
  if (!audioTracks || audioTracks.length === 0) {
    return spec;
  }

  const userCollect = spec.collectMediaRefs;
  const userPrepare = spec.prepareFrame;
  const userScheduleAudio = spec.scheduleAudio;
  const userScheduleWindow = spec.scheduleAudioWindow;

  const scheduleAudioWindow: NonNullable<SceneSpec<TParams>['scheduleAudioWindow']> = (
    audioCtx,
    dest,
    windowStart,
    windowEnd,
    totalDuration,
    params,
    sfx,
    audioCtxTimeOffset = 0
  ) => {
    for (const track of audioTracks) {
      scheduleSingleAudioTrack(
        track,
        audioCtx,
        dest,
        windowStart,
        windowEnd,
        totalDuration,
        params,
        sfx,
        audioCtxTimeOffset
      );
    }

    if (typeof userScheduleWindow === 'function') {
      userScheduleWindow(audioCtx, dest, windowStart, windowEnd, totalDuration, params, sfx, audioCtxTimeOffset);
    } else if (typeof userScheduleAudio === 'function' && windowStart <= 0.001) {
      userScheduleAudio(audioCtx, dest, audioCtxTimeOffset, totalDuration, params, sfx);
    }
  };

  return {
    ...spec,

    collectMediaRefs(params) {
      const base = userCollect?.(params) ?? {};
      const audio = new Set<string>(base.audio || []);
      for (const track of audioTracks) {
        const src = resolveParamSource(track.source, params);
        if (src) audio.add(src);
      }
      return {
        audio: Array.from(audio),
        videos: base.videos ? [...base.videos] : [],
        subtitles: base.subtitles ? [...base.subtitles] : []
      };
    },

    async prepareFrame(t, duration, params, lib) {
      for (let i = 0; i < audioTracks.length; i++) {
        const tr = audioTracks[i];
        const wantsAnalyze = tr.analyze === true || (tr.analyze !== false && i === 0);
        if (!wantsAnalyze) continue;
        const src = resolveParamSource(tr.source, params);
        if (src && !lib.audio.hasData(tr.analysisKey || tr.id)) {
          await lib.audio.ensureAnalyzed(src, tr.analysisKey || tr.id);
        }
      }
      if (typeof userPrepare === 'function') {
        await userPrepare(t, duration, params, lib);
      }
    },

    scheduleAudioWindow,

    scheduleAudio(audioCtx, dest, startTime, duration, params, sfx) {
      scheduleAudioWindow(audioCtx, dest, 0, duration, duration, params, sfx, startTime);
    }
  };
}
