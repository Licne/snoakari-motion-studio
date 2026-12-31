import type { AssetKind } from '@snoakari/core';

export interface ProbedMediaMeta {
  width?: number;
  height?: number;
  duration?: number;
  fps?: number;
  hasAudio?: boolean;
  fontFamily?: string;
  thumbDataUrl?: string;
}

export function inferAssetKindFromFile(file: File): AssetKind | null {
  const mime = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg|avif|bmp)$/.test(name)) return 'image';
  if (mime.startsWith('video/') || /\.(mp4|webm|mov|mkv)$/.test(name)) return 'video';
  if (mime.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|aac|flac)$/.test(name)) return 'audio';
  if (/\.(ttf|otf|woff2?)$/.test(name)) return 'font';
  if (/\.(srt|vtt)$/.test(name)) return 'subtitle';
  return null;
}

export function readImageMetadata(file: File): Promise<ProbedMediaMeta> {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const width = img.naturalWidth || undefined;
      const height = img.naturalHeight || undefined;
      URL.revokeObjectURL(url);
      resolve({ width, height });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({});
    };
    img.src = url;
  });
}

export function readAudioMetadata(file: File): Promise<ProbedMediaMeta> {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const el = document.createElement('audio');
    el.preload = 'metadata';
    el.onloadedmetadata = () => {
      const duration = Number.isFinite(el.duration) ? el.duration : undefined;
      URL.revokeObjectURL(url);
      resolve({ duration });
    };
    el.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({});
    };
    el.src = url;
  });
}

/**
 * Probes video dimensions & duration, and captures a lightweight 320px WebP cover thumbnail
 * so the Resource Vault displays instant previews without mounting live `<video>` elements.
 */
export function readVideoMetadata(file: File): Promise<ProbedMediaMeta> {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const el = document.createElement('video');
    el.preload = 'auto';
    el.muted = true;
    el.playsInline = true;
    let settled = false;

    const finish = (res: ProbedMediaMeta) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      el.pause();
      el.removeAttribute('src');
      el.load();
      URL.revokeObjectURL(url);
      resolve(res);
    };

    const timer = setTimeout(() => {
      finish({
        width: el.videoWidth || undefined,
        height: el.videoHeight || undefined,
        duration: Number.isFinite(el.duration) ? el.duration : undefined
      });
    }, 5000);

    const captureFrame = () => {
      const w = el.videoWidth || 0;
      const h = el.videoHeight || 0;
      const duration = Number.isFinite(el.duration) ? el.duration : undefined;
      let thumbDataUrl: string | undefined;
      if (w > 0 && h > 0) {
        try {
          const maxW = 320;
          const tw = Math.min(maxW, w);
          const th = Math.max(2, Math.round((tw * h) / w));
          const canvas = document.createElement('canvas');
          canvas.width = tw;
          canvas.height = th;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(el, 0, 0, tw, th);
            const webp = canvas.toDataURL('image/webp', 0.8);
            thumbDataUrl = webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png');
          }
        } catch {
          // ignore cover errors
        }
      }
      finish({ width: w || undefined, height: h || undefined, duration, thumbDataUrl });
    };

    el.onloadedmetadata = () => {
      const dur = Number.isFinite(el.duration) ? el.duration : 0;
      const seekTarget = dur > 0.6 ? Math.min(0.4, dur * 0.15) : 0;
      if (seekTarget > 0) {
        el.onseeked = captureFrame;
        try {
          el.currentTime = seekTarget;
        } catch {
          captureFrame();
        }
      } else {
        el.onloadeddata = captureFrame;
      }
    };
    el.onerror = () => finish({});
    el.src = url;
  });
}

export async function probeMediaFile(
  file: File,
  kind: AssetKind
): Promise<{ meta: ProbedMediaMeta; fontBuf: ArrayBuffer | null }> {
  if (kind === 'image') {
    return { meta: await readImageMetadata(file), fontBuf: null };
  }
  if (kind === 'audio') {
    return { meta: await readAudioMetadata(file), fontBuf: null };
  }
  if (kind === 'video') {
    return { meta: await readVideoMetadata(file), fontBuf: null };
  }
  if (kind === 'font') {
    const family = `Custom_${file.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const fontBuf = await file.arrayBuffer();
    return { meta: { fontFamily: family }, fontBuf };
  }
  return { meta: {}, fontBuf: null };
}
