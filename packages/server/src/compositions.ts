import fs from 'node:fs';
import path from 'node:path';
import {
  assertInsideDir,
  buildScopeKey,
  getCompositionFilePath,
  getCompositionsDir,
  parseScopeKey,
  readJsonSafe,
  sanitizeSlug,
  writeJsonAtomic,
  type WorkspacePaths
} from './paths.js';
import type { ProjectRecord } from './projects.js';

export type CompositionTrackKind = 'visual' | 'audio';
export type CompositionItemKind = 'clip' | 'video' | 'image' | 'audio';
export type CompositionTimingMode = 'stretch' | 'loop' | 'hold';
export type CompositionBlendMode = 'source-over' | 'screen' | 'lighter' | 'multiply' | 'overlay';

export interface CompositionItem {
  id: string;
  name: string;
  kind: CompositionItemKind;
  enabled?: boolean;
  start: number;
  duration: number;
  opacity?: number;
  x?: number;
  y?: number;
  scale?: number;
  blendMode?: CompositionBlendMode;
  fit?: 'contain' | 'cover' | 'fill';
  muted?: boolean;
  volume?: number;
  fadeIn?: number;
  fadeOut?: number;
  clipScopeKey?: string;
  presetName?: string;
  params?: Record<string, unknown>;
  timingMode?: CompositionTimingMode;
  loopDuration?: number;
  assetRef?: string;
  mediaOffset?: number;
  loop?: boolean;
}

export interface CompositionTrack {
  id: string;
  name: string;
  kind: CompositionTrackKind;
  enabled: boolean;
  muted?: boolean;
  solo?: boolean;
  locked?: boolean;
  volume?: number;
  opacity?: number;
  items: CompositionItem[];
}

export interface CompositionRecord {
  id: string;
  scopeKey: string;
  projectId: string | null;
  name: string;
  description?: string;
  width: number;
  height: number;
  fps: 24 | 25 | 30 | 60;
  duration: number;
  tracks: CompositionTrack[];
  markers?: Array<{ time: number; label: string | { en: string; zh?: string } }>;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCompositionInput {
  id?: string;
  name: string;
  projectId?: string | null;
  description?: string;
  width?: number;
  height?: number;
  fps?: 24 | 25 | 30 | 60;
  duration?: number;
  tracks?: CompositionTrack[];
}

export type UpdateCompositionPatch = Partial<
  Pick<CompositionRecord, 'name' | 'description' | 'width' | 'height' | 'fps' | 'duration' | 'tracks' | 'markers'>
>;

function createDefaultTracks(): CompositionTrack[] {
  return [
    { id: 'v1', name: 'V1', kind: 'visual', enabled: true, items: [] },
    { id: 'v2', name: 'V2', kind: 'visual', enabled: true, items: [] },
    { id: 'v3', name: 'V3', kind: 'visual', enabled: true, items: [] },
    { id: 'a1', name: 'A1', kind: 'audio', enabled: true, items: [] }
  ];
}

function normalizeFps(raw: unknown): 24 | 25 | 30 | 60 {
  const n = Number(raw);
  if (n === 24 || n === 25 || n === 30 || n === 60) return n;
  return 30;
}

function normalizeItem(raw: Partial<CompositionItem>, idx: number): CompositionItem {
  const kind: CompositionItemKind =
    raw.kind === 'video' || raw.kind === 'image' || raw.kind === 'audio' ? raw.kind : 'clip';
  const start = Number.isFinite(Number(raw.start)) ? Math.max(0, Number(raw.start)) : 0;
  const duration = Number.isFinite(Number(raw.duration)) ? Math.max(0.05, Number(raw.duration)) : 5;
  return {
    ...raw,
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `item_${Date.now().toString(36)}_${idx}`,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : kind,
    kind,
    enabled: raw.enabled !== false,
    start: Math.round(start * 1000) / 1000,
    duration: Math.round(duration * 1000) / 1000
  };
}

function normalizeTracks(rawTracks: unknown): CompositionTrack[] {
  if (!Array.isArray(rawTracks)) return createDefaultTracks();
  return rawTracks.map((raw, idx) => {
    const tr = (raw || {}) as Partial<CompositionTrack>;
    const kind: CompositionTrackKind = tr.kind === 'audio' ? 'audio' : 'visual';
    const items = Array.isArray(tr.items)
      ? tr.items.map((it, i) => normalizeItem((it || {}) as Partial<CompositionItem>, i)).sort((a, b) => a.start - b.start)
      : [];
    return {
      id: typeof tr.id === 'string' && tr.id.trim() ? tr.id.trim() : `${kind === 'audio' ? 'a' : 'v'}${idx + 1}`,
      name: typeof tr.name === 'string' && tr.name.trim() ? tr.name.trim() : `${kind === 'audio' ? 'A' : 'V'}${idx + 1}`,
      kind,
      enabled: tr.enabled !== false,
      muted: Boolean(tr.muted),
      solo: Boolean(tr.solo),
      locked: Boolean(tr.locked),
      volume: typeof tr.volume === 'number' && Number.isFinite(tr.volume) ? Math.max(0, Math.min(2, tr.volume)) : 1,
      opacity: typeof tr.opacity === 'number' && Number.isFinite(tr.opacity) ? Math.max(0, Math.min(1, tr.opacity)) : 1,
      items
    };
  });
}

export class CompositionStore {
  private paths: WorkspacePaths;

  constructor(paths: WorkspacePaths) {
    this.paths = paths;
  }

  private readFromFile(filePath: string, projectId: string | null, id: string): CompositionRecord | null {
    if (!fs.existsSync(filePath)) return null;
    const raw = readJsonSafe<Partial<CompositionRecord> | null>(filePath, null);
    if (!raw || typeof raw !== 'object') return null;
    const stat = fs.statSync(filePath);
    const nowIso = stat.mtime.toISOString();
    return {
      id,
      scopeKey: buildScopeKey(projectId, id),
      projectId,
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id,
      description: typeof raw.description === 'string' ? raw.description : undefined,
      width: typeof raw.width === 'number' && raw.width > 0 ? Math.round(raw.width) : 1920,
      height: typeof raw.height === 'number' && raw.height > 0 ? Math.round(raw.height) : 1080,
      fps: normalizeFps(raw.fps),
      duration: typeof raw.duration === 'number' && Number.isFinite(raw.duration) && raw.duration >= 0.5 ? raw.duration : 15,
      tracks: normalizeTracks(raw.tracks),
      markers: Array.isArray(raw.markers) ? raw.markers : undefined,
      createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : nowIso,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : nowIso
    };
  }

  private scanScope(projectId: string | null): CompositionRecord[] {
    const dir = getCompositionsDir(this.paths, projectId);
    if (!fs.existsSync(dir)) return [];
    const out: CompositionRecord[] = [];
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isFile() || !ent.name.endsWith('.json') || ent.name.startsWith('.')) continue;
      const id = ent.name.slice(0, -5);
      const filePath = assertInsideDir(dir, path.join(dir, ent.name));
      const rec = this.readFromFile(filePath, projectId, id);
      if (rec) out.push(rec);
    }
    return out;
  }

  list(
    projects: ProjectRecord[],
    opts?: { scope?: 'all' | 'common' | 'project'; projectId?: string }
  ): CompositionRecord[] {
    const scope = opts?.scope || 'all';
    const out: CompositionRecord[] = [];

    if (scope === 'common' || scope === 'all') {
      out.push(...this.scanScope(null));
    }
    if (scope === 'project' && opts?.projectId) {
      out.push(...this.scanScope(opts.projectId));
    } else if (scope === 'all') {
      for (const proj of projects) {
        out.push(...this.scanScope(proj.id));
      }
    }

    return out.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '') || a.name.localeCompare(b.name));
  }

  get(scopeKey: string): CompositionRecord | null {
    const parsed = parseScopeKey(scopeKey);
    if (!parsed) return null;
    try {
      const filePath = getCompositionFilePath(this.paths, parsed.projectId, parsed.clipId);
      return this.readFromFile(filePath, parsed.projectId, parsed.clipId);
    } catch {
      return null;
    }
  }

  create(
    input: CreateCompositionInput,
    projectDefaults?: { width?: number; height?: number; fps?: 24 | 25 | 30 | 60 }
  ): CompositionRecord {
    const cleanName = String(input.name || '').trim();
    if (!cleanName) throw new Error('Composition name is required');

    const projectId = input.projectId && input.projectId !== 'common' ? input.projectId : null;
    const dir = getCompositionsDir(this.paths, projectId);
    fs.mkdirSync(dir, { recursive: true });

    const baseSlug = sanitizeSlug(input.id || cleanName, `comp-${Date.now().toString(36)}`);
    let id = baseSlug;
    let suffix = 2;
    while (fs.existsSync(path.join(dir, `${id}.json`))) {
      id = `${baseSlug}-${suffix++}`;
    }

    const now = new Date().toISOString();
    const record: CompositionRecord = {
      id,
      scopeKey: buildScopeKey(projectId, id),
      projectId,
      name: cleanName,
      description: input.description?.trim() || undefined,
      width: Math.max(64, Math.round(input.width || projectDefaults?.width || 1920)),
      height: Math.max(64, Math.round(input.height || projectDefaults?.height || 1080)),
      fps: normalizeFps(input.fps || projectDefaults?.fps || 30),
      duration: Math.max(0.5, Number.isFinite(Number(input.duration)) ? Number(input.duration) : 15),
      tracks: input.tracks ? normalizeTracks(input.tracks) : createDefaultTracks(),
      createdAt: now,
      updatedAt: now
    };

    writeJsonAtomic(getCompositionFilePath(this.paths, projectId, id), record);
    return record;
  }

  update(scopeKey: string, patch: UpdateCompositionPatch): CompositionRecord {
    const existing = this.get(scopeKey);
    if (!existing) throw new Error(`Composition not found: ${scopeKey}`);

    const next: CompositionRecord = {
      ...existing,
      name: patch.name !== undefined && patch.name.trim() ? patch.name.trim() : existing.name,
      description: patch.description !== undefined ? patch.description.trim() || undefined : existing.description,
      width:
        patch.width !== undefined && Number.isFinite(Number(patch.width)) && Number(patch.width) >= 64
          ? Math.round(Number(patch.width))
          : existing.width,
      height:
        patch.height !== undefined && Number.isFinite(Number(patch.height)) && Number(patch.height) >= 64
          ? Math.round(Number(patch.height))
          : existing.height,
      fps: patch.fps !== undefined ? normalizeFps(patch.fps) : existing.fps,
      duration:
        patch.duration !== undefined && Number.isFinite(Number(patch.duration)) && Number(patch.duration) >= 0.5
          ? Math.round(Number(patch.duration) * 100) / 100
          : existing.duration,
      tracks: patch.tracks !== undefined ? normalizeTracks(patch.tracks) : existing.tracks,
      markers: patch.markers !== undefined ? patch.markers : existing.markers,
      updatedAt: new Date().toISOString()
    };

    writeJsonAtomic(getCompositionFilePath(this.paths, existing.projectId, existing.id), next);
    return next;
  }

  duplicate(scopeKey: string, opts?: { newId?: string; newName?: string }): CompositionRecord {
    const existing = this.get(scopeKey);
    if (!existing) throw new Error(`Composition not found: ${scopeKey}`);

    return this.create({
      id: opts?.newId || `${existing.id}-copy`,
      name: opts?.newName?.trim() || `${existing.name} (Copy)`,
      projectId: existing.projectId,
      description: existing.description,
      width: existing.width,
      height: existing.height,
      fps: existing.fps,
      duration: existing.duration,
      tracks: structuredClone(existing.tracks)
    });
  }

  delete(scopeKey: string): void {
    const parsed = parseScopeKey(scopeKey);
    if (!parsed) throw new Error(`Invalid composition key: ${scopeKey}`);
    const filePath = getCompositionFilePath(this.paths, parsed.projectId, parsed.clipId);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  }

  /** Rewrites `clipScopeKey` references across all compositions when a clip moves between scopes. */
  rewriteClipScopeKey(projects: ProjectRecord[], oldScopeKey: string, newScopeKey: string): number {
    if (!oldScopeKey || !newScopeKey || oldScopeKey === newScopeKey) return 0;
    let updatedCount = 0;
    for (const comp of this.list(projects, { scope: 'all' })) {
      let dirty = false;
      for (const tr of comp.tracks) {
        for (const item of tr.items) {
          if (item.kind === 'clip' && item.clipScopeKey === oldScopeKey) {
            item.clipScopeKey = newScopeKey;
            dirty = true;
          }
        }
      }
      if (dirty) {
        comp.updatedAt = new Date().toISOString();
        writeJsonAtomic(getCompositionFilePath(this.paths, comp.projectId, comp.id), comp);
        updatedCount++;
      }
    }
    return updatedCount;
  }

  /** Rewrites `asset://` references inside all compositions when a project resource is promoted to common. */
  rewriteAssetRef(projects: ProjectRecord[], oldRef: string, newRef: string): number {
    if (!oldRef || !newRef || oldRef === newRef) return 0;
    let updatedCount = 0;
    for (const comp of this.list(projects, { scope: 'all' })) {
      const rawJson = JSON.stringify(comp);
      if (!rawJson.includes(oldRef)) continue;
      const replaced = JSON.parse(rawJson.split(oldRef).join(newRef)) as CompositionRecord;
      replaced.updatedAt = new Date().toISOString();
      writeJsonAtomic(getCompositionFilePath(this.paths, comp.projectId, comp.id), replaced);
      updatedCount++;
    }
    return updatedCount;
  }

  /** Moves all compositions inside a deleted project safely back to Common area. */
  moveProjectCompositionsToCommon(projectId: string): number {
    const list = this.scanScope(projectId);
    let moved = 0;
    for (const comp of list) {
      this.create({
        id: comp.id,
        name: comp.name,
        projectId: null,
        description: comp.description,
        width: comp.width,
        height: comp.height,
        fps: comp.fps,
        duration: comp.duration,
        tracks: comp.tracks
      });
      this.delete(comp.scopeKey);
      moved++;
    }
    return moved;
  }
}
