import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertInsideDir,
  getClipDir,
  getClipStudioDir,
  parseScopeKey,
  readJsonSafe,
  writeJsonAtomic,
  type WorkspacePaths
} from './paths.js';
import type { SceneEntryInfo } from './scenes.js';

export interface SceneMemory {
  params: Record<string, unknown>;
  duration: number;
  loop: boolean;
  backdrop?: Record<string, unknown>;
}

export interface PresetEntry {
  name: string;
  params: Record<string, unknown>;
  duration: number;
  loop: boolean;
  bgMode?: string;
  resPresetId?: string;
  customW?: number;
  customH?: number;
  backdrop?: Record<string, unknown>;
  thumbUrl?: string;
  updatedAt?: string;
}

export interface WorkspaceStateFile {
  prefs: Record<string, unknown>;
  pinnedIds: string[];
}

function buildPresetThumbUrl(projectId: string | null, clipId: string, thumbFile: string): string {
  if (projectId && projectId !== 'common') {
    return `/api/presets/thumbs/project/${encodeURIComponent(projectId)}/${encodeURIComponent(clipId)}/${encodeURIComponent(thumbFile)}`;
  }
  return `/api/presets/thumbs/common/${encodeURIComponent(clipId)}/${encodeURIComponent(thumbFile)}`;
}

/**
 * Manages global workbench prefs (`workspace/state.json`) and clip-colocated
 * presets/memory (`<clipDir>/.studio/presets.json`, `thumbs/`, `memory.json`).
 */
export class PresetAndStateStore {
  private paths: WorkspacePaths;

  constructor(paths: WorkspacePaths) {
    this.paths = paths;
  }

  private resolveClipStudioDir(scopeKey: string): {
    projectId: string | null;
    clipId: string;
    clipDir: string;
    studioDir: string;
  } | null {
    const parsed = parseScopeKey(scopeKey);
    if (!parsed) return null;
    const clipDir = getClipDir(this.paths, parsed.projectId, parsed.clipId);
    if (!fs.existsSync(clipDir)) return null;
    return {
      projectId: parsed.projectId,
      clipId: parsed.clipId,
      clipDir,
      studioDir: getClipStudioDir(clipDir)
    };
  }

  getWorkspaceState(clips: SceneEntryInfo[]): {
    prefs: Record<string, unknown>;
    pinnedIds: string[];
    memory: Record<string, SceneMemory>;
  } {
    const state = readJsonSafe<WorkspaceStateFile>(this.paths.stateFile, { prefs: {}, pinnedIds: [] });
    const memory: Record<string, SceneMemory> = {};

    for (const clip of clips) {
      const clipDir = getClipDir(this.paths, clip.projectId, clip.id);
      const memFile = path.join(getClipStudioDir(clipDir), 'memory.json');
      if (fs.existsSync(memFile)) {
        const mem = readJsonSafe<SceneMemory | null>(memFile, null);
        if (mem && typeof mem === 'object') {
          memory[clip.scopeKey] = mem;
        }
      }
    }

    return {
      prefs: state.prefs && typeof state.prefs === 'object' ? state.prefs : {},
      pinnedIds: Array.isArray(state.pinnedIds) ? state.pinnedIds : [],
      memory
    };
  }

  savePrefs(prefs: Record<string, unknown>): void {
    const cur = readJsonSafe<WorkspaceStateFile>(this.paths.stateFile, { prefs: {}, pinnedIds: [] });
    writeJsonAtomic(this.paths.stateFile, {
      prefs: { ...(cur.prefs || {}), ...prefs },
      pinnedIds: Array.isArray(cur.pinnedIds) ? cur.pinnedIds : []
    });
  }

  savePins(pinnedIds: string[]): void {
    const cur = readJsonSafe<WorkspaceStateFile>(this.paths.stateFile, { prefs: {}, pinnedIds: [] });
    writeJsonAtomic(this.paths.stateFile, {
      prefs: cur.prefs || {},
      pinnedIds: Array.from(new Set(pinnedIds.filter(v => typeof v === 'string')))
    });
  }

  saveSceneMemory(scopeKey: string, memory: SceneMemory): void {
    const loc = this.resolveClipStudioDir(scopeKey);
    if (!loc) return;
    writeJsonAtomic(path.join(loc.studioDir, 'memory.json'), memory);
  }

  deleteSceneMemory(scopeKey: string): void {
    const loc = this.resolveClipStudioDir(scopeKey);
    if (!loc) return;
    const file = path.join(loc.studioDir, 'memory.json');
    try {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    } catch {
      // ignore
    }
  }

  listPresetsForClip(projectId: string | null, clipId: string): PresetEntry[] {
    const clipDir = getClipDir(this.paths, projectId, clipId);
    const file = path.join(getClipStudioDir(clipDir), 'presets.json');
    const parsed = readJsonSafe<PresetEntry[]>(file, []);
    return Array.isArray(parsed) ? parsed : [];
  }

  listAllPresets(clips: SceneEntryInfo[]): Record<string, PresetEntry[]> {
    const out: Record<string, PresetEntry[]> = {};
    for (const clip of clips) {
      const list = this.listPresetsForClip(clip.projectId, clip.id);
      if (list.length > 0) {
        out[clip.scopeKey] = list;
      }
    }
    return out;
  }

  savePreset(scopeKey: string, entry: PresetEntry, thumbDataUrl?: string): PresetEntry {
    const loc = this.resolveClipStudioDir(scopeKey);
    if (!loc) throw new Error(`Clip not found for preset: ${scopeKey}`);

    const filePath = path.join(loc.studioDir, 'presets.json');
    const list = readJsonSafe<PresetEntry[]>(filePath, []);

    let thumbUrl = entry.thumbUrl;
    if (thumbDataUrl && typeof thumbDataUrl === 'string' && thumbDataUrl.startsWith('data:image/')) {
      const comma = thumbDataUrl.indexOf(',');
      if (comma > 0) {
        const isWebp = thumbDataUrl.startsWith('data:image/webp');
        const ext = isWebp ? '.webp' : '.png';
        const hash = crypto
          .createHash('sha1')
          .update(`${scopeKey}:${entry.name}`)
          .digest('hex')
          .slice(0, 14);
        const thumbName = `${hash}${ext}`;
        const thumbsDir = path.join(loc.studioDir, 'thumbs');
        fs.mkdirSync(thumbsDir, { recursive: true });
        fs.writeFileSync(path.join(thumbsDir, thumbName), Buffer.from(thumbDataUrl.slice(comma + 1), 'base64'));
        thumbUrl = `${buildPresetThumbUrl(loc.projectId, loc.clipId, thumbName)}?v=${Date.now()}`;
      }
    }

    const saved: PresetEntry = {
      ...entry,
      thumbUrl,
      updatedAt: new Date().toISOString()
    };

    const idx = list.findIndex(p => p.name === saved.name);
    if (idx >= 0) list[idx] = saved;
    else list.push(saved);

    writeJsonAtomic(filePath, list);
    return saved;
  }

  deletePreset(scopeKey: string, name: string): void {
    const loc = this.resolveClipStudioDir(scopeKey);
    if (!loc) return;
    const filePath = path.join(loc.studioDir, 'presets.json');
    const list = readJsonSafe<PresetEntry[]>(filePath, []);
    const next = list.filter(p => p.name !== name);
    if (next.length === 0) {
      try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch {
        // ignore
      }
    } else {
      writeJsonAtomic(filePath, next);
    }
  }

  importPresets(incoming: Record<string, PresetEntry[]>): number {
    let importedCount = 0;
    for (const [scopeKey, arr] of Object.entries(incoming || {})) {
      if (!Array.isArray(arr)) continue;
      const loc = this.resolveClipStudioDir(scopeKey);
      if (!loc) continue;
      const filePath = path.join(loc.studioDir, 'presets.json');
      const cur = readJsonSafe<PresetEntry[]>(filePath, []);
      for (const item of arr) {
        if (!item || typeof item.name !== 'string' || !item.name.trim()) continue;
        const idx = cur.findIndex(p => p.name === item.name);
        if (idx >= 0) cur[idx] = item;
        else cur.push(item);
        importedCount++;
      }
      if (cur.length > 0) writeJsonAtomic(filePath, cur);
    }
    return importedCount;
  }

  getPresetThumbFile(projectId: string | null, clipId: string, fileName: string): string | null {
    const clipDir = getClipDir(this.paths, projectId, clipId);
    const thumbsDir = path.join(getClipStudioDir(clipDir), 'thumbs');
    const safeFile = path.basename(fileName);
    const abs = assertInsideDir(thumbsDir, path.join(thumbsDir, safeFile));
    return fs.existsSync(abs) ? abs : null;
  }

  /**
   * Rewrites preset thumb URLs inside a moved clip so they point to its new project/common scope.
   */
  rewriteThumbUrlsAfterMove(clipDir: string, targetProjectId: string | null, targetClipId: string): void {
    const presetFile = path.join(getClipStudioDir(clipDir), 'presets.json');
    if (!fs.existsSync(presetFile)) return;
    const list = readJsonSafe<PresetEntry[]>(presetFile, []);
    if (!Array.isArray(list) || list.length === 0) return;

    const updated = list.map(entry => {
      if (typeof entry.thumbUrl !== 'string') return entry;
      const clean = entry.thumbUrl.split('?')[0];
      const fileName = path.basename(clean);
      if (!fileName) return entry;
      return {
        ...entry,
        thumbUrl: `${buildPresetThumbUrl(targetProjectId, targetClipId, fileName)}?v=${Date.now()}`
      };
    });
    writeJsonAtomic(presetFile, updated);
  }
}
