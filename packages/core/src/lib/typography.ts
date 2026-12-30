const fitFontCache = new Map<string, number>();
const wrapTextCache = new Map<string, string[]>();
const MAX_TEXT_CACHE = 512;

function setBoundedCache<V>(map: Map<string, V>, key: string, val: V): void {
  if (map.size >= MAX_TEXT_CACHE) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, val);
}

export function fitFontSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxSize: number,
  minSize: number,
  fontSpecFn: (size: number) => string
): number {
  const str = String(text || '');
  const key = `${str}|${Math.round(maxWidth)}|${maxSize}|${minSize}|${fontSpecFn(maxSize)}`;
  const cached = fitFontCache.get(key);
  if (cached !== undefined) {
    ctx.font = fontSpecFn(cached);
    return cached;
  }
  let size = maxSize;
  ctx.font = fontSpecFn(size);
  while (ctx.measureText(str).width > maxWidth && size > minSize) {
    size = Math.max(minSize, size - 2);
    ctx.font = fontSpecFn(size);
  }
  setBoundedCache(fitFontCache, key, size);
  return size;
}

export function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const str = String(text || '');
  const key = `${ctx.font}|${Math.round(maxWidth)}|${str}`;
  const cached = wrapTextCache.get(key);
  if (cached !== undefined) return cached.slice();

  const paragraphs = str.split('\n');
  const lines: string[] = [];
  for (const para of paragraphs) {
    if (!para) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const ch of para) {
      const next = current + ch;
      if (ctx.measureText(next).width > maxWidth && current) {
        lines.push(current);
        current = ch;
      } else {
        current = next;
      }
    }
    if (current) lines.push(current);
  }
  setBoundedCache(wrapTextCache, key, lines);
  return lines.slice();
}

export function clearTypographyCache(): void {
  fitFontCache.clear();
  wrapTextCache.clear();
}
