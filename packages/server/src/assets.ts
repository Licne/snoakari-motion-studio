import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import {
  assertInsideDir,
  getResourcesDir,
  readJsonSafe,
  sanitizeFileName,
  writeJsonAtomic,
  type WorkspacePaths
} from './paths.js';

export type AssetKind = 'image' | 'audio' | 'font' | 'video' | 'subtitle';
export type ResourceScopeKind = 'common' | 'project';

export interface AssetRecord {
  id: string;
  scope: ResourceScopeKind;
  projectId?: string;
  ref: string;
  kind: AssetKind;
  name: string;
  mime: string;
  size: number;
  hash: string;
  ext: string;
  url: string;
  thumbUrl?: string;
  width?: number;
  height?: number;
  duration?: number;
  fps?: number;
  hasAudio?: boolean;
  fontFamily?: string;
  createdAt: string;
}

const VALID_KINDS = new Set<AssetKind>(['image', 'audio', 'font', 'video', 'subtitle']);

export const MIME_BY_EXT: Record<string, string> = {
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

function makeAssetRef(id: string, projectId?: string | null): string {
  return projectId && projectId !== 'common' ? `asset://project/${projectId}/${id}` : `asset://common/${id}`;
}

function makeAssetUrl(id: string, projectId?: string | null): string {
  if (projectId && projectId !== 'common') {
    return `/api/assets/project/${encodeURIComponent(projectId)}/${encodeURIComponent(id)}/raw`;
  }
  return `/api/assets/common/${encodeURIComponent(id)}/raw`;
}

function makeThumbUrl(id: string, projectId?: string | null): string {
  if (projectId && projectId !== 'common') {
    return `/api/assets/project/${encodeURIComponent(projectId)}/${encodeURIComponent(id)}/thumb`;
  }
  return `/api/assets/common/${encodeURIComponent(id)}/thumb`;
}

function normalizeRecord(raw: AssetRecord, projectId?: string | null): AssetRecord {
  const isProj = Boolean(projectId && projectId !== 'common');
  const scope: ResourceScopeKind = isProj ? 'project' : 'common';
  return {
    ...raw,
    scope,
    projectId: isProj ? projectId! : undefined,
    ref: makeAssetRef(raw.id, isProj ? projectId : null),
    url: makeAssetUrl(raw.id, isProj ? projectId : null),
    thumbUrl: raw.thumbUrl ? makeThumbUrl(raw.id, isProj ? projectId : null) : undefined
  };
}

export class AssetStore {
  private paths: WorkspacePaths;

  constructor(paths: WorkspacePaths) {
    this.paths = paths;
  }

  private indexFileFor(projectId?: string | null): string {
    return path.join(getResourcesDir(this.paths, projectId), 'index.json');
  }

  private loadScope(projectId?: string | null): AssetRecord[] {
    const file = this.indexFileFor(projectId);
    const raw = readJsonSafe<AssetRecord[]>(file, []);
    return Array.isArray(raw)
      ? raw.filter(r => r && typeof r.id === 'string').map(r => normalizeRecord(r, projectId))
      : [];
  }

  private saveScope(projectId: string | null | undefined, records: AssetRecord[]): void {
    const dir = getResourcesDir(this.paths, projectId);
    fs.mkdirSync(dir, { recursive: true });
    writeJsonAtomic(path.join(dir, 'index.json'), records);
  }

  listScope(projectId?: string | null, kind?: string): AssetRecord[] {
    const list = this.loadScope(projectId);
    if (kind && VALID_KINDS.has(kind as AssetKind)) {
      return list.filter(r => r.kind === kind);
    }
    return list;
  }

  list(opts?: { scope?: 'all' | 'common' | 'project'; projectId?: string | null; kind?: string }): AssetRecord[] {
    const scope = opts?.scope || 'all';
    const kind = opts?.kind;
    if (scope === 'common') {
      return this.listScope(null, kind);
    }
    if (scope === 'project') {
      if (!opts?.projectId) return [];
      return this.listScope(opts.projectId, kind);
    }
    // 'all': if projectId is given, return project resources first + common resources;
    // otherwise return common + all existing project resources.
    const results: AssetRecord[] = [];
    if (opts?.projectId) {
      results.push(...this.listScope(opts.projectId, kind));
      results.push(...this.listScope(null, kind));
      return results;
    }

    results.push(...this.listScope(null, kind));
    if (fs.existsSync(this.paths.projects)) {
      for (const ent of fs.readdirSync(this.paths.projects, { withFileTypes: true })) {
        if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
        results.push(...this.listScope(ent.name, kind));
      }
    }
    return results;
  }

  getByScopeAndId(projectId: string | null | undefined, id: string): AssetRecord | undefined {
    return this.loadScope(projectId).find(r => r.id === id);
  }

  getByRef(ref: string): AssetRecord | undefined {
    if (!ref || !ref.startsWith('asset://')) return undefined;
    const body = ref.slice('asset://'.length).trim();
    const parts = body.split('/').filter(Boolean);
    if (parts.length === 1) return this.getByScopeAndId(null, parts[0]);
    if (parts.length === 2 && parts[0] === 'common') return this.getByScopeAndId(null, parts[1]);
    if (parts.length >= 3 && parts[0] === 'project') {
      return this.getByScopeAndId(parts[1], parts.slice(2).join('/'));
    }
    return undefined;
  }

  getFilePath(record: AssetRecord): string {
    const base = getResourcesDir(this.paths, record.scope === 'project' ? record.projectId : null);
    return assertInsideDir(base, path.join(base, record.kind, `${record.id}${record.ext}`));
  }

  getThumbPath(record: AssetRecord): string | null {
    const base = getResourcesDir(this.paths, record.scope === 'project' ? record.projectId : null);
    const webp = assertInsideDir(base, path.join(base, 'thumbs', `${record.id}.webp`));
    if (fs.existsSync(webp)) return webp;
    const png = assertInsideDir(base, path.join(base, 'thumbs', `${record.id}.png`));
    if (fs.existsSync(png)) return png;
    return null;
  }

  private saveThumb(projectId: string | null | undefined, id: string, thumbDataUrl?: string): string | undefined {
    if (!thumbDataUrl || typeof thumbDataUrl !== 'string' || !thumbDataUrl.startsWith('data:image/')) {
      return undefined;
    }
    const comma = thumbDataUrl.indexOf(',');
    if (comma <= 0) return undefined;
    const isWebp = thumbDataUrl.startsWith('data:image/webp');
    const ext = isWebp ? '.webp' : '.png';
    const base = getResourcesDir(this.paths, projectId);
    const thumbsDir = assertInsideDir(base, path.join(base, 'thumbs'));
    fs.mkdirSync(thumbsDir, { recursive: true });
    const abs = assertInsideDir(thumbsDir, path.join(thumbsDir, `${id}${ext}`));
    fs.writeFileSync(abs, Buffer.from(thumbDataUrl.slice(comma + 1), 'base64'));
    return makeThumbUrl(id, projectId);
  }

  /**
   * Streams incoming file bytes directly to a temp file while hashing SHA-256,
   * avoiding full-file Buffer spikes in Node memory for large MP4/MOV assets.
   */
  async addFile(input: {
    file?: File;
    buffer?: Buffer;
    sourceFilePath?: string;
    originalName: string;
    mime?: string;
    kind: AssetKind;
    projectId?: string | null;
    width?: number;
    height?: number;
    duration?: number;
    fps?: number;
    hasAudio?: boolean;
    fontFamily?: string;
    thumbDataUrl?: string;
  }): Promise<AssetRecord> {
    if (!VALID_KINDS.has(input.kind)) {
      throw new Error(`Invalid asset kind: ${input.kind}`);
    }

    const scopeProj = input.projectId && input.projectId !== 'common' ? input.projectId : null;
    const baseDir = getResourcesDir(this.paths, scopeProj);
    const dir = assertInsideDir(baseDir, path.join(baseDir, input.kind));
    fs.mkdirSync(dir, { recursive: true });

    const tmpPath = path.join(dir, `.upload_${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.tmp`);
    const hasher = crypto.createHash('sha256');
    let byteLength = 0;

    try {
      const ws = fs.createWriteStream(tmpPath);
      const sourceStream: Readable = input.file
        ? Readable.fromWeb(input.file.stream() as unknown as Parameters<typeof Readable.fromWeb>[0])
        : input.sourceFilePath
          ? fs.createReadStream(input.sourceFilePath)
          : Readable.from(input.buffer ?? Buffer.alloc(0));

      await new Promise<void>((resolve, reject) => {
        sourceStream.on('data', (chunk: Buffer | Uint8Array) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          byteLength += buf.byteLength;
          hasher.update(buf);
        });
        sourceStream.on('error', reject);
        ws.on('error', reject);
        ws.on('finish', resolve);
        sourceStream.pipe(ws);
      });

      const hash = hasher.digest('hex');
      const records = this.loadScope(scopeProj);
      const existing = records.find(r => r.kind === input.kind && r.hash === hash);
      if (existing && fs.existsSync(this.getFilePath(existing))) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // ignore
        }
        // Attach thumbnail if previously missing
        if (!existing.thumbUrl && input.thumbDataUrl) {
          existing.thumbUrl = this.saveThumb(scopeProj, existing.id, input.thumbDataUrl);
          this.saveScope(scopeProj, records);
        }
        return existing;
      }

      const rawExt = path.extname(input.originalName || '').toLowerCase();
      const ext = rawExt && /^[.][a-z0-9]{1,8}$/.test(rawExt) ? rawExt : '.bin';
      const prefix = input.kind.slice(0, 3);
      const id = `${prefix}_${hash.slice(0, 12)}`;
      const safeName = sanitizeFileName(input.originalName || `${id}${ext}`, `${id}${ext}`);
      const mime =
        input.mime && input.mime !== 'application/octet-stream'
          ? input.mime
          : MIME_BY_EXT[ext] || 'application/octet-stream';

      const finalPath = assertInsideDir(dir, path.join(dir, `${id}${ext}`));
      fs.renameSync(tmpPath, finalPath);

      const thumbUrl = this.saveThumb(scopeProj, id, input.thumbDataUrl);
      const record: AssetRecord = normalizeRecord(
        {
          id,
          scope: scopeProj ? 'project' : 'common',
          projectId: scopeProj ?? undefined,
          ref: makeAssetRef(id, scopeProj),
          kind: input.kind,
          name: safeName,
          mime,
          size: byteLength,
          hash,
          ext,
          url: makeAssetUrl(id, scopeProj),
          thumbUrl,
          width: input.width,
          height: input.height,
          duration: input.duration,
          fps: input.fps,
          hasAudio: input.hasAudio,
          fontFamily: input.fontFamily,
          createdAt: new Date().toISOString()
        },
        scopeProj
      );

      const idx = records.findIndex(r => r.id === id);
      if (idx >= 0) records[idx] = record;
      else records.unshift(record);
      this.saveScope(scopeProj, records);
      return record;
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore
      }
      throw err;
    }
  }

  /**
   * Copies an existing asset record into another scope (deduping by SHA-256).
   * Used for Promote-to-Common, cross-project Clip migration, and Pack import.
   */
  copyAssetToScope(source: AssetRecord, targetProjectId: string | null): AssetRecord {
    const scopeProj = targetProjectId && targetProjectId !== 'common' ? targetProjectId : null;
    const targetRecords = this.loadScope(scopeProj);
    const existing = targetRecords.find(r => r.kind === source.kind && r.hash === source.hash);
    if (existing && fs.existsSync(this.getFilePath(existing))) {
      return existing;
    }

    const srcPath = this.getFilePath(source);
    if (!fs.existsSync(srcPath)) {
      throw new Error(`Source resource missing on disk: ${source.ref}`);
    }

    const targetBase = getResourcesDir(this.paths, scopeProj);
    const targetDir = assertInsideDir(targetBase, path.join(targetBase, source.kind));
    fs.mkdirSync(targetDir, { recursive: true });
    const destPath = assertInsideDir(targetDir, path.join(targetDir, `${source.id}${source.ext}`));
    fs.copyFileSync(srcPath, destPath);

    let thumbUrl: string | undefined;
    const srcThumb = this.getThumbPath(source);
    if (srcThumb && fs.existsSync(srcThumb)) {
      const thumbDir = assertInsideDir(targetBase, path.join(targetBase, 'thumbs'));
      fs.mkdirSync(thumbDir, { recursive: true });
      fs.copyFileSync(srcThumb, path.join(thumbDir, path.basename(srcThumb)));
      thumbUrl = makeThumbUrl(source.id, scopeProj);
    }

    const cloned = normalizeRecord(
      {
        ...source,
        scope: scopeProj ? 'project' : 'common',
        projectId: scopeProj ?? undefined,
        thumbUrl,
        createdAt: new Date().toISOString()
      },
      scopeProj
    );

    const idx = targetRecords.findIndex(r => r.id === cloned.id);
    if (idx >= 0) targetRecords[idx] = cloned;
    else targetRecords.unshift(cloned);
    this.saveScope(scopeProj, targetRecords);
    return cloned;
  }

  delete(id: string, projectId?: string | null): boolean {
    const scopeProj = projectId && projectId !== 'common' ? projectId : null;
    const records = this.loadScope(scopeProj);
    const idx = records.findIndex(r => r.id === id);
    if (idx < 0) return false;
    const rec = records[idx];
    const filePath = this.getFilePath(rec);
    const thumbPath = this.getThumbPath(rec);
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
      // ignore
    }
    try {
      if (thumbPath && fs.existsSync(thumbPath)) fs.unlinkSync(thumbPath);
    } catch {
      // ignore
    }
    records.splice(idx, 1);
    this.saveScope(scopeProj, records);
    return true;
  }
}
