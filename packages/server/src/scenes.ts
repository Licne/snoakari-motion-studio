import fs from 'node:fs';
import path from 'node:path';
import type { WorkspacePaths } from './paths.js';

export interface SceneEntryInfo {
  id: string;
  kind: 'module' | 'legacy';
  entry: string;
  legacyAssets: string[];
}

function listJsFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter(d => d.isFile() && d.name.toLowerCase().endsWith('.js'))
    .map(d => d.name)
    .sort((a, b) => a.localeCompare(b));
}

const MODULE_ENTRIES = ['index.ts', 'index.tsx', 'index.mjs', 'index.js'];

export function scanScenes(paths: WorkspacePaths): SceneEntryInfo[] {
  if (!fs.existsSync(paths.scenes)) return [];

  const entries: SceneEntryInfo[] = [];
  const seenIds = new Set<string>();

  // Legacy shared assets (scenes/assets/*.js)
  const sharedLegacyAssets = listJsFiles(path.join(paths.scenes, 'assets')).map(
    f => `/api/scenes/raw/assets/${encodeURIComponent(f)}`
  );

  // 1. Folder-per-scene (modern module index.ts/js preferred over legacy scene.js)
  const subdirs = fs
    .readdirSync(paths.scenes, { withFileTypes: true })
    .filter(d => d.isDirectory() && d.name !== 'assets' && !d.name.startsWith('.'))
    .map(d => d.name)
    .sort((a, b) => {
      if (a === 'demo-snoakari') return -1;
      if (b === 'demo-snoakari') return 1;
      return a.localeCompare(b);
    });

  for (const dirName of subdirs) {
    const folder = path.join(paths.scenes, dirName);
    const modEntry = MODULE_ENTRIES.find(name => fs.existsSync(path.join(folder, name)));
    if (modEntry) {
      entries.push({
        id: dirName,
        kind: 'module',
        entry: `/@snoakari-scenes/${encodeURIComponent(dirName)}/${modEntry}`,
        legacyAssets: []
      });
      seenIds.add(dirName);
      continue;
    }

    const legacyScene = path.join(folder, 'scene.js');
    if (fs.existsSync(legacyScene)) {
      const localAssets = listJsFiles(path.join(folder, 'assets')).map(
        af => `/api/scenes/raw/${encodeURIComponent(dirName)}/assets/${encodeURIComponent(af)}`
      );
      entries.push({
        id: dirName,
        kind: 'legacy',
        entry: `/api/scenes/raw/${encodeURIComponent(dirName)}/scene.js`,
        legacyAssets: [...sharedLegacyAssets, ...localAssets]
      });
      seenIds.add(dirName);
    }
  }

  // 2. Legacy flat scenes (scenes/*.js)
  const flatFiles = listJsFiles(paths.scenes).sort((a, b) => {
    if (a === 'demo-snoakari.js') return -1;
    if (b === 'demo-snoakari.js') return 1;
    return a.localeCompare(b);
  });

  for (const file of flatFiles) {
    const id = file.replace(/\.js$/i, '');
    if (seenIds.has(id)) continue;
    entries.push({
      id,
      kind: 'legacy',
      entry: `/api/scenes/raw/${encodeURIComponent(file)}`,
      legacyAssets: [...sharedLegacyAssets]
    });
    seenIds.add(id);
  }

  return entries;
}
