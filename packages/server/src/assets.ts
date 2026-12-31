import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readJsonSafe, sanitizeFileName, writeJsonAtomic, type WorkspacePaths } from './paths.js';

export type AssetKind = 'image' | 'audio' | 'font' | 'video' | 'subtitle';

export interface AssetRecord {
  id: string;
  kind: AssetKind;
  name: string;
  mime: string;
  size: number;
  hash: string;
  ext: string;
  url: string;
  width?: number;
  height?: number;
  duration?: number;
  fps?: number;
  hasAudio?: boolean;
  fontFamily?: string;
  createdAt: string;
}

const VALID_KINDS = new Set<AssetKind>(['image', 'audio', 'font', 'video', 'subtitle']);

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.srt': 'text/plain; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8'
};

export class AssetStore {
  private paths: WorkspacePaths;
  private records: AssetRecord[] = [];

  constructor(paths: WorkspacePaths) {
    this.paths = paths;
    this.load();
  }

  private load(): void {
    const raw = readJsonSafe<AssetRecord[]>(this.paths.assetIndexFile, []);
    this.records = Array.isArray(raw) ? raw.filter(r => r && typeof r.id === 'string') : [];
  }

  private save(): void {
    writeJsonAtomic(this.paths.assetIndexFile, this.records);
  }

  list(kind?: string): AssetRecord[] {
    if (kind && VALID_KINDS.has(kind as AssetKind)) {
      return this.records.filter(r => r.kind === kind);
    }
    return [...this.records];
  }

  getById(id: string): AssetRecord | undefined {
    return this.records.find(r => r.id === id);
  }

  getFilePath(record: AssetRecord): string {
    return path.join(this.paths.assets, record.kind, `${record.id}${record.ext}`);
  }

  async addFile(input: {
    buffer: Buffer;
    originalName: string;
    mime?: string;
    kind: AssetKind;
    width?: number;
    height?: number;
    duration?: number;
    fps?: number;
    hasAudio?: boolean;
    fontFamily?: string;
  }): Promise<AssetRecord> {
    if (!VALID_KINDS.has(input.kind)) {
      throw new Error(`Invalid asset kind: ${input.kind}`);
    }

    const hash = crypto.createHash('sha256').update(input.buffer).digest('hex');
    const existing = this.records.find(r => r.kind === input.kind && r.hash === hash);
    if (existing && fs.existsSync(this.getFilePath(existing))) {
      return existing;
    }

    const rawExt = path.extname(input.originalName || '').toLowerCase();
    const ext = rawExt && /^[.][a-z0-9]{1,8}$/.test(rawExt) ? rawExt : '.bin';
    const prefix = input.kind.slice(0, 3);
    const id = `${prefix}_${hash.slice(0, 12)}`;
    const safeName = sanitizeFileName(input.originalName || `${id}${ext}`, `${id}${ext}`);
    const mime = input.mime && input.mime !== 'application/octet-stream' ? input.mime : MIME_BY_EXT[ext] || 'application/octet-stream';

    const dir = path.join(this.paths.assets, input.kind);
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, `${id}${ext}`);
    await fs.promises.writeFile(filePath, input.buffer);

    const record: AssetRecord = {
      id,
      kind: input.kind,
      name: safeName,
      mime,
      size: input.buffer.byteLength,
      hash,
      ext,
      url: `/api/assets/${id}/raw`,
      width: input.width,
      height: input.height,
      duration: input.duration,
      fps: input.fps,
      hasAudio: input.hasAudio,
      fontFamily: input.fontFamily,
      createdAt: new Date().toISOString()
    };

    const idx = this.records.findIndex(r => r.id === id);
    if (idx >= 0) this.records[idx] = record;
    else this.records.unshift(record);
    this.save();
    return record;
  }

  delete(id: string): boolean {
    const idx = this.records.findIndex(r => r.id === id);
    if (idx < 0) return false;
    const rec = this.records[idx];
    const filePath = this.getFilePath(rec);
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
      // ignore
    }
    this.records.splice(idx, 1);
    this.save();
    return true;
  }
}
