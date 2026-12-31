import fs from 'node:fs';
import path from 'node:path';
import {
  getProjectClipsDir,
  getProjectDir,
  getProjectResourcesDir,
  readJsonSafe,
  sanitizeSlug,
  writeJsonAtomic,
  type WorkspacePaths
} from './paths.js';

export interface ProjectRecord {
  id: string;
  name: string;
  description?: string;
  defaultWidth?: number;
  defaultHeight?: number;
  defaultFps?: 24 | 25 | 30 | 60;
  clipOrder?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateProjectInput {
  id?: string;
  name: string;
  description?: string;
  defaultWidth?: number;
  defaultHeight?: number;
  defaultFps?: 24 | 25 | 30 | 60;
}

export type UpdateProjectPatch = Partial<
  Pick<ProjectRecord, 'name' | 'description' | 'defaultWidth' | 'defaultHeight' | 'defaultFps' | 'clipOrder'>
>;

export class ProjectStore {
  private paths: WorkspacePaths;

  constructor(paths: WorkspacePaths) {
    this.paths = paths;
  }

  private manifestFile(projectId: string): string {
    return path.join(getProjectDir(this.paths, projectId), 'project.json');
  }

  list(): ProjectRecord[] {
    if (!fs.existsSync(this.paths.projects)) return [];
    const out: ProjectRecord[] = [];
    const entries = fs.readdirSync(this.paths.projects, { withFileTypes: true });

    for (const ent of entries) {
      if (!ent.isDirectory() || ent.name.startsWith('.') || ent.name === 'common') continue;
      const rec = this.get(ent.name);
      if (rec) out.push(rec);
    }

    return out.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '') || a.name.localeCompare(b.name));
  }

  get(projectId: string): ProjectRecord | null {
    if (!projectId || projectId === 'common') return null;
    let dir: string;
    try {
      dir = getProjectDir(this.paths, projectId);
    } catch {
      return null;
    }
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return null;

    const file = this.manifestFile(projectId);
    const raw = readJsonSafe<Partial<ProjectRecord> | null>(file, null);
    const stat = fs.statSync(dir);
    const nowIso = stat.mtime.toISOString();

    return {
      id: projectId,
      name: typeof raw?.name === 'string' && raw.name.trim() ? raw.name.trim() : projectId,
      description: typeof raw?.description === 'string' ? raw.description : undefined,
      defaultWidth: typeof raw?.defaultWidth === 'number' && raw.defaultWidth > 0 ? raw.defaultWidth : undefined,
      defaultHeight: typeof raw?.defaultHeight === 'number' && raw.defaultHeight > 0 ? raw.defaultHeight : undefined,
      defaultFps: raw?.defaultFps && [24, 25, 30, 60].includes(raw.defaultFps) ? raw.defaultFps : undefined,
      clipOrder: Array.isArray(raw?.clipOrder) ? raw.clipOrder.filter(v => typeof v === 'string') : undefined,
      createdAt: typeof raw?.createdAt === 'string' ? raw.createdAt : nowIso,
      updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : nowIso
    };
  }

  create(input: CreateProjectInput): ProjectRecord {
    const cleanName = String(input.name || '').trim();
    if (!cleanName) throw new Error('Project name is required');

    const baseSlug = sanitizeSlug(input.id || cleanName, `proj-${Date.now().toString(36)}`);
    let id = baseSlug === 'common' ? 'project-1' : baseSlug;
    let suffix = 2;
    while (fs.existsSync(path.join(this.paths.projects, id))) {
      id = `${baseSlug}-${suffix++}`;
    }

    const dir = getProjectDir(this.paths, id);
    fs.mkdirSync(getProjectClipsDir(this.paths, id), { recursive: true });
    fs.mkdirSync(getProjectResourcesDir(this.paths, id), { recursive: true });

    const now = new Date().toISOString();
    const record: ProjectRecord = {
      id,
      name: cleanName,
      description: input.description?.trim() || undefined,
      defaultWidth: input.defaultWidth,
      defaultHeight: input.defaultHeight,
      defaultFps: input.defaultFps,
      clipOrder: [],
      createdAt: now,
      updatedAt: now
    };
    writeJsonAtomic(path.join(dir, 'project.json'), record);
    return record;
  }

  update(projectId: string, patch: UpdateProjectPatch): ProjectRecord {
    const existing = this.get(projectId);
    if (!existing) throw new Error(`Project not found: ${projectId}`);

    const next: ProjectRecord = {
      ...existing,
      name: patch.name !== undefined && patch.name.trim() ? patch.name.trim() : existing.name,
      description: patch.description !== undefined ? patch.description.trim() || undefined : existing.description,
      defaultWidth: patch.defaultWidth !== undefined ? patch.defaultWidth || undefined : existing.defaultWidth,
      defaultHeight: patch.defaultHeight !== undefined ? patch.defaultHeight || undefined : existing.defaultHeight,
      defaultFps: patch.defaultFps !== undefined ? patch.defaultFps : existing.defaultFps,
      clipOrder: patch.clipOrder !== undefined ? patch.clipOrder : existing.clipOrder,
      updatedAt: new Date().toISOString()
    };
    writeJsonAtomic(this.manifestFile(projectId), next);
    return next;
  }

  removeFolder(projectId: string): void {
    const dir = getProjectDir(this.paths, projectId);
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
}
