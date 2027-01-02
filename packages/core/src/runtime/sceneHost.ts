import type { SceneDiagnosticError, SceneParams, SceneSpec, StageBackdropConfig, StudioLib } from '../types.js';
import { clamp, ease, hexToRgb01, invLerp, lerp, prng, remap } from '../lib/math.js';
import { fitFontSize, wrapText } from '../lib/typography.js';
import { WebGLResourceScope } from '../lib/webgl.js';
import type { AssetMediaManager } from '../lib/audio.js';
import { VideoMediaManager } from '../lib/video.js';
import { SubtitleManager } from '../lib/subtitles.js';
import { AudioAnalysisManager } from '../lib/audioAnalysis.js';

export interface RenderFrameOptions {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  logicalWidth: number;
  logicalHeight: number;
  t: number;
  duration: number;
  params: SceneParams;
  exportBgFill?: string | null;
  backdrop?: StageBackdropConfig | null;
  isExport?: boolean;
}

function getSourceDimensions(src: CanvasImageSource): { w: number; h: number } {
  if (typeof HTMLVideoElement !== 'undefined' && src instanceof HTMLVideoElement) {
    return { w: src.videoWidth, h: src.videoHeight };
  }
  if (typeof HTMLImageElement !== 'undefined' && src instanceof HTMLImageElement) {
    return { w: src.naturalWidth || src.width, h: src.naturalHeight || src.height };
  }
  if (typeof VideoFrame !== 'undefined' && src instanceof VideoFrame) {
    return { w: src.displayWidth || src.codedWidth, h: src.displayHeight || src.codedHeight };
  }
  if ('width' in src && 'height' in src) {
    const w = typeof src.width === 'number' ? src.width : Number(src.width) || 0;
    const h = typeof src.height === 'number' ? src.height : Number(src.height) || 0;
    return { w, h };
  }
  return { w: 0, h: 0 };
}

function drawFittedBackdrop(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  targetW: number,
  targetH: number,
  fit: StageBackdropConfig['fit'],
  opacity: number
): void {
  const { w: sw, h: sh } = getSourceDimensions(source);
  if (sw <= 0 || sh <= 0) return;

  ctx.save();
  ctx.globalAlpha = clamp(opacity, 0, 1);

  if (fit === 'fill') {
    ctx.drawImage(source, 0, 0, targetW, targetH);
  } else {
    const scale = fit === 'cover' ? Math.max(targetW / sw, targetH / sh) : Math.min(targetW / sw, targetH / sh);
    const dw = sw * scale;
    const dh = sh * scale;
    const dx = (targetW - dw) * 0.5;
    const dy = (targetH - dh) * 0.5;
    ctx.drawImage(source, dx, dy, dw, dh);
  }

  ctx.restore();
}

/**
 * Manages the active scene lifecycle (init -> prepareFrame -> render -> dispose),
 * scene-isolated WebGL resource cleanup, reference backdrop compositing,
 * and Dirty-Flag demand-driven playback.
 */
export class SceneHost {
  private activeScene: SceneSpec | null = null;
  private webglScope = new WebGLResourceScope();
  private media: AssetMediaManager;
  private video: VideoMediaManager;
  private subtitles: SubtitleManager;
  private audioAnalysis: AudioAnalysisManager;
  private initializedFor: SceneSpec | null = null;
  private errorListeners = new Set<(err: SceneDiagnosticError) => void>();
  private lastErrorKey = '';

  constructor(
    media: AssetMediaManager,
    video?: VideoMediaManager,
    subtitles?: SubtitleManager,
    audioAnalysis?: AudioAnalysisManager
  ) {
    this.media = media;
    this.video = video ?? new VideoMediaManager(ref => media.resolveSrc(ref));
    this.subtitles = subtitles ?? new SubtitleManager(ref => media.resolveSrc(ref));
    this.audioAnalysis = audioAnalysis ?? new AudioAnalysisManager(media);
  }

  onError(cb: (err: SceneDiagnosticError) => void): () => void {
    this.errorListeners.add(cb);
    return () => this.errorListeners.delete(cb);
  }

  private emitError(phase: SceneDiagnosticError['phase'], err: unknown, t?: number): void {
    const message = err instanceof Error ? err.message : String(err);
    const stack = err instanceof Error ? err.stack : undefined;
    const key = `${phase}:${message}`;
    if (key === this.lastErrorKey) return;
    this.lastErrorKey = key;
    const payload: SceneDiagnosticError = {
      phase,
      message,
      stack,
      t,
      timestamp: Date.now()
    };
    for (const cb of this.errorListeners) cb(payload);
  }

  getActiveScene(): SceneSpec | null {
    return this.activeScene;
  }

  async mountScene(scene: SceneSpec | null, logicalWidth: number, logicalHeight: number): Promise<void> {
    this.lastErrorKey = '';
    if (this.activeScene) {
      try {
        this.activeScene.dispose?.();
      } catch (err) {
        console.warn('[SnoAkari] Scene dispose error:', err);
        this.emitError('dispose', err);
      }
      this.webglScope.disposeAll();
    }

    this.audioAnalysis.clearSceneBindings();
    this.activeScene = scene;
    this.initializedFor = null;

    if (scene) {
      if (typeof scene.init === 'function') {
        try {
          await scene.init({ width: logicalWidth, height: logicalHeight });
        } catch (err) {
          console.error('[SnoAkari] Scene init error:', err);
          this.emitError('init', err);
        }
      }
      this.initializedFor = scene;
    }
  }

  createLib(logicalWidth: number, logicalHeight: number): StudioLib {
    return {
      width: logicalWidth,
      height: logicalHeight,
      aspect: logicalWidth / logicalHeight,
      isPortrait: logicalHeight > logicalWidth,
      scaleRef: Math.min(logicalWidth, logicalHeight) / 1080,
      clamp,
      lerp,
      invLerp,
      remap,
      ease,
      prng,
      fitFontSize,
      wrapText,
      getImage: (srcOrKey: string) => this.media.getImage(srcOrKey),
      ensureImage: (srcOrKey: string) => this.media.ensureImage(srcOrKey),
      getVideoFrame: (srcOrKey: string, t = 0, opts) => this.video.getVideoFrame(srcOrKey, t, opts),
      prepareVideoFrame: (srcOrKey: string, t: number, opts) => this.video.prepareVideoFrame(srcOrKey, t, opts),
      ensureVideo: (srcOrKey: string) => this.video.ensureVideo(srcOrKey),
      getVideoMeta: (srcOrKey: string) => this.video.getVideoMeta(srcOrKey),
      audio: this.audioAnalysis.createAudioAnalysisLib(),
      subtitles: this.subtitles.createSubtitleLib(),
      hexToRgb01,
      createWebGLLayer: opts => this.webglScope.createWebGLLayer(opts),
      createShaderLayer: (fragmentSrc, opts) => this.webglScope.createShaderLayer(fragmentSrc, opts)
    };
  }

  /**
   * Ensures all schema image/video/subtitle/font assets, deterministic audio analysis,
   * and scene-specific async hooks are ready before export frame 0.
   */
  async warmupForExport(opts: RenderFrameOptions): Promise<void> {
    const scene = this.activeScene;
    if (!scene) return;

    if (this.initializedFor !== scene && typeof scene.init === 'function') {
      await scene.init({ width: opts.logicalWidth, height: opts.logicalHeight });
      this.initializedFor = scene;
    }

    if (typeof document !== 'undefined' && document.fonts?.ready) {
      await document.fonts.ready;
    }

    const warmupTasks: Promise<unknown>[] = [];
    const seenAudioAnalysis = new Set<string>();

    for (const field of scene.schema || []) {
      const val = opts.params[field.key];
      if (typeof val !== 'string' || !val.trim()) continue;
      if (field.type === 'image') {
        warmupTasks.push(this.media.ensureImage(val));
      } else if (field.type === 'video') {
        warmupTasks.push(this.video.ensureVideo(val));
      } else if (field.type === 'subtitle') {
        warmupTasks.push(this.subtitles.ensureSubtitles(val));
      } else if (field.type === 'audio' && !seenAudioAnalysis.has(val)) {
        seenAudioAnalysis.add(val);
        warmupTasks.push(this.audioAnalysis.ensureAnalyzed(val, field.key));
      }
    }

    for (const v of scene.meta.videoAssets || []) {
      if (v) warmupTasks.push(this.video.ensureVideo(v));
    }
    for (const s of scene.meta.subtitleAssets || []) {
      if (s) warmupTasks.push(this.subtitles.ensureSubtitles(s));
    }
    for (const a of scene.meta.audioAnalysisSources || []) {
      if (a && !seenAudioAnalysis.has(a)) {
        seenAudioAnalysis.add(a);
        warmupTasks.push(this.audioAnalysis.ensureAnalyzed(a));
      }
    }

    const dynamicRefs = scene.collectMediaRefs?.(opts.params);
    if (dynamicRefs) {
      for (const img of dynamicRefs.images || []) {
        if (img) warmupTasks.push(this.media.ensureImage(img));
      }
      for (const v of dynamicRefs.videos || []) {
        if (v) warmupTasks.push(this.video.ensureVideo(v));
      }
      for (const s of dynamicRefs.subtitles || []) {
        if (s) warmupTasks.push(this.subtitles.ensureSubtitles(s));
      }
      for (const a of dynamicRefs.audio || []) {
        if (a && !seenAudioAnalysis.has(a)) {
          seenAudioAnalysis.add(a);
          warmupTasks.push(this.audioAnalysis.ensureAnalyzed(a));
        }
      }
    }

    if (opts.backdrop && opts.backdrop.enabled && opts.backdrop.source && opts.backdrop.includeInExport) {
      if (opts.backdrop.kind === 'image') {
        warmupTasks.push(this.media.ensureImage(opts.backdrop.source));
      } else {
        warmupTasks.push(this.video.ensureVideo(opts.backdrop.source));
      }
    }

    if (warmupTasks.length) {
      await Promise.all(warmupTasks);
    }

    // Prepare + compile shaders/buffers on the first exported frame
    await this.renderFrameAsync(opts);
  }

  async renderFrameAsync(opts: RenderFrameOptions): Promise<void> {
    const scene = this.activeScene;
    if (!scene) return;

    this.video.clearPreparedFrames();

    // Auto-prepare offline video frames for backdrop & schema video fields
    if (this.video.getMode() === 'offline') {
      const prepTasks: Promise<unknown>[] = [];
      if (
        opts.backdrop &&
        opts.backdrop.enabled &&
        opts.backdrop.source &&
        opts.backdrop.kind === 'video' &&
        (!opts.isExport || opts.backdrop.includeInExport)
      ) {
        prepTasks.push(
          this.video.prepareVideoFrame(opts.backdrop.source, opts.t, {
            offsetSec: opts.backdrop.offsetSec,
            loop: opts.backdrop.loop
          })
        );
      }

      for (const field of scene.schema || []) {
        if (field.type === 'video') {
          const val = opts.params[field.key];
          if (typeof val === 'string' && val.trim()) {
            prepTasks.push(this.video.prepareVideoFrame(val, opts.t));
          }
        }
      }
      for (const v of scene.meta.videoAssets || []) {
        if (v) prepTasks.push(this.video.prepareVideoFrame(v, opts.t));
      }
      if (prepTasks.length) {
        await Promise.all(prepTasks);
      }
    }

    const lib = this.createLib(opts.logicalWidth, opts.logicalHeight);
    if (typeof scene.prepareFrame === 'function') {
      await scene.prepareFrame(opts.t, opts.duration, opts.params, lib);
    }
    this.drawSync(scene, opts, lib);
  }

  renderFrameSync(opts: RenderFrameOptions): void {
    const scene = this.activeScene;
    if (!scene) return;
    if (this.video.getMode() === 'preview') {
      this.video.beginPreviewFrame();
    }
    const lib = this.createLib(opts.logicalWidth, opts.logicalHeight);
    this.drawSync(scene, opts, lib);
  }

  private drawSync(scene: SceneSpec, opts: RenderFrameOptions, lib: StudioLib): void {
    const { canvas, ctx, logicalWidth, logicalHeight, t, duration, params, exportBgFill, backdrop, isExport } = opts;
    const bw = canvas.width || logicalWidth;
    const bh = canvas.height || logicalHeight;
    const sx = bw / logicalWidth;
    const sy = bh / logicalHeight;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, bw, bh);
    if (exportBgFill) {
      ctx.fillStyle = exportBgFill;
      ctx.fillRect(0, 0, bw, bh);
    }

    ctx.save();
    ctx.setTransform(sx, 0, 0, sy, 0, 0);

    // Stage Reference Backdrop (preview alignment by default; composited in export only when includeInExport is true)
    if (backdrop && backdrop.enabled && backdrop.source && (!isExport || backdrop.includeInExport)) {
      const frame =
        backdrop.kind === 'image'
          ? this.media.getImage(backdrop.source)
          : this.video.getVideoFrame(backdrop.source, t, {
              offsetSec: backdrop.offsetSec,
              loop: backdrop.loop
            });
      if (frame) {
        drawFittedBackdrop(ctx, frame, logicalWidth, logicalHeight, backdrop.fit || 'contain', backdrop.opacity ?? 1);
      }
    }

    try {
      scene.render(ctx, t, duration, params, lib);
    } catch (err) {
      console.error('[SnoAkari] render error:', err);
      this.emitError('render', err, t);
    }
    ctx.restore();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  dispose(): void {
    if (this.activeScene) {
      try {
        this.activeScene.dispose?.();
      } catch {
        // ignore
      }
      this.activeScene = null;
    }
    this.webglScope.disposeAll();
  }
}
