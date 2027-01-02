import type { SceneParams, SceneSpec } from '../types.js';
import type { AssetMediaManager } from '../lib/audio.js';
import { clamp } from '../lib/math.js';
import { renderAudioOffline } from '../exporter/pipeline.js';

/**
 * Manages live playback audio with pre-rendered AudioBuffer caching for instant seeking,
 * smooth 5ms gain ramps (zero click/pop), and automatic long-duration safety fallback.
 */
export class LiveAudioPlayer {
  private liveCtx: AudioContext | null = null;
  private activeMasterGain: GainNode | null = null;
  private activeSource: AudioBufferSourceNode | null = null;
  private activeLiveNodes: AudioScheduledSourceNode[] = [];
  private playToken = 0;
  private bufferCache: {
    key: string;
    buffer: AudioBuffer | null;
    promise: Promise<AudioBuffer | null> | null;
  } = { key: '', buffer: null, promise: null };

  private media: AssetMediaManager;

  constructor(media: AssetMediaManager) {
    this.media = media;
  }

  invalidateCache(): void {
    this.bufferCache = { key: '', buffer: null, promise: null };
  }

  getCachedBuffer(scene: SceneSpec, duration: number, params: SceneParams): AudioBuffer | null {
    if (duration > 120) return null;
    const key = this.computeKey(scene, duration, params);
    return this.bufferCache.key === key ? this.bufferCache.buffer : null;
  }

  async preRenderBuffer(
    scene: SceneSpec,
    duration: number,
    params: SceneParams,
    audioDataSources: string[]
  ): Promise<AudioBuffer | null> {
    if (typeof scene.scheduleAudio !== 'function' && typeof scene.scheduleAudioWindow !== 'function') {
      return null;
    }
    return this.ensurePreRendered(scene, duration, params, audioDataSources);
  }

  stop(): void {
    this.playToken++;
    if (this.activeMasterGain && this.liveCtx) {
      try {
        const now = this.liveCtx.currentTime;
        this.activeMasterGain.gain.cancelScheduledValues(now);
        this.activeMasterGain.gain.setTargetAtTime(0, now, 0.005);
      } catch {
        // ignore
      }
    }
    const oldSrc = this.activeSource;
    const oldNodes = this.activeLiveNodes;
    const oldGain = this.activeMasterGain;
    this.activeSource = null;
    this.activeLiveNodes = [];
    this.activeMasterGain = null;

    const stopAt = this.liveCtx ? this.liveCtx.currentTime + 0.015 : 0;
    for (const node of oldNodes) {
      try {
        node.stop(stopAt);
      } catch {
        try {
          node.stop();
        } catch {
          // ignore
        }
      }
    }

    if (oldSrc) {
      try {
        oldSrc.onended = null;
        oldSrc.stop(stopAt);
      } catch {
        try {
          oldSrc.stop();
        } catch {
          // ignore
        }
      }
      setTimeout(() => {
        try {
          oldSrc.disconnect();
          for (const n of oldNodes) n.disconnect();
          oldGain?.disconnect();
        } catch {
          // ignore
        }
      }, 30);
    } else if (oldGain) {
      setTimeout(() => {
        try {
          for (const n of oldNodes) n.disconnect();
          oldGain.disconnect();
        } catch {
          // ignore
        }
      }, 30);
    }
  }

  setVolume(volume: number): void {
    if (this.activeMasterGain && this.liveCtx) {
      try {
        this.activeMasterGain.gain.setTargetAtTime(clamp(volume, 0, 1), this.liveCtx.currentTime, 0.012);
      } catch {
        // ignore
      }
    }
  }

  private computeKey(scene: SceneSpec, duration: number, params: SceneParams): string {
    const compact: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(params || {})) {
      if (typeof v === 'string' && v.length > 160) {
        compact[k] = `${v.slice(0, 64)}#${v.length}#${v.slice(-32)}`;
      } else {
        compact[k] = v;
      }
    }
    return `${scene.meta.id}|${duration.toFixed(2)}|${JSON.stringify(compact)}`;
  }

  private async ensurePreRendered(
    scene: SceneSpec,
    duration: number,
    params: SceneParams,
    audioDataSources: string[]
  ): Promise<AudioBuffer | null> {
    // Avoid pre-allocating huge RAM buffers for ultra-long (>120s) live previews; use live scheduling instead
    if (duration > 120) return null;

    const key = this.computeKey(scene, duration, params);
    if (this.bufferCache.key === key) {
      if (this.bufferCache.buffer) return this.bufferCache.buffer;
      if (this.bufferCache.promise) return this.bufferCache.promise;
    }

    const promise = renderAudioOffline({
      scene,
      duration,
      params: { ...params },
      volume: 1.0,
      audioDataSources,
      media: this.media
    })
      .then(buf => {
        if (this.bufferCache.key === key) {
          this.bufferCache.buffer = buf;
          this.bufferCache.promise = null;
        }
        return buf;
      })
      .catch(err => {
        console.warn('[SnoAkari] Live audio pre-render fallback:', err);
        if (this.bufferCache.key === key) this.bufferCache.promise = null;
        return null;
      });

    this.bufferCache = { key, buffer: null, promise };
    return promise;
  }

  async playFrom(opts: {
    scene: SceneSpec;
    duration: number;
    params: SceneParams;
    offsetSec: number;
    volume: number;
    enabled: boolean;
    audioDataSources: string[];
    getLiveTime: () => number;
    isStillPlaying: () => boolean;
  }): Promise<void> {
    this.stop();
    const { scene, duration, params, offsetSec, volume, enabled, audioDataSources, getLiveTime, isStillPlaying } = opts;
    if (!enabled || volume <= 0 || (typeof scene.scheduleAudio !== 'function' && typeof scene.scheduleAudioWindow !== 'function')) {
      return;
    }

    const clampedOffset = clamp(Number.isFinite(offsetSec) ? offsetSec : 0, 0, Math.max(0, duration));
    if (clampedOffset >= duration - 0.02) return;

    const token = this.playToken;
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!this.liveCtx) this.liveCtx = new AC();
    if (this.liveCtx.state === 'suspended') {
      try {
        await this.liveCtx.resume();
      } catch {
        // autoplay blocked until user gesture
      }
    }
    if (token !== this.playToken || !isStillPlaying()) return;

    const rendered = await this.ensurePreRendered(scene, duration, params, audioDataSources);
    if (token !== this.playToken || !isStillPlaying()) return;

    const now = this.liveCtx.currentTime;
    const master = this.liveCtx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(clamp(volume, 0, 1), now + 0.005);
    master.connect(this.liveCtx.destination);
    this.activeMasterGain = master;

    if (rendered && rendered.duration > 0) {
      const liveOffset = clamp(getLiveTime(), 0, Math.max(0, rendered.duration - 0.01));
      if (liveOffset >= rendered.duration - 0.015) return;
      const src = this.liveCtx.createBufferSource();
      src.buffer = rendered;
      src.connect(master);
      src.onended = () => {
        if (this.activeSource === src) this.activeSource = null;
      };
      this.activeSource = src;
      src.start(now, liveOffset);
      return;
    }

    // Fallback live schedule (e.g. ultra-long >120s scenes & compositions)
    if (typeof scene.prepareAudio === 'function') {
      await scene.prepareAudio();
    }
    if (audioDataSources.length) {
      await this.media.predecodeAudioForContext(this.liveCtx, audioDataSources);
    }
    if (token !== this.playToken || !isStillPlaying()) return;

    const liveSfx = this.media.createSfxLib(node => {
      if (token === this.playToken) {
        this.activeLiveNodes.push(node);
      }
    });

    if (typeof scene.scheduleAudioWindow === 'function') {
      const liveOffset = clamp(getLiveTime(), 0, Math.max(0, duration - 0.01));
      try {
        scene.scheduleAudioWindow(
          this.liveCtx,
          master,
          liveOffset,
          duration,
          duration,
          { ...params },
          liveSfx,
          this.liveCtx.currentTime
        );
      } catch (err) {
        console.error('[SnoAkari] scheduleAudioWindow error:', err);
      }
      return;
    }

    if (clampedOffset > 0.05) return;
    try {
      scene.scheduleAudio?.(this.liveCtx, master, this.liveCtx.currentTime, duration, { ...params }, liveSfx);
    } catch (err) {
      console.error('[SnoAkari] scheduleAudio error:', err);
    }
  }
}
