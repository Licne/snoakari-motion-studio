import {
  AudioBufferSource,
  CanvasSource,
  EncodedPacket,
  EncodedVideoPacketSource,
  Output,
  StreamTarget,
  WavOutputFormat,
  WebMOutputFormat,
  type StreamTargetChunk
} from 'mediabunny';
import type {
  ExportFinalizeResult,
  ExportProgress,
  SceneParams,
  SceneSpec,
  StudioBridge,
  WebmCodec
} from '../types.js';
import type { AssetMediaManager } from '../lib/audio.js';
import { GpuAlphaSplitter } from './alphaSplitter.js';

export class ExportAbortedError extends Error {
  constructor() {
    super('Export canceled');
    this.name = 'ExportAbortedError';
  }
}

export interface OfflineAudioRenderOptions {
  scene: SceneSpec;
  duration: number;
  params: SceneParams;
  volume: number;
  audioDataSources: string[];
  media: AssetMediaManager;
  sampleRate?: number;
}

/**
 * Renders exact-duration audio starting at t = 0 (fixes legacy 0.01s offset truncation)
 * and applies a tiny 1.5ms tail fade-out ramp to avoid abrupt clicks at end of clip.
 */
export async function renderAudioOffline(opts: OfflineAudioRenderOptions): Promise<AudioBuffer> {
  const { scene, duration, params, volume, audioDataSources, media, sampleRate = 48000 } = opts;
  const totalSamples = Math.max(1, Math.round(sampleRate * duration));
  const offline = new OfflineAudioContext(2, totalSamples, sampleRate);
  await media.predecodeAudioForContext(offline, audioDataSources);

  const master = offline.createGain();
  master.gain.setValueAtTime(volume, 0);
  if (duration > 0.01) {
    const fadeStart = Math.max(0, duration - 0.002);
    master.gain.setValueAtTime(volume, fadeStart);
    master.gain.linearRampToValueAtTime(0, duration);
  }
  master.connect(offline.destination);

  if (typeof scene.scheduleAudio === 'function') {
    scene.scheduleAudio(offline, master, 0, duration, { ...params }, media.createSfxLib());
  }
  return offline.startRendering();
}

/**
 * Feeds a long AudioBuffer into a Mediabunny AudioBufferSource in bounded 10-second chunks
 * so peak encoder memory stays flat regardless of video length.
 */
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

async function resolveVideoCodecConfig(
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

export interface ExportWebmOptions {
  bridge: StudioBridge;
  canvas: HTMLCanvasElement;
  scene: SceneSpec;
  duration: number;
  fps?: number;
  params: SceneParams;
  hasAlpha: boolean;
  modeSuffix: string;
  preferredCodec: WebmCodec;
  includeAudio: boolean;
  volume: number;
  audioDataSources: string[];
  media: AssetMediaManager;
  warmup: () => Promise<void>;
  renderAtTime: (t: number) => Promise<void>;
  onProgress?: (progress: ExportProgress) => void;
  signal?: AbortSignal;
}

/**
 * Streaming, GPU-accelerated, frame-exact 60fps WebM exporter (both opaque and transparent alpha)
 * backed by Mediabunny WebMOutputFormat + StreamTarget direct-to-disk writes.
 */
export async function exportWebmToDisk(opts: ExportWebmOptions): Promise<ExportFinalizeResult> {
  const {
    bridge,
    canvas,
    scene,
    duration,
    fps = 60,
    params,
    hasAlpha,
    modeSuffix,
    preferredCodec,
    includeAudio,
    volume,
    audioDataSources,
    media,
    warmup,
    renderAtTime,
    onProgress,
    signal
  } = opts;

  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    throw new Error('WebCodecs API (VideoEncoder / VideoFrame) is required for offline WebM export. Please use Chrome or Edge.');
  }

  const totalFrames = Math.max(1, Math.round(duration * fps));
  const width = canvas.width;
  const height = canvas.height;
  const bitrate = Math.min(24_000_000, Math.max(4_000_000, Math.round(width * height * 8)));

  onProgress?.({ phase: 'warmup', currentFrame: 0, totalFrames, fps: 0, etaSec: 0 });
  await warmup();
  throwIfAborted(signal);

  const chosen = await resolveVideoCodecConfig(preferredCodec, width, height, fps, bitrate);
  if (!chosen) {
    throw new Error('No supported WebM video codec (VP8/VP9) available in WebCodecs.');
  }

  const fileName = `${scene.meta.id}_${modeSuffix}_${makeTimestampTag()}.webm`;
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
    includeAudio &&
    typeof scene.scheduleAudio === 'function' &&
    volume > 0 &&
    typeof AudioEncoder !== 'undefined';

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

  try {
    const startPerf = performance.now();
    const frameDurSec = 1 / fps;
    const frameDurUs = Math.round(1e6 / fps);

    if (hasAlpha) {
      // Transparent WebM path: GPU RGB/Alpha split + dual WebCodecs encoders + Mediabunny EncodedVideoPacketSource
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

        const tSec = i / fps;
        await renderAtTime(tSec);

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
          await new Promise(resolve => setTimeout(resolve, 2));
        }

        if (i % 3 === 0 || i === totalFrames - 1) {
          const elapsed = Math.max(0.001, (performance.now() - startPerf) / 1000);
          const curFps = (i + 1) / elapsed;
          const etaSec = Math.max(0, (totalFrames - (i + 1)) / Math.max(1, curFps));
          onProgress?.({
            phase: 'rendering',
            currentFrame: i + 1,
            totalFrames,
            fps: curFps,
            etaSec
          });
          await new Promise(resolve => setTimeout(resolve, 0));
        }
      }

      onProgress?.({ phase: 'muxing', currentFrame: totalFrames, totalFrames, fps: 0, etaSec: 0 });
      await Promise.all([rgbEncoder.flush(), alphaEncoder.flush()]);
      if (encoderError) throw encoderError;
      drainMatched();
      await muxChain;
      videoSource.close();
    } else {
      // Opaque WebM path: direct Mediabunny CanvasSource + hardware WebCodecs
      const videoSource = new CanvasSource(canvas, {
        codec: chosen.codecKey,
        bitrate,
        keyFrameInterval: 1,
        latencyMode: 'quality',
        hardwareAcceleration: chosen.hardwareAcceleration
      });
      output.addVideoTrack(videoSource, { frameRate: fps });
      await output.start();

      for (let i = 0; i < totalFrames; i++) {
        throwIfAborted(signal);
        const tSec = i / fps;
        await renderAtTime(tSec);
        await videoSource.add(tSec, frameDurSec, { keyFrame: i % fps === 0 });

        if (i % 3 === 0 || i === totalFrames - 1) {
          const elapsed = Math.max(0.001, (performance.now() - startPerf) / 1000);
          const curFps = (i + 1) / elapsed;
          const etaSec = Math.max(0, (totalFrames - (i + 1)) / Math.max(1, curFps));
          onProgress?.({
            phase: 'rendering',
            currentFrame: i + 1,
            totalFrames,
            fps: curFps,
            etaSec
          });
          await new Promise(resolve => setTimeout(resolve, 0));
        }
      }
      videoSource.close();
    }

    if (audioSource) {
      throwIfAborted(signal);
      onProgress?.({ phase: 'audio', currentFrame: totalFrames, totalFrames, fps: 0, etaSec: 0 });
      const renderedAudio = await renderAudioOffline({
        scene,
        duration,
        params,
        volume,
        audioDataSources,
        media
      });
      await feedAudioBufferChunked(audioSource, renderedAudio, signal);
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
  }
}

export interface ExportPngSequenceOptions {
  bridge: StudioBridge;
  canvas: HTMLCanvasElement;
  scene: SceneSpec;
  duration: number;
  fps?: number;
  modeSuffix: string;
  warmup: () => Promise<void>;
  renderAtTime: (t: number) => Promise<void>;
  onProgress?: (progress: ExportProgress) => void;
  signal?: AbortSignal;
}

/**
 * Streams lossless PNG frames straight to `workspace/exports/<folder>/frame_00000.png` on disk.
 * Zero in-memory array buildup and zero ZIP packing overhead.
 */
export async function exportPngSequenceToDisk(opts: ExportPngSequenceOptions): Promise<ExportFinalizeResult> {
  const { bridge, canvas, scene, duration, fps = 60, modeSuffix, warmup, renderAtTime, onProgress, signal } = opts;
  const totalFrames = Math.max(1, Math.round(duration * fps));

  onProgress?.({ phase: 'warmup', currentFrame: 0, totalFrames, fps: 0, etaSec: 0 });
  await warmup();
  throwIfAborted(signal);

  const folderName = `${scene.meta.id}_${modeSuffix}_60fps_png_${makeTimestampTag()}`;
  const job = await bridge.startExportJob({
    sceneId: scene.meta.id,
    format: 'png-sequence',
    fileName: folderName
  });

  try {
    const startPerf = performance.now();
    for (let i = 0; i < totalFrames; i++) {
      throwIfAborted(signal);
      await renderAtTime(i / fps);

      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error(`Failed to encode PNG frame ${i}`);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      await bridge.writeExportFrame(job.jobId, i, bytes);

      if (i % 2 === 0 || i === totalFrames - 1) {
        const elapsed = Math.max(0.001, (performance.now() - startPerf) / 1000);
        const curFps = (i + 1) / elapsed;
        const etaSec = Math.max(0, (totalFrames - (i + 1)) / Math.max(1, curFps));
        onProgress?.({
          phase: 'rendering',
          currentFrame: i + 1,
          totalFrames,
          fps: curFps,
          etaSec
        });
        await new Promise(resolve => setTimeout(resolve, 0));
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
  }
}

export interface ExportWavOptions {
  bridge: StudioBridge;
  scene: SceneSpec;
  duration: number;
  params: SceneParams;
  volume: number;
  audioDataSources: string[];
  media: AssetMediaManager;
  onProgress?: (progress: ExportProgress) => void;
  signal?: AbortSignal;
}

/**
 * Streams 16-bit PCM WAV directly to disk via Mediabunny WavOutputFormat + StreamTarget.
 */
export async function exportWavToDisk(opts: ExportWavOptions): Promise<ExportFinalizeResult> {
  const { bridge, scene, duration, params, volume, audioDataSources, media, onProgress, signal } = opts;
  if (typeof scene.scheduleAudio !== 'function') {
    throw new Error('This scene has no scheduleAudio implementation.');
  }

  onProgress?.({ phase: 'audio', currentFrame: 0, totalFrames: 1, fps: 0, etaSec: 0 });
  const fileName = `${scene.meta.id}_audio_${makeTimestampTag()}.wav`;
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

    const rendered = await renderAudioOffline({
      scene,
      duration,
      params,
      volume,
      audioDataSources,
      media
    });

    await feedAudioBufferChunked(source, rendered, signal);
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
