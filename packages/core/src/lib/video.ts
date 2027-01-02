import {
  ALL_FORMATS,
  AudioBufferSink,
  CanvasSink,
  Input,
  UrlSource,
  type InputAudioTrack,
  type InputVideoTrack,
  type WrappedAudioBuffer,
  type WrappedCanvas
} from 'mediabunny';
import type { StageBackdropConfig, VideoAssetMeta, VideoFrameOptions } from '../types.js';
import type { AssetUrlResolver } from './audio.js';
import { clamp } from './math.js';

type VideoWithRVFC = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, meta: unknown) => void) => number;
  cancelVideoFrameCallback?: (id: number) => void;
};

interface PreviewVideoEntry {
  url: string;
  video: VideoWithRVFC;
  meta: VideoAssetMeta;
  readyPromise: Promise<VideoAssetMeta | null>;
  seeking: boolean;
  pendingSeek: number | null;
  lastSyncSeekPerf: number;
  rvfcId: number | null;
  lastTouchSeq: number;
  lastOpts: VideoFrameOptions;
  lastTimelineT: number;
}

class OfflineVideoReader {
  readonly url: string;
  readonly meta: VideoAssetMeta;
  private input: Input;
  private audioTrack: InputAudioTrack | null;
  private canvasSink: CanvasSink;
  private iterator: AsyncGenerator<WrappedCanvas, void, unknown> | null = null;
  private current: WrappedCanvas | null = null;
  private next: WrappedCanvas | null = null;
  private disposed = false;

  private constructor(
    url: string,
    input: Input,
    videoTrack: InputVideoTrack,
    audioTrack: InputAudioTrack | null,
    meta: VideoAssetMeta
  ) {
    this.url = url;
    this.input = input;
    this.audioTrack = audioTrack;
    this.meta = meta;
    this.canvasSink = new CanvasSink(videoTrack, {
      alpha: true,
      poolSize: 4
    });
  }

  static async open(url: string): Promise<OfflineVideoReader> {
    const input = new Input({
      formats: ALL_FORMATS,
      source: new UrlSource(url)
    });

    try {
      const videoTrack = await input.getPrimaryVideoTrack();
      if (!videoTrack) {
        throw new Error(`No video track found in media: ${url}`);
      }
      const canDecode = await videoTrack.canDecode();
      if (!canDecode) {
        const codec = await videoTrack.getCodec().catch(() => 'unknown');
        throw new Error(`Video codec "${codec}" cannot be decoded by WebCodecs in this browser.`);
      }

      const audioTrack = await input.getPrimaryAudioTrack().catch(() => null);
      const trackDur = await videoTrack.computeDuration().catch(() => 0);
      const totalDur = trackDur > 0 ? trackDur : await input.computeDuration().catch(() => 0);
      const meta: VideoAssetMeta = {
        width: videoTrack.displayWidth || videoTrack.codedWidth || 0,
        height: videoTrack.displayHeight || videoTrack.codedHeight || 0,
        duration: Number.isFinite(totalDur) ? totalDur : 0,
        hasAudio: Boolean(audioTrack),
        ready: true
      };

      return new OfflineVideoReader(url, input, videoTrack, audioTrack, meta);
    } catch (err) {
      input.dispose();
      throw err;
    }
  }

  private async closeIterator(): Promise<void> {
    if (this.iterator) {
      const iter = this.iterator;
      this.iterator = null;
      try {
        await iter.return(undefined);
      } catch {
        // ignore
      }
    }
  }

  async getFrameAt(targetSec: number): Promise<CanvasImageSource | null> {
    if (this.disposed) return null;
    const t = Math.max(0, Number.isFinite(targetSec) ? targetSec : 0);

    // Fast sequential path: reuse active GOP decoding iterator while advancing forward
    if (this.iterator && this.current) {
      const delta = t - this.current.timestamp;
      if (delta >= -0.002 && delta < 4.0) {
        while (this.next && this.next.timestamp <= t + 0.0005) {
          this.current = this.next;
          const r = await this.iterator.next();
          this.next = r.done ? null : r.value;
        }
        return this.current.canvas;
      }
    }

    // Re-open iterator at target timestamp (initial open, loop wrap-around, or >4s jump)
    await this.closeIterator();
    this.current = null;
    this.next = null;

    const startTs = Math.max(0, t - 0.002);
    const iter = this.canvasSink.canvases(startTs);
    this.iterator = iter;

    const first = await iter.next();
    if (first.done) {
      // Target is at/past last frame timestamp; fetch exact last frame via getCanvas
      await this.closeIterator();
      const fallback = await this.canvasSink.getCanvas(t);
      this.current = fallback;
      this.next = null;
      return fallback?.canvas ?? null;
    }

    this.current = first.value;
    const second = await iter.next();
    this.next = second.done ? null : second.value;

    while (this.next && this.next.timestamp <= t + 0.0005) {
      this.current = this.next;
      const r = await iter.next();
      this.next = r.done ? null : r.value;
    }

    return this.current.canvas;
  }

  async extractAudioBuffers(startSec?: number, endSec?: number): Promise<WrappedAudioBuffer[]> {
    if (this.disposed || !this.audioTrack) return [];
    const decodable = await this.audioTrack.canDecode().catch(() => false);
    if (!decodable) return [];

    const sink = new AudioBufferSink(this.audioTrack);
    const out: WrappedAudioBuffer[] = [];
    for await (const wrapped of sink.buffers(startSec, endSec)) {
      if (this.disposed) break;
      out.push(wrapped);
    }
    return out;
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    await this.closeIterator();
    this.current = null;
    this.next = null;
    try {
      this.input.dispose();
    } catch {
      // ignore
    }
  }
}

export function computeVideoTime(timelineT: number, duration: number, opts?: VideoFrameOptions): number | null {
  const rate = typeof opts?.playbackRate === 'number' && Number.isFinite(opts.playbackRate) ? opts.playbackRate : 1;
  const offset = typeof opts?.offsetSec === 'number' && Number.isFinite(opts.offsetSec) ? opts.offsetSec : 0;
  const raw = timelineT * rate + offset;

  if (!Number.isFinite(duration) || duration <= 0) {
    return Math.max(0, raw);
  }
  if (opts?.loop) {
    return ((raw % duration) + duration) % duration;
  }
  if (opts?.clampToEnd === false && (raw < 0 || raw > duration)) {
    return null;
  }
  return clamp(raw, 0, Math.max(0, duration - 0.001));
}

/**
 * Dual-mode video frame provider:
 * - Preview mode: same-origin `<video>` with `requestVideoFrameCallback` + coalesced scrub seeking.
 * - Offline export mode: `mediabunny` demuxing + WebCodecs `VideoDecoder` (`CanvasSink`), strictly
 *   avoiding `<video>.currentTime` seek and supporting exact video audio track extraction.
 */
export class VideoMediaManager {
  private urlResolver: AssetUrlResolver;
  private mode: 'preview' | 'offline' = 'preview';
  private previewEntries = new Map<string, PreviewVideoEntry>();
  private offlineReaders = new Map<string, OfflineVideoReader>();
  private offlineOpenPromises = new Map<string, Promise<OfflineVideoReader | null>>();
  private preparedFrames = new Map<string, CanvasImageSource | null>();
  private preparedByTimeKey = new Map<string, CanvasImageSource | null>();
  private onFrameReadyCallbacks = new Set<() => void>();
  private touchSeq = 0;

  constructor(urlResolver?: AssetUrlResolver) {
    this.urlResolver = urlResolver ?? (v => v);
  }

  setUrlResolver(resolver: AssetUrlResolver): void {
    this.urlResolver = resolver;
  }

  getMode(): 'preview' | 'offline' {
    return this.mode;
  }

  onFrameReady(cb: () => void): () => void {
    this.onFrameReadyCallbacks.add(cb);
    return () => this.onFrameReadyCallbacks.delete(cb);
  }

  private notifyFrameReady(): void {
    for (const cb of this.onFrameReadyCallbacks) cb();
  }

  resolveSrc(srcOrKey: string): string {
    if (!srcOrKey || typeof srcOrKey !== 'string') return '';
    return this.urlResolver(srcOrKey);
  }

  private getOrCreatePreviewEntry(url: string, instanceKey?: string): PreviewVideoEntry | null {
    if (typeof document === 'undefined') return null;
    const mapKey = instanceKey ? `${url}::${instanceKey}` : url;
    let entry = this.previewEntries.get(mapKey);
    if (entry) return entry;

    const video = document.createElement('video') as VideoWithRVFC;
    if (!url.startsWith('data:') && !url.startsWith('blob:')) {
      video.crossOrigin = 'anonymous';
    }
    video.preload = 'auto';
    video.playsInline = true;
    video.muted = true;
    video.loop = false;

    const meta: VideoAssetMeta = {
      width: 0,
      height: 0,
      duration: 0,
      hasAudio: true,
      ready: false
    };

    let resolveReady!: (m: VideoAssetMeta | null) => void;
    const readyPromise = new Promise<VideoAssetMeta | null>(resolve => {
      resolveReady = resolve;
    });

    entry = {
      url,
      video,
      meta,
      readyPromise,
      seeking: false,
      pendingSeek: null,
      lastSyncSeekPerf: 0,
      rvfcId: null,
      lastTouchSeq: 0,
      lastOpts: {},
      lastTimelineT: 0
    };

    const ref = entry;
    const syncMeta = () => {
      ref.meta.width = video.videoWidth || ref.meta.width;
      ref.meta.height = video.videoHeight || ref.meta.height;
      ref.meta.duration = Number.isFinite(video.duration) ? video.duration : ref.meta.duration;
      if (video.readyState >= 2 && video.videoWidth > 0) {
        ref.meta.ready = true;
        resolveReady({ ...ref.meta });
      }
    };

    const scheduleRVFC = () => {
      if (typeof video.requestVideoFrameCallback !== 'function') return;
      if (ref.rvfcId !== null) return;
      ref.rvfcId = video.requestVideoFrameCallback(() => {
        ref.rvfcId = null;
        if (this.mode === 'preview') {
          this.notifyFrameReady();
          if (!video.paused && !video.ended) {
            scheduleRVFC();
          }
        }
      });
    };

    video.addEventListener('loadedmetadata', () => {
      syncMeta();
    });
    video.addEventListener('loadeddata', () => {
      syncMeta();
      if (this.mode === 'preview') this.notifyFrameReady();
    });
    video.addEventListener('canplay', () => {
      syncMeta();
      if (this.mode === 'preview') this.notifyFrameReady();
    });
    video.addEventListener('play', () => {
      scheduleRVFC();
    });
    video.addEventListener('seeked', () => {
      ref.seeking = false;
      if (ref.pendingSeek !== null) {
        const nextSeek = ref.pendingSeek;
        ref.pendingSeek = null;
        if (Math.abs(video.currentTime - nextSeek) > 0.012) {
          ref.seeking = true;
          try {
            video.currentTime = nextSeek;
          } catch {
            ref.seeking = false;
          }
        }
      }
      if (this.mode === 'preview') this.notifyFrameReady();
    });
    video.addEventListener('error', () => {
      resolveReady(null);
    });

    video.src = url;
    video.load();
    this.previewEntries.set(mapKey, entry);
    return entry;
  }

  private requestPreviewSeek(entry: PreviewVideoEntry, targetSec: number): void {
    const v = entry.video;
    if (v.readyState < 1) return;
    const clamped =
      Number.isFinite(v.duration) && v.duration > 0 ? clamp(targetSec, 0, Math.max(0, v.duration - 0.001)) : Math.max(0, targetSec);
    if (Math.abs(v.currentTime - clamped) <= 0.016) return;

    if (entry.seeking) {
      entry.pendingSeek = clamped;
      return;
    }
    entry.seeking = true;
    entry.pendingSeek = null;
    try {
      v.currentTime = clamped;
    } catch {
      entry.seeking = false;
    }
  }

  async ensureVideo(srcOrKey: string): Promise<VideoAssetMeta | null> {
    const url = this.resolveSrc(srcOrKey);
    if (!url) return null;

    if (this.mode === 'offline') {
      const reader = await this.getOrOpenOfflineReader(url);
      return reader ? { ...reader.meta } : null;
    }

    const entry = this.getOrCreatePreviewEntry(url);
    if (!entry) return null;
    if (entry.meta.ready) return { ...entry.meta };
    return await entry.readyPromise;
  }

  getVideoMeta(srcOrKey: string): VideoAssetMeta | null {
    const url = this.resolveSrc(srcOrKey);
    if (!url) return null;

    if (this.mode === 'offline') {
      const reader = this.offlineReaders.get(url);
      return reader ? { ...reader.meta } : null;
    }

    const entry = this.previewEntries.get(url);
    if (!entry) return null;
    return { ...entry.meta };
  }

  private makeTimeKey(url: string, timelineT: number, opts?: VideoFrameOptions): string {
    const rate = opts?.playbackRate ?? 1;
    const offset = opts?.offsetSec ?? 0;
    const loop = opts?.loop ? 1 : 0;
    return `${url}|${Math.round(timelineT * 1000)}|${rate}|${Math.round(offset * 1000)}|${loop}`;
  }

  /**
   * Synchronous video frame getter called inside `scene.render(...)` and `SceneHost` backdrop drawing.
   * - In preview mode: returns `<video>` (and coalesces seek when paused).
   * - In offline export mode: returns the frame pre-decoded via `prepareVideoFrame` (`mediabunny` + WebCodecs).
   */
  getVideoFrame(srcOrKey: string, t = 0, opts?: VideoFrameOptions): CanvasImageSource | null {
    const url = this.resolveSrc(srcOrKey);
    if (!url) return null;

    if (this.mode === 'offline') {
      const exactKey = this.makeTimeKey(url, t, opts);
      if (this.preparedByTimeKey.has(exactKey)) {
        return this.preparedByTimeKey.get(exactKey) ?? null;
      }
      return this.preparedFrames.get(url) ?? null;
    }

    const entry = this.getOrCreatePreviewEntry(url, opts?.instanceKey);
    if (!entry) return null;

    entry.lastTouchSeq = this.touchSeq;
    entry.lastTimelineT = t;
    entry.lastOpts = opts ? { ...opts } : {};

    const targetTime = computeVideoTime(t, entry.meta.duration, opts);
    if (targetTime === null) return null;

    if (entry.video.paused) {
      this.requestPreviewSeek(entry, targetTime);
    }

    if (entry.video.readyState >= 2 && entry.video.videoWidth > 0 && entry.video.videoHeight > 0) {
      return entry.video;
    }
    return null;
  }

  /**
   * Call right before each preview frame render to mark active video touch generation,
   * and after render / on play state changes to keep live `<video>` elements synchronized.
   */
  beginPreviewFrame(): void {
    this.touchSeq++;
  }

  syncPreviewPlayback(
    timelineT: number,
    isPlaying: boolean,
    backdrop?: StageBackdropConfig | null,
    masterAudio?: { enabled: boolean; volume: number } | null
  ): void {
    if (this.mode !== 'preview') return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const backdropUrl =
      backdrop && backdrop.enabled && backdrop.kind === 'video' && backdrop.source
        ? this.resolveSrc(backdrop.source)
        : '';
    const masterEnabled = masterAudio ? masterAudio.enabled : true;
    const masterVol = masterAudio ? clamp(masterAudio.volume, 0, 1) : 1;

    for (const [mapKey, entry] of this.previewEntries.entries()) {
      const v = entry.video;
      const isBackdrop = Boolean(backdropUrl && mapKey === backdropUrl);
      const isActive = isBackdrop || entry.lastTouchSeq >= this.touchSeq - 1;

      if (!isPlaying || !isActive) {
        if (!v.paused) {
          try {
            v.pause();
          } catch {
            // ignore
          }
        }
        v.muted = true;
        continue;
      }

      const opts: VideoFrameOptions = isBackdrop
        ? { offsetSec: backdrop!.offsetSec, loop: backdrop!.loop }
        : entry.lastOpts;

      const effectiveT = isBackdrop ? timelineT : entry.lastTimelineT;
      const targetTime = computeVideoTime(effectiveT, entry.meta.duration, opts);
      if (targetTime === null) {
        if (!v.paused) v.pause();
        v.muted = true;
        continue;
      }

      v.loop = Boolean(opts.loop);
      if (isBackdrop) {
        const allowAudio = masterEnabled && !backdrop!.muted && masterVol > 0;
        v.muted = !allowAudio;
        if (allowAudio) {
          v.volume = clamp((backdrop!.volume ?? 1) * masterVol, 0, 1);
        }
      } else if (opts.previewMuted === false && masterEnabled && masterVol > 0) {
        const vol = clamp((opts.previewVolume ?? 1) * masterVol, 0, 1);
        v.muted = vol <= 0.0001;
        if (!v.muted) v.volume = vol;
      } else {
        v.muted = true;
      }

      const rate = clamp(typeof opts.playbackRate === 'number' ? opts.playbackRate : 1, 0.1, 4);
      if (Math.abs(v.playbackRate - rate) > 0.01) {
        v.playbackRate = rate;
      }

      const drift = Math.abs(v.currentTime - targetTime);
      if (v.paused) {
        if (drift > 0.08 && v.readyState >= 1) {
          try {
            v.currentTime = targetTime;
            entry.lastSyncSeekPerf = now;
          } catch {
            // ignore
          }
        }
        void v.play().catch(() => {});
      } else if (drift > 0.22 && !entry.seeking && now - entry.lastSyncSeekPerf > 350) {
        entry.lastSyncSeekPerf = now;
        this.requestPreviewSeek(entry, targetTime);
      }
    }
  }

  pauseAllPreview(): void {
    for (const entry of this.previewEntries.values()) {
      if (!entry.video.paused) {
        try {
          entry.video.pause();
        } catch {
          // ignore
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Offline WebCodecs / Mediabunny Session (Zero <video>.currentTime Seeking)
  // ---------------------------------------------------------------------------
  private async getOrOpenOfflineReader(url: string): Promise<OfflineVideoReader | null> {
    const existing = this.offlineReaders.get(url);
    if (existing) return existing;

    const inflight = this.offlineOpenPromises.get(url);
    if (inflight) return inflight;

    const promise = OfflineVideoReader.open(url)
      .then(reader => {
        this.offlineReaders.set(url, reader);
        this.offlineOpenPromises.delete(url);
        return reader;
      })
      .catch(err => {
        this.offlineOpenPromises.delete(url);
        console.error('[SnoAkari] Failed to open offline video decoder:', url, err);
        throw err;
      });

    this.offlineOpenPromises.set(url, promise);
    return promise;
  }

  async beginOfflineSession(refs: string[]): Promise<void> {
    this.pauseAllPreview();
    this.mode = 'offline';
    this.preparedFrames.clear();
    this.preparedByTimeKey.clear();

    const uniqueUrls = Array.from(new Set(refs.map(r => this.resolveSrc(r)).filter(Boolean)));
    for (const url of uniqueUrls) {
      await this.getOrOpenOfflineReader(url);
    }
  }

  clearPreparedFrames(): void {
    this.preparedByTimeKey.clear();
  }

  async prepareVideoFrame(srcOrKey: string, t: number, opts?: VideoFrameOptions): Promise<CanvasImageSource | null> {
    const url = this.resolveSrc(srcOrKey);
    if (!url) return null;

    if (this.mode !== 'offline') {
      await this.ensureVideo(srcOrKey);
      return this.getVideoFrame(srcOrKey, t, opts);
    }

    const reader = await this.getOrOpenOfflineReader(url);
    if (!reader) return null;

    const vt = computeVideoTime(t, reader.meta.duration, opts);
    const timeKey = this.makeTimeKey(url, t, opts);
    if (vt === null) {
      this.preparedFrames.set(url, null);
      this.preparedByTimeKey.set(timeKey, null);
      return null;
    }

    const frame = await reader.getFrameAt(vt);
    this.preparedFrames.set(url, frame);
    this.preparedByTimeKey.set(timeKey, frame);
    return frame;
  }

  async extractOfflineAudioBuffers(
    srcOrKey: string,
    startSec?: number,
    endSec?: number
  ): Promise<WrappedAudioBuffer[]> {
    const url = this.resolveSrc(srcOrKey);
    if (!url) return [];
    const reader = await this.getOrOpenOfflineReader(url).catch(() => null);
    if (!reader) return [];
    return await reader.extractAudioBuffers(startSec, endSec);
  }

  async endOfflineSession(): Promise<void> {
    const readers = Array.from(this.offlineReaders.values());
    this.offlineReaders.clear();
    this.offlineOpenPromises.clear();
    this.preparedFrames.clear();
    this.preparedByTimeKey.clear();
    this.mode = 'preview';

    for (const r of readers) {
      await r.dispose();
    }
  }

  dispose(): void {
    void this.endOfflineSession();
    for (const entry of this.previewEntries.values()) {
      if (entry.rvfcId !== null && typeof entry.video.cancelVideoFrameCallback === 'function') {
        try {
          entry.video.cancelVideoFrameCallback(entry.rvfcId);
        } catch {
          // ignore
        }
      }
      try {
        entry.video.pause();
        entry.video.removeAttribute('src');
        entry.video.load();
      } catch {
        // ignore
      }
    }
    this.previewEntries.clear();
    this.onFrameReadyCallbacks.clear();
  }
}
