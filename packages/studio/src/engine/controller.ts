import {
  AssetMediaManager,
  AudioAnalysisManager,
  ExportAbortedError,
  LegacySceneLoader,
  LiveAudioPlayer,
  SceneHost,
  SubtitleManager,
  VideoMediaManager,
  clamp,
  createCompositionScene,
  exportGifToDisk,
  exportMp4ToDisk,
  exportPngSequenceToDisk,
  exportProResMovToDisk,
  exportStillPngToDisk,
  exportWavToDisk,
  exportWebmToDisk,
  extractWaveformFromAudioBuffer,
  extractWaveformFromTrack,
  type AgentSnapshotFrameMetric,
  type AgentSnapshotRequest,
  type AssetRecord,
  type BgMode,
  type CompositionSpec,
  type ExportFinalizeResult,
  type ExportFormat,
  type ExportFps,
  type ExportProgress,
  type ExportQualityPreset,
  type ExportScale,
  type Mp4Codec,
  type PlaybackRate,
  type SceneDiagnosticError,
  type SceneEntryInfo,
  type SceneParams,
  type SceneSpec,
  type StageBackdropConfig,
  type StudioBridge,
  type VideoAudioClip,
  type WebmCodec
} from '@snoakari/core';
import { BG_EXPORT_FILLS } from '../i18n/index.js';
import { HttpStudioBridge } from '../bridge/httpBridge.js';
import { audioAudition } from './audioAudition.js';

export interface LoadedSceneRecord {
  info: SceneEntryInfo;
  spec: SceneSpec;
}

export interface TimelineSnapshot {
  currentTime: number;
  duration: number;
  lastRenderMs: number;
}

type TimelineListener = (snap: TimelineSnapshot) => void;
type PlayingChangeListener = (playing: boolean) => void;
type DiagnosticListener = (err: SceneDiagnosticError) => void;

export interface ExportSettingsSnapshot {
  mp4Codec: Mp4Codec;
  webmCodec: WebmCodec;
  fps: ExportFps;
  quality: ExportQualityPreset;
  scale: ExportScale;
  rangeEnabled: boolean;
  rangeStart: number;
  rangeEnd: number;
}

export interface EngineStateAccessor {
  getDuration: () => number;
  getLoop: () => boolean;
  getPlaybackRate: () => PlaybackRate;
  getPlaybackRange: () => { enabled: boolean; start: number; end: number };
  getParams: () => SceneParams;
  getLogicalSize: () => { width: number; height: number };
  getPreviewQuality: () => 'auto' | 'half' | 'full';
  getBgMode: () => BgMode;
  getBackdrop: () => StageBackdropConfig | null;
  getObsMode: () => boolean;
  getAudioSettings: () => { enabled: boolean; volume: number };
  getExportSettings: () => ExportSettingsSnapshot;
}

export interface ExportRunOverrides {
  params?: SceneParams;
  duration?: number;
  bgMode?: BgMode;
  logicalWidth?: number;
  logicalHeight?: number;
  backdrop?: StageBackdropConfig | null;
  fps?: ExportFps;
  quality?: ExportQualityPreset;
  scale?: ExportScale;
  rangeEnabled?: boolean;
  rangeStart?: number;
  rangeEnd?: number;
  atTime?: number;
  fileNamePrefix?: string;
}

export interface SnapshotRenderInput {
  scopeKey: string;
  spec: SceneSpec;
  isActiveScene: boolean;
  duration: number;
  params: SceneParams;
  logicalWidth: number;
  logicalHeight: number;
  bgMode: BgMode;
  backdrop: StageBackdropConfig | null;
  req: AgentSnapshotRequest;
}

export interface SnapshotRenderOutput {
  pngBlob: Blob;
  imageFileName: string;
  data: {
    scopeKey: string;
    mode: 'contact-sheet' | 'single';
    width: number;
    height: number;
    logicalSize: { width: number; height: number };
    duration: number;
    bgMode: BgMode;
    frames: AgentSnapshotFrameMetric[];
    diagnostics: SceneDiagnosticError[];
  };
}

/**
 * Decoupled 60fps Canvas & WebAudio controller.
 * - Uses Dirty-Flag rendering: 0 canvas draws per second when paused.
 * - Notifies timeline UI via transient subscription (0 React component re-renders during playback).
 * - Handles seamless in-place Vite HMR reloads, dual-mode video preview/offline decoding,
 *   and direct-to-disk streaming exports.
 */
export class StudioEngineController {
  readonly bridge: StudioBridge;
  readonly media: AssetMediaManager;
  readonly video: VideoMediaManager;
  readonly subtitles: SubtitleManager;
  readonly audioAnalysis: AudioAnalysisManager;
  readonly legacyLoader: LegacySceneLoader;
  readonly host: SceneHost;
  readonly audio: LiveAudioPlayer;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private wrapperEl: HTMLElement | null = null;
  private accessor: EngineStateAccessor | null = null;

  private currentTime = 0;
  private playing = false;
  private lastTs = 0;
  private dirty = true;
  private isExporting = false;
  private exportBgFill: string | null = null;
  private exportAbort: AbortController | null = null;
  private rafId: number | null = null;
  private renderCountForDiag = 0;
  private lastRenderMs = 0;

  private timelineListeners = new Set<TimelineListener>();
  private playingListeners = new Set<PlayingChangeListener>();
  private diagnosticListeners = new Set<DiagnosticListener>();
  private waveformListeners = new Set<(peaks: Float32Array | null) => void>();
  private waveformPeaks: Float32Array | null = null;
  private waveformTimer: ReturnType<typeof setTimeout> | null = null;
  private waveformToken = 0;
  private loadedFonts = new Set<string>();

  constructor(bridge?: StudioBridge) {
    this.bridge = bridge ?? new HttpStudioBridge('/api');
    const resolver = (ref: string) => this.bridge.resolveAssetUrl(ref);
    this.media = new AssetMediaManager(resolver);
    this.video = new VideoMediaManager(resolver);
    this.subtitles = new SubtitleManager(resolver);
    this.audioAnalysis = new AudioAnalysisManager(this.media);
    this.legacyLoader = new LegacySceneLoader(this.media);
    this.host = new SceneHost(this.media, this.video, this.subtitles, this.audioAnalysis);
    this.audio = new LiveAudioPlayer(this.media);

    // Coordinate mutual exclusion between Stage playback and Resource/Inspector audition
    audioAudition.setOnBeforePlay(() => this.pause());

    // Re-render 1 frame whenever an async image, video frame, subtitle, or audio analysis finishes
    this.media.onImageLoaded(() => this.markDirty());
    this.video.onFrameReady(() => this.markDirty());
    this.subtitles.onSubtitleLoaded(() => this.markDirty());
    this.audioAnalysis.onAnalysisReady(() => {
      this.markDirty();
      if (!this.waveformPeaks || (this.accessor && this.accessor.getDuration() > 120)) {
        this.scheduleWaveformRefresh(60);
      }
    });
    this.host.onError(err => {
      for (const cb of this.diagnosticListeners) cb(err);
    });
  }

  bindStateAccessor(accessor: EngineStateAccessor): void {
    this.accessor = accessor;
  }

  attachCanvas(canvas: HTMLCanvasElement | null, wrapperEl: HTMLElement | null): void {
    this.canvas = canvas;
    this.wrapperEl = wrapperEl;
    this.ctx = canvas ? canvas.getContext('2d', { alpha: true }) : null;
    if (canvas) {
      this.syncCanvasBackingSize();
      this.markDirty();
      this.startLoop();
    } else {
      this.stopLoop();
    }
  }

  subscribeTimeline(cb: TimelineListener): () => void {
    this.timelineListeners.add(cb);
    cb({ currentTime: this.currentTime, duration: this.accessor?.getDuration() ?? 5, lastRenderMs: this.lastRenderMs });
    return () => this.timelineListeners.delete(cb);
  }

  subscribePlaying(cb: PlayingChangeListener): () => void {
    this.playingListeners.add(cb);
    return () => this.playingListeners.delete(cb);
  }

  subscribeDiagnostics(cb: DiagnosticListener): () => void {
    this.diagnosticListeners.add(cb);
    return () => this.diagnosticListeners.delete(cb);
  }

  subscribeWaveform(cb: (peaks: Float32Array | null) => void): () => void {
    this.waveformListeners.add(cb);
    cb(this.waveformPeaks);
    return () => this.waveformListeners.delete(cb);
  }

  private setWaveformPeaks(peaks: Float32Array | null): void {
    this.waveformPeaks = peaks;
    for (const cb of this.waveformListeners) cb(peaks);
  }

  invalidateAudioAndWaveform(debounceMs = 260): void {
    this.audio.invalidateCache();
    this.scheduleWaveformRefresh(debounceMs);
  }

  scheduleWaveformRefresh(debounceMs = 240): void {
    if (this.waveformTimer) {
      clearTimeout(this.waveformTimer);
      this.waveformTimer = null;
    }
    const token = ++this.waveformToken;
    const run = async () => {
      this.waveformTimer = null;
      if (token !== this.waveformToken || this.isExporting) return;
      const scene = this.host.getActiveScene();
      if (!scene || !this.accessor) {
        this.setWaveformPeaks(null);
        return;
      }

      const duration = this.accessor.getDuration();
      const params = { ...this.accessor.getParams() };
      const hasSchedule =
        typeof scene.scheduleAudio === 'function' || typeof scene.scheduleAudioWindow === 'function';

      let peaks: Float32Array | null = null;
      if (hasSchedule && duration <= 120) {
        const audioDataSources = this.collectAudioDataSources(scene, params);
        const buf = await this.audio.preRenderBuffer(scene, duration, params, audioDataSources);
        if (token !== this.waveformToken) return;
        if (buf) {
          peaks = extractWaveformFromAudioBuffer(buf, 180);
        }
      }

      if (!peaks) {
        const primaryTrack = this.audioAnalysis.getPrimaryTrack();
        if (primaryTrack) {
          peaks = extractWaveformFromTrack(primaryTrack, duration, 180);
        }
      }

      if (token !== this.waveformToken) return;
      this.setWaveformPeaks(peaks);
    };

    if (debounceMs <= 0) {
      void run();
    } else {
      this.waveformTimer = setTimeout(() => void run(), debounceMs);
    }
  }

  private emitTimeline(): void {
    const duration = this.accessor?.getDuration() ?? 5;
    const snap = { currentTime: clamp(this.currentTime, 0, duration), duration, lastRenderMs: this.lastRenderMs };
    for (const cb of this.timelineListeners) cb(snap);
  }

  private setPlayingInternal(next: boolean): void {
    if (this.playing === next) return;
    this.playing = next;
    for (const cb of this.playingListeners) cb(next);
  }

  getCurrentTime(): number {
    return this.currentTime;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  getRenderCount(): number {
    return this.renderCountForDiag;
  }

  markDirty(): void {
    this.dirty = true;
  }

  private startLoop(): void {
    if (this.rafId !== null) return;
    this.lastTs = performance.now();
    const tick = (ts: number) => {
      this.rafId = requestAnimationFrame(tick);
      if (!Number.isFinite(ts)) return;
      if (!this.lastTs) this.lastTs = ts;
      const dt = clamp((ts - this.lastTs) / 1000, 0, 0.05);
      this.lastTs = ts;

      if (this.isExporting || !this.canvas || !this.ctx || !this.accessor) return;

      const duration = this.accessor.getDuration();
      const rate = this.accessor.getPlaybackRate();
      const range = this.accessor.getPlaybackRange();
      const useRange = range.enabled && range.end > range.start + 0.05;
      const playStart = useRange ? clamp(range.start, 0, Math.max(0, duration - 0.05)) : 0;
      const playEnd = useRange ? clamp(range.end, playStart + 0.05, duration) : duration;
      let shouldRender = this.dirty;

      if (this.playing) {
        this.currentTime += dt * rate;
        if (this.currentTime >= playEnd) {
          if (this.accessor.getLoop()) {
            const span = Math.max(0.05, playEnd - playStart);
            this.currentTime = playStart + ((this.currentTime - playStart) % span);
            if (rate === 1) void this.playAudioFrom(this.currentTime);
            else this.audio.stop();
          } else {
            this.currentTime = playEnd;
            this.setPlayingInternal(false);
            this.audio.stop();
          }
        }
        shouldRender = true;
      }

      if (!shouldRender) return;

      this.dirty = false;
      this.renderCurrentFrameSync();
      this.video.syncPreviewPlayback(
        this.currentTime,
        this.playing,
        this.accessor.getBackdrop(),
        this.accessor.getAudioSettings()
      );
      this.emitTimeline();
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  getActiveRenderScale(): number {
    if (!this.accessor) return 1;
    if (this.isExporting) return this.accessor.getExportSettings().scale || 1;
    if (this.accessor.getObsMode()) return 1;
    const quality = this.accessor.getPreviewQuality();
    if (quality === 'full') return 1;
    if (quality === 'half') return 0.5;
    const dispW = this.wrapperEl?.clientWidth || 0;
    const { width } = this.accessor.getLogicalSize();
    if (!dispW || !width) return 1;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    return clamp((dispW * dpr) / width, 0.35, 1);
  }

  syncCanvasBackingSize(): void {
    if (!this.canvas || !this.accessor) return;
    const { width, height } = this.accessor.getLogicalSize();
    const scale = this.getActiveRenderScale();
    const bw = Math.max(2, Math.round((width * scale) / 2) * 2);
    const bh = Math.max(2, Math.round((height * scale) / 2) * 2);
    if (this.canvas.width !== bw || this.canvas.height !== bh) {
      this.canvas.width = bw;
      this.canvas.height = bh;
      this.markDirty();
    }
  }

  renderCurrentFrameSync(): void {
    if (!this.canvas || !this.ctx || !this.accessor) return;
    const { width, height } = this.accessor.getLogicalSize();
    const t0 = performance.now();
    this.host.renderFrameSync({
      canvas: this.canvas,
      ctx: this.ctx,
      logicalWidth: width,
      logicalHeight: height,
      t: this.currentTime,
      duration: this.accessor.getDuration(),
      params: this.accessor.getParams(),
      exportBgFill: this.exportBgFill,
      backdrop: this.accessor.getBackdrop(),
      isExport: this.isExporting
    });
    this.lastRenderMs = performance.now() - t0;
    this.renderCountForDiag++;
  }

  collectAudioDataSources(scene: SceneSpec | null, params: SceneParams): string[] {
    const out = new Set<string>();
    if (!scene) return [];
    for (const f of scene.schema || []) {
      if (f.type === 'audio') {
        const v = params[f.key];
        if (typeof v === 'string' && v.trim()) out.add(v);
      }
    }
    if (Array.isArray(scene.meta?.audioAssets)) {
      for (const a of scene.meta.audioAssets) {
        if (a) out.add(a);
      }
    }
    const dynamic = scene.collectMediaRefs?.(params);
    if (dynamic?.audio) {
      for (const a of dynamic.audio) {
        if (a) out.add(a);
      }
    }
    return Array.from(out);
  }

  collectVideoSources(
    scene: SceneSpec | null,
    params: SceneParams,
    backdrop: StageBackdropConfig | null,
    forExport: boolean
  ): string[] {
    const out = new Set<string>();
    if (scene) {
      for (const f of scene.schema || []) {
        if (f.type === 'video') {
          const v = params[f.key];
          if (typeof v === 'string' && v.trim()) out.add(v);
        }
      }
      for (const v of scene.meta?.videoAssets || []) {
        if (v) out.add(v);
      }
      const dynamic = scene.collectMediaRefs?.(params);
      for (const v of dynamic?.videos || []) {
        if (v) out.add(v);
      }
    }
    if (backdrop && backdrop.enabled && backdrop.kind === 'video' && backdrop.source && (!forExport || backdrop.includeInExport)) {
      out.add(backdrop.source);
    }
    return Array.from(out);
  }

  collectVideoAudioClips(
    scene: SceneSpec | null,
    params: SceneParams,
    backdrop: StageBackdropConfig | null,
    forExport: boolean
  ): VideoAudioClip[] {
    const clips: VideoAudioClip[] = [];
    if (
      backdrop &&
      backdrop.enabled &&
      backdrop.kind === 'video' &&
      backdrop.source &&
      !backdrop.muted &&
      (backdrop.volume ?? 1) > 0 &&
      (!forExport || backdrop.includeInExport)
    ) {
      clips.push({
        source: backdrop.source,
        offsetSec: backdrop.offsetSec,
        loop: backdrop.loop,
        volume: backdrop.volume
      });
    }
    if (scene && typeof scene.collectVideoAudioClips === 'function') {
      for (const c of scene.collectVideoAudioClips(params) || []) {
        if (c && c.source && (c.volume ?? 1) > 0) {
          clips.push(c);
        }
      }
    }
    return clips;
  }

  preloadPreviewMedia(scene: SceneSpec | null, params: SceneParams): void {
    if (!scene) return;
    for (const f of scene.schema || []) {
      const val = params[f.key];
      if (typeof val !== 'string' || !val.trim()) continue;
      if (f.type === 'video') void this.video.ensureVideo(val);
      else if (f.type === 'subtitle') void this.subtitles.ensureSubtitles(val);
      else if (f.type === 'audio') void this.audioAnalysis.ensureAnalyzed(val, f.key);
    }
    for (const s of scene.meta.subtitleAssets || []) {
      if (s) void this.subtitles.ensureSubtitles(s);
    }
    for (const a of scene.meta.audioAnalysisSources || []) {
      if (a) void this.audioAnalysis.ensureAnalyzed(a);
    }
    const dynamic = scene.collectMediaRefs?.(params);
    if (dynamic) {
      for (const s of dynamic.subtitles || []) {
        if (s) void this.subtitles.ensureSubtitles(s);
      }
      for (const a of dynamic.audio || []) {
        if (a) void this.audioAnalysis.ensureAnalyzed(a);
      }
    }
  }

  async playAudioFrom(offsetSec: number): Promise<void> {
    if (!this.accessor) return;
    if (this.accessor.getPlaybackRate() !== 1) {
      this.audio.stop();
      return;
    }
    const scene = this.host.getActiveScene();
    if (!scene) return;
    const { enabled, volume } = this.accessor.getAudioSettings();
    const params = this.accessor.getParams();
    await this.audio.playFrom({
      scene,
      duration: this.accessor.getDuration(),
      params,
      offsetSec,
      volume,
      enabled,
      audioDataSources: this.collectAudioDataSources(scene, params),
      getLiveTime: () => this.currentTime,
      isStillPlaying: () => this.playing
    });
  }

  onPlaybackRateChanged(rate: PlaybackRate): void {
    if (!this.playing) return;
    if (rate !== 1) {
      this.audio.stop();
    } else {
      void this.playAudioFrom(this.currentTime);
    }
  }

  replay(withAudio = true): void {
    audioAudition.stop();
    const duration = this.accessor?.getDuration() ?? 5;
    const range = this.accessor?.getPlaybackRange();
    const useRange = Boolean(range?.enabled && range.end > range.start + 0.05);
    const startSec = useRange && range ? clamp(range.start, 0, Math.max(0, duration - 0.05)) : 0;
    this.currentTime = startSec;
    this.lastTs = performance.now();
    this.setPlayingInternal(true);
    this.markDirty();
    this.emitTimeline();
    if (withAudio) void this.playAudioFrom(startSec);
  }

  pause(): void {
    this.setPlayingInternal(false);
    this.audio.stop();
    this.video.pauseAllPreview();
  }

  resume(): void {
    audioAudition.stop();
    const duration = this.accessor?.getDuration() ?? 5;
    const range = this.accessor?.getPlaybackRange();
    const useRange = Boolean(range?.enabled && range.end > range.start + 0.05);
    const playStart = useRange && range ? clamp(range.start, 0, Math.max(0, duration - 0.05)) : 0;
    const playEnd = useRange && range ? clamp(range.end, playStart + 0.05, duration) : duration;
    if (this.currentTime < playStart - 0.01 || this.currentTime >= playEnd - 0.01) {
      this.replay(true);
      return;
    }
    this.lastTs = performance.now();
    this.setPlayingInternal(true);
    void this.playAudioFrom(this.currentTime);
  }

  togglePlayPause(): void {
    if (this.playing) this.pause();
    else this.resume();
  }

  seekTo(t: number): void {
    const duration = this.accessor?.getDuration() ?? 5;
    this.currentTime = clamp(t, 0, duration);
    this.markDirty();
    this.emitTimeline();
  }

  stepFrames(deltaFrames: number, fps = 60): void {
    this.pause();
    const stepSec = deltaFrames / Math.max(1, fps);
    this.seekTo(this.currentTime + stepSec);
  }

  clampCurrentTimeToDuration(duration: number): void {
    if (this.currentTime > duration) {
      this.currentTime = duration;
    }
    this.markDirty();
    this.emitTimeline();
  }

  async mountScene(spec: SceneSpec | null, preserveTime = false): Promise<void> {
    const { width, height } = this.accessor?.getLogicalSize() ?? { width: 1920, height: 1080 };
    this.audio.stop();
    this.audio.invalidateCache();
    this.setWaveformPeaks(null);
    this.video.pauseAllPreview();
    await this.host.mountScene(spec, width, height);
    if (!preserveTime) {
      this.currentTime = 0;
    }
    if (spec && this.accessor) {
      this.preloadPreviewMedia(spec, this.accessor.getParams());
    }
    this.syncCanvasBackingSize();
    this.markDirty();
    this.emitTimeline();
    this.scheduleWaveformRefresh(90);
  }

  async mountComposition(
    getComposition: () => CompositionSpec | null,
    resolveClip: (scopeKey: string) => SceneSpec | null,
    preserveTime = false
  ): Promise<SceneSpec | null> {
    const initial = getComposition();
    if (!initial) {
      await this.mountScene(null, false);
      return null;
    }
    const spec = createCompositionScene(getComposition, {
      media: this.media,
      video: this.video,
      subtitles: this.subtitles,
      audioAnalysis: this.audioAnalysis,
      resolveClip,
      onAsyncReady: () => this.markDirty(),
      onError: err => {
        for (const fn of this.diagnosticListeners) fn(err);
      }
    });
    await this.mountScene(spec, preserveTime);
    return spec;
  }

  async loadSceneEntry(info: SceneEntryInfo, cacheBust?: number): Promise<SceneSpec | null> {
    const ts = cacheBust ?? Date.now();
    if (info.kind === 'module') {
      const mod = (await import(/* @vite-ignore */ `${info.entry}?t=${ts}`)) as {
        default?: SceneSpec;
        scene?: SceneSpec;
      };
      const spec = mod.default || mod.scene || null;
      if (!spec || !spec.meta?.id || typeof spec.render !== 'function') {
        console.warn('[SnoAkari] Invalid module scene export:', info.entry);
        return null;
      }
      return spec;
    }

    const bustedAssets = info.legacyAssets.map(a => `${a}?t=${ts}`);
    return await this.legacyLoader.loadLegacyScene(`${info.entry}?t=${ts}`, bustedAssets);
  }

  async preloadPersistedFonts(assets: AssetRecord[]): Promise<void> {
    for (const a of assets) {
      if (a.kind !== 'font' || !a.fontFamily) continue;
      if (this.loadedFonts.has(a.fontFamily)) continue;
      try {
        const res = await fetch(a.url);
        if (!res.ok) continue;
        const buf = await res.arrayBuffer();
        const face = new FontFace(a.fontFamily, buf);
        await face.load();
        document.fonts.add(face);
        this.loadedFonts.add(a.fontFamily);
      } catch (err) {
        console.warn('[SnoAkari] Failed to restore persisted font:', a.name, err);
      }
    }
  }

  async registerUploadedFont(asset: AssetRecord, fileBuffer: ArrayBuffer): Promise<void> {
    if (!asset.fontFamily) return;
    if (this.loadedFonts.has(asset.fontFamily)) return;
    const face = new FontFace(asset.fontFamily, fileBuffer);
    await face.load();
    document.fonts.add(face);
    this.loadedFonts.add(asset.fontFamily);
  }

  captureThumbnailDataUrl(maxWidth = 320): string | undefined {
    if (!this.canvas || this.canvas.width <= 0 || this.canvas.height <= 0) return undefined;
    try {
      const ratio = this.canvas.height / this.canvas.width;
      const w = Math.min(maxWidth, this.canvas.width);
      const h = Math.max(2, Math.round(w * ratio));
      const tmp = document.createElement('canvas');
      tmp.width = w;
      tmp.height = h;
      const tctx = tmp.getContext('2d');
      if (!tctx) return undefined;
      tctx.fillStyle = '#15161b';
      tctx.fillRect(0, 0, w, h);
      tctx.drawImage(this.canvas, 0, 0, w, h);
      const webp = tmp.toDataURL('image/webp', 0.82);
      return webp.startsWith('data:image/webp') ? webp : tmp.toDataURL('image/png');
    } catch {
      return undefined;
    }
  }

  cancelExport(): void {
    this.exportAbort?.abort();
  }

  async runExport(
    format: ExportFormat,
    onProgress: (p: ExportProgress) => void,
    overrides?: ExportRunOverrides
  ): Promise<ExportFinalizeResult | null> {
    const scene = this.host.getActiveScene();
    if (!scene || !this.canvas || !this.ctx || !this.accessor || this.isExporting) return null;

    const ac = new AbortController();
    this.exportAbort = ac;
    this.isExporting = true;
    const prevPlaying = this.playing;
    const prevTime = this.currentTime;
    audioAudition.stop();
    this.pause();

    const mode = overrides?.bgMode ?? this.accessor.getBgMode();
    const backdrop = overrides?.backdrop !== undefined ? overrides.backdrop : this.accessor.getBackdrop();
    const duration = overrides?.duration ?? this.accessor.getDuration();
    const params = { ...(overrides?.params ?? this.accessor.getParams()) };
    const defaultSize = this.accessor.getLogicalSize();
    const width = overrides?.logicalWidth ?? defaultSize.width;
    const height = overrides?.logicalHeight ?? defaultSize.height;
    const { enabled: includeAudio, volume } = this.accessor.getAudioSettings();
    const baseExp = this.accessor.getExportSettings();
    const exp: ExportSettingsSnapshot = {
      ...baseExp,
      fps: overrides?.fps ?? baseExp.fps,
      quality: overrides?.quality ?? baseExp.quality,
      scale: overrides?.scale ?? baseExp.scale,
      rangeEnabled: overrides?.rangeEnabled ?? baseExp.rangeEnabled,
      rangeStart: overrides?.rangeStart ?? baseExp.rangeStart,
      rangeEnd: overrides?.rangeEnd ?? baseExp.rangeEnd
    };
    const startTimeSec = exp.rangeEnabled ? exp.rangeStart : 0;
    const endTimeSec = exp.rangeEnabled ? exp.rangeEnd : duration;
    const fileNamePrefix = overrides?.fileNamePrefix;
    const audioDataSources = this.collectAudioDataSources(scene, params);
    const videoSources = this.collectVideoSources(scene, params, backdrop, true);
    const videoAudioClips = this.collectVideoAudioClips(scene, params, backdrop, true);

    // MP4 has no alpha channel; use solid black when checker backdrop is selected
    const effectiveBgFill = format === 'mp4' ? BG_EXPORT_FILLS[mode] ?? '#000000' : BG_EXPORT_FILLS[mode] ?? null;
    const modeSuffix = format === 'mp4' ? (mode === 'checker' ? 'black' : mode) : mode === 'checker' ? 'alpha' : mode;

    this.exportBgFill = effectiveBgFill;

    // Sync canvas backing size using effective export dimensions & scale
    const scale = exp.scale || 1;
    const bw = Math.max(2, Math.round((width * scale) / 2) * 2);
    const bh = Math.max(2, Math.round((height * scale) / 2) * 2);
    if (this.canvas.width !== bw || this.canvas.height !== bh) {
      this.canvas.width = bw;
      this.canvas.height = bh;
    }

    const canvas = this.canvas;
    const ctx = this.ctx;

    const warmup = async (startSec: number) => {
      await this.video.beginOfflineSession(videoSources);
      await this.host.warmupForExport({
        canvas,
        ctx,
        logicalWidth: width,
        logicalHeight: height,
        t: startSec,
        duration,
        params,
        exportBgFill: this.exportBgFill,
        backdrop,
        isExport: true
      });
    };

    const renderAtTime = async (t: number) => {
      this.currentTime = t;
      await this.host.renderFrameAsync({
        canvas,
        ctx,
        logicalWidth: width,
        logicalHeight: height,
        t,
        duration,
        params,
        exportBgFill: this.exportBgFill,
        backdrop,
        isExport: true
      });
      this.emitTimeline();
    };

    try {
      if (format === 'png-still') {
        const targetTime = clamp(overrides?.atTime ?? prevTime, 0, duration);
        return await exportStillPngToDisk({
          bridge: this.bridge,
          canvas,
          scene,
          timeSec: targetTime,
          modeSuffix,
          fileNamePrefix,
          warmup,
          renderAtTime,
          onProgress,
          signal: ac.signal
        });
      }

      if (format === 'mp4') {
        return await exportMp4ToDisk({
          bridge: this.bridge,
          canvas,
          scene,
          duration,
          startTimeSec,
          endTimeSec,
          fps: exp.fps,
          quality: exp.quality,
          params,
          modeSuffix,
          fileNamePrefix,
          preferredCodec: exp.mp4Codec,
          includeAudio,
          volume,
          audioDataSources,
          media: this.media,
          video: this.video,
          videoAudioClips,
          warmup,
          renderAtTime,
          onProgress,
          signal: ac.signal
        });
      }

      if (format === 'webm') {
        return await exportWebmToDisk({
          bridge: this.bridge,
          canvas,
          scene,
          duration,
          startTimeSec,
          endTimeSec,
          fps: exp.fps,
          quality: exp.quality,
          params,
          hasAlpha: mode === 'checker',
          modeSuffix,
          fileNamePrefix,
          preferredCodec: exp.webmCodec,
          includeAudio,
          volume,
          audioDataSources,
          media: this.media,
          video: this.video,
          videoAudioClips,
          warmup,
          renderAtTime,
          onProgress,
          signal: ac.signal
        });
      }

      if (format === 'prores-mov') {
        return await exportProResMovToDisk({
          bridge: this.bridge,
          canvas,
          scene,
          duration,
          startTimeSec,
          endTimeSec,
          fps: exp.fps,
          params,
          modeSuffix,
          fileNamePrefix,
          includeAudio,
          volume,
          audioDataSources,
          media: this.media,
          video: this.video,
          videoAudioClips,
          warmup,
          renderAtTime,
          onProgress,
          signal: ac.signal
        });
      }

      if (format === 'gif') {
        return await exportGifToDisk({
          bridge: this.bridge,
          canvas,
          scene,
          duration,
          startTimeSec,
          endTimeSec,
          fps: exp.fps,
          hasAlpha: mode === 'checker',
          modeSuffix,
          fileNamePrefix,
          warmup,
          renderAtTime,
          onProgress,
          signal: ac.signal
        });
      }

      if (format === 'png-sequence') {
        return await exportPngSequenceToDisk({
          bridge: this.bridge,
          canvas,
          scene,
          duration,
          startTimeSec,
          endTimeSec,
          fps: exp.fps,
          modeSuffix,
          fileNamePrefix,
          warmup,
          renderAtTime,
          onProgress,
          signal: ac.signal
        });
      }

      await this.video.beginOfflineSession(videoSources);
      return await exportWavToDisk({
        bridge: this.bridge,
        scene,
        duration,
        startTimeSec,
        endTimeSec,
        params,
        fileNamePrefix,
        volume,
        audioDataSources,
        media: this.media,
        video: this.video,
        videoAudioClips,
        onProgress,
        signal: ac.signal
      });
    } catch (err) {
      if (err instanceof ExportAbortedError) return null;
      throw err;
    } finally {
      await this.video.endOfflineSession();
      this.exportAbort = null;
      this.exportBgFill = null;
      this.isExporting = false;
      this.currentTime = prevTime;
      this.syncCanvasBackingSize();
      this.markDirty();
      this.emitTimeline();
      if (prevPlaying) {
        this.lastTs = performance.now();
      }
    }
  }

  /**
   * Non-destructive offscreen visual self-check snapshot renderer for AI agents.
   * Renders either a multi-frame Contact Sheet grid or a single full-resolution frame PNG
   * with per-frame timing, pixel coverage metrics, and captured runtime/WebGL diagnostics.
   */
  async renderAgentSnapshot(input: SnapshotRenderInput): Promise<SnapshotRenderOutput> {
    const { scopeKey, spec, isActiveScene, duration, params, logicalWidth, logicalHeight, bgMode, backdrop, req } =
      input;
    const mode: 'contact-sheet' | 'single' = req.mode === 'single' ? 'single' : 'contact-sheet';
    const capturedDiagnostics: SceneDiagnosticError[] = [];

    const useTempHost = !isActiveScene || this.isExporting;
    const host = useTempHost
      ? new SceneHost(this.media, this.video, this.subtitles, this.audioAnalysis)
      : this.host;
    const offErr = host.onError(err => capturedDiagnostics.push(err));

    const drawChecker = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, cell = 12) => {
      c.save();
      c.beginPath();
      c.rect(x, y, w, h);
      c.clip();
      c.fillStyle = '#181a22';
      c.fillRect(x, y, w, h);
      c.fillStyle = '#232632';
      for (let yy = y; yy < y + h; yy += cell) {
        for (let xx = x; xx < x + w; xx += cell) {
          if ((((xx - x) / cell) + ((yy - y) / cell)) % 2 === 0) {
            c.fillRect(xx, yy, cell, cell);
          }
        }
      }
      c.restore();
    };

    const measureNonEmptyPct = (frameCtx: CanvasRenderingContext2D, w: number, h: number): number => {
      try {
        const data = frameCtx.getImageData(0, 0, w, h).data;
        const step = Math.max(2, Math.floor(Math.sqrt((w * h) / 4096)));
        let sampled = 0;
        let nonEmpty = 0;
        for (let y = 0; y < h; y += step) {
          for (let x = 0; x < w; x += step) {
            sampled++;
            const idx = (y * w + x) * 4;
            if (data[idx + 3] > 8) nonEmpty++;
          }
        }
        return sampled > 0 ? Number(((nonEmpty / sampled) * 100).toFixed(1)) : 0;
      } catch {
        return -1;
      }
    };

    try {
      if (useTempHost) {
        await host.mountScene(spec, logicalWidth, logicalHeight);
      }

      const times: number[] = (() => {
        if (mode === 'single') {
          const tVal =
            req.singleTime === 'playhead' || req.singleTime === undefined
              ? clamp(this.currentTime, 0, duration)
              : clamp(Number(req.singleTime) || 0, 0, duration);
          return [Number(tVal.toFixed(3))];
        }
        if (Array.isArray(req.times) && req.times.length > 0) {
          return req.times
            .slice(0, 16)
            .map(v => Number(clamp(Number(v) || 0, 0, duration).toFixed(3)));
        }
        const count = clamp(Math.round(Number(req.frames) || 6), 1, 16);
        if (count === 1) return [Number((duration * 0.5).toFixed(3))];
        // Sample 5%..95% by default so frames never waste tiles on blank t=0 / t=duration fades
        const out: number[] = [];
        for (let i = 0; i < count; i++) {
          const pct = 0.05 + (0.9 * i) / (count - 1);
          out.push(Number((duration * pct).toFixed(3)));
        }
        return out;
      })();

      const tileW =
        mode === 'single'
          ? clamp(Math.round(Number(req.tileWidth) || Math.min(logicalWidth, 1600)), 320, 1920)
          : clamp(Math.round(Number(req.tileWidth) || 560), 240, 1080);
      const tileH = Math.max(2, Math.round((tileW * logicalHeight) / Math.max(1, logicalWidth)));

      const frameCanvas = document.createElement('canvas');
      frameCanvas.width = tileW;
      frameCanvas.height = tileH;
      const frameCtx = frameCanvas.getContext('2d', { alpha: true, willReadFrequently: true });
      if (!frameCtx) throw new Error('Failed to create offscreen 2D context for snapshot');

      // Warm up assets/fonts/shaders on first timestamp (keep transparent buffer to measure real alpha coverage)
      await host.warmupForExport({
        canvas: frameCanvas,
        ctx: frameCtx,
        logicalWidth,
        logicalHeight,
        t: times[0],
        duration,
        params,
        exportBgFill: null,
        backdrop,
        isExport: false
      });

      const cols =
        mode === 'single'
          ? 1
          : clamp(
              Math.round(Number(req.cols) || (times.length <= 2 ? times.length : times.length <= 4 ? 2 : 3)),
              1,
              4
            );
      const rows = Math.ceil(times.length / cols);
      const pad = mode === 'single' ? 0 : 14;
      const gap = mode === 'single' ? 0 : 12;
      const headerH = mode === 'single' ? 0 : 42;
      const outW = mode === 'single' ? tileW : pad * 2 + cols * tileW + (cols - 1) * gap;
      const outH = mode === 'single' ? tileH : headerH + pad + rows * tileH + (rows - 1) * gap + pad;

      const sheet = document.createElement('canvas');
      sheet.width = outW;
      sheet.height = outH;
      const sctx = sheet.getContext('2d');
      if (!sctx) throw new Error('Failed to create snapshot sheet canvas');

      if (mode === 'contact-sheet') {
        sctx.fillStyle = '#0b0c0f';
        sctx.fillRect(0, 0, outW, outH);

        // Header bar
        sctx.fillStyle = '#13151c';
        sctx.fillRect(0, 0, outW, headerH);
        sctx.fillStyle = '#252832';
        sctx.fillRect(0, headerH - 1, outW, 1);

        sctx.fillStyle = '#eceef4';
        sctx.font = '600 14px "Inter", "Segoe UI", sans-serif';
        sctx.textBaseline = 'middle';
        sctx.fillText(`SnoAkari Snapshot · ${scopeKey}`, pad, headerH / 2);

        const metaText = `${logicalWidth}×${logicalHeight} · ${duration.toFixed(2)}s · bg:${bgMode} · ${times.length} frames`;
        sctx.fillStyle = '#8b90a0';
        sctx.font = '500 12px "JetBrains Mono", Consolas, monospace';
        sctx.textAlign = 'right';
        sctx.fillText(metaText, outW - pad, headerH / 2);
        sctx.textAlign = 'left';
      }

      const bgFill = BG_EXPORT_FILLS[bgMode];
      const frames: AgentSnapshotFrameMetric[] = [];

      for (let i = 0; i < times.length; i++) {
        const t = times[i];
        const t0 = performance.now();
        await host.renderFrameAsync({
          canvas: frameCanvas,
          ctx: frameCtx,
          logicalWidth,
          logicalHeight,
          t,
          duration,
          params,
          exportBgFill: null,
          backdrop,
          isExport: false
        });
        const renderMs = Number((performance.now() - t0).toFixed(2));
        const nonEmptyPct = measureNonEmptyPct(frameCtx, tileW, tileH);
        const pct = duration > 0 ? Number(((t / duration) * 100).toFixed(1)) : 0;
        frames.push({ t, pct, renderMs, nonEmptyPct });

        const col = i % cols;
        const row = Math.floor(i / cols);
        const dx = mode === 'single' ? 0 : pad + col * (tileW + gap);
        const dy = mode === 'single' ? 0 : headerH + pad + row * (tileH + gap);

        if (bgFill) {
          sctx.fillStyle = bgFill;
          sctx.fillRect(dx, dy, tileW, tileH);
        } else {
          drawChecker(sctx, dx, dy, tileW, tileH, mode === 'single' ? 16 : 10);
        }
        sctx.drawImage(frameCanvas, dx, dy, tileW, tileH);

        if (mode === 'contact-sheet') {
          sctx.strokeStyle = '#2c3040';
          sctx.lineWidth = 1;
          sctx.strokeRect(dx + 0.5, dy + 0.5, tileW - 1, tileH - 1);

          // Time badge (top-left)
          const leftLabel = `${t.toFixed(2)}s (${Math.round(pct)}%)`;
          sctx.font = '600 11px "JetBrains Mono", Consolas, monospace';
          const lw = sctx.measureText(leftLabel).width + 12;
          sctx.fillStyle = 'rgba(11, 12, 15, 0.78)';
          sctx.fillRect(dx + 8, dy + 8, lw, 20);
          sctx.fillStyle = '#e2e8f0';
          sctx.textBaseline = 'middle';
          sctx.fillText(leftLabel, dx + 14, dy + 18);

          // Render telemetry badge (top-right)
          const rightLabel = `${renderMs.toFixed(1)}ms · ${nonEmptyPct >= 0 ? `${nonEmptyPct}% px` : ''}`;
          const rw = sctx.measureText(rightLabel).width + 12;
          sctx.fillStyle = nonEmptyPct === 0 ? 'rgba(185, 28, 28, 0.85)' : 'rgba(11, 12, 15, 0.78)';
          sctx.fillRect(dx + tileW - rw - 8, dy + 8, rw, 20);
          sctx.fillStyle = nonEmptyPct === 0 ? '#fecaca' : '#a5b4fc';
          sctx.fillText(rightLabel, dx + tileW - rw - 2, dy + 18);
        }
      }

      const pngBlob = await new Promise<Blob | null>(resolve => sheet.toBlob(resolve, 'image/png'));
      if (!pngBlob) throw new Error('Failed to encode snapshot PNG');

      const d = new Date();
      const pad2 = (n: number) => String(n).padStart(2, '0');
      const stamp = `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}_${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
      const imageFileName = `${spec.meta.id}_${mode === 'single' ? 'frame' : 'sheet'}_${stamp}.png`;

      return {
        pngBlob,
        imageFileName,
        data: {
          scopeKey,
          mode,
          width: outW,
          height: outH,
          logicalSize: { width: logicalWidth, height: logicalHeight },
          duration,
          bgMode,
          frames,
          diagnostics: capturedDiagnostics
        }
      };
    } finally {
      offErr();
      if (useTempHost) {
        host.dispose();
      }
    }
  }
}

export const studioEngine = new StudioEngineController();
