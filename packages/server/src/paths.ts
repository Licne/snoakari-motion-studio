import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '../../..');

export interface WorkspacePaths {
  root: string;
  projects: string;
  common: string;
  commonClips: string;
  commonCompositions: string;
  commonResources: string;
  exports: string;
  tools: string;
  ffmpegDir: string;
  snapshots: string;
  stateFile: string;
  // Legacy paths (one-time startup migration only)
  legacyScenes: string;
  legacyAssets: string;
  legacyPresets: string;
}

export function resolveWorkspacePaths(): WorkspacePaths {
  const root = process.env.SNOAKARI_WORKSPACE
    ? path.resolve(process.env.SNOAKARI_WORKSPACE)
    : path.join(REPO_ROOT, 'workspace');

  const paths: WorkspacePaths = {
    root,
    projects: path.join(root, 'projects'),
    common: path.join(root, 'common'),
    commonClips: path.join(root, 'common', 'clips'),
    commonCompositions: path.join(root, 'common', 'compositions'),
    commonResources: path.join(root, 'common', 'resources'),
    exports: path.join(root, 'exports'),
    tools: path.join(root, '.tools'),
    ffmpegDir: path.join(root, '.tools', 'ffmpeg'),
    snapshots: path.join(root, '.snapshots'),
    stateFile: path.join(root, 'state.json'),
    legacyScenes: path.join(root, 'scenes'),
    legacyAssets: path.join(root, 'assets'),
    legacyPresets: path.join(root, 'presets')
  };

  for (const dir of [
    paths.root,
    paths.projects,
    paths.common,
    paths.commonClips,
    paths.commonCompositions,
    paths.commonResources,
    paths.exports
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  migrateLegacyWorkspaceOnce(paths);
  return paths;
}

export function assertInsideDir(baseDir: string, candidatePath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedCandidate = path.resolve(candidatePath);
  const normBase = process.platform === 'win32' ? resolvedBase.toLowerCase() : resolvedBase;
  const normCand = process.platform === 'win32' ? resolvedCandidate.toLowerCase() : resolvedCandidate;

  if (normCand !== normBase && !normCand.startsWith(normBase + path.sep)) {
    throw new Error('Path escapes allowed workspace directory');
  }
  return resolvedCandidate;
}

export function sanitizeFileName(name: string, fallback = 'export'): string {
  const cleaned = String(name || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\.{2,}/g, '.')
    .trim();
  return cleaned || fallback;
}

export function sanitizeSlug(raw: string, fallback = 'item'): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 64);
  return cleaned || fallback;
}

export function buildScopeKey(projectId: string | null, clipId: string): string {
  const cleanClip = sanitizeSlug(clipId, clipId || 'clip');
  if (projectId && projectId !== 'common') {
    return `project/${projectId}/${cleanClip}`;
  }
  return `common/${cleanClip}`;
}

export function parseScopeKey(scopeKey: string): { projectId: string | null; clipId: string } | null {
  const raw = String(scopeKey || '').trim();
  if (!raw) return null;
  const parts = raw.split('/').filter(Boolean);
  if (parts.length === 1) {
    return { projectId: null, clipId: parts[0] };
  }
  if (parts.length === 2 && parts[0] === 'common') {
    return { projectId: null, clipId: parts[1] };
  }
  if (parts.length === 3 && parts[0] === 'project') {
    return { projectId: parts[1], clipId: parts[2] };
  }
  return null;
}

export function getProjectDir(paths: WorkspacePaths, projectId: string): string {
  if (!projectId || projectId === 'common' || projectId.includes('/') || projectId.includes('\\') || projectId.includes('..')) {
    throw new Error(`Invalid project id: ${projectId}`);
  }
  return assertInsideDir(paths.projects, path.join(paths.projects, projectId));
}

export function getProjectClipsDir(paths: WorkspacePaths, projectId: string): string {
  return assertInsideDir(paths.projects, path.join(getProjectDir(paths, projectId), 'clips'));
}

export function getProjectCompositionsDir(paths: WorkspacePaths, projectId: string): string {
  return assertInsideDir(paths.projects, path.join(getProjectDir(paths, projectId), 'compositions'));
}

export function getCompositionsDir(paths: WorkspacePaths, projectId?: string | null): string {
  if (projectId && projectId !== 'common') {
    return getProjectCompositionsDir(paths, projectId);
  }
  return paths.commonCompositions;
}

export function getCompositionFilePath(paths: WorkspacePaths, projectId: string | null, compId: string): string {
  if (!compId || compId.includes('/') || compId.includes('\\') || compId.includes('..')) {
    throw new Error(`Invalid composition id: ${compId}`);
  }
  const dir = getCompositionsDir(paths, projectId);
  return assertInsideDir(dir, path.join(dir, `${compId}.json`));
}

export function getProjectResourcesDir(paths: WorkspacePaths, projectId: string): string {
  return assertInsideDir(paths.projects, path.join(getProjectDir(paths, projectId), 'resources'));
}

export function getResourcesDir(paths: WorkspacePaths, projectId?: string | null): string {
  if (projectId && projectId !== 'common') {
    return getProjectResourcesDir(paths, projectId);
  }
  return paths.commonResources;
}

export function getClipDir(paths: WorkspacePaths, projectId: string | null, clipId: string): string {
  if (!clipId || clipId.includes('/') || clipId.includes('\\') || clipId.includes('..')) {
    throw new Error(`Invalid clip id: ${clipId}`);
  }
  if (projectId && projectId !== 'common') {
    return assertInsideDir(paths.projects, path.join(getProjectClipsDir(paths, projectId), clipId));
  }
  return assertInsideDir(paths.commonClips, path.join(paths.commonClips, clipId));
}

export function getClipStudioDir(clipDir: string): string {
  return path.join(clipDir, '.studio');
}

export function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

export function writeJsonAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

export function moveDirSafe(src: string, dest: string): void {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try {
    fs.renameSync(src, dest);
  } catch {
    fs.cpSync(src, dest, { recursive: true });
    fs.rmSync(src, { recursive: true, force: true });
  }
}

/**
 * One-time automatic migration for workspaces created under v1.0–v1.2 (`workspace/scenes/`,
 * `workspace/assets/`, `workspace/presets/`). Moves user clips, resources, presets, and memory
 * cleanly into the v1.3 symmetric `workspace/common/` structure without leaving dual-path baggage.
 */
function migrateLegacyWorkspaceOnce(paths: WorkspacePaths): void {
  // 1. Migrate legacy clips in workspace/scenes/ -> workspace/common/clips/
  if (fs.existsSync(paths.legacyScenes)) {
    const entries = fs.readdirSync(paths.legacyScenes, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.name.startsWith('.') || ent.name === 'assets') continue;
      const src = path.join(paths.legacyScenes, ent.name);
      if (ent.isDirectory()) {
        const dest = path.join(paths.commonClips, ent.name);
        if (!fs.existsSync(dest)) {
          try {
            moveDirSafe(src, dest);
          } catch (err) {
            console.warn('[SnoAkari] Failed migrating legacy clip dir:', ent.name, err);
          }
        }
      } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.js')) {
        const clipId = ent.name.replace(/\.js$/i, '');
        const destDir = path.join(paths.commonClips, clipId);
        const destFile = path.join(destDir, 'scene.js');
        if (!fs.existsSync(destDir)) {
          try {
            fs.mkdirSync(destDir, { recursive: true });
            fs.renameSync(src, destFile);
          } catch (err) {
            console.warn('[SnoAkari] Failed migrating legacy flat scene:', ent.name, err);
          }
        }
      }
    }
  }

  // 2. Migrate legacy assets in workspace/assets/ -> workspace/common/resources/
  const legacyAssetIndex = path.join(paths.legacyAssets, 'index.json');
  const commonAssetIndex = path.join(paths.commonResources, 'index.json');
  if (fs.existsSync(legacyAssetIndex)) {
    const legacyList = readJsonSafe<Array<Record<string, unknown>>>(legacyAssetIndex, []);
    const commonList = readJsonSafe<Array<Record<string, unknown>>>(commonAssetIndex, []);
    const existingIds = new Set(commonList.map(r => String(r.id || '')));
    let changed = false;

    for (const raw of legacyList) {
      const id = String(raw.id || '');
      const kind = String(raw.kind || '');
      const ext = String(raw.ext || '.bin');
      if (!id || !kind) continue;

      const oldFile = path.join(paths.legacyAssets, kind, `${id}${ext}`);
      const newDir = path.join(paths.commonResources, kind);
      const newFile = path.join(newDir, `${id}${ext}`);
      if (fs.existsSync(oldFile) && !fs.existsSync(newFile)) {
        fs.mkdirSync(newDir, { recursive: true });
        try {
          fs.renameSync(oldFile, newFile);
        } catch {
          fs.copyFileSync(oldFile, newFile);
        }
      }
      if (!existingIds.has(id) && fs.existsSync(newFile)) {
        commonList.push({
          ...raw,
          scope: 'common',
          ref: `asset://common/${id}`,
          url: `/api/assets/common/${encodeURIComponent(id)}/raw`
        });
        existingIds.add(id);
        changed = true;
      }
    }

    if (changed) {
      writeJsonAtomic(commonAssetIndex, commonList);
    }
    try {
      fs.renameSync(legacyAssetIndex, `${legacyAssetIndex}.migrated`);
    } catch {
      // ignore
    }
  }

  // 3. Migrate legacy presets & _memory.json -> <clipDir>/.studio/
  if (fs.existsSync(paths.legacyPresets)) {
    const legacyMemoryFile = path.join(paths.legacyPresets, '_memory.json');
    if (fs.existsSync(legacyMemoryFile)) {
      const memMap = readJsonSafe<Record<string, unknown>>(legacyMemoryFile, {});
      for (const [clipId, mem] of Object.entries(memMap)) {
        const clipDir = path.join(paths.commonClips, clipId);
        if (!fs.existsSync(clipDir)) continue;
        const target = path.join(getClipStudioDir(clipDir), 'memory.json');
        if (!fs.existsSync(target)) {
          writeJsonAtomic(target, mem);
        }
      }
      try {
        fs.renameSync(legacyMemoryFile, `${legacyMemoryFile}.migrated`);
      } catch {
        // ignore
      }
    }

    const legacyThumbsDir = path.join(paths.legacyPresets, 'thumbs');
    const files = fs.readdirSync(paths.legacyPresets, { withFileTypes: true });
    for (const f of files) {
      if (!f.isFile() || !f.name.endsWith('.json') || f.name.startsWith('_')) continue;
      const clipId = f.name.slice(0, -5);
      const clipDir = path.join(paths.commonClips, clipId);
      if (!fs.existsSync(clipDir)) continue;
      const srcPresetFile = path.join(paths.legacyPresets, f.name);
      const entries = readJsonSafe<Array<Record<string, unknown>>>(srcPresetFile, []);
      if (entries.length === 0) continue;

      const studioDir = getClipStudioDir(clipDir);
      const destPresetFile = path.join(studioDir, 'presets.json');
      if (!fs.existsSync(destPresetFile)) {
        const destThumbs = path.join(studioDir, 'thumbs');
        const updated = entries.map(entry => {
          const thumbUrl = typeof entry.thumbUrl === 'string' ? entry.thumbUrl : '';
          const match = /\/api\/presets\/thumbs\/([^/?]+)/.exec(thumbUrl);
          if (match) {
            const thumbFile = match[1];
            const srcThumb = path.join(legacyThumbsDir, thumbFile);
            if (fs.existsSync(srcThumb)) {
              fs.mkdirSync(destThumbs, { recursive: true });
              fs.copyFileSync(srcThumb, path.join(destThumbs, thumbFile));
              return {
                ...entry,
                thumbUrl: `/api/presets/thumbs/common/${encodeURIComponent(clipId)}/${encodeURIComponent(thumbFile)}`
              };
            }
          }
          return entry;
        });
        writeJsonAtomic(destPresetFile, updated);
      }
      try {
        fs.renameSync(srcPresetFile, `${srcPresetFile}.migrated`);
      } catch {
        // ignore
      }
    }
  }
}
