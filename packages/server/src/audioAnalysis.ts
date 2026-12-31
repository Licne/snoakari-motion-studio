import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { FfmpegManager } from './ffmpeg.js';

export interface AudioAnalyzeOptions {
  startSec?: number;
  endSec?: number;
  maxDurationSec?: number;
  maxOnsets?: number;
  minOnsetGapSec?: number;
  silenceDb?: number;
  minSilenceSec?: number;
  curvePoints?: number;
}

export interface AudioStructureOnset {
  t: number;
  strength: number;
  type: 'kick' | 'accent';
}

export interface AudioStructureSection {
  start: number;
  end: number;
  avgEnergy: number;
  peakEnergy: number;
  level: 'quiet' | 'medium' | 'high';
}

export interface AudioStructureSegment {
  start: number;
  end: number;
  duration: number;
}

export interface AudioStructureEnergyPoint {
  t: number;
  rms: number;
  bass: number;
  mid: number;
  treble: number;
}

export interface AudioStructureReport {
  source: string;
  decoder: 'ffmpeg' | 'wav-native';
  sampleRate: number;
  duration: number;
  analyzedRange: { start: number; end: number };
  isSilent: boolean;
  bpm: number | null;
  bpmConfidence: number;
  beatIntervalSec: number | null;
  firstBeatSec: number | null;
  beats: number[];
  onsets: AudioStructureOnset[];
  sections: AudioStructureSection[];
  speechSegments: AudioStructureSegment[];
  silences: AudioStructureSegment[];
  energyCurve: AudioStructureEnergyPoint[];
  summary: string;
}

const TARGET_SAMPLE_RATE = 16000;
const FFT_SIZE = 512;
const HALF_FFT = FFT_SIZE >> 1;
const HOP_FPS = 60;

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

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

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

/**
 * Pure Node WAV (PCM 8/16/24/32-bit or IEEE Float 32-bit) fallback decoder when FFmpeg is unavailable.
 */
function decodeWavNative(
  filePath: string,
  startSec: number,
  windowDur: number
): { mono: Float32Array; sampleRate: number } | null {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 44) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    return null;
  }

  let offset = 12;
  let audioFormat = 1;
  let numChannels = 1;
  let sampleRate = 44100;
  let bitsPerSample = 16;
  let dataStart = -1;
  let dataSize = 0;

  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;
    if (chunkId === 'fmt ' && chunkSize >= 16 && bodyStart + 16 <= buf.length) {
      audioFormat = buf.readUInt16LE(bodyStart);
      numChannels = buf.readUInt16LE(bodyStart + 2);
      sampleRate = buf.readUInt32LE(bodyStart + 4);
      bitsPerSample = buf.readUInt16LE(bodyStart + 14);
    } else if (chunkId === 'data') {
      dataStart = bodyStart;
      dataSize = Math.min(chunkSize, buf.length - bodyStart);
      break;
    }
    offset = bodyStart + chunkSize + (chunkSize & 1);
  }

  if (dataStart < 0 || dataSize <= 0 || numChannels <= 0 || sampleRate <= 0) return null;
  if (audioFormat !== 1 && audioFormat !== 3) return null;

  const bytesPerSample = bitsPerSample >> 3;
  if (bytesPerSample <= 0) return null;
  const frameStride = bytesPerSample * numChannels;
  const totalFrames = Math.floor(dataSize / frameStride);

  const startFrame = clamp(Math.floor(startSec * sampleRate), 0, totalFrames);
  const maxFrames = Math.min(totalFrames - startFrame, Math.ceil(windowDur * sampleRate));
  if (maxFrames <= 0) return { mono: new Float32Array(0), sampleRate: TARGET_SAMPLE_RATE };

  const rawMono = new Float32Array(maxFrames);
  const invCh = 1 / numChannels;

  for (let i = 0; i < maxFrames; i++) {
    const base = dataStart + (startFrame + i) * frameStride;
    let sum = 0;
    for (let ch = 0; ch < numChannels; ch++) {
      const p = base + ch * bytesPerSample;
      let s = 0;
      if (audioFormat === 3 && bitsPerSample === 32) {
        s = buf.readFloatLE(p);
      } else if (bitsPerSample === 16) {
        s = buf.readInt16LE(p) / 32768;
      } else if (bitsPerSample === 24) {
        let v = buf[p] | (buf[p + 1] << 8) | (buf[p + 2] << 16);
        if (v & 0x800000) v |= ~0xffffff;
        s = v / 8388608;
      } else if (bitsPerSample === 32) {
        s = buf.readInt32LE(p) / 2147483648;
      } else if (bitsPerSample === 8) {
        s = (buf[p] - 128) / 128;
      }
      sum += s;
    }
    rawMono[i] = clamp(sum * invCh, -1, 1);
  }

  if (sampleRate === TARGET_SAMPLE_RATE) {
    return { mono: rawMono, sampleRate: TARGET_SAMPLE_RATE };
  }

  // Linear resample to TARGET_SAMPLE_RATE for consistent FFT frequency bins
  const ratio = sampleRate / TARGET_SAMPLE_RATE;
  const outLen = Math.max(1, Math.floor(rawMono.length / ratio));
  const resampled = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const srcPos = i * ratio;
    const i0 = Math.floor(srcPos);
    const i1 = Math.min(rawMono.length - 1, i0 + 1);
    const frac = srcPos - i0;
    resampled[i] = rawMono[i0] + (rawMono[i1] - rawMono[i0]) * frac;
  }
  return { mono: resampled, sampleRate: TARGET_SAMPLE_RATE };
}

function decodeViaFfmpeg(
  ffmpegBin: string,
  filePath: string,
  startSec: number,
  windowDur: number
): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const args: string[] = ['-v', 'error'];
    if (startSec > 0.001) {
      args.push('-ss', startSec.toFixed(3));
    }
    args.push(
      '-i',
      filePath,
      '-t',
      windowDur.toFixed(3),
      '-vn',
      '-ac',
      '1',
      '-ar',
      String(TARGET_SAMPLE_RATE),
      '-f',
      'f32le',
      'pipe:1'
    );

    const proc = spawn(ffmpegBin, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    });

    const maxBytes = Math.ceil((windowDur + 2) * TARGET_SAMPLE_RATE * 4);
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let stderrText = '';
    let capped = false;

    proc.stdout.on('data', (chunk: Buffer) => {
      if (capped) return;
      if (totalBytes + chunk.length > maxBytes) {
        const remain = Math.max(0, maxBytes - totalBytes);
        if (remain > 0) {
          chunks.push(chunk.subarray(0, remain));
          totalBytes += remain;
        }
        capped = true;
        try {
          proc.kill('SIGTERM');
        } catch {
          // ignore
        }
        return;
      }
      chunks.push(chunk);
      totalBytes += chunk.length;
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      if (stderrText.length < 2000) stderrText += chunk.toString('utf8');
    });

    proc.on('error', err => reject(err));
    proc.on('close', code => {
      if (!capped && code !== 0) {
        const msg = stderrText.trim() || `FFmpeg exited with code ${code}`;
        reject(new Error(`Audio decode failed: ${msg}`));
        return;
      }
      const alignedBytes = totalBytes - (totalBytes % 4);
      if (alignedBytes <= 0) {
        reject(new Error('No audio stream or audio samples found in input file.'));
        return;
      }
      const merged = Buffer.concat(chunks, totalBytes);
      const floats = new Float32Array(alignedBytes / 4);
      for (let i = 0; i < floats.length; i++) {
        floats[i] = merged.readFloatLE(i * 4);
      }
      resolve(floats);
    });
  });
}

/**
 * Pure deterministic DSP analyzer: 60Hz 512-pt Hann FFT + Onset Detection + BPM Autocorrelation
 * + Speech/Silence Segmentation + Macro Energy Sections.
 */
export function analyzeMonoPcmStructure(
  mono: Float32Array,
  sampleRate: number,
  sourceLabel: string,
  decoder: 'ffmpeg' | 'wav-native',
  startOffsetSec = 0,
  opts: AudioAnalyzeOptions = {}
): AudioStructureReport {
  const duration = sampleRate > 0 ? mono.length / sampleRate : 0;
  const maxOnsets = clamp(Math.floor(opts.maxOnsets ?? 80), 10, 400);
  const minOnsetGapSec = clamp(opts.minOnsetGapSec ?? 0.16, 0.05, 2.0);
  const silenceDb = clamp(opts.silenceDb ?? -34, -60, -10);
  const minSilenceSec = clamp(opts.minSilenceSec ?? 0.35, 0.1, 5.0);
  const curvePoints = clamp(Math.floor(opts.curvePoints ?? 48), 8, 120);

  const frameCount = Math.max(1, Math.ceil(duration * HOP_FPS));
  const rawRms = new Float32Array(frameCount);
  const bass = new Float32Array(frameCount);
  const mid = new Float32Array(frameCount);
  const treble = new Float32Array(frameCount);
  const flux = new Float32Array(frameCount);
  const bassFlux = new Float32Array(frameCount);

  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  const prevMags = new Float32Array(HALF_FFT);

  const hzPerBin = sampleRate / FFT_SIZE;
  const bassStart = clamp(Math.floor(20 / hzPerBin), 1, HALF_FFT - 1);
  const bassEnd = clamp(Math.ceil(250 / hzPerBin), bassStart + 1, HALF_FFT);
  const midEnd = clamp(Math.ceil(2000 / hzPerBin), bassEnd + 1, HALF_FFT);
  const trebleEnd = clamp(Math.ceil(7600 / hzPerBin), midEnd + 1, HALF_FFT);

  let maxRawRms = 0;
  let maxBass = 0.0001;
  let maxMid = 0.0001;
  let maxTreble = 0.0001;
  let maxFlux = 0.0001;
  let maxBassFlux = 0.0001;

  for (let f = 0; f < frameCount; f++) {
    const center = Math.floor((f / HOP_FPS) * sampleRate);
    const start = center - (FFT_SIZE >> 1);

    let sumSq = 0;
    for (let i = 0; i < FFT_SIZE; i++) {
      const idx = start + i;
      const sample = idx >= 0 && idx < mono.length ? mono[idx] : 0;
      sumSq += sample * sample;
      re[i] = sample * HANN_WINDOW[i];
      im[i] = 0;
    }

    const r = Math.sqrt(sumSq / FFT_SIZE);
    rawRms[f] = r;
    if (r > maxRawRms) maxRawRms = r;

    fftInPlace(re, im);

    let bSum = 0;
    let mSum = 0;
    let tSum = 0;
    let flx = 0;
    let bFlx = 0;
    const invNorm = 2 / FFT_SIZE;

    for (let k = 1; k < HALF_FFT; k++) {
      const mag = Math.hypot(re[k], im[k]) * invNorm;
      const diff = mag - prevMags[k];
      if (diff > 0) {
        flx += diff;
        if (k >= bassStart && k < bassEnd) bFlx += diff;
      }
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
    bassFlux[f] = bFlx;

    if (bVal > maxBass) maxBass = bVal;
    if (mVal > maxMid) maxMid = mVal;
    if (tVal > maxTreble) maxTreble = tVal;
    if (flx > maxFlux) maxFlux = flx;
    if (bFlx > maxBassFlux) maxBassFlux = bFlx;
  }

  const isSilent = maxRawRms < 0.002;
  const rms = new Float32Array(frameCount);
  const nov = new Float32Array(frameCount);
  const rmsScale = maxRawRms > 0.002 ? 1 / maxRawRms : 1;
  const bassScale = maxBass > 0.002 ? 1 / maxBass : 1;
  const midScale = maxMid > 0.002 ? 1 / maxMid : 1;
  const trebleScale = maxTreble > 0.002 ? 1 / maxTreble : 1;
  const fluxScale = maxFlux > 0.003 ? 1 / maxFlux : 1;
  const bFluxScale = maxBassFlux > 0.003 ? 1 / maxBassFlux : 1;

  for (let f = 0; f < frameCount; f++) {
    rms[f] = clamp(rawRms[f] * rmsScale, 0, 1);
    bass[f] = clamp(bass[f] * bassScale, 0, 1);
    mid[f] = clamp(mid[f] * midScale, 0, 1);
    treble[f] = clamp(treble[f] * trebleScale, 0, 1);
    const nf = clamp(flux[f] * fluxScale, 0, 1);
    const nbf = clamp(bassFlux[f] * bFluxScale, 0, 1);
    flux[f] = nf;
    bassFlux[f] = nbf;
    nov[f] = nf * 0.62 + nbf * 0.38;
  }

  // 1. Onset Detection (Adaptive local moving-average threshold + NMS)
  const rawOnsets: Array<{ f: number; strength: number; type: 'kick' | 'accent' }> = [];
  if (!isSilent && frameCount > 3) {
    const winHalf = 18; // ±0.3s window
    const prefix = new Float32Array(frameCount + 1);
    for (let f = 0; f < frameCount; f++) prefix[f + 1] = prefix[f] + nov[f];

    for (let f = 1; f < frameCount - 1; f++) {
      const v = nov[f];
      if (v < nov[f - 1] || v <= nov[f + 1]) continue;
      if (rms[f] < 0.04) continue;

      const lo = Math.max(0, f - winHalf);
      const hi = Math.min(frameCount, f + winHalf + 1);
      const localMean = (prefix[hi] - prefix[lo]) / Math.max(1, hi - lo);
      const thresh = Math.max(0.11, localMean * 1.4 + 0.06);
      if (v < thresh) continue;

      const isKick = bassFlux[f] >= flux[f] * 0.8 && bass[f] >= 0.3;
      rawOnsets.push({ f, strength: clamp(v, 0, 1), type: isKick ? 'kick' : 'accent' });
    }
  }

  // Non-maximum suppression within minOnsetGapSec
  const minGapFrames = Math.max(1, Math.round(minOnsetGapSec * HOP_FPS));
  const byStrength = [...rawOnsets].sort((a, b) => b.strength - a.strength);
  const picked: typeof rawOnsets = [];
  for (const cand of byStrength) {
    if (picked.every(p => Math.abs(p.f - cand.f) >= minGapFrames)) {
      picked.push(cand);
      if (picked.length >= maxOnsets) break;
    }
  }
  picked.sort((a, b) => a.f - b.f);
  const onsets: AudioStructureOnset[] = picked.map(o => ({
    t: round3(startOffsetSec + o.f / HOP_FPS),
    strength: round3(o.strength),
    type: o.type
  }));

  // 2. BPM & Beat Grid Estimation (Autocorrelation over 65..185 BPM)
  let bpm: number | null = null;
  let bpmConfidence = 0;
  let beatIntervalSec: number | null = null;
  let firstBeatSec: number | null = null;
  const beats: number[] = [];

  if (!isSilent && duration >= 2.5 && frameCount >= HOP_FPS * 2.5) {
    let meanNov = 0;
    for (let f = 0; f < frameCount; f++) meanNov += nov[f];
    meanNov /= frameCount;

    const centered = new Float32Array(frameCount);
    let energy0 = 0;
    for (let f = 0; f < frameCount; f++) {
      const c = Math.max(0, nov[f] - meanNov * 0.7);
      centered[f] = c;
      energy0 += c * c;
    }

    if (energy0 > 1e-6) {
      const minLag = Math.max(12, Math.floor((60 * HOP_FPS) / 185)); // 185 BPM
      const maxLag = Math.min(Math.floor(frameCount * 0.45), Math.ceil((60 * HOP_FPS) / 65)); // 65 BPM
      const rawCorr = new Float32Array(maxLag + 2);
      const weightedCorr = new Float32Array(maxLag + 2);

      let bestLag = -1;
      let bestScore = 0;

      for (let lag = minLag; lag <= maxLag; lag++) {
        let sum = 0;
        const n = frameCount - lag;
        for (let f = 0; f < n; f++) {
          sum += centered[f] * centered[f + lag];
        }
        const norm = sum / (energy0 * (n / frameCount));
        rawCorr[lag] = norm;
        const candBpm = (60 * HOP_FPS) / lag;
        // Gentle log-normal tempo prior centered around 118 BPM
        const prior = Math.exp(-0.5 * Math.pow((Math.log2(candBpm / 118)) / 0.65, 2));
        const score = norm * (0.75 + 0.25 * prior);
        weightedCorr[lag] = score;
        if (score > bestScore) {
          bestScore = score;
          bestLag = lag;
        }
      }

      if (bestLag > minLag && bestLag < maxLag) {
        const y0 = weightedCorr[bestLag - 1];
        const y1 = weightedCorr[bestLag];
        const y2 = weightedCorr[bestLag + 1];
        const denom = y0 - 2 * y1 + y2;
        const delta = Math.abs(denom) > 1e-7 ? clamp(0.5 * (y0 - y2) / denom, -0.5, 0.5) : 0;
        const exactLag = bestLag + delta;
        const rawPeak = rawCorr[bestLag];
        const estBpm = (60 * HOP_FPS) / exactLag;

        // Confidence blends raw normalized autocorrelation with onset density regularity
        bpmConfidence = round3(clamp(rawPeak * 1.45, 0, 1));
        if (bpmConfidence >= 0.28 && estBpm >= 60 && estBpm <= 195) {
          bpm = round2(estBpm);
          const periodFrames = exactLag;
          beatIntervalSec = round3(periodFrames / HOP_FPS);

          // Phase alignment: find phase in [0, periodFrames) maximizing onset energy on beat grid
          const phaseSteps = Math.max(12, Math.round(periodFrames));
          let bestPhase = 0;
          let bestPhaseSum = -1;
          for (let p = 0; p < phaseSteps; p++) {
            const phase = (p / phaseSteps) * periodFrames;
            let acc = 0;
            for (let pos = phase; pos < frameCount; pos += periodFrames) {
              const idx = Math.round(pos);
              if (idx >= 0 && idx < frameCount) {
                acc += nov[idx] + (idx > 0 ? nov[idx - 1] * 0.4 : 0) + (idx + 1 < frameCount ? nov[idx + 1] * 0.4 : 0);
              }
            }
            if (acc > bestPhaseSum) {
              bestPhaseSum = acc;
              bestPhase = phase;
            }
          }

          firstBeatSec = round3(startOffsetSec + bestPhase / HOP_FPS);
          for (let pos = bestPhase; pos < frameCount && beats.length < 240; pos += periodFrames) {
            beats.push(round3(startOffsetSec + pos / HOP_FPS));
          }
        }
      }
    }
  }

  // 3. Speech / Active Segments & Silences
  const silences: AudioStructureSegment[] = [];
  const speechSegments: AudioStructureSegment[] = [];
  if (!isSilent) {
    const smoothRms = new Float32Array(frameCount);
    const sHalf = 3; // ~100ms smoothing
    for (let f = 0; f < frameCount; f++) {
      let acc = 0;
      let cnt = 0;
      for (let j = Math.max(0, f - sHalf); j <= Math.min(frameCount - 1, f + sHalf); j++) {
        acc += rawRms[j];
        cnt++;
      }
      smoothRms[f] = acc / cnt;
    }

    const silenceThresh = Math.max(0.004, maxRawRms * Math.pow(10, silenceDb / 20));
    const minSilenceFrames = Math.max(2, Math.round(minSilenceSec * HOP_FPS));
    const isQuietFrame = new Uint8Array(frameCount);
    for (let f = 0; f < frameCount; f++) {
      isQuietFrame[f] = smoothRms[f] < silenceThresh ? 1 : 0;
    }

    // Extract contiguous quiet runs >= minSilenceFrames
    let runStart = -1;
    const confirmedSilence = new Uint8Array(frameCount);
    for (let f = 0; f <= frameCount; f++) {
      const q = f < frameCount ? isQuietFrame[f] : 0;
      if (q && runStart < 0) {
        runStart = f;
      } else if (!q && runStart >= 0) {
        if (f - runStart >= minSilenceFrames) {
          for (let k = runStart; k < f; k++) confirmedSilence[k] = 1;
          const s0 = startOffsetSec + runStart / HOP_FPS;
          const s1 = startOffsetSec + Math.min(duration, f / HOP_FPS);
          silences.push({ start: round3(s0), end: round3(s1), duration: round3(s1 - s0) });
        }
        runStart = -1;
      }
    }

    // Complementary active/speech segments (>= 0.12s)
    let actStart = -1;
    for (let f = 0; f <= frameCount; f++) {
      const active = f < frameCount ? confirmedSilence[f] === 0 : false;
      if (active && actStart < 0) {
        actStart = f;
      } else if (!active && actStart >= 0) {
        const s0 = startOffsetSec + actStart / HOP_FPS;
        const s1 = startOffsetSec + Math.min(duration, f / HOP_FPS);
        if (s1 - s0 >= 0.12) {
          speechSegments.push({ start: round3(s0), end: round3(s1), duration: round3(s1 - s0) });
        }
        actStart = -1;
      }
    }
  }

  // 4. Macro Energy Sections
  const sections: AudioStructureSection[] = [];
  if (!isSilent && duration > 0.2) {
    const winSec = clamp(Math.round((duration / 12) * 2) / 2, 1.5, 8);
    const winFrames = Math.max(15, Math.round(winSec * HOP_FPS));
    const rawBlocks: AudioStructureSection[] = [];

    for (let f0 = 0; f0 < frameCount; f0 += winFrames) {
      const f1 = Math.min(frameCount, f0 + winFrames);
      let sum = 0;
      let pk = 0;
      for (let f = f0; f < f1; f++) {
        sum += rms[f];
        if (rms[f] > pk) pk = rms[f];
      }
      const avg = sum / Math.max(1, f1 - f0);
      const level: 'quiet' | 'medium' | 'high' = avg < 0.28 ? 'quiet' : avg < 0.65 ? 'medium' : 'high';
      rawBlocks.push({
        start: round3(startOffsetSec + f0 / HOP_FPS),
        end: round3(startOffsetSec + Math.min(duration, f1 / HOP_FPS)),
        avgEnergy: round3(avg),
        peakEnergy: round3(pk),
        level
      });
    }

    for (const blk of rawBlocks) {
      const prev = sections[sections.length - 1];
      if (prev && prev.level === blk.level) {
        const prevDur = Math.max(0.01, prev.end - prev.start);
        const curDur = Math.max(0.01, blk.end - blk.start);
        prev.avgEnergy = round3((prev.avgEnergy * prevDur + blk.avgEnergy * curDur) / (prevDur + curDur));
        prev.peakEnergy = round3(Math.max(prev.peakEnergy, blk.peakEnergy));
        prev.end = blk.end;
      } else {
        sections.push({ ...blk });
      }
    }
  }

  // 5. Compact Energy Curve
  const energyCurve: AudioStructureEnergyPoint[] = [];
  const pts = Math.min(curvePoints, frameCount);
  for (let i = 0; i < pts; i++) {
    const f0 = Math.floor((i / pts) * frameCount);
    const f1 = Math.max(f0 + 1, Math.floor(((i + 1) / pts) * frameCount));
    let rSum = 0;
    let bSum = 0;
    let mSum = 0;
    let tSum = 0;
    for (let f = f0; f < f1; f++) {
      rSum += rms[f];
      bSum += bass[f];
      mSum += mid[f];
      tSum += treble[f];
    }
    const cnt = Math.max(1, f1 - f0);
    energyCurve.push({
      t: round3(startOffsetSec + ((f0 + f1) * 0.5) / HOP_FPS),
      rms: round3(rSum / cnt),
      bass: round3(bSum / cnt),
      mid: round3(mSum / cnt),
      treble: round3(tSum / cnt)
    });
  }

  const bpmStr = bpm ? `${bpm} BPM (conf ${bpmConfidence})` : 'non-rhythmic / speech';
  const summary = isSilent
    ? `Silent audio (${round2(duration)}s)`
    : `${bpmStr} · ${round2(duration)}s · ${onsets.length} onsets · ${sections.length} sections · ${silences.length} silences`;

  return {
    source: sourceLabel,
    decoder,
    sampleRate,
    duration: round3(duration),
    analyzedRange: {
      start: round3(startOffsetSec),
      end: round3(startOffsetSec + duration)
    },
    isSilent,
    bpm,
    bpmConfidence,
    beatIntervalSec,
    firstBeatSec,
    beats,
    onsets,
    sections,
    speechSegments,
    silences,
    energyCurve,
    summary
  };
}

export class ServerAudioAnalyzer {
  private ffmpegManager: FfmpegManager;
  private cache = new Map<string, AudioStructureReport>();
  private readonly maxCacheEntries = 24;

  constructor(ffmpegManager: FfmpegManager) {
    this.ffmpegManager = ffmpegManager;
  }

  async analyzeFile(
    filePath: string,
    sourceLabel: string,
    opts: AudioAnalyzeOptions = {},
    cacheId?: string
  ): Promise<AudioStructureReport> {
    if (!fs.existsSync(filePath)) {
      throw new Error(`Audio file not found: ${sourceLabel}`);
    }

    const startSec = Math.max(0, Number.isFinite(opts.startSec) ? Number(opts.startSec) : 0);
    const maxDurationSec = clamp(
      Number.isFinite(opts.maxDurationSec) ? Number(opts.maxDurationSec) : 1200,
      1,
      1800
    );
    const requestedEnd =
      typeof opts.endSec === 'number' && Number.isFinite(opts.endSec) && opts.endSec > startSec
        ? opts.endSec
        : startSec + maxDurationSec;
    const windowDur = clamp(requestedEnd - startSec, 0.2, maxDurationSec);

    const normalizedOpts: AudioAnalyzeOptions = {
      startSec,
      endSec: startSec + windowDur,
      maxDurationSec,
      maxOnsets: opts.maxOnsets,
      minOnsetGapSec: opts.minOnsetGapSec,
      silenceDb: opts.silenceDb,
      minSilenceSec: opts.minSilenceSec,
      curvePoints: opts.curvePoints
    };

    const key = cacheId
      ? `${cacheId}|${JSON.stringify(normalizedOpts)}`
      : null;
    if (key && this.cache.has(key)) {
      const hit = this.cache.get(key)!;
      // Refresh LRU order
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit;
    }

    const caps = this.ffmpegManager.getCapabilities();
    let mono: Float32Array;
    let decoder: 'ffmpeg' | 'wav-native';

    if (caps.ffmpegAvailable) {
      mono = await decodeViaFfmpeg(this.ffmpegManager.getResolvedBin(), filePath, startSec, windowDur);
      decoder = 'ffmpeg';
    } else {
      const ext = path.extname(filePath).toLowerCase();
      const wav = ext === '.wav' ? decodeWavNative(filePath, startSec, windowDur) : null;
      if (!wav) {
        const err = new Error(
          'FFmpeg is required to decode compressed audio formats (.mp3/.m4a/.ogg/.flac/.mp4). Install FFmpeg with 1 click in Studio Preferences (Ctrl+,), or pass a .wav file.'
        ) as Error & { code?: string };
        err.code = 'NEEDS_FFMPEG';
        throw err;
      }
      mono = wav.mono;
      decoder = 'wav-native';
    }

    const report = analyzeMonoPcmStructure(mono, TARGET_SAMPLE_RATE, sourceLabel, decoder, startSec, normalizedOpts);

    if (key) {
      this.cache.set(key, report);
      while (this.cache.size > this.maxCacheEntries) {
        const oldest = this.cache.keys().next().value;
        if (oldest !== undefined) this.cache.delete(oldest);
        else break;
      }
    }

    return report;
  }
}
