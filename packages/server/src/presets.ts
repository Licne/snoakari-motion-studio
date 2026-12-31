import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readJsonSafe, sanitizeFileName, writeJsonAtomic, type WorkspacePaths } from './paths.js';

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

export class PresetAndStateStore {
  private paths: WorkspacePaths;

  constructor(paths: WorkspacePaths) {
    this.paths = paths;
  }

  getWorkspaceState(): {
    prefs: Record<string, unknown>;
    pinnedIds: string[];
    memory: Record<string, SceneMemory>;
  } {
    const state = readJsonSafe<WorkspaceStateFile>(this.paths.stateFile, { prefs: {}, pinnedIds: [] });
    const memory = readJsonSafe<Record<string, SceneMemory>>(this.paths.memoryFile, {});
    return {
      prefs: state.prefs && typeof state.prefs === 'object' ? state.prefs : {},
      pinnedIds: Array.isArray(state.pinnedIds) ? state.pinnedIds : [],
      memory: memory && typeof memory === 'object' ? memory : {}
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

  saveSceneMemory(sceneId: string, memory: SceneMemory): void {
    const all = readJsonSafe<Record<string, SceneMemory>>(this.paths.memoryFile, {});
    all[sceneId] = memory;
    writeJsonAtomic(this.paths.memoryFile, all);
  }

  deleteSceneMemory(sceneId: string): void {
    const all = readJsonSafe<Record<string, SceneMemory>>(this.paths.memoryFile, {});
    delete all[sceneId];
    writeJsonAtomic(this.paths.memoryFile, all);
  }

  private presetFileFor(sceneId: string): string {
    const safe = sanitizeFileName(sceneId, 'scene');
    return path.join(this.paths.presets, `${safe}.json`);
  }

  listAllPresets(): Record<string, PresetEntry[]> {
    const out: Record<string, PresetEntry[]> = {};
    if (!fs.existsSync(this.paths.presets)) return out;
    const files = fs.readdirSync(this.paths.presets, { withFileTypes: true });
    for (const f of files) {
      if (!f.isFile() || !f.name.endsWith('.json') || f.name.startsWith('_')) continue;
      const sceneId = f.name.slice(0, -5);
      const parsed = readJsonSafe<PresetEntry[]>(path.join(this.paths.presets, f.name), []);
      if (Array.isArray(parsed) && parsed.length > 0) {
        out[sceneId] = parsed;
      }
    }
    return out;
  }

  savePreset(sceneId: string, entry: PresetEntry, thumbDataUrl?: string): PresetEntry {
    const filePath = this.presetFileFor(sceneId);
    const list = readJsonSafe<PresetEntry[]>(filePath, []);

    let thumbUrl = entry.thumbUrl;
    if (thumbDataUrl && typeof thumbDataUrl === 'string' && thumbDataUrl.startsWith('data:image/')) {
      const comma = thumbDataUrl.indexOf(',');
      if (comma > 0) {
        const isWebp = thumbDataUrl.startsWith('data:image/webp');
        const ext = isWebp ? '.webp' : '.png';
        const hash = crypto
          .createHash('sha1')
          .update(`${sceneId}:${entry.name}`)
          .digest('hex')
          .slice(0, 14);
        const thumbName = `${hash}${ext}`;
        const thumbAbs = path.join(this.paths.presetThumbs, thumbName);
        fs.mkdirSync(this.paths.presetThumbs, { recursive: true });
        fs.writeFileSync(thumbAbs, Buffer.from(thumbDataUrl.slice(comma + 1), 'base64'));
        thumbUrl = `/api/presets/thumbs/${thumbName}?v=${Date.now()}`;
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

  deletePreset(sceneId: string, name: string): void {
    const filePath = this.presetFileFor(sceneId);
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
    for (const [sceneId, arr] of Object.entries(incoming || {})) {
      if (!Array.isArray(arr)) continue;
      const filePath = this.presetFileFor(sceneId);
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
}
