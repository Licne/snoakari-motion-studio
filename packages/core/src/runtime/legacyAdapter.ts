import type { SceneSpec } from '../types.js';
import type { AssetMediaManager } from '../lib/audio.js';

declare global {
  interface Window {
    CanvasMotionStudio?: {
      register(spec: SceneSpec): void;
      registerAsset(key: string, dataUrl: string): void;
    };
  }
}

/**
 * Installs a 100% backward-compatible `window.CanvasMotionStudio` shim so legacy
 * single-file IIFE scenes (`scenes/<id>/scene.js` + `assets/*.js`) load unmodified.
 */
export class LegacySceneLoader {
  private pendingSpecs: SceneSpec[] = [];
  private media: AssetMediaManager;
  private installed = false;

  constructor(media: AssetMediaManager) {
    this.media = media;
  }

  installGlobalShim(): void {
    if (this.installed || typeof window === 'undefined') return;
    this.installed = true;
    window.CanvasMotionStudio = {
      register: (spec: SceneSpec) => {
        if (!spec || !spec.meta || !spec.meta.id || typeof spec.render !== 'function') {
          console.warn('[SnoAkari] Ignored invalid legacy scene spec:', spec);
          return;
        }
        this.pendingSpecs.push(spec);
      },
      registerAsset: (key: string, dataUrl: string) => {
        this.media.registerLegacyAsset(key, dataUrl);
      }
    };
  }

  private runScript(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = url;
      s.async = false;
      s.onload = () => {
        s.remove();
        resolve();
      };
      s.onerror = () => {
        s.remove();
        reject(new Error(`Failed to load legacy script: ${url}`));
      };
      document.head.appendChild(s);
    });
  }

  async loadLegacyScene(entryUrl: string, assetUrls: string[] = []): Promise<SceneSpec | null> {
    this.installGlobalShim();
    this.pendingSpecs = [];
    for (const a of assetUrls) {
      await this.runScript(a);
    }
    await this.runScript(entryUrl);
    return this.pendingSpecs.length ? this.pendingSpecs[this.pendingSpecs.length - 1] : null;
  }
}
