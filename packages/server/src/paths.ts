import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '../../..');

export interface WorkspacePaths {
  root: string;
  scenes: string;
  assets: string;
  presets: string;
  presetThumbs: string;
  exports: string;
  stateFile: string;
  memoryFile: string;
  assetIndexFile: string;
}

export function resolveWorkspacePaths(): WorkspacePaths {
  const root = process.env.SNOAKARI_WORKSPACE
    ? path.resolve(process.env.SNOAKARI_WORKSPACE)
    : path.join(REPO_ROOT, 'workspace');

  const paths: WorkspacePaths = {
    root,
    scenes: path.join(root, 'scenes'),
    assets: path.join(root, 'assets'),
    presets: path.join(root, 'presets'),
    presetThumbs: path.join(root, 'presets', 'thumbs'),
    exports: path.join(root, 'exports'),
    stateFile: path.join(root, 'state.json'),
    memoryFile: path.join(root, 'presets', '_memory.json'),
    assetIndexFile: path.join(root, 'assets', 'index.json')
  };

  for (const dir of [paths.root, paths.scenes, paths.assets, paths.presets, paths.presetThumbs, paths.exports]) {
    fs.mkdirSync(dir, { recursive: true });
  }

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
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}
