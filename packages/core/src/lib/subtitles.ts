import type { ActiveSubtitleCue, SubtitleCue, SubtitleLib } from '../types.js';
import type { AssetUrlResolver } from './audio.js';
import { clamp } from './math.js';

function parseTimestampSec(raw: string): number {
  const clean = raw.trim().replace(',', '.');
  const parts = clean.split(':').map(p => Number(p.trim()));
  if (parts.some(n => !Number.isFinite(n))) return NaN;
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 1) {
    return parts[0];
  }
  return NaN;
}

/**
 * Parses standard SRT and WebVTT subtitle text into sorted timeline cues.
 */
export function parseSrt(raw: string): SubtitleCue[] {
  if (!raw || typeof raw !== 'string') return [];
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map(l => l.trimEnd())
      .filter(l => l.trim().length > 0);
    if (lines.length === 0) continue;

    // Skip WEBVTT headers / NOTE / STYLE blocks
    if (/^(WEBVTT|NOTE|STYLE|REGION)\b/i.test(lines[0].trim())) continue;

    let timeLineIdx = -1;
    for (let i = 0; i < Math.min(2, lines.length); i++) {
      if (lines[i].includes('-->')) {
        timeLineIdx = i;
        break;
      }
    }
    if (timeLineIdx < 0) continue;

    const timeLine = lines[timeLineIdx];
    const arrowIdx = timeLine.indexOf('-->');
    if (arrowIdx < 0) continue;

    const startToken = timeLine.slice(0, arrowIdx).trim().split(/\s+/)[0] || '';
    const endToken = timeLine.slice(arrowIdx + 3).trim().split(/\s+/)[0] || '';
    const start = parseTimestampSec(startToken);
    const end = parseTimestampSec(endToken);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;

    const textLines = lines
      .slice(timeLineIdx + 1)
      .map(l => l.replace(/<\/?[^>]+>/g, '').trim())
      .filter(Boolean);
    if (textLines.length === 0) continue;

    cues.push({
      index: cues.length + 1,
      start,
      end,
      duration: Math.max(0.001, end - start),
      text: textLines.join('\n'),
      lines: textLines
    });
  }

  cues.sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 0; i < cues.length; i++) {
    cues[i].index = i + 1;
  }
  return cues;
}

/**
 * O(log N) lookup for the active subtitle cue at timestamp `t`.
 */
export function getActiveSubtitleCue(cues: SubtitleCue[], t: number): ActiveSubtitleCue | null {
  if (!Array.isArray(cues) || cues.length === 0 || !Number.isFinite(t)) return null;

  let lo = 0;
  let hi = cues.length - 1;
  let candidate = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].start <= t) {
      candidate = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  // Check candidate and a few predecessors in case cues slightly overlap
  for (let i = candidate; i >= Math.max(0, candidate - 4); i--) {
    const cue = cues[i];
    if (t >= cue.start && t <= cue.end) {
      const localTime = t - cue.start;
      return {
        cue,
        localTime,
        progress: clamp(localTime / cue.duration, 0, 1)
      };
    }
  }
  return null;
}

/**
 * Helper to look up a subtitle cue anchor by 1-based index or text substring for Sequence/Shot alignment.
 */
export function findSubtitleAnchor(
  cues: SubtitleCue[],
  selector: number | string | RegExp
): SubtitleCue | null {
  if (!Array.isArray(cues) || cues.length === 0) return null;
  if (typeof selector === 'number') {
    return cues.find(c => c.index === selector) ?? cues[selector - 1] ?? null;
  }
  if (selector instanceof RegExp) {
    return cues.find(c => selector.test(c.text)) ?? null;
  }
  const needle = selector.toLowerCase();
  return cues.find(c => c.text.toLowerCase().includes(needle)) ?? null;
}

function isInlineSubtitleText(srcOrRaw: string): boolean {
  return srcOrRaw.includes('-->') && srcOrRaw.includes('\n');
}

export class SubtitleManager {
  private urlResolver: AssetUrlResolver;
  private cueCache = new Map<string, SubtitleCue[]>();
  private inflight = new Map<string, Promise<SubtitleCue[]>>();
  private onLoadedCallbacks = new Set<() => void>();

  constructor(urlResolver?: AssetUrlResolver) {
    this.urlResolver = urlResolver ?? (v => v);
  }

  setUrlResolver(resolver: AssetUrlResolver): void {
    this.urlResolver = resolver;
  }

  onSubtitleLoaded(cb: () => void): () => void {
    this.onLoadedCallbacks.add(cb);
    return () => this.onLoadedCallbacks.delete(cb);
  }

  private notifyLoaded(): void {
    for (const cb of this.onLoadedCallbacks) cb();
  }

  private resolveKey(srcOrRaw: string): { key: string; url: string | null; inline: boolean } {
    if (!srcOrRaw || typeof srcOrRaw !== 'string') {
      return { key: '', url: null, inline: false };
    }
    if (isInlineSubtitleText(srcOrRaw)) {
      return { key: `inline:${srcOrRaw.length}:${srcOrRaw.slice(0, 64)}`, url: null, inline: true };
    }
    const url = this.urlResolver(srcOrRaw);
    return { key: url || srcOrRaw, url: url || null, inline: false };
  }

  getCues(srcOrRaw: string): SubtitleCue[] {
    const info = this.resolveKey(srcOrRaw);
    if (!info.key) return [];

    const cached = this.cueCache.get(info.key);
    if (cached) return cached;

    if (info.inline) {
      const parsed = parseSrt(srcOrRaw);
      this.cueCache.set(info.key, parsed);
      return parsed;
    }

    // Trigger background fetch if not already in flight
    if (info.url && !this.inflight.has(info.key)) {
      void this.ensureSubtitles(srcOrRaw);
    }
    return [];
  }

  async ensureSubtitles(srcOrRaw: string): Promise<SubtitleCue[]> {
    const info = this.resolveKey(srcOrRaw);
    if (!info.key) return [];

    const cached = this.cueCache.get(info.key);
    if (cached) return cached;

    if (info.inline) {
      const parsed = parseSrt(srcOrRaw);
      this.cueCache.set(info.key, parsed);
      return parsed;
    }

    if (!info.url) return [];
    const existing = this.inflight.get(info.key);
    if (existing) return existing;

    const promise = (async () => {
      try {
        const res = await fetch(info.url!);
        if (!res.ok) return [];
        const text = await res.text();
        const parsed = parseSrt(text);
        this.cueCache.set(info.key, parsed);
        this.notifyLoaded();
        return parsed;
      } catch (err) {
        console.warn('[SnoAkari] Failed to fetch subtitle asset:', info.url, err);
        return [];
      } finally {
        this.inflight.delete(info.key);
      }
    })();

    this.inflight.set(info.key, promise);
    return promise;
  }

  createSubtitleLib(): SubtitleLib {
    return {
      parseSrt,
      getCues: (srcOrRaw: string) => this.getCues(srcOrRaw),
      ensureSubtitles: (srcOrRaw: string) => this.ensureSubtitles(srcOrRaw),
      getActiveCue: (srcOrRaw: string | SubtitleCue[], t: number) => {
        const cues = Array.isArray(srcOrRaw) ? srcOrRaw : this.getCues(srcOrRaw);
        return getActiveSubtitleCue(cues, t);
      }
    };
  }
}
