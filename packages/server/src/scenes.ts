import fs from 'node:fs';
import path from 'node:path';
import {
  assertInsideDir,
  buildScopeKey,
  getClipDir,
  getProjectClipsDir,
  moveDirSafe,
  parseScopeKey,
  sanitizeSlug,
  type WorkspacePaths
} from './paths.js';
import type { AssetStore, AssetRecord } from './assets.js';
import type { PresetAndStateStore } from './presets.js';
import type { ProjectRecord } from './projects.js';

export interface SceneEntryInfo {
  id: string;
  scopeKey: string;
  projectId: string | null;
  kind: 'module' | 'legacy';
  entry: string;
  legacyAssets: string[];
  dirPath: string;
}

const MODULE_ENTRIES = ['index.ts', 'index.tsx', 'index.mjs', 'index.js'];
const TEXT_REWRITE_EXTS = new Set(['.ts', '.tsx', '.js', '.mjs', '.json']);

function listJsFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter(d => d.isFile() && d.name.toLowerCase().endsWith('.js'))
    .map(d => d.name)
    .sort((a, b) => a.localeCompare(b));
}

function scanClipsInDir(
  clipsDir: string,
  projectId: string | null,
  clipOrder?: string[]
): SceneEntryInfo[] {
  if (!fs.existsSync(clipsDir)) return [];

  const orderMap = new Map<string, number>();
  if (Array.isArray(clipOrder)) {
    clipOrder.forEach((id, idx) => orderMap.set(id, idx));
  }

  const subdirs = fs
    .readdirSync(clipsDir, { withFileTypes: true })
    .filter(d => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'assets')
    .map(d => d.name)
    .sort((a, b) => {
      const oa = orderMap.has(a) ? orderMap.get(a)! : Number.MAX_SAFE_INTEGER;
      const ob = orderMap.has(b) ? orderMap.get(b)! : Number.MAX_SAFE_INTEGER;
      if (oa !== ob) return oa - ob;
      if (!projectId && a === 'demo-snoakari') return -1;
      if (!projectId && b === 'demo-snoakari') return 1;
      return a.localeCompare(b);
    });

  const entries: SceneEntryInfo[] = [];

  for (const dirName of subdirs) {
    const folder = path.join(clipsDir, dirName);
    const scopeKey = buildScopeKey(projectId, dirName);
    const modEntry = MODULE_ENTRIES.find(name => fs.existsSync(path.join(folder, name)));

    if (modEntry) {
      const urlPrefix = projectId
        ? `/@snoakari-clips/project/${encodeURIComponent(projectId)}/${encodeURIComponent(dirName)}`
        : `/@snoakari-clips/common/${encodeURIComponent(dirName)}`;
      entries.push({
        id: dirName,
        scopeKey,
        projectId,
        kind: 'module',
        entry: `${urlPrefix}/${modEntry}`,
        legacyAssets: [],
        dirPath: folder
      });
      continue;
    }

    const legacyScene = path.join(folder, 'scene.js');
    if (fs.existsSync(legacyScene)) {
      const rawPrefix = projectId
        ? `/api/clips/raw/project/${encodeURIComponent(projectId)}/${encodeURIComponent(dirName)}`
        : `/api/clips/raw/common/${encodeURIComponent(dirName)}`;
      const localAssets = listJsFiles(path.join(folder, 'assets')).map(
        af => `${rawPrefix}/assets/${encodeURIComponent(af)}`
      );
      entries.push({
        id: dirName,
        scopeKey,
        projectId,
        kind: 'legacy',
        entry: `${rawPrefix}/scene.js`,
        legacyAssets: localAssets,
        dirPath: folder
      });
    }
  }

  return entries;
}

export function scanScenes(paths: WorkspacePaths, projects?: ProjectRecord[]): SceneEntryInfo[] {
  const entries: SceneEntryInfo[] = [];

  // 1. Common clips
  entries.push(...scanClipsInDir(paths.commonClips, null));

  // 2. Project clips
  if (fs.existsSync(paths.projects)) {
    const projectMap = new Map((projects || []).map(p => [p.id, p]));
    const dirs = fs
      .readdirSync(paths.projects, { withFileTypes: true })
      .filter(d => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'common')
      .map(d => d.name)
      .sort((a, b) => a.localeCompare(b));

    for (const projId of dirs) {
      const clipsDir = getProjectClipsDir(paths, projId);
      entries.push(...scanClipsInDir(clipsDir, projId, projectMap.get(projId)?.clipOrder));
    }
  }

  return entries;
}

function buildClipTemplate(
  id: string,
  displayName: string,
  template: 'basic' | 'shader' | 'sequence'
): string {
  if (template === 'sequence') {
    return `import { defineSequence } from '@snoakari/core';

export default defineSequence({
  meta: {
    id: ${JSON.stringify(id)},
    name: { en: ${JSON.stringify(displayName)}, zh: ${JSON.stringify(displayName)} },
    category: { en: 'Sequence', zh: '多镜长片' },
    width: 1920,
    height: 1080,
    defaultDuration: 8,
    defaultLoop: true
  },
  schema: [
    { key: 'title', label: { en: 'Title', zh: '主标题' }, type: 'text', default: ${JSON.stringify(displayName)} },
    { key: 'accent', label: { en: 'Accent Color', zh: '主题色' }, type: 'color', default: '#6366f1' }
  ],
  shots: [
    {
      id: 'shot-1',
      name: { en: 'Opening', zh: '开场' },
      duration: 4,
      render(ctx, shot, params, lib) {
        const p = lib.ease.outCubic(Math.min(1, shot.localTime / 0.8));
        ctx.save();
        ctx.fillStyle = String(params.accent || '#6366f1');
        ctx.globalAlpha = p;
        ctx.font = \`700 \${Math.round(86 * lib.scaleRef)}px "Inter", "Microsoft YaHei", sans-serif\`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(params.title || ''), lib.width * 0.5, lib.height * 0.5 + (1 - p) * 32);
        ctx.restore();
      }
    },
    {
      id: 'shot-2',
      name: { en: 'Outro', zh: '落版' },
      duration: 4,
      transitionIn: { type: 'crossfade', duration: 0.5 },
      render(ctx, shot, params, lib) {
        const p = lib.ease.outCubic(Math.min(1, shot.localTime / 0.8));
        ctx.save();
        ctx.fillStyle = '#f8fafc';
        ctx.globalAlpha = p;
        ctx.font = \`600 \${Math.round(54 * lib.scaleRef)}px "Inter", "Microsoft YaHei", sans-serif\`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(\`\${String(params.title || '')} · 02\`, lib.width * 0.5, lib.height * 0.5);
        ctx.restore();
      }
    }
  ]
});
`;
  }

  if (template === 'shader') {
    return `import { defineScene } from '@snoakari/core';

const FRAG = \`#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform vec2 u_resolution;
uniform float u_time;
uniform vec3 u_color;

void main() {
  vec2 uv = (v_uv - 0.5) * vec2(u_resolution.x / max(1.0, u_resolution.y), 1.0);
  float d = length(uv);
  float ring = smoothstep(0.36, 0.34, d) - smoothstep(0.32, 0.30, d);
  float glow = exp(-d * 4.5) * (0.65 + 0.25 * sin(u_time * 3.0));
  vec3 col = u_color * (glow + ring * 1.4);
  float alpha = clamp(glow + ring, 0.0, 1.0);
  fragColor = vec4(col, alpha);
}
\`;

export default defineScene({
  meta: {
    id: ${JSON.stringify(id)},
    name: { en: ${JSON.stringify(displayName)}, zh: ${JSON.stringify(displayName)} },
    category: { en: 'WebGL2 Shader', zh: '着色器动效' },
    width: 1920,
    height: 1080,
    defaultDuration: 5,
    defaultLoop: true
  },
  schema: [
    { key: 'color', label: { en: 'Glow Color', zh: '发光颜色' }, type: 'color', default: '#818cf8' }
  ],
  render(ctx, t, duration, params, lib) {
    const shader = lib.createShaderLayer(FRAG, { key: 'main' });
    shader.renderTo(ctx, {
      t,
      duration,
      uniforms: {
        u_color: lib.hexToRgb01(String(params.color || '#818cf8'))
      }
    });
  }
});
`;
  }

  return `import { defineScene } from '@snoakari/core';

export default defineScene({
  meta: {
    id: ${JSON.stringify(id)},
    name: { en: ${JSON.stringify(displayName)}, zh: ${JSON.stringify(displayName)} },
    category: { en: 'Motion Graphic', zh: '动效片段' },
    width: 1920,
    height: 1080,
    defaultDuration: 5,
    defaultLoop: true
  },
  schema: [
    { key: 'title', label: { en: 'Title', zh: '主标题' }, type: 'text', default: ${JSON.stringify(displayName)} },
    { key: 'accent', label: { en: 'Accent Color', zh: '主题色' }, type: 'color', default: '#a5b4fc' }
  ],
  render(ctx, t, duration, params, lib) {
    const p = lib.ease.outExpo(Math.min(1, t / 0.9));
    const exit = lib.ease.inCubic(Math.max(0, (t - (duration - 0.6)) / 0.6));
    const alpha = Math.max(0, p * (1 - exit));

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = String(params.accent || '#a5b4fc');
    ctx.font = \`700 \${Math.round(88 * lib.scaleRef)}px "Inter", "Microsoft YaHei", sans-serif\`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(params.title || ''), lib.width * 0.5, lib.height * 0.5 + (1 - p) * 28);
    ctx.restore();
  }
});
`;
}

export function createClip(
  paths: WorkspacePaths,
  input: {
    id: string;
    name?: string;
    projectId?: string | null;
    template?: 'basic' | 'shader' | 'sequence';
  }
): SceneEntryInfo {
  const cleanSlug = sanitizeSlug(input.id, `clip-${Date.now().toString(36)}`);
  const targetProject = input.projectId && input.projectId !== 'common' ? input.projectId : null;
  const baseDir = targetProject ? getProjectClipsDir(paths, targetProject) : paths.commonClips;
  fs.mkdirSync(baseDir, { recursive: true });

  let finalId = cleanSlug;
  let suffix = 2;
  while (fs.existsSync(path.join(baseDir, finalId))) {
    finalId = `${cleanSlug}-${suffix++}`;
  }

  const clipDir = getClipDir(paths, targetProject, finalId);
  fs.mkdirSync(clipDir, { recursive: true });
  const displayName = (input.name || finalId).trim();
  const code = buildClipTemplate(finalId, displayName, input.template || 'basic');
  fs.writeFileSync(path.join(clipDir, 'index.ts'), code, 'utf8');

  const urlPrefix = targetProject
    ? `/@snoakari-clips/project/${encodeURIComponent(targetProject)}/${encodeURIComponent(finalId)}`
    : `/@snoakari-clips/common/${encodeURIComponent(finalId)}`;

  return {
    id: finalId,
    scopeKey: buildScopeKey(targetProject, finalId),
    projectId: targetProject,
    kind: 'module',
    entry: `${urlPrefix}/index.ts`,
    legacyAssets: [],
    dirPath: clipDir
  };
}

function collectTextFilesRecursive(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules' || ent.name === 'thumbs') continue;
      collectTextFilesRecursive(abs, out);
    } else if (ent.isFile() && TEXT_REWRITE_EXTS.has(path.extname(ent.name).toLowerCase())) {
      out.push(abs);
    }
  }
  return out;
}

function replaceAllInClipFiles(clipDir: string, replacements: Map<string, string>): boolean {
  if (replacements.size === 0) return false;
  let touched = false;
  for (const file of collectTextFilesRecursive(clipDir)) {
    let text = fs.readFileSync(file, 'utf8');
    let changed = false;
    for (const [from, to] of replacements.entries()) {
      if (text.includes(from)) {
        text = text.split(from).join(to);
        changed = true;
      }
    }
    if (changed) {
      fs.writeFileSync(file, text, 'utf8');
      touched = true;
    }
  }
  return touched;
}

/**
 * Moves a clip folder (code + .studio presets/thumbs/memory) cleanly between Common and Projects,
 * automatically migrating any referenced project-local resources so zero links break.
 */
export function moveClip(
  paths: WorkspacePaths,
  assetStore: AssetStore,
  presetStore: PresetAndStateStore,
  scopeKey: string,
  targetProjectId: string | null
): { entry: SceneEntryInfo; migratedResources: number } {
  const parsed = parseScopeKey(scopeKey);
  if (!parsed) throw new Error(`Invalid clip scopeKey: ${scopeKey}`);

  const srcProject = parsed.projectId;
  const destProject = targetProjectId && targetProjectId !== 'common' ? targetProjectId : null;
  const srcDir = getClipDir(paths, srcProject, parsed.clipId);
  if (!fs.existsSync(srcDir)) {
    throw new Error(`Clip not found: ${scopeKey}`);
  }

  if (srcProject === destProject) {
    const existing = scanScenes(paths).find(s => s.scopeKey === scopeKey);
    if (!existing) throw new Error(`Clip not found: ${scopeKey}`);
    return { entry: existing, migratedResources: 0 };
  }

  const destBase = destProject ? getProjectClipsDir(paths, destProject) : paths.commonClips;
  fs.mkdirSync(destBase, { recursive: true });

  let destId = parsed.clipId;
  let suffix = 2;
  while (fs.existsSync(path.join(destBase, destId))) {
    destId = `${parsed.clipId}-${suffix++}`;
  }

  const destDir = getClipDir(paths, destProject, destId);
  moveDirSafe(srcDir, destDir);

  let migratedResources = 0;
  if (srcProject) {
    const refRegex = new RegExp(`asset://project/${srcProject.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/([a-zA-Z0-9_-]+)`, 'g');
    const foundIds = new Set<string>();
    for (const file of collectTextFilesRecursive(destDir)) {
      const content = fs.readFileSync(file, 'utf8');
      let m: RegExpExecArray | null;
      refRegex.lastIndex = 0;
      while ((m = refRegex.exec(content)) !== null) {
        if (m[1]) foundIds.add(m[1]);
      }
    }

    const replacements = new Map<string, string>();
    for (const assetId of foundIds) {
      const srcAsset = assetStore.getByScopeAndId(srcProject, assetId);
      if (!srcAsset) continue;
      const copied = assetStore.copyAssetToScope(srcAsset, destProject);
      replacements.set(srcAsset.ref, copied.ref);
      migratedResources++;
    }
    replaceAllInClipFiles(destDir, replacements);
  }

  presetStore.rewriteThumbUrlsAfterMove(destDir, destProject, destId);

  const newScopeKey = buildScopeKey(destProject, destId);
  const entry = scanScenes(paths).find(s => s.scopeKey === newScopeKey);
  if (!entry) throw new Error(`Moved clip could not be scanned at ${newScopeKey}`);
  return { entry, migratedResources };
}

export function duplicateClip(
  paths: WorkspacePaths,
  presetStore: PresetAndStateStore,
  scopeKey: string,
  opts?: { newId?: string; newName?: string; includePresets?: boolean }
): SceneEntryInfo {
  const parsed = parseScopeKey(scopeKey);
  if (!parsed) throw new Error(`Invalid clip scopeKey: ${scopeKey}`);

  const srcProject = parsed.projectId;
  const srcDir = getClipDir(paths, srcProject, parsed.clipId);
  if (!fs.existsSync(srcDir)) {
    throw new Error(`Clip not found: ${scopeKey}`);
  }

  const baseDir = srcProject ? getProjectClipsDir(paths, srcProject) : paths.commonClips;
  fs.mkdirSync(baseDir, { recursive: true });

  const requestedSlug = opts?.newId
    ? sanitizeSlug(opts.newId, `${parsed.clipId}-copy`)
    : sanitizeSlug(`${parsed.clipId}-copy`, `${parsed.clipId}-copy`);
  let destId = requestedSlug;
  let suffix = 2;
  while (fs.existsSync(path.join(baseDir, destId))) {
    destId = `${requestedSlug}-${suffix++}`;
  }

  const destDir = getClipDir(paths, srcProject, destId);
  fs.cpSync(srcDir, destDir, { recursive: true });

  if (opts?.includePresets === false) {
    const studioDir = path.join(destDir, '.studio');
    if (fs.existsSync(studioDir)) {
      fs.rmSync(studioDir, { recursive: true, force: true });
    }
  } else {
    presetStore.rewriteThumbUrlsAfterMove(destDir, srcProject, destId);
  }

  // Update meta.id (and display name) cleanly in the entry file so the clone stands apart immediately
  const entryName = [...MODULE_ENTRIES, 'scene.js'].find(f => fs.existsSync(path.join(destDir, f)));
  if (entryName) {
    const entryFile = path.join(destDir, entryName);
    let srcText = fs.readFileSync(entryFile, 'utf8');
    const escapedOldId = parsed.clipId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    srcText = srcText.replace(
      new RegExp(`(\\bid\\s*:\\s*)(['"])${escapedOldId}\\2`),
      `$1${JSON.stringify(destId)}`
    );
    if (opts?.newName && opts.newName.trim()) {
      const displayName = opts.newName.trim();
      srcText = srcText.replace(
        /(\bname\s*:\s*)(\{[^}\n]*\}|['"][^'"\n]*['"])/,
        `$1{ en: ${JSON.stringify(displayName)}, zh: ${JSON.stringify(displayName)} }`
      );
    } else {
      srcText = srcText.replace(
        /(\bname\s*:\s*\{\s*en\s*:\s*)(['"])([^'"\n]+)\2(\s*,\s*zh\s*:\s*)(['"])([^'"\n]+)\5(\s*\})/,
        `$1$2$3 (Copy)$2$4$5$6 副本$5$7`
      );
    }
    fs.writeFileSync(entryFile, srcText, 'utf8');
  }

  const newScopeKey = buildScopeKey(srcProject, destId);
  const entry = scanScenes(paths).find(s => s.scopeKey === newScopeKey);
  if (!entry) throw new Error(`Duplicated clip could not be scanned at ${newScopeKey}`);
  return entry;
}

export function deleteClip(paths: WorkspacePaths, scopeKey: string): void {
  const parsed = parseScopeKey(scopeKey);
  if (!parsed) throw new Error(`Invalid clip scopeKey: ${scopeKey}`);
  const dir = getClipDir(paths, parsed.projectId, parsed.clipId);
  if (!fs.existsSync(dir)) return;
  fs.rmSync(dir, { recursive: true, force: true });
}

/**
 * Promotes a project-local resource into Common (`workspace/common/resources/`),
 * rewrites all references inside the project's clips (source + presets + memory),
 * and deletes the old project-local duplicate.
 */
export function promoteProjectAssetToCommon(
  paths: WorkspacePaths,
  assetStore: AssetStore,
  projectId: string,
  assetId: string
): { asset: AssetRecord; oldRef: string; newRef: string; updatedClips: number } {
  const srcAsset = assetStore.getByScopeAndId(projectId, assetId);
  if (!srcAsset) {
    throw new Error(`Project resource not found: ${projectId}/${assetId}`);
  }

  const promoted = assetStore.copyAssetToScope(srcAsset, null);
  const oldRef = srcAsset.ref;
  const newRef = promoted.ref;
  const replacements = new Map<string, string>([[oldRef, newRef]]);

  let updatedClips = 0;
  const clipsDir = getProjectClipsDir(paths, projectId);
  if (fs.existsSync(clipsDir)) {
    for (const ent of fs.readdirSync(clipsDir, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
      const clipDir = assertInsideDir(clipsDir, path.join(clipsDir, ent.name));
      if (replaceAllInClipFiles(clipDir, replacements)) {
        updatedClips++;
      }
    }
  }

  assetStore.delete(assetId, projectId);
  return { asset: promoted, oldRef, newRef, updatedClips };
}
