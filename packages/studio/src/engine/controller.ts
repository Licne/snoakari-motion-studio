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
  exportMp4ToDisk,
  exportPngSequenceToDisk,
  exportProResMovToDisk,
  exportWavToDisk,
  exportWebmToDisk,
  type AssetRecord,
  type ExportFinalizeResult,
  type ExportFormat,
  type ExportFps,
  type ExportProgress,
  type ExportQualityPreset,
  type ExportScale,
  type Mp4Codec,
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
  getParams: () => SceneParams;
  getLogicalSize: () => { width: number; height: number };
  getPreviewQuality: () => 'auto' | 'half' | 'full';
  getBgMode: () => 'checker' | 'dark' | 'light' | 'green' | 'blue';
  getBackdrop: () => StageBackdropConfig | null;
  getObsMode: () => boolean;
  getAudioSettings: () => { enabled: boolean; volume: number };
  getExportSettings: () => ExportSettingsSnapshot;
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

    // Re-render 1 frame whenever an async image, video frame, subtitle, or audio analysis finishes
    this.media.onImageLoaded(() => this.markDirty());
    this.video.onFrameReady(() => this.markDirty());
    this.subtitles.onSubtitleLoaded(() => this.markDirty());
    this.audioAnalysis.onAnalysisReady(() => this.markDirty());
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
      let shouldRender = this.dirty;

      if (this.playing) {
        this.currentTime += dt;
        if (this.currentTime >= duration) {
          if (this.accessor.getLoop()) {
            this.currentTime = duration > 0 ? this.currentTime % duration : 0;
            void this.playAudioFrom(0);
          } else {
            this.currentTime = duration;
            this.setPlayingInternal(false);
          }
        }
        shouldRender = true;
      }

      if (!shouldRender) return;

      this.dirty = false;
      this.renderCurrentFrameSync();
      this.video.syncPreviewPlayback(this.currentTime, this.playing, this.accessor.getBackdrop());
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

  collectVideoAudioClips(backdrop: StageBackdropConfig | null, forExport: boolean): VideoAudioClip[] {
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

  replay(withAudio = true): void {
    this.currentTime = 0;
    this.lastTs = performance.now();
    this.setPlayingInternal(true);
    this.markDirty();
    this.emitTimeline();
    if (withAudio) void this.playAudioFrom(0);
  }

  pause(): void {
    this.setPlayingInternal(false);
    this.audio.stop();
    this.video.pauseAllPreview();
  }

  resume(): void {
    const duration = this.accessor?.getDuration() ?? 5;
    if (this.currentTime >= duration - 0.01) {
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
    onProgress: (p: ExportProgress) => void
  ): Promise<ExportFinalizeResult | null> {
    const scene = this.host.getActiveScene();
    if (!scene || !this.canvas || !this.ctx || !this.accessor || this.isExporting) return null;

    const ac = new AbortController();
    this.exportAbort = ac;
    this.isExporting = true;
    const prevPlaying = this.playing;
    const prevTime = this.currentTime;
    this.pause();

    const mode = this.accessor.getBgMode();
    const backdrop = this.accessor.getBackdrop();
    const duration = this.accessor.getDuration();
    const params = { ...this.accessor.getParams() };
    const { width, height } = this.accessor.getLogicalSize();
    const { enabled: includeAudio, volume } = this.accessor.getAudioSettings();
    const exp = this.accessor.getExportSettings();
    const startTimeSec = exp.rangeEnabled ? exp.rangeStart : 0;
    const endTimeSec = exp.rangeEnabled ? exp.rangeEnd : duration;
    const audioDataSources = this.collectAudioDataSources(scene, params);
    const videoSources = this.collectVideoSources(scene, params, backdrop, true);
    const videoAudioClips = this.collectVideoAudioClips(backdrop, true);

    // MP4 has no alpha channel; use solid black when checker backdrop is selected
    const effectiveBgFill = format === 'mp4' ? BG_EXPORT_FILLS[mode] ?? '#000000' : BG_EXPORT_FILLS[mode] ?? null;
    const modeSuffix = format === 'mp4' ? (mode === 'checker' ? 'black' : mode) : mode === 'checker' ? 'alpha' : mode;

    this.exportBgFill = effectiveBgFill;
    this.syncCanvasBackingSize();

    const canvas = this.canvas;
    const ctx = this.ctx;

    const warmup = async (startSec: number) => {
      scene.setExportMode?.(true);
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
      scene.setExportMode?.(false);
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
}

export const studioEngine = new StudioEngineController();
