import {
  AudioBufferSource,
  BufferTarget,
  CanvasSource,
  EncodedPacket,
  EncodedVideoPacketSource,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  QUALITY_MEDIUM,
  QUALITY_VERY_HIGH,
  StreamTarget,
  WavOutputFormat,
  WebMOutputFormat,
  canEncodeAudio,
  type Quality,
  type StreamTargetChunk
} from 'mediabunny';
import type {
  ExportFinalizeResult,
  ExportFps,
  ExportProgress,
  ExportQualityPreset,
  Mp4Codec,
  SceneParams,
  SceneSpec,
  StudioBridge,
  VideoAudioClip,
  WebmCodec
} from '../types.js';
import type { AssetMediaManager } from '../lib/audio.js';
import type { VideoMediaManager } from '../lib/video.js';
import { clamp } from '../lib/math.js';
import { GpuAlphaSplitter } from './alphaSplitter.js';
import { UnthrottledYielder } from './yield.js';

const AUDIO_CHUNK_SECONDS = 30;

export class ExportAbortedError extends Error {
  constructor() {
    super('Export canceled');
    this.name = 'ExportAbortedError';
  }
}

export interface OfflineAudioRenderOptions {
  scene: SceneSpec;
  duration: number;
  startTimeSec?: number;
  endTimeSec?: number;
  params: SceneParams;
  volume: number;
  audioDataSources: string[];
  media: AssetMediaManager;
  video?: VideoMediaManager;
  videoAudioClips?: VideoAudioClip[];
  sampleRate?: number;
}

function sceneHasExportAudio(
  scene: SceneSpec,
  includeAudio: boolean,
  volume: number,
  videoAudioClips?: VideoAudioClip[]
): boolean {
  const hasVideoAudio = Boolean(videoAudioClips && videoAudioClips.some(c => c.source && (c.volume ?? 1) > 0));
  const hasSceneAudio =
    includeAudio &&
    volume > 0 &&
    (typeof scene.scheduleAudio === 'function' || typeof scene.scheduleAudioWindow === 'function');
  return hasSceneAudio || hasVideoAudio;
}

async function mixVideoAudioIntoContext(
  offline: OfflineAudioContext,
  dest: AudioNode,
  windowStart: number,
  windowEnd: number,
  video: VideoMediaManager | undefined,
  clips: VideoAudioClip[] | undefined
): Promise<void> {
  if (!video || !clips || clips.length === 0) return;
  if (windowEnd - windowStart <= 0.001) return;

  for (const clip of clips) {
    const vol = clamp(clip.volume ?? 1, 0, 2);
    if (!clip.source || vol <= 0) continue;

    const clipTimelineStart = Math.max(0, clip.startSec ?? 0);
    const clipTimelineEnd =
      typeof clip.durationSec === 'number' && Number.isFinite(clip.durationSec) && clip.durationSec > 0
        ? clipTimelineStart + clip.durationSec
        : Infinity;

    const segStart = Math.max(windowStart, clipTimelineStart);
    const segEnd = Math.min(windowEnd, clipTimelineEnd);
    if (segEnd - segStart <= 0.001) continue;

    const meta = await video.ensureVideo(clip.source).catch(() => null);
    if (!meta || !meta.hasAudio) continue;

    const videoDur = meta.duration > 0 ? meta.duration : 0;
    const baseOffset = clip.offsetSec ?? 0;

    const subRanges: Array<{ ctxWhen: number; srcStart: number; srcEnd: number }> = [];
    if (clip.loop && videoDur > 0.05) {
      let curTimeline = segStart;
      while (curTimeline < segEnd - 0.001) {
        const rawSrc = curTimeline - clipTimelineStart + baseOffset;
        const wrapped = ((rawSrc % videoDur) + videoDur) % videoDur;
        const remain = videoDur - wrapped;
        const step = Math.min(segEnd - curTimeline, remain);
        if (step <= 0.001) break;
        subRanges.push({
          ctxWhen: curTimeline - windowStart,
          srcStart: wrapped,
          srcEnd: wrapped + step
        });
        curTimeline += step;
      }
    } else {
      const srcStart = segStart - clipTimelineStart + baseOffset;
      const srcEnd = segEnd - clipTimelineStart + baseOffset;
      const clampedStart = Math.max(0, srcStart);
      const clampedEnd = videoDur > 0 ? Math.min(videoDur, srcEnd) : srcEnd;
      if (clampedEnd > clampedStart + 0.001) {
        const shift = clampedStart - srcStart;
        subRanges.push({
          ctxWhen: segStart - windowStart + shift,
          srcStart: clampedStart,
          srcEnd: clampedEnd
        });
      }
    }

    const clipGain = offline.createGain();
    clipGain.gain.setValueAtTime(vol, 0);
    clipGain.connect(dest);

    for (const r of subRanges) {
      const buffers = await video.extractOfflineAudioBuffers(
        clip.source,
        Math.max(0, r.srcStart - 0.05),
        r.srcEnd + 0.05
      );
      for (const wb of buffers) {
        const bufStart = wb.timestamp;
        const bufEnd = wb.timestamp + wb.buffer.duration;
        const ovStart = Math.max(r.srcStart, bufStart);
        const ovEnd = Math.min(r.srcEnd, bufEnd);
        const ovDur = ovEnd - ovStart;
        if (ovDur <= 0.0001) continue;

        const srcNode = offline.createBufferSource();
        srcNode.buffer = wb.buffer;
        srcNode.connect(clipGain);
        const when = Math.max(0, r.ctxWhen + (ovStart - r.srcStart));
        const bufOffset = Math.max(0, ovStart - bufStart);
        srcNode.start(when, bufOffset, ovDur);
      }
    }
  }
}

/**
 * Renders exact-duration audio starting at t = 0 (or an exact [startTimeSec, endTimeSec] clip window)
 * with tiny 2ms boundary ramps to prevent clicks/pops without shifting timeline alignment.
 */
export async function renderAudioOffline(opts: OfflineAudioRenderOptions): Promise<AudioBuffer> {
  const {
    scene,
    duration,
    startTimeSec = 0,
    endTimeSec = duration,
    params,
    volume,
    audioDataSources,
    media,
    video,
    videoAudioClips,
    sampleRate = 48000
  } = opts;

  const rangeStart = clamp(startTimeSec, 0, Math.max(0, duration));
  const rangeEnd = clamp(endTimeSec, rangeStart, duration);
  const clipDuration = Math.max(0.05, rangeEnd - rangeStart);

  // Use windowed rendering directly if scene provides `scheduleAudioWindow`
  if (typeof scene.scheduleAudioWindow === 'function') {
    if (volume > 0 && typeof scene.prepareAudio === 'function') {
      await scene.prepareAudio();
    }
    const totalSamples = Math.max(1, Math.round(sampleRate * clipDuration));
    const offline = new OfflineAudioContext(2, totalSamples, sampleRate);
    await media.predecodeAudioForContext(offline, audioDataSources);

    const master = offline.createGain();
    master.gain.setValueAtTime(volume, 0);
    if (clipDuration > 0.01) {
      master.gain.setValueAtTime(0.0001, 0);
      master.gain.linearRampToValueAtTime(Math.max(0.0001, volume), 0.002);
      const fadeStart = Math.max(0.002, clipDuration - 0.002);
      master.gain.setValueAtTime(Math.max(0.0001, volume), fadeStart);
      master.gain.linearRampToValueAtTime(0, clipDuration);
    }
    master.connect(offline.destination);

    if (volume > 0) {
      scene.scheduleAudioWindow(offline, master, rangeStart, rangeEnd, duration, { ...params }, media.createSfxLib(), 0);
    }
    await mixVideoAudioIntoContext(offline, offline.destination, rangeStart, rangeEnd, video, videoAudioClips);
    return await offline.startRendering();
  }

  // Standard scene: render from 0..rangeEnd so envelopes/reverbs stay faithful, then slice [rangeStart, rangeEnd].
  const renderDur = rangeStart > 0.0005 ? rangeEnd : clipDuration;
  const totalSamples = Math.max(1, Math.round(sampleRate * renderDur));
  const offline = new OfflineAudioContext(2, totalSamples, sampleRate);
  await media.predecodeAudioForContext(offline, audioDataSources);

  const master = offline.createGain();
  master.gain.setValueAtTime(volume, 0);
  if (renderDur > 0.01) {
    const fadeStart = Math.max(0, renderDur - 0.002);
    master.gain.setValueAtTime(volume, fadeStart);
    master.gain.linearRampToValueAtTime(0, renderDur);
  }
  master.connect(offline.destination);

  if (volume > 0 && typeof scene.scheduleAudio === 'function') {
    scene.scheduleAudio(offline, master, 0, duration, { ...params }, media.createSfxLib());
  }
  await mixVideoAudioIntoContext(offline, offline.destination, 0, renderDur, video, videoAudioClips);

  const fullBuffer = await offline.startRendering();
  if (rangeStart <= 0.0005) {
    return fullBuffer;
  }

  const startSample = Math.min(fullBuffer.length - 1, Math.round(rangeStart * sampleRate));
  const clipSamples = Math.max(1, Math.min(fullBuffer.length - startSample, Math.round(clipDuration * sampleRate)));
  const sliced = new AudioBuffer({
    length: clipSamples,
    numberOfChannels: fullBuffer.numberOfChannels,
    sampleRate
  });

  const fadeSamples = Math.min(Math.round(sampleRate * 0.002), Math.floor(clipSamples / 4));
  for (let ch = 0; ch < fullBuffer.numberOfChannels; ch++) {
    const src = fullBuffer.getChannelData(ch).subarray(startSample, startSample + clipSamples);
    const dst = new Float32Array(src);
    for (let i = 0; i < fadeSamples; i++) {
      const k = i / fadeSamples;
      dst[i] *= k;
      dst[clipSamples - 1 - i] *= k;
    }
    sliced.copyToChannel(dst, ch);
  }
  return sliced;
}

/**
 * Streams rendered offline audio directly into an `AudioBufferSource` in 30-second chunks for
 * long-form (10~60 min) sequences & videos so RAM stays flat (~11 MB peak), while falling back
 * to single-pass rendering for short standard scenes (<=60s) to preserve long synth tails.
 */
async function streamRenderedAudioToSource(
  source: AudioBufferSource,
  opts: OfflineAudioRenderOptions & { includeSceneAudio: boolean; signal?: AbortSignal }
): Promise<void> {
  const {
    scene,
    duration,
    startTimeSec = 0,
    endTimeSec = duration,
    params,
    volume,
    includeSceneAudio,
    audioDataSources,
    media,
    video,
    videoAudioClips,
    sampleRate = 48000,
    signal
  } = opts;

  const rangeStart = clamp(startTimeSec, 0, Math.max(0, duration));
  const rangeEnd = clamp(endTimeSec, rangeStart, duration);
  const clipDuration = Math.max(0.05, rangeEnd - rangeStart);
  const effectiveSceneVol = includeSceneAudio ? volume : 0;

  const canChunk = typeof scene.scheduleAudioWindow === 'function' || effectiveSceneVol <= 0;
  if (!canChunk || clipDuration <= AUDIO_CHUNK_SECONDS * 2) {
    const rendered = await renderAudioOffline({
      scene,
      duration,
      startTimeSec: rangeStart,
      endTimeSec: rangeEnd,
      params,
      volume: effectiveSceneVol,
      audioDataSources,
      media,
      video,
      videoAudioClips,
      sampleRate
    });
    await feedAudioBufferChunked(source, rendered, signal);
    return;
  }

  // Long-form chunked streaming offline audio rendering (30s windows -> ~11MB RAM)
  if (effectiveSceneVol > 0 && typeof scene.prepareAudio === 'function') {
    await scene.prepareAudio();
  }
  const yielder = new UnthrottledYielder();
  try {
    for (let wStart = rangeStart; wStart < rangeEnd - 0.0005; wStart += AUDIO_CHUNK_SECONDS) {
      throwIfAborted(signal);
      const wEnd = Math.min(rangeEnd, wStart + AUDIO_CHUNK_SECONDS);
      const chunkDur = Math.max(0.001, wEnd - wStart);
      const chunkSamples = Math.max(1, Math.round(chunkDur * sampleRate));

      const offline = new OfflineAudioContext(2, chunkSamples, sampleRate);
      if (effectiveSceneVol > 0 && audioDataSources.length > 0) {
        await media.predecodeAudioForContext(offline, audioDataSources);
      }

      const master = offline.createGain();
      master.gain.setValueAtTime(effectiveSceneVol, 0);
      // Apply tiny 2ms ramps ONLY at the outer clip boundaries (seamless across internal chunks)
      if (wStart <= rangeStart + 0.0005 && chunkDur > 0.01 && effectiveSceneVol > 0) {
        master.gain.setValueAtTime(0.0001, 0);
        master.gain.linearRampToValueAtTime(effectiveSceneVol, 0.002);
      }
      if (wEnd >= rangeEnd - 0.0005 && chunkDur > 0.01 && effectiveSceneVol > 0) {
        const fadeStart = Math.max(0.002, chunkDur - 0.002);
        master.gain.setValueAtTime(effectiveSceneVol, fadeStart);
        master.gain.linearRampToValueAtTime(0, chunkDur);
      }
      master.connect(offline.destination);

      if (effectiveSceneVol > 0 && typeof scene.scheduleAudioWindow === 'function') {
        scene.scheduleAudioWindow(
          offline,
          master,
          wStart,
          wEnd,
          duration,
          { ...params },
          media.createSfxLib(),
          0
        );
      }

      await mixVideoAudioIntoContext(offline, offline.destination, wStart, wEnd, video, videoAudioClips);
      const chunkBuffer = await offline.startRendering();
      await source.add(chunkBuffer);
      await yielder.yieldFrame();
    }
  } finally {
    yielder.dispose();
  }
}

async function feedAudioBufferChunked(
  source: AudioBufferSource,
  buffer: AudioBuffer,
  signal?: AbortSignal
): Promise<void> {
  const sr = buffer.sampleRate;
  const numCh = buffer.numberOfChannels;
  const chunkFrames = sr * 10;
  if (buffer.length <= chunkFrames) {
    await source.add(buffer);
    return;
  }

  for (let offset = 0; offset < buffer.length; offset += chunkFrames) {
    if (signal?.aborted) throw new ExportAbortedError();
    const len = Math.min(chunkFrames, buffer.length - offset);
    const slice = new AudioBuffer({ length: len, numberOfChannels: numCh, sampleRate: sr });
    for (let ch = 0; ch < numCh; ch++) {
      slice.copyToChannel(buffer.getChannelData(ch).subarray(offset, offset + len), ch);
    }
    await source.add(slice);
  }
}

async function encodeRenderedAudioToWavBytes(
  opts: OfflineAudioRenderOptions & { includeSceneAudio: boolean; signal?: AbortSignal }
): Promise<Uint8Array> {
  const target = new BufferTarget();
  const output = new Output({
    format: new WavOutputFormat(),
    target
  });
  const source = new AudioBufferSource({ codec: 'pcm-s16' });
  output.addAudioTrack(source);
  await output.start();
  await streamRenderedAudioToSource(source, opts);
  source.close();
  await output.finalize();
  return new Uint8Array(target.buffer || new ArrayBuffer(0));
}

function createBridgeStreamTarget(bridge: StudioBridge, jobId: string, signal?: AbortSignal): StreamTarget {
  const writable = new WritableStream<StreamTargetChunk>({
    async write(chunk) {
      if (signal?.aborted) throw new ExportAbortedError();
      await bridge.writeExportChunk(jobId, chunk.data, chunk.position);
    }
  });
  return new StreamTarget(writable, { chunked: true, chunkSize: 1024 * 1024 });
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new ExportAbortedError();
}

function makeTimestampTag(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function makeNamePrefix(sceneId: string, customPrefix?: string): string {
  const cleaned = String(customPrefix || '')
    .trim()
    .replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  return cleaned || sceneId;
}

function resolveMediabunnyQuality(preset: ExportQualityPreset): Quality {
  if (preset === 'medium') return QUALITY_MEDIUM;
  if (preset === 'very-high') return QUALITY_VERY_HIGH;
  return QUALITY_HIGH;
}

function computeBitrateForQuality(
  width: number,
  height: number,
  fps: number,
  preset: ExportQualityPreset
): number {
  const bppFactor = preset === 'medium' ? 5 : preset === 'very-high' ? 14 : 9;
  const fpsFactor = clamp(fps / 60, 0.45, 1.2);
  return Math.round(clamp(width * height * bppFactor * fpsFactor, 2_500_000, 48_000_000));
}

function resolveClipRange(duration: number, startTimeSec?: number, endTimeSec?: number): {
  start: number;
  end: number;
  clipDuration: number;
} {
  const start = clamp(typeof startTimeSec === 'number' && Number.isFinite(startTimeSec) ? startTimeSec : 0, 0, Math.max(0, duration - 0.05));
  const end = clamp(
    typeof endTimeSec === 'number' && Number.isFinite(endTimeSec) ? endTimeSec : duration,
    Math.min(duration, start + 0.05),
    duration
  );
  return { start, end, clipDuration: Math.max(0.05, end - start) };
}

async function resolveWebmCodecConfig(
  preferredCodec: WebmCodec,
  width: number,
  height: number,
  fps: number,
  bitrate: number
): Promise<{
  codecKey: 'vp8' | 'vp9';
  webcodecsString: string;
  hardwareAcceleration: HardwareAcceleration;
} | null> {
  const candidates =
    preferredCodec === 'vp9'
      ? [
          { codecKey: 'vp9' as const, webcodecsString: 'vp09.00.41.08' },
          { codecKey: 'vp8' as const, webcodecsString: 'vp8' }
        ]
      : [
          { codecKey: 'vp8' as const, webcodecsString: 'vp8' },
          { codecKey: 'vp9' as const, webcodecsString: 'vp09.00.41.08' }
        ];

  const hwModes: HardwareAcceleration[] = ['prefer-hardware', 'no-preference'];

  for (const c of candidates) {
    for (const hw of hwModes) {
      try {
        const support = await VideoEncoder.isConfigSupported({
          codec: c.webcodecsString,
          width,
          height,
          framerate: fps,
          bitrate,
          latencyMode: 'quality',
          hardwareAcceleration: hw
        });
        if (support?.supported) {
          return { ...c, hardwareAcceleration: hw };
        }
      } catch {
        // try next fallback
      }
    }
  }
  return null;
}

async function resolveMp4CodecConfig(
  preferredCodec: Mp4Codec,
  width: number,
  height: number,
  fps: number,
  bitrate: number
): Promise<{
  codecKey: 'avc' | 'hevc';
  fullCodecString?: string;
  hardwareAcceleration: HardwareAcceleration;
} | null> {
  const avcCandidates = [
    { codecKey: 'avc' as const, fullCodecString: 'avc1.640033' }, // High Profile L5.1 (4K60)
    { codecKey: 'avc' as const, fullCodecString: 'avc1.64002a' }, // High Profile L4.2 (1080p60)
    { codecKey: 'avc' as const, fullCodecString: 'avc1.4d002a' }, // Main Profile L4.2
    { codecKey: 'avc' as const, fullCodecString: 'avc1.42001f' }  // Baseline L3.1
  ];
  const hevcCandidates = [
    { codecKey: 'hevc' as const, fullCodecString: 'hvc1.1.6.L153.B0' },
    { codecKey: 'hevc' as const, fullCodecString: 'hev1.1.6.L153.B0' },
    { codecKey: 'hevc' as const, fullCodecString: 'hvc1.1.6.L123.B0' }
  ];

  const ordered = preferredCodec === 'hevc' ? [...hevcCandidates, ...avcCandidates] : [...avcCandidates, ...hevcCandidates];
  const hwModes: HardwareAcceleration[] = ['prefer-hardware', 'no-preference'];

  for (const c of ordered) {
    for (const hw of hwModes) {
      try {
        const support = await VideoEncoder.isConfigSupported({
          codec: c.fullCodecString,
          width,
          height,
          framerate: fps,
          bitrate,
          latencyMode: 'quality',
          hardwareAcceleration: hw
        });
        if (support?.supported) {
          return { ...c, hardwareAcceleration: hw };
        }
      } catch {
        // try next fallback
      }
    }
  }
  return null;
}

export interface ExportMp4Options {
  bridge: StudioBridge;
  canvas: HTMLCanvasElement;
  scene: SceneSpec;
  duration: number;
  startTimeSec?: number;
  endTimeSec?: number;
  fps?: ExportFps;
  quality?: ExportQualityPreset;
  params: SceneParams;
  modeSuffix: string;
  fileNamePrefix?: string;
  preferredCodec: Mp4Codec;
  includeAudio: boolean;
  volume: number;
  audioDataSources: string[];
  media: AssetMediaManager;
  video?: VideoMediaManager;
  videoAudioClips?: VideoAudioClip[];
  warmup: (startSec: number) => Promise<void>;
  renderAtTime: (t: number) => Promise<void>;
  onProgress?: (progress: ExportProgress) => void;
  signal?: AbortSignal;
}

/**
 * Streaming hardware-accelerated MP4 (H.264/H.265 + AAC/Opus) exporter via Mediabunny Mp4OutputFormat + StreamTarget.
 */
export async function exportMp4ToDisk(opts: ExportMp4Options): Promise<ExportFinalizeResult> {
  const {
    bridge,
    canvas,
    scene,
    duration,
    startTimeSec,
    endTimeSec,
    fps = 60,
    quality = 'high',
    params,
    modeSuffix,
    fileNamePrefix,
    preferredCodec,
    includeAudio,
    volume,
    audioDataSources,
    media,
    video,
    videoAudioClips,
    warmup,
    renderAtTime,
    onProgress,
    signal
  } = opts;

  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    throw new Error('WebCodecs API is required for MP4 export. Please use Chrome or Edge.');
  }

  const range = resolveClipRange(duration, startTimeSec, endTimeSec);
  const totalFrames = Math.max(1, Math.round(range.clipDuration * fps));
  const width = canvas.width;
  const height = canvas.height;
  const bitrate = computeBitrateForQuality(width, height, fps, quality);

  onProgress?.({ phase: 'warmup', currentFrame: 0, totalFrames, fps: 0, etaSec: 0 });
  await warmup(range.start);
  throwIfAborted(signal);

  const chosen = await resolveMp4CodecConfig(preferredCodec, width, height, fps, bitrate);
  if (!chosen) {
    throw new Error('No supported MP4 video codec (H.264/HEVC) found in WebCodecs.');
  }

  const fileName = `${makeNamePrefix(scene.meta.id, fileNamePrefix)}_${modeSuffix}_${fps}fps_${makeTimestampTag()}.mp4`;
  const job = await bridge.startExportJob({
    sceneId: scene.meta.id,
    format: 'mp4',
    fileName
  });

  const target = createBridgeStreamTarget(bridge, job.jobId, signal);
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: false }),
    target
  });

  let audioSource: AudioBufferSource | null = null;
  const wantsAudio =
    sceneHasExportAudio(scene, includeAudio, volume, videoAudioClips) && typeof AudioEncoder !== 'undefined';

  if (wantsAudio) {
    const aacOk = await canEncodeAudio('aac').catch(() => false);
    const opusOk = aacOk ? false : await canEncodeAudio('opus').catch(() => false);
    const audioCodec = aacOk ? 'aac' : opusOk ? 'opus' : null;
    if (audioCodec) {
      audioSource = new AudioBufferSource({
        codec: audioCodec,
        bitrate: 192_000
      });
      output.addAudioTrack(audioSource);
    }
  }

  const yielder = new UnthrottledYielder();

  try {
    const videoSource = new CanvasSource(canvas, {
      codec: chosen.codecKey,
      fullCodecString: chosen.fullCodecString,
      quality: resolveMediabunnyQuality(quality),
      keyFrameInterval: 1,
      latencyMode: 'quality',
      hardwareAcceleration: chosen.hardwareAcceleration
    });
    output.addVideoTrack(videoSource, { frameRate: fps });
    await output.start();

    const startPerf = performance.now();
    const frameDurSec = 1 / fps;

    for (let i = 0; i < totalFrames; i++) {
      throwIfAborted(signal);
      const sceneTime = Math.min(range.end, range.start + i / fps);
      const outTimestamp = i / fps;
      await renderAtTime(sceneTime);
      await videoSource.add(outTimestamp, frameDurSec, { keyFrame: i % fps === 0 });

      if (i % 3 === 0 || i === totalFrames - 1) {
        const elapsed = Math.max(0.001, (performance.now() - startPerf) / 1000);
        const curFps = (i + 1) / elapsed;
        const etaSec = Math.max(0, (totalFrames - (i + 1)) / Math.max(1, curFps));
        onProgress?.({ phase: 'rendering', currentFrame: i + 1, totalFrames, fps: curFps, etaSec });
        await yielder.yieldFrame();
      }
    }
    videoSource.close();

    if (audioSource) {
      throwIfAborted(signal);
      onProgress?.({ phase: 'audio', currentFrame: totalFrames, totalFrames, fps: 0, etaSec: 0 });
      await streamRenderedAudioToSource(audioSource, {
        scene,
        duration,
        startTimeSec: range.start,
        endTimeSec: range.end,
        params,
        volume,
        includeSceneAudio: includeAudio,
        audioDataSources,
        media,
        video,
        videoAudioClips,
        signal
      });
      audioSource.close();
    }

    onProgress?.({ phase: 'finalizing', currentFrame: totalFrames, totalFrames, fps: 0, etaSec: 0 });
    await output.finalize();
    return await bridge.finalizeExportJob(job.jobId);
  } catch (err) {
    try {
      await output.cancel();
    } catch {
      // ignore
    }
    try {
      await bridge.abortExportJob(job.jobId);
    } catch {
      // ignore
    }
    throw err;
  } finally {
    yielder.dispose();
  }
}

export interface ExportWebmOptions {
  bridge: StudioBridge;
  canvas: HTMLCanvasElement;
  scene: SceneSpec;
  duration: number;
  startTimeSec?: number;
  endTimeSec?: number;
  fps?: ExportFps;
  quality?: ExportQualityPreset;
  params: SceneParams;
  hasAlpha: boolean;
  modeSuffix: string;
  fileNamePrefix?: string;
  preferredCodec: WebmCodec;
  includeAudio: boolean;
  volume: number;
  audioDataSources: string[];
  media: AssetMediaManager;
  video?: VideoMediaManager;
  videoAudioClips?: VideoAudioClip[];
  warmup: (startSec: number) => Promise<void>;
  renderAtTime: (t: number) => Promise<void>;
  onProgress?: (progress: ExportProgress) => void;
  signal?: AbortSignal;
}

/**
 * Streaming, GPU-accelerated, frame-exact WebM exporter (both opaque and transparent alpha)
 * backed by Mediabunny WebMOutputFormat + StreamTarget direct-to-disk writes.
 */
export async function exportWebmToDisk(opts: ExportWebmOptions): Promise<ExportFinalizeResult> {
  const {
    bridge,
    canvas,
    scene,
    duration,
    startTimeSec,
    endTimeSec,
    fps = 60,
    quality = 'high',
    params,
    hasAlpha,
    modeSuffix,
    fileNamePrefix,
    preferredCodec,
    includeAudio,
    volume,
    audioDataSources,
    media,
    video,
    videoAudioClips,
    warmup,
    renderAtTime,
    onProgress,
    signal
  } = opts;

  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    throw new Error('WebCodecs API (VideoEncoder / VideoFrame) is required for offline WebM export. Please use Chrome or Edge.');
  }

  const range = resolveClipRange(duration, startTimeSec, endTimeSec);
  const totalFrames = Math.max(1, Math.round(range.clipDuration * fps));
  const width = canvas.width;
  const height = canvas.height;
  const bitrate = computeBitrateForQuality(width, height, fps, quality);

  onProgress?.({ phase: 'warmup', currentFrame: 0, totalFrames, fps: 0, etaSec: 0 });
  await warmup(range.start);
  throwIfAborted(signal);

  const chosen = await resolveWebmCodecConfig(preferredCodec, width, height, fps, bitrate);
  if (!chosen) {
    throw new Error('No supported WebM video codec (VP8/VP9) available in WebCodecs.');
  }

  const fileName = `${makeNamePrefix(scene.meta.id, fileNamePrefix)}_${modeSuffix}_${fps}fps_${makeTimestampTag()}.webm`;
  const job = await bridge.startExportJob({
    sceneId: scene.meta.id,
    format: 'webm',
    fileName
  });

  const target = createBridgeStreamTarget(bridge, job.jobId, signal);
  const output = new Output({
    format: new WebMOutputFormat(),
    target
  });

  const hasAudio =
    sceneHasExportAudio(scene, includeAudio, volume, videoAudioClips) && typeof AudioEncoder !== 'undefined';

  let audioSource: AudioBufferSource | null = null;
  if (hasAudio) {
    audioSource = new AudioBufferSource({
      codec: 'opus',
      bitrate: 192_000
    });
    output.addAudioTrack(audioSource);
  }

  let splitter: GpuAlphaSplitter | null = null;
  let rgbEncoder: VideoEncoder | null = null;
  let alphaEncoder: VideoEncoder | null = null;
  const yielder = new UnthrottledYielder();

  try {
    const startPerf = performance.now();
    const frameDurSec = 1 / fps;
    const frameDurUs = Math.round(1e6 / fps);

    if (hasAlpha) {
      const videoSource = new EncodedVideoPacketSource(chosen.codecKey);
      output.addVideoTrack(videoSource, {
        frameRate: fps,
        canBeTransparent: true
      });
      await output.start();

      splitter = new GpuAlphaSplitter(width, height);

      const rgbMap = new Map<number, { chunk: EncodedVideoChunk; meta?: EncodedVideoChunkMetadata }>();
      const alphaMap = new Map<number, Uint8Array>();
      const expectedTsQueue: number[] = [];
      let muxChain = Promise.resolve();
      let sentFirstMeta = false;
      let encoderError: unknown = null;

      const drainMatched = () => {
        while (expectedTsQueue.length > 0) {
          const ts = expectedTsQueue[0];
          const rgbEntry = rgbMap.get(ts);
          const alphaBytes = alphaMap.get(ts);
          if (!rgbEntry || !alphaBytes) break;

          expectedTsQueue.shift();
          rgbMap.delete(ts);
          alphaMap.delete(ts);

          const packet = EncodedPacket.fromEncodedChunk(rgbEntry.chunk, { alpha: alphaBytes });
          const metaToPass = !sentFirstMeta ? rgbEntry.meta : undefined;
          if (metaToPass) sentFirstMeta = true;

          muxChain = muxChain.then(() => videoSource.add(packet, metaToPass));
        }
      };

      rgbEncoder = new VideoEncoder({
        output: (chunk, meta) => {
          rgbMap.set(chunk.timestamp, { chunk, meta });
          drainMatched();
        },
        error: err => {
          encoderError = err;
        }
      });

      alphaEncoder = new VideoEncoder({
        output: chunk => {
          const bytes = new Uint8Array(chunk.byteLength);
          chunk.copyTo(bytes);
          alphaMap.set(chunk.timestamp, bytes);
          drainMatched();
        },
        error: err => {
          encoderError = err;
        }
      });

      const baseConfig: VideoEncoderConfig = {
        codec: chosen.webcodecsString,
        width,
        height,
        framerate: fps,
        bitrate,
        latencyMode: 'quality',
        hardwareAcceleration: chosen.hardwareAcceleration
      };
      rgbEncoder.configure(baseConfig);
      alphaEncoder.configure({ ...baseConfig, bitrate: Math.round(bitrate * 0.5) });

      for (let i = 0; i < totalFrames; i++) {
        throwIfAborted(signal);
        if (encoderError) throw encoderError;

        const sceneTime = Math.min(range.end, range.start + i / fps);
        await renderAtTime(sceneTime);

        const tsUs = Math.round((i * 1e6) / fps);
        const isKey = i % fps === 0;
        expectedTsQueue.push(tsUs);

        const { rgbFrame, alphaFrame } = splitter.splitToVideoFrames(canvas, tsUs, frameDurUs);
        rgbEncoder.encode(rgbFrame, { keyFrame: isKey });
        alphaEncoder.encode(alphaFrame, { keyFrame: isKey });
        rgbFrame.close();
        alphaFrame.close();

        while (rgbEncoder.encodeQueueSize > 6 || alphaEncoder.encodeQueueSize > 6) {
          throwIfAborted(signal);
          await yielder.waitMs(2);
        }

        if (i % 3 === 0 || i === totalFrames - 1) {
          const elapsed = Math.max(0.001, (performance.now() - startPerf) / 1000);
          const curFps = (i + 1) / elapsed;
          const etaSec = Math.max(0, (totalFrames - (i + 1)) / Math.max(1, curFps));
          onProgress?.({ phase: 'rendering', currentFrame: i + 1, totalFrames, fps: curFps, etaSec });
          await yielder.yieldFrame();
        }
      }

      onProgress?.({ phase: 'muxing', currentFrame: totalFrames, totalFrames, fps: 0, etaSec: 0 });
      await Promise.all([rgbEncoder.flush(), alphaEncoder.flush()]);
      if (encoderError) throw encoderError;
      drainMatched();
      await muxChain;
      videoSource.close();
    } else {
      const videoSource = new CanvasSource(canvas, {
        codec: chosen.codecKey,
        quality: resolveMediabunnyQuality(quality),
        keyFrameInterval: 1,
        latencyMode: 'quality',
        hardwareAcceleration: chosen.hardwareAcceleration
      });
      output.addVideoTrack(videoSource, { frameRate: fps });
      await output.start();

      for (let i = 0; i < totalFrames; i++) {
        throwIfAborted(signal);
        const sceneTime = Math.min(range.end, range.start + i / fps);
        await renderAtTime(sceneTime);
        await videoSource.add(i / fps, frameDurSec, { keyFrame: i % fps === 0 });

        if (i % 3 === 0 || i === totalFrames - 1) {
          const elapsed = Math.max(0.001, (performance.now() - startPerf) / 1000);
          const curFps = (i + 1) / elapsed;
          const etaSec = Math.max(0, (totalFrames - (i + 1)) / Math.max(1, curFps));
          onProgress?.({ phase: 'rendering', currentFrame: i + 1, totalFrames, fps: curFps, etaSec });
          await yielder.yieldFrame();
        }
      }
      videoSource.close();
    }

    if (audioSource) {
      throwIfAborted(signal);
      onProgress?.({ phase: 'audio', currentFrame: totalFrames, totalFrames, fps: 0, etaSec: 0 });
      await streamRenderedAudioToSource(audioSource, {
        scene,
        duration,
        startTimeSec: range.start,
        endTimeSec: range.end,
        params,
        volume,
        includeSceneAudio: includeAudio,
        audioDataSources,
        media,
        video,
        videoAudioClips,
        signal
      });
      audioSource.close();
    }

    onProgress?.({ phase: 'finalizing', currentFrame: totalFrames, totalFrames, fps: 0, etaSec: 0 });
    await output.finalize();
    return await bridge.finalizeExportJob(job.jobId);
  } catch (err) {
    try {
      await output.cancel();
    } catch {
      // ignore
    }
    try {
      await bridge.abortExportJob(job.jobId);
    } catch {
      // ignore
    }
    throw err;
  } finally {
    try {
      rgbEncoder?.close();
    } catch {
      // ignore
    }
    try {
      alphaEncoder?.close();
    } catch {
      // ignore
    }
    splitter?.dispose();
    yielder.dispose();
  }
}

export interface ExportProResMovOptions {
  bridge: StudioBridge;
  canvas: HTMLCanvasElement;
  scene: SceneSpec;
  duration: number;
  startTimeSec?: number;
  endTimeSec?: number;
  fps?: ExportFps;
  params: SceneParams;
  modeSuffix: string;
  fileNamePrefix?: string;
  includeAudio: boolean;
  volume: number;
  audioDataSources: string[];
  media: AssetMediaManager;
  video?: VideoMediaManager;
  videoAudioClips?: VideoAudioClip[];
  warmup: (startSec: number) => Promise<void>;
  renderAtTime: (t: number) => Promise<void>;
  onProgress?: (progress: ExportProgress) => void;
  signal?: AbortSignal;
}

/**
 * Streams lossless PNG frames directly into a server-managed FFmpeg stdin pipe
 * to produce broadcast-ready Apple ProRes 4444 (.mov with 10-bit alpha + PCM audio).
 */
export async function exportProResMovToDisk(opts: ExportProResMovOptions): Promise<ExportFinalizeResult> {
  const {
    bridge,
    canvas,
    scene,
    duration,
    startTimeSec,
    endTimeSec,
    fps = 60,
    params,
    modeSuffix,
    fileNamePrefix,
    includeAudio,
    volume,
    audioDataSources,
    media,
    video,
    videoAudioClips,
    warmup,
    renderAtTime,
    onProgress,
    signal
  } = opts;

  const range = resolveClipRange(duration, startTimeSec, endTimeSec);
  const totalFrames = Math.max(1, Math.round(range.clipDuration * fps));
  const hasAudio = sceneHasExportAudio(scene, includeAudio, volume, videoAudioClips);

  onProgress?.({ phase: 'warmup', currentFrame: 0, totalFrames, fps: 0, etaSec: 0 });
  await warmup(range.start);
  throwIfAborted(signal);

  const fileName = `${makeNamePrefix(scene.meta.id, fileNamePrefix)}_${modeSuffix}_prores4444_${fps}fps_${makeTimestampTag()}.mov`;
  const job = await bridge.startExportJob({
    sceneId: scene.meta.id,
    format: 'prores-mov',
    fileName,
    width: canvas.width,
    height: canvas.height,
    fps,
    hasAudio
  });

  const yielder = new UnthrottledYielder();

  try {
    if (hasAudio) {
      throwIfAborted(signal);
      onProgress?.({ phase: 'audio', currentFrame: 0, totalFrames, fps: 0, etaSec: 0 });
      const wavBytes = await encodeRenderedAudioToWavBytes({
        scene,
        duration,
        startTimeSec: range.start,
        endTimeSec: range.end,
        params,
        volume,
        includeSceneAudio: includeAudio,
        audioDataSources,
        media,
        video,
        videoAudioClips,
        signal
      });
      await bridge.uploadExportAudioWav(job.jobId, wavBytes);
    }

    const startPerf = performance.now();
    for (let i = 0; i < totalFrames; i++) {
      throwIfAborted(signal);
      const sceneTime = Math.min(range.end, range.start + i / fps);
      await renderAtTime(sceneTime);

      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error(`Failed to encode PNG frame ${i} for ProRes pipe`);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      await bridge.writeExportFrame(job.jobId, i, bytes);

      if (i % 2 === 0 || i === totalFrames - 1) {
        const elapsed = Math.max(0.001, (performance.now() - startPerf) / 1000);
        const curFps = (i + 1) / elapsed;
        const etaSec = Math.max(0, (totalFrames - (i + 1)) / Math.max(1, curFps));
        onProgress?.({ phase: 'rendering', currentFrame: i + 1, totalFrames, fps: curFps, etaSec });
        await yielder.yieldFrame();
      }
    }

    onProgress?.({ phase: 'finalizing', currentFrame: totalFrames, totalFrames, fps: 0, etaSec: 0 });
    return await bridge.finalizeExportJob(job.jobId);
  } catch (err) {
    try {
      await bridge.abortExportJob(job.jobId);
    } catch {
      // ignore
    }
    throw err;
  } finally {
    yielder.dispose();
  }
}

export interface ExportPngSequenceOptions {
  bridge: StudioBridge;
  canvas: HTMLCanvasElement;
  scene: SceneSpec;
  duration: number;
  startTimeSec?: number;
  endTimeSec?: number;
  fps?: ExportFps;
  modeSuffix: string;
  fileNamePrefix?: string;
  warmup: (startSec: number) => Promise<void>;
  renderAtTime: (t: number) => Promise<void>;
  onProgress?: (progress: ExportProgress) => void;
  signal?: AbortSignal;
}

/**
 * Streams lossless PNG frames straight to `workspace/exports/<folder>/frame_00000.png` on disk.
 */
export async function exportPngSequenceToDisk(opts: ExportPngSequenceOptions): Promise<ExportFinalizeResult> {
  const {
    bridge,
    canvas,
    scene,
    duration,
    startTimeSec,
    endTimeSec,
    fps = 60,
    modeSuffix,
    fileNamePrefix,
    warmup,
    renderAtTime,
    onProgress,
    signal
  } = opts;

  const range = resolveClipRange(duration, startTimeSec, endTimeSec);
  const totalFrames = Math.max(1, Math.round(range.clipDuration * fps));

  onProgress?.({ phase: 'warmup', currentFrame: 0, totalFrames, fps: 0, etaSec: 0 });
  await warmup(range.start);
  throwIfAborted(signal);

  const folderName = `${makeNamePrefix(scene.meta.id, fileNamePrefix)}_${modeSuffix}_${fps}fps_png_${makeTimestampTag()}`;
  const job = await bridge.startExportJob({
    sceneId: scene.meta.id,
    format: 'png-sequence',
    fileName: folderName
  });

  const yielder = new UnthrottledYielder();

  try {
    const startPerf = performance.now();
    for (let i = 0; i < totalFrames; i++) {
      throwIfAborted(signal);
      const sceneTime = Math.min(range.end, range.start + i / fps);
      await renderAtTime(sceneTime);

      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error(`Failed to encode PNG frame ${i}`);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      await bridge.writeExportFrame(job.jobId, i, bytes);

      if (i % 2 === 0 || i === totalFrames - 1) {
        const elapsed = Math.max(0.001, (performance.now() - startPerf) / 1000);
        const curFps = (i + 1) / elapsed;
        const etaSec = Math.max(0, (totalFrames - (i + 1)) / Math.max(1, curFps));
        onProgress?.({ phase: 'rendering', currentFrame: i + 1, totalFrames, fps: curFps, etaSec });
        await yielder.yieldFrame();
      }
    }

    onProgress?.({ phase: 'finalizing', currentFrame: totalFrames, totalFrames, fps: 0, etaSec: 0 });
    return await bridge.finalizeExportJob(job.jobId);
  } catch (err) {
    try {
      await bridge.abortExportJob(job.jobId);
    } catch {
      // ignore
    }
    throw err;
  } finally {
    yielder.dispose();
  }
}

export interface ExportWavOptions {
  bridge: StudioBridge;
  scene: SceneSpec;
  duration: number;
  startTimeSec?: number;
  endTimeSec?: number;
  params: SceneParams;
  fileNamePrefix?: string;
  volume: number;
  audioDataSources: string[];
  media: AssetMediaManager;
  video?: VideoMediaManager;
  videoAudioClips?: VideoAudioClip[];
  onProgress?: (progress: ExportProgress) => void;
  signal?: AbortSignal;
}

/**
 * Streams 16-bit PCM WAV directly to disk via Mediabunny WavOutputFormat + StreamTarget.
 */
export async function exportWavToDisk(opts: ExportWavOptions): Promise<ExportFinalizeResult> {
  const {
    bridge,
    scene,
    duration,
    startTimeSec,
    endTimeSec,
    params,
    fileNamePrefix,
    volume,
    audioDataSources,
    media,
    video,
    videoAudioClips,
    onProgress,
    signal
  } = opts;
  if (!sceneHasExportAudio(scene, true, volume, videoAudioClips)) {
    throw new Error('This scene has no audio implementation or active video audio track.');
  }

  const range = resolveClipRange(duration, startTimeSec, endTimeSec);
  onProgress?.({ phase: 'audio', currentFrame: 0, totalFrames: 1, fps: 0, etaSec: 0 });
  const fileName = `${makeNamePrefix(scene.meta.id, fileNamePrefix)}_audio_${makeTimestampTag()}.wav`;
  const job = await bridge.startExportJob({
    sceneId: scene.meta.id,
    format: 'wav',
    fileName
  });

  const target = createBridgeStreamTarget(bridge, job.jobId, signal);
  const output = new Output({
    format: new WavOutputFormat(),
    target
  });

  try {
    const source = new AudioBufferSource({ codec: 'pcm-s16' });
    output.addAudioTrack(source);
    await output.start();

    await streamRenderedAudioToSource(source, {
      scene,
      duration,
      startTimeSec: range.start,
      endTimeSec: range.end,
      params,
      volume,
      includeSceneAudio: true,
      audioDataSources,
      media,
      video,
      videoAudioClips,
      signal
    });
    source.close();

    onProgress?.({ phase: 'finalizing', currentFrame: 1, totalFrames: 1, fps: 0, etaSec: 0 });
    await output.finalize();
    return await bridge.finalizeExportJob(job.jobId);
  } catch (err) {
    try {
      await output.cancel();
    } catch {
      // ignore
    }
    try {
      await bridge.abortExportJob(job.jobId);
    } catch {
      // ignore
    }
    throw err;
  }
}

export interface ExportGifOptions {
  bridge: StudioBridge;
  canvas: HTMLCanvasElement;
  scene: SceneSpec;
  duration: number;
  startTimeSec?: number;
  endTimeSec?: number;
  fps?: ExportFps;
  hasAlpha: boolean;
  modeSuffix: string;
  fileNamePrefix?: string;
  warmup: (startSec: number) => Promise<void>;
  renderAtTime: (t: number) => Promise<void>;
  onProgress?: (progress: ExportProgress) => void;
  signal?: AbortSignal;
}

/**
 * Streams lossless PNG frames into a server-managed FFmpeg palettegen/paletteuse pipe
 * to produce crisp, transparency-capable animated GIFs directly on disk.
 */
export async function exportGifToDisk(opts: ExportGifOptions): Promise<ExportFinalizeResult> {
  const {
    bridge,
    canvas,
    scene,
    duration,
    startTimeSec,
    endTimeSec,
    fps = 24,
    hasAlpha,
    modeSuffix,
    fileNamePrefix,
    warmup,
    renderAtTime,
    onProgress,
    signal
  } = opts;

  const range = resolveClipRange(duration, startTimeSec, endTimeSec);
  const effectiveFps = Math.min(30, Math.max(10, fps));
  const totalFrames = Math.max(1, Math.round(range.clipDuration * effectiveFps));

  onProgress?.({ phase: 'warmup', currentFrame: 0, totalFrames, fps: 0, etaSec: 0 });
  await warmup(range.start);
  throwIfAborted(signal);

  const fileName = `${makeNamePrefix(scene.meta.id, fileNamePrefix)}_${modeSuffix}_${effectiveFps}fps_${makeTimestampTag()}.gif`;
  const job = await bridge.startExportJob({
    sceneId: scene.meta.id,
    format: 'gif',
    fileName,
    width: canvas.width,
    height: canvas.height,
    fps: effectiveFps,
    transparent: hasAlpha
  });

  const yielder = new UnthrottledYielder();

  try {
    const startPerf = performance.now();
    for (let i = 0; i < totalFrames; i++) {
      throwIfAborted(signal);
      const sceneTime = Math.min(range.end, range.start + i / effectiveFps);
      await renderAtTime(sceneTime);

      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error(`Failed to encode PNG frame ${i} for GIF pipe`);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      await bridge.writeExportFrame(job.jobId, i, bytes);

      if (i % 2 === 0 || i === totalFrames - 1) {
        const elapsed = Math.max(0.001, (performance.now() - startPerf) / 1000);
        const curFps = (i + 1) / elapsed;
        const etaSec = Math.max(0, (totalFrames - (i + 1)) / Math.max(1, curFps));
        onProgress?.({ phase: 'rendering', currentFrame: i + 1, totalFrames, fps: curFps, etaSec });
        await yielder.yieldFrame();
      }
    }

    onProgress?.({ phase: 'finalizing', currentFrame: totalFrames, totalFrames, fps: 0, etaSec: 0 });
    return await bridge.finalizeExportJob(job.jobId);
  } catch (err) {
    try {
      await bridge.abortExportJob(job.jobId);
    } catch {
      // ignore
    }
    throw err;
  } finally {
    yielder.dispose();
  }
}

export interface ExportStillPngOptions {
  bridge: StudioBridge;
  canvas: HTMLCanvasElement;
  scene: SceneSpec;
  timeSec: number;
  modeSuffix: string;
  fileNamePrefix?: string;
  warmup: (startSec: number) => Promise<void>;
  renderAtTime: (t: number) => Promise<void>;
  onProgress?: (progress: ExportProgress) => void;
  signal?: AbortSignal;
}

/**
 * Renders a single frame at full export scale and writes a lossless PNG straight to `workspace/exports/`.
 */
export async function exportStillPngToDisk(opts: ExportStillPngOptions): Promise<ExportFinalizeResult> {
  const {
    bridge,
    canvas,
    scene,
    timeSec,
    modeSuffix,
    fileNamePrefix,
    warmup,
    renderAtTime,
    onProgress,
    signal
  } = opts;

  onProgress?.({ phase: 'warmup', currentFrame: 0, totalFrames: 1, fps: 0, etaSec: 0 });
  await warmup(timeSec);
  throwIfAborted(signal);

  onProgress?.({ phase: 'rendering', currentFrame: 0, totalFrames: 1, fps: 0, etaSec: 0 });
  await renderAtTime(timeSec);
  throwIfAborted(signal);

  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Failed to encode PNG still frame');
  const bytes = new Uint8Array(await blob.arrayBuffer());

  const tTag = `${Math.max(0, timeSec).toFixed(2).replace('.', 'p')}s`;
  const fileName = `${makeNamePrefix(scene.meta.id, fileNamePrefix)}_${modeSuffix}_${tTag}_${makeTimestampTag()}.png`;
  const job = await bridge.startExportJob({
    sceneId: scene.meta.id,
    format: 'png-still',
    fileName,
    width: canvas.width,
    height: canvas.height
  });

  try {
    onProgress?.({ phase: 'finalizing', currentFrame: 1, totalFrames: 1, fps: 0, etaSec: 0 });
    await bridge.writeExportChunk(job.jobId, bytes, 0);
    return await bridge.finalizeExportJob(job.jobId);
  } catch (err) {
    try {
      await bridge.abortExportJob(job.jobId);
    } catch {
      // ignore
    }
    throw err;
  }
}
