import type { AudioAnalysisLib, AudioFrameSample } from '../types.js';
import type { AssetMediaManager } from './audio.js';
import { clamp, lerp } from './math.js';

const FFT_SIZE = 512;
const HALF_FFT = FFT_SIZE >> 1;
const BAND_COUNT = 32;
const DEFAULT_HOP_FPS = 60;

// Precomputed radix-2 Cooley-Tukey FFT tables (0 runtime allocations per frame)
const HANN_WINDOW = new Float32Array(FFT_SIZE);
const BIT_REV = new Uint16Array(FFT_SIZE);
const COS_TABLE = new Float32Array(HALF_FFT);
const SIN_TABLE = new Float32Array(HALF_FFT);

(() => {
  const bits = Math.log2(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) {
    HANN_WINDOW[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
    let rev = 0;
    let x = i;
    for (let b = 0; b < bits; b++) {
      rev = (rev << 1) | (x & 1);
      x >>= 1;
    }
    BIT_REV[i] = rev;
  }
  for (let i = 0; i < HALF_FFT; i++) {
    const angle = (-2 * Math.PI * i) / FFT_SIZE;
    COS_TABLE[i] = Math.cos(angle);
    SIN_TABLE[i] = Math.sin(angle);
  }
})();

function fftInPlace(re: Float32Array, im: Float32Array): void {
  for (let i = 0; i < FFT_SIZE; i++) {
    const j = BIT_REV[i];
    if (j > i) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  for (let size = 2; size <= FFT_SIZE; size <<= 1) {
    const half = size >> 1;
    const step = FFT_SIZE / size;
    for (let i = 0; i < FFT_SIZE; i += size) {
      let tableIdx = 0;
      for (let j = i; j < i + half; j++) {
        const k = j + half;
        const wr = COS_TABLE[tableIdx];
        const wi = SIN_TABLE[tableIdx];
        const tr = wr * re[k] - wi * im[k];
        const ti = wr * im[k] + wi * re[k];
        re[k] = re[j] - tr;
        im[k] = im[j] - ti;
        re[j] += tr;
        im[j] += ti;
        tableIdx += step;
      }
    }
  }
}

export interface AudioAnalysisTrack {
  sampleRate: number;
  hopFps: number;
  duration: number;
  frameCount: number;
  bandCount: number;
  rms: Float32Array;
  peak: Float32Array;
  bass: Float32Array;
  mid: Float32Array;
  treble: Float32Array;
  flux: Float32Array;
  /** Compact packed spectrum: `frameCount * bandCount`, values 0..255 */
  bands: Uint8Array;
}

const ZERO_BANDS = Object.freeze(new Array<number>(BAND_COUNT).fill(0));
const ZERO_SAMPLE: AudioFrameSample = {
  rms: 0,
  peak: 0,
  bass: 0,
  mid: 0,
  treble: 0,
  flux: 0,
  bands: [...ZERO_BANDS]
};

function computeBandRanges(sampleRate: number): Array<[number, number]> {
  const nyquist = sampleRate * 0.5;
  const minHz = 24;
  const maxHz = Math.min(16000, nyquist * 0.95);
  const hzPerBin = sampleRate / FFT_SIZE;
  const ranges: Array<[number, number]> = [];

  for (let b = 0; b < BAND_COUNT; b++) {
    const f0 = minHz * Math.pow(maxHz / minHz, b / BAND_COUNT);
    const f1 = minHz * Math.pow(maxHz / minHz, (b + 1) / BAND_COUNT);
    const i0 = clamp(Math.floor(f0 / hzPerBin), 1, HALF_FFT - 1);
    const i1 = clamp(Math.max(i0 + 1, Math.ceil(f1 / hzPerBin)), i0 + 1, HALF_FFT);
    ranges.push([i0, i1]);
  }
  return ranges;
}

/**
 * Deterministic offline PCM -> 60Hz Envelope + 32-band Log FFT + Spectral Flux analyzer.
 * Works identically in Node tests (passing plain mono Float32Array + sampleRate) and Browser AudioBuffers.
 */
export function analyzePcmMono(mono: Float32Array, sampleRate: number, hopFps = DEFAULT_HOP_FPS): AudioAnalysisTrack {
  const duration = sampleRate > 0 ? mono.length / sampleRate : 0;
  const frameCount = Math.max(1, Math.ceil(duration * hopFps));

  const rms = new Float32Array(frameCount);
  const peak = new Float32Array(frameCount);
  const bass = new Float32Array(frameCount);
  const mid = new Float32Array(frameCount);
  const treble = new Float32Array(frameCount);
  const flux = new Float32Array(frameCount);
  const bands = new Uint8Array(frameCount * BAND_COUNT);

  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  const mags = new Float32Array(HALF_FFT);
  const prevMags = new Float32Array(HALF_FFT);
  const bandRanges = computeBandRanges(sampleRate);

  const hzPerBin = sampleRate / FFT_SIZE;
  const bassStart = clamp(Math.floor(20 / hzPerBin), 1, HALF_FFT - 1);
  const bassEnd = clamp(Math.ceil(250 / hzPerBin), bassStart + 1, HALF_FFT);
  const midEnd = clamp(Math.ceil(2000 / hzPerBin), bassEnd + 1, HALF_FFT);
  const trebleEnd = clamp(Math.ceil(12000 / hzPerBin), midEnd + 1, HALF_FFT);

  let maxRms = 0.0001;
  let maxBass = 0.0001;
  let maxMid = 0.0001;
  let maxTreble = 0.0001;
  let maxFlux = 0.0001;

  for (let f = 0; f < frameCount; f++) {
    const center = Math.floor((f / hopFps) * sampleRate);
    const start = center - (FFT_SIZE >> 1);

    let sumSq = 0;
    let pk = 0;
    for (let i = 0; i < FFT_SIZE; i++) {
      const idx = start + i;
      const sample = idx >= 0 && idx < mono.length ? mono[idx] : 0;
      const abs = Math.abs(sample);
      if (abs > pk) pk = abs;
      sumSq += sample * sample;
      re[i] = sample * HANN_WINDOW[i];
      im[i] = 0;
    }

    const curRms = Math.sqrt(sumSq / FFT_SIZE);
    rms[f] = curRms;
    peak[f] = clamp(pk, 0, 1);
    if (curRms > maxRms) maxRms = curRms;

    fftInPlace(re, im);

    let bSum = 0;
    let mSum = 0;
    let tSum = 0;
    let flx = 0;
    const invNorm = 2 / FFT_SIZE;

    for (let k = 1; k < HALF_FFT; k++) {
      const mag = Math.hypot(re[k], im[k]) * invNorm;
      mags[k] = mag;
      const diff = mag - prevMags[k];
      if (diff > 0) flx += diff;
      prevMags[k] = mag;

      if (k >= bassStart && k < bassEnd) bSum += mag * mag;
      else if (k >= bassEnd && k < midEnd) mSum += mag * mag;
      else if (k >= midEnd && k < trebleEnd) tSum += mag * mag;
    }

    const bVal = Math.sqrt(bSum);
    const mVal = Math.sqrt(mSum);
    const tVal = Math.sqrt(tSum);
    bass[f] = bVal;
    mid[f] = mVal;
    treble[f] = tVal;
    flux[f] = flx;

    if (bVal > maxBass) maxBass = bVal;
    if (mVal > maxMid) maxMid = mVal;
    if (tVal > maxTreble) maxTreble = tVal;
    if (flx > maxFlux) maxFlux = flx;

    const baseOut = f * BAND_COUNT;
    for (let b = 0; b < BAND_COUNT; b++) {
      const [i0, i1] = bandRanges[b];
      let acc = 0;
      for (let k = i0; k < i1; k++) acc += mags[k];
      const avg = acc / Math.max(1, i1 - i0);
      // Logarithmic dB compression (-60dB .. 0dB -> 0..255)
      const db = 20 * Math.log10(avg + 1e-6);
      const norm = clamp((db + 60) / 60, 0, 1);
      bands[baseOut + b] = Math.round(norm * 255);
    }
  }

  // Normalize macro curves into [0, 1] deterministically
  const rmsScale = maxRms > 0.002 ? 1 / maxRms : 1;
  const bassScale = maxBass > 0.002 ? 1 / maxBass : 1;
  const midScale = maxMid > 0.002 ? 1 / maxMid : 1;
  const trebleScale = maxTreble > 0.002 ? 1 / maxTreble : 1;
  const fluxScale = maxFlux > 0.005 ? 1 / maxFlux : 1;

  for (let f = 0; f < frameCount; f++) {
    rms[f] = clamp(rms[f] * rmsScale, 0, 1);
    bass[f] = clamp(bass[f] * bassScale, 0, 1);
    mid[f] = clamp(mid[f] * midScale, 0, 1);
    treble[f] = clamp(treble[f] * trebleScale, 0, 1);
    flux[f] = clamp(flux[f] * fluxScale, 0, 1);
  }

  return {
    sampleRate,
    hopFps,
    duration,
    frameCount,
    bandCount: BAND_COUNT,
    rms,
    peak,
    bass,
    mid,
    treble,
    flux,
    bands
  };
}

export function analyzeAudioBuffer(buffer: AudioBuffer, hopFps = DEFAULT_HOP_FPS): AudioAnalysisTrack {
  const numCh = buffer.numberOfChannels;
  const len = buffer.length;
  let mono: Float32Array;
  if (numCh <= 1) {
    mono = buffer.getChannelData(0);
  } else {
    mono = new Float32Array(len);
    const inv = 1 / numCh;
    for (let ch = 0; ch < numCh; ch++) {
      const chData = buffer.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        mono[i] += chData[i] * inv;
      }
    }
  }
  return analyzePcmMono(mono, buffer.sampleRate, hopFps);
}

export function sampleAudioTrack(track: AudioAnalysisTrack, t: number): AudioFrameSample {
  if (!Number.isFinite(t) || t < 0 || t > track.duration || track.frameCount === 0) {
    return { ...ZERO_SAMPLE, bands: [...ZERO_BANDS] };
  }

  const pos = t * track.hopFps;
  const i0 = clamp(Math.floor(pos), 0, track.frameCount - 1);
  const i1 = clamp(i0 + 1, 0, track.frameCount - 1);
  const frac = clamp(pos - i0, 0, 1);

  const b0 = i0 * track.bandCount;
  const b1 = i1 * track.bandCount;
  const bands = new Array<number>(track.bandCount);
  for (let k = 0; k < track.bandCount; k++) {
    bands[k] = lerp(track.bands[b0 + k] / 255, track.bands[b1 + k] / 255, frac);
  }

  return {
    rms: lerp(track.rms[i0], track.rms[i1], frac),
    peak: lerp(track.peak[i0], track.peak[i1], frac),
    bass: lerp(track.bass[i0], track.bass[i1], frac),
    mid: lerp(track.mid[i0], track.mid[i1], frac),
    treble: lerp(track.treble[i0], track.treble[i1], frac),
    flux: lerp(track.flux[i0], track.flux[i1], frac),
    bands
  };
}

/**
 * Downsamples a rendered AudioBuffer into a compact normalized peak array [0..1]
 * suitable for timeline waveform visualization. Returns null for effectively silent audio.
 */
export function extractWaveformFromAudioBuffer(buffer: AudioBuffer, barCount = 180): Float32Array | null {
  const numCh = buffer.numberOfChannels;
  const len = buffer.length;
  const bars = Math.max(16, Math.min(512, Math.floor(barCount)));
  if (numCh === 0 || len === 0) return null;

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numCh; ch++) {
    channels.push(buffer.getChannelData(ch));
  }

  const peaks = new Float32Array(bars);
  const samplesPerBar = len / bars;
  let globalMax = 0;

  for (let b = 0; b < bars; b++) {
    const start = Math.floor(b * samplesPerBar);
    const end = Math.min(len, Math.max(start + 1, Math.floor((b + 1) * samplesPerBar)));
    // Stride large windows so even a 120s 48kHz buffer extracts in <2ms
    const stride = Math.max(1, Math.floor((end - start) / 256));
    let barPeak = 0;
    let sumSq = 0;
    let count = 0;

    for (let i = start; i < end; i += stride) {
      let s = 0;
      for (let ch = 0; ch < numCh; ch++) {
        s += channels[ch][i];
      }
      s /= numCh;
      const abs = Math.abs(s);
      if (abs > barPeak) barPeak = abs;
      sumSq += s * s;
      count++;
    }

    const rmsVal = count > 0 ? Math.sqrt(sumSq / count) : 0;
    // Blend peak + RMS so transients remain legible while sustained loudness stays clear
    const blended = barPeak * 0.65 + rmsVal * 0.55;
    peaks[b] = blended;
    if (blended > globalMax) globalMax = blended;
  }

  if (globalMax < 1e-4) return null;
  const norm = 1 / Math.max(globalMax, 0.12);
  for (let b = 0; b < bars; b++) {
    peaks[b] = clamp(peaks[b] * norm, 0, 1);
  }
  return peaks;
}

/**
 * Downsamples an already-analyzed offline AudioAnalysisTrack into a timeline waveform array [0..1]
 * aligned to the scene's active duration (used for >120s sequences or unplayed audio tracks).
 */
export function extractWaveformFromTrack(
  track: AudioAnalysisTrack,
  durationSec: number,
  barCount = 180
): Float32Array | null {
  const dur = Math.max(0.05, Number.isFinite(durationSec) ? durationSec : track.duration);
  const bars = Math.max(16, Math.min(512, Math.floor(barCount)));
  if (track.frameCount === 0 || track.duration <= 0) return null;

  const peaks = new Float32Array(bars);
  let globalMax = 0;

  for (let b = 0; b < bars; b++) {
    const t0 = (b / bars) * dur;
    const t1 = ((b + 1) / bars) * dur;
    if (t0 >= track.duration) {
      peaks[b] = 0;
      continue;
    }
    const i0 = clamp(Math.floor(t0 * track.hopFps), 0, track.frameCount - 1);
    const i1 = clamp(Math.max(i0 + 1, Math.ceil(Math.min(t1, track.duration) * track.hopFps)), i0 + 1, track.frameCount);
    let maxVal = 0;
    for (let i = i0; i < i1; i++) {
      const v = track.peak[i] * 0.6 + track.rms[i] * 0.4;
      if (v > maxVal) maxVal = v;
    }
    peaks[b] = maxVal;
    if (maxVal > globalMax) globalMax = maxVal;
  }

  if (globalMax < 1e-4) return null;
  const norm = 1 / Math.max(globalMax, 0.12);
  for (let b = 0; b < bars; b++) {
    peaks[b] = clamp(peaks[b] * norm, 0, 1);
  }
  return peaks;
}

/**
 * Manages cached deterministic offline audio analysis tracks across preview and export.
 */
export class AudioAnalysisManager {
  private media: AssetMediaManager;
  private tracks = new Map<string, AudioAnalysisTrack>();
  private aliases = new Map<string, string>();
  private inflight = new Map<string, Promise<boolean>>();
  private primaryKey: string | null = null;
  private onReadyCallbacks = new Set<() => void>();

  constructor(media: AssetMediaManager) {
    this.media = media;
  }

  onAnalysisReady(cb: () => void): () => void {
    this.onReadyCallbacks.add(cb);
    return () => this.onReadyCallbacks.delete(cb);
  }

  private notifyReady(): void {
    for (const cb of this.onReadyCallbacks) cb();
  }

  clearSceneBindings(): void {
    this.aliases.clear();
    this.primaryKey = null;
  }

  ingestAudioBuffer(key: string, buffer: AudioBuffer, setAsPrimary = false): AudioAnalysisTrack {
    const track = analyzeAudioBuffer(buffer);
    this.tracks.set(key, track);
    if (setAsPrimary || !this.primaryKey) {
      this.primaryKey = key;
    }
    this.notifyReady();
    return track;
  }

  getPrimaryTrack(sourceKey?: string): AudioAnalysisTrack | null {
    return this.resolveTrack(sourceKey);
  }

  private resolveTrack(sourceKey?: string): AudioAnalysisTrack | null {
    if (sourceKey) {
      const aliased = this.aliases.get(sourceKey) ?? sourceKey;
      const direct = this.tracks.get(aliased);
      if (direct) return direct;
      const resolvedUrl = this.media.resolveSrc(aliased);
      if (resolvedUrl && this.tracks.has(resolvedUrl)) {
        return this.tracks.get(resolvedUrl)!;
      }
      return null;
    }
    if (this.primaryKey) {
      return this.tracks.get(this.primaryKey) ?? null;
    }
    const first = this.tracks.values().next().value;
    return first ?? null;
  }

  async ensureAnalyzed(srcOrKey: string, aliasKey?: string, setAsPrimary = false): Promise<boolean> {
    const resolvedUrl = this.media.resolveSrc(srcOrKey);
    if (!resolvedUrl) return false;

    if (aliasKey) this.aliases.set(aliasKey, resolvedUrl);
    if (srcOrKey !== resolvedUrl) this.aliases.set(srcOrKey, resolvedUrl);

    if (this.tracks.has(resolvedUrl)) {
      if (setAsPrimary || !this.primaryKey) this.primaryKey = resolvedUrl;
      return true;
    }

    const existing = this.inflight.get(resolvedUrl);
    if (existing) {
      const ok = await existing;
      if (ok && (setAsPrimary || !this.primaryKey)) this.primaryKey = resolvedUrl;
      return ok;
    }

    const promise = (async () => {
      try {
        if (typeof OfflineAudioContext === 'undefined') return false;
        const bytes = await this.media.loadAudioBytes(resolvedUrl);
        if (!bytes) return false;
        // OfflineAudioContext.decodeAudioData works without user gesture
        const decoderCtx = new OfflineAudioContext(1, 1, 48000);
        const decoded = await decoderCtx.decodeAudioData(bytes);
        const track = analyzeAudioBuffer(decoded);
        this.tracks.set(resolvedUrl, track);
        if (setAsPrimary || !this.primaryKey) {
          this.primaryKey = resolvedUrl;
        }
        this.notifyReady();
        return true;
      } catch (err) {
        console.warn('[SnoAkari] Audio analysis failed for:', resolvedUrl, err);
        return false;
      } finally {
        this.inflight.delete(resolvedUrl);
      }
    })();

    this.inflight.set(resolvedUrl, promise);
    return promise;
  }

  createAudioAnalysisLib(): AudioAnalysisLib {
    return {
      sample: (t: number, sourceKey?: string) => {
        const track = this.resolveTrack(sourceKey);
        if (!track) {
          if (sourceKey) void this.ensureAnalyzed(sourceKey);
          return { ...ZERO_SAMPLE, bands: [...ZERO_BANDS] };
        }
        return sampleAudioTrack(track, t);
      },
      getEnvelope: (t: number, sourceKey?: string) => {
        const track = this.resolveTrack(sourceKey);
        if (!track) {
          if (sourceKey) void this.ensureAnalyzed(sourceKey);
          return 0;
        }
        return sampleAudioTrack(track, t).rms;
      },
      getBand: (t: number, bandIndex: number, sourceKey?: string) => {
        const track = this.resolveTrack(sourceKey);
        if (!track) {
          if (sourceKey) void this.ensureAnalyzed(sourceKey);
          return 0;
        }
        const idx = clamp(Math.floor(bandIndex), 0, track.bandCount - 1);
        return sampleAudioTrack(track, t).bands[idx] ?? 0;
      },
      ensureAnalyzed: (srcOrKey: string, aliasKey?: string) => this.ensureAnalyzed(srcOrKey, aliasKey),
      hasData: (sourceKey?: string) => Boolean(this.resolveTrack(sourceKey))
    };
  }
}
