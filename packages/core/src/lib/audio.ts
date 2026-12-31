import type {
  ChordOptions,
  PlayAudioDataOptions,
  SfxLib,
  TickOptions,
  ToneOptions,
  WhooshOptions
} from '../types.js';
import { clamp, prng } from './math.js';

export type AssetUrlResolver = (srcOrKey: string) => string;

interface ImageEntry {
  img: HTMLImageElement;
  loaded: boolean;
  failed: boolean;
  promise: Promise<HTMLImageElement | null>;
}

/**
 * Manages both legacy DataURL/registerAsset keys and modern local-server `asset://<id>` URLs.
 * Supports deterministic async preloading before export frame 0.
 */
export class AssetMediaManager {
  private legacyRegistry = new Map<string, string>();
  private imageCache = new Map<string, ImageEntry>();
  private audioBytesCache = new Map<string, ArrayBuffer>();
  private decodedAudioCache = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();
  private onImageReadyCallbacks = new Set<() => void>();
  private urlResolver: AssetUrlResolver;

  constructor(urlResolver?: AssetUrlResolver) {
    this.urlResolver = urlResolver ?? (v => v);
  }

  setUrlResolver(resolver: AssetUrlResolver): void {
    this.urlResolver = resolver;
  }

  onImageLoaded(cb: () => void): () => void {
    this.onImageReadyCallbacks.add(cb);
    return () => this.onImageReadyCallbacks.delete(cb);
  }

  registerLegacyAsset(key: string, dataUrl: string): void {
    if (typeof key === 'string' && typeof dataUrl === 'string') {
      this.legacyRegistry.set(key, dataUrl);
    }
  }

  resolveSrc(srcOrKey: string): string {
    if (!srcOrKey || typeof srcOrKey !== 'string') return '';
    if (this.legacyRegistry.has(srcOrKey)) {
      return this.legacyRegistry.get(srcOrKey)!;
    }
    return this.urlResolver(srcOrKey);
  }

  private getOrCreateImageEntry(src: string): ImageEntry {
    let entry = this.imageCache.get(src);
    if (!entry) {
      const img = new Image();
      if (!src.startsWith('data:') && !src.startsWith('blob:')) {
        img.crossOrigin = 'anonymous';
      }
      let resolvePromise!: (val: HTMLImageElement | null) => void;
      const promise = new Promise<HTMLImageElement | null>(resolve => {
        resolvePromise = resolve;
      });
      entry = { img, loaded: false, failed: false, promise };
      const ref = entry;
      img.onload = () => {
        ref.loaded = true;
        resolvePromise(img.naturalWidth > 0 ? img : null);
        for (const cb of this.onImageReadyCallbacks) cb();
      };
      img.onerror = () => {
        ref.failed = true;
        resolvePromise(null);
      };
      img.src = src;
      this.imageCache.set(src, entry);
    }
    return entry;
  }

  getImage(srcOrKey: string): HTMLImageElement | null {
    const src = this.resolveSrc(srcOrKey);
    if (!src) return null;
    const entry = this.getOrCreateImageEntry(src);
    return entry.loaded && !entry.failed && entry.img.naturalWidth > 0 ? entry.img : null;
  }

  async ensureImage(srcOrKey: string): Promise<HTMLImageElement | null> {
    const src = this.resolveSrc(srcOrKey);
    if (!src) return null;
    const entry = this.getOrCreateImageEntry(src);
    if (entry.loaded && !entry.failed && entry.img.naturalWidth > 0) return entry.img;
    if (entry.failed) return null;
    const loaded = await entry.promise;
    if (loaded && typeof loaded.decode === 'function') {
      try {
        await loaded.decode();
      } catch {
        // decode may reject on SVGs; image is still drawable
      }
    }
    return loaded;
  }

  async loadAudioBytes(srcOrKey: string): Promise<ArrayBuffer | null> {
    const src = this.resolveSrc(srcOrKey);
    if (!src) return null;
    if (this.audioBytesCache.has(src)) {
      return this.audioBytesCache.get(src)!.slice(0);
    }
    if (src.startsWith('data:')) {
      const commaIdx = src.indexOf(',');
      if (commaIdx < 0) return null;
      const bin = atob(src.slice(commaIdx + 1));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      this.audioBytesCache.set(src, bytes.buffer);
      return bytes.buffer.slice(0);
    }
    try {
      const res = await fetch(src);
      if (!res.ok) return null;
      const ab = await res.arrayBuffer();
      this.audioBytesCache.set(src, ab);
      return ab.slice(0);
    } catch (err) {
      console.warn('[SnoAkari] Failed to fetch audio asset:', src, err);
      return null;
    }
  }

  async predecodeAudioForContext(audioCtx: BaseAudioContext, sources: string[]): Promise<void> {
    if (!audioCtx || !sources.length) return;
    let ctxMap = this.decodedAudioCache.get(audioCtx);
    if (!ctxMap) {
      ctxMap = new Map<string, AudioBuffer>();
      this.decodedAudioCache.set(audioCtx, ctxMap);
    }
    for (const raw of sources) {
      const src = this.resolveSrc(raw);
      if (!src || ctxMap.has(src)) continue;
      try {
        const ab = await this.loadAudioBytes(src);
        if (!ab) continue;
        const decoded = await audioCtx.decodeAudioData(ab);
        ctxMap.set(src, decoded);
      } catch (err) {
        console.warn('[SnoAkari] Failed to decode audio asset:', src, err);
      }
    }
  }

  getDecodedAudio(audioCtx: BaseAudioContext, srcOrKey: string): AudioBuffer | null {
    const src = this.resolveSrc(srcOrKey);
    if (!src) return null;
    const ctxMap = this.decodedAudioCache.get(audioCtx);
    return ctxMap?.get(src) ?? null;
  }

  createSfxLib(onSourceCreated?: (node: AudioScheduledSourceNode) => void): SfxLib {
    const track = <T extends AudioScheduledSourceNode>(node: T): T => {
      onSourceCreated?.(node);
      return node;
    };
    const createNoise = (ctx: BaseAudioContext, dur = 1.0, color: 'white' | 'pink' = 'pink'): AudioBuffer => {
      const sr = ctx.sampleRate;
      const len = Math.max(1, Math.floor(sr * dur));
      const buf = ctx.createBuffer(1, len, sr);
      const data = buf.getChannelData(0);
      const rand = prng(4242);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < len; i++) {
        const white = rand() * 2 - 1;
        if (color === 'pink') {
          b0 = 0.997 * b0 + white * 0.029;
          b1 = 0.985 * b1 + white * 0.032;
          b2 = 0.95 * b2 + white * 0.048;
          data[i] = clamp((b0 + b1 + b2 + white * 0.05) * 1.8, -1, 1);
        } else {
          data[i] = white;
        }
      }
      return buf;
    };

    const tone = (ctx: BaseAudioContext, dest: AudioNode, opts?: ToneOptions): OscillatorNode => {
      const {
        freq = 440,
        endFreq = freq,
        start = 0,
        dur = 0.3,
        type = 'sine',
        gain = 0.14,
        attack = 0.012,
        lpFreq = null
      } = opts || {};

      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, start);
      if (endFreq !== freq) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), start + dur);
      }

      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(gain, start + Math.min(attack, dur * 0.4));
      g.gain.exponentialRampToValueAtTime(0.0001, start + dur);

      if (lpFreq) {
        const filt = ctx.createBiquadFilter();
        filt.type = 'lowpass';
        filt.frequency.setValueAtTime(lpFreq, start);
        osc.connect(filt).connect(g).connect(dest);
      } else {
        osc.connect(g).connect(dest);
      }

      osc.start(start);
      osc.stop(start + dur + 0.03);
      return track(osc);
    };

    const whoosh = (ctx: BaseAudioContext, dest: AudioNode, opts?: WhooshOptions): AudioBufferSourceNode => {
      const {
        start = 0,
        dur = 0.45,
        fromFreq = 260,
        toFreq = 1400,
        gain = 0.14,
        q = 1.6,
        color = 'pink'
      } = opts || {};

      const src = ctx.createBufferSource();
      src.buffer = createNoise(ctx, dur + 0.05, color);
      const filt = ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.Q.setValueAtTime(q, start);
      filt.frequency.setValueAtTime(fromFreq, start);
      filt.frequency.exponentialRampToValueAtTime(Math.max(40, toFreq), start + dur * 0.85);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(gain, start + dur * 0.35);
      g.gain.exponentialRampToValueAtTime(0.0001, start + dur);

      src.connect(filt).connect(g).connect(dest);
      src.start(start);
      src.stop(start + dur + 0.04);
      return track(src);
    };

    const tick = (ctx: BaseAudioContext, dest: AudioNode, opts?: TickOptions): OscillatorNode => {
      const { start = 0, freq = 640, gain = 0.07, dur = 0.035 } = opts || {};
      return tone(ctx, dest, { freq, endFreq: freq * 0.78, start, dur, type: 'triangle', gain, attack: 0.004 });
    };

    const chord = (
      ctx: BaseAudioContext,
      dest: AudioNode,
      freqs: number[],
      start: number,
      dur: number,
      opts?: ChordOptions
    ): OscillatorNode[] => {
      const { gain = 0.1, stagger = 0.04, type = 'sine', lpFreq = 2200 } = opts || {};
      return (freqs || []).map((f, idx) =>
        tone(ctx, dest, { freq: f, start: start + idx * stagger, dur, type, gain, attack: 0.018, lpFreq })
      );
    };

    const playAudioData = (
      ctx: BaseAudioContext,
      dest: AudioNode,
      srcOrKey: string,
      opts?: PlayAudioDataOptions
    ): AudioBufferSourceNode | null => {
      const buffer = this.getDecodedAudio(ctx, srcOrKey);
      if (!buffer) return null;

      const { start = 0, offset = 0, dur = null, gain = 1.0 } = opts || {};
      const node = ctx.createBufferSource();
      node.buffer = buffer;
      const g = ctx.createGain();
      g.gain.setValueAtTime(gain, start);
      node.connect(g).connect(dest);
      if (typeof dur === 'number' && dur > 0) {
        node.start(start, offset, dur);
      } else {
        node.start(start, offset);
      }
      return track(node);
    };

    return { createNoise, tone, whoosh, tick, chord, playAudioData };
  }
}
