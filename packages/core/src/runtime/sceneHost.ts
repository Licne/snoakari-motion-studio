import type { SceneParams, SceneSpec, StudioLib } from '../types.js';
import { clamp, ease, hexToRgb01, invLerp, lerp, prng, remap } from '../lib/math.js';
import { fitFontSize, wrapText } from '../lib/typography.js';
import { WebGLResourceScope } from '../lib/webgl.js';
import type { AssetMediaManager } from '../lib/audio.js';

export interface RenderFrameOptions {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  logicalWidth: number;
  logicalHeight: number;
  t: number;
  duration: number;
  params: SceneParams;
  exportBgFill?: string | null;
}

/**
 * Manages the active scene lifecycle (init -> prepareFrame -> render -> dispose),
 * scene-isolated WebGL resource cleanup, and Dirty-Flag demand-driven playback.
 */
export class SceneHost {
  private activeScene: SceneSpec | null = null;
  private webglScope = new WebGLResourceScope();
  private media: AssetMediaManager;
  private initializedFor: SceneSpec | null = null;

  constructor(media: AssetMediaManager) {
    this.media = media;
  }

  getActiveScene(): SceneSpec | null {
    return this.activeScene;
  }

  async mountScene(scene: SceneSpec | null, logicalWidth: number, logicalHeight: number): Promise<void> {
    if (this.activeScene) {
      try {
        this.activeScene.dispose?.();
      } catch (err) {
        console.warn('[SnoAkari] Scene dispose error:', err);
      }
      this.webglScope.disposeAll();
    }

    this.activeScene = scene;
    this.initializedFor = null;

    if (scene) {
      if (typeof scene.init === 'function') {
        try {
          await scene.init({ width: logicalWidth, height: logicalHeight });
        } catch (err) {
          console.error('[SnoAkari] Scene init error:', err);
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
      hexToRgb01,
      createWebGLLayer: opts => this.webglScope.createWebGLLayer(opts),
      createShaderLayer: (fragmentSrc, opts) => this.webglScope.createShaderLayer(fragmentSrc, opts)
    };
  }

  /**
   * Ensures all schema image/font assets and scene-specific async hooks are ready before export frame 0.
   */
  async warmupForExport(opts: RenderFrameOptions): Promise<void> {
    const scene = this.activeScene;
    if (!scene) return;

    if (this.initializedFor !== scene && typeof scene.init === 'function') {
      await scene.init({ width: opts.logicalWidth, height: opts.logicalHeight });
      this.initializedFor = scene;
    }

    // Wait for document fonts & schema image assets to finish decoding
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      await document.fonts.ready;
    }

    const imagePromises: Promise<unknown>[] = [];
    for (const field of scene.schema || []) {
      if (field.type === 'image') {
        const val = opts.params[field.key];
        if (typeof val === 'string' && val.trim()) {
          imagePromises.push(this.media.ensureImage(val));
        }
      }
    }
    if (imagePromises.length) {
      await Promise.all(imagePromises);
    }

    // Prepare + compile shaders/buffers on the first exported frame
    await this.renderFrameAsync(opts);
  }

  async renderFrameAsync(opts: RenderFrameOptions): Promise<void> {
    const scene = this.activeScene;
    if (!scene) return;
    const lib = this.createLib(opts.logicalWidth, opts.logicalHeight);
    if (typeof scene.prepareFrame === 'function') {
      await scene.prepareFrame(opts.t, opts.duration, opts.params, lib);
    }
    this.drawSync(scene, opts, lib);
  }

  renderFrameSync(opts: RenderFrameOptions): void {
    const scene = this.activeScene;
    if (!scene) return;
    const lib = this.createLib(opts.logicalWidth, opts.logicalHeight);
    this.drawSync(scene, opts, lib);
  }

  private drawSync(scene: SceneSpec, opts: RenderFrameOptions, lib: StudioLib): void {
    const { canvas, ctx, logicalWidth, logicalHeight, t, duration, params, exportBgFill } = opts;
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
    try {
      scene.render(ctx, t, duration, params, lib);
    } catch (err) {
      console.error('[SnoAkari] render error:', err);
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
