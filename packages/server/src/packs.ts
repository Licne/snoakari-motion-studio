import fs from 'node:fs';
import path from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import {
  assertInsideDir,
  buildScopeKey,
  getClipDir,
  getClipStudioDir,
  getCompositionFilePath,
  getProjectClipsDir,
  getProjectCompositionsDir,
  readJsonSafe,
  sanitizeFileName,
  sanitizeSlug,
  writeJsonAtomic,
  type WorkspacePaths
} from './paths.js';
import type { AssetRecord, AssetStore } from './assets.js';
import type { PresetAndStateStore } from './presets.js';
import type { ProjectRecord, ProjectStore } from './projects.js';
import { scanScenes } from './scenes.js';

export interface PackExportOptions {
  targetType: 'clip' | 'project';
  projectId?: string | null;
  clipId?: string;
  includePresets: boolean;
  includeResources: boolean;
}

export interface PackExportResult {
  fileName: string;
  relativePath: string;
  outputPath: string;
  bytes: number;
  clipCount: number;
  presetCount: number;
  resourceCount: number;
  compositionCount?: number;
}

export interface PackImportResult {
  targetType: 'clip' | 'project';
  projectId: string | null;
  projectName?: string;
  importedClips: string[];
  importedResources: number;
  importedPresets: number;
  importedCompositions?: string[];
}

interface PackResourceManifestItem {
  scope: 'common' | 'project';
  originalRef: string;
  zipPath: string;
  thumbZipPath?: string;
  record: AssetRecord;
}

interface PackManifest {
  format: 'snoakari-pack';
  version: 1;
  targetType: 'clip' | 'project';
  createdAt: string;
  includePresets: boolean;
  includeResources: boolean;
  project?: ProjectRecord;
  clips: string[];
  compositions?: string[];
  resources: PackResourceManifestItem[];
}

const TEXT_SCAN_EXTS = new Set(['.ts', '.tsx', '.js', '.mjs', '.json']);
const ASSET_REF_REGEX = /asset:\/\/(?:(?:project\/([a-zA-Z0-9_-]+)\/([a-zA-Z0-9_-]+))|(?:common\/([a-zA-Z0-9_-]+))|([a-zA-Z0-9_-]+))/g;

function addDirFilesToZip(
  rootDir: string,
  zipPrefix: string,
  includePresets: boolean,
  entries: Zippable,
  textBuffers: string[]
): void {
  const walk = (curDir: string, relBase: string) => {
    for (const ent of fs.readdirSync(curDir, { withFileTypes: true })) {
      if (ent.name === 'node_modules' || ent.name === '.DS_Store' || ent.name === 'Thumbs.db') continue;
      const abs = path.join(curDir, ent.name);
      const rel = relBase ? `${relBase}/${ent.name}` : ent.name;

      if (ent.isDirectory()) {
        if (ent.name === '.studio') {
          if (!includePresets) continue;
          // Inside .studio, only include presets.json and thumbs/ (skip transient memory.json)
          const presetJson = path.join(abs, 'presets.json');
          if (fs.existsSync(presetJson)) {
            const bytes = fs.readFileSync(presetJson);
            entries[`${zipPrefix}/.studio/presets.json`] = new Uint8Array(bytes);
            textBuffers.push(bytes.toString('utf8'));
          }
          const thumbsDir = path.join(abs, 'thumbs');
          if (fs.existsSync(thumbsDir)) {
            for (const tf of fs.readdirSync(thumbsDir, { withFileTypes: true })) {
              if (!tf.isFile()) continue;
              entries[`${zipPrefix}/.studio/thumbs/${tf.name}`] = new Uint8Array(
                fs.readFileSync(path.join(thumbsDir, tf.name))
              );
            }
          }
          continue;
        }
        walk(abs, rel);
      } else if (ent.isFile()) {
        const bytes = fs.readFileSync(abs);
        entries[`${zipPrefix}/${rel}`] = new Uint8Array(bytes);
        if (TEXT_SCAN_EXTS.has(path.extname(ent.name).toLowerCase())) {
          textBuffers.push(bytes.toString('utf8'));
        }
      }
    }
  };
  walk(rootDir, '');
}

function extractReferencedAssets(texts: string[], assetStore: AssetStore): AssetRecord[] {
  const found = new Map<string, AssetRecord>();
  for (const text of texts) {
    ASSET_REF_REGEX.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = ASSET_REF_REGEX.exec(text)) !== null) {
      let rec: AssetRecord | undefined;
      if (m[1] && m[2]) {
        rec = assetStore.getByScopeAndId(m[1], m[2]);
      } else if (m[3]) {
        rec = assetStore.getByScopeAndId(null, m[3]);
      } else if (m[4]) {
        rec = assetStore.getByScopeAndId(null, m[4]);
      }
      if (rec) found.set(rec.ref, rec);
    }
  }
  return Array.from(found.values());
}

export function exportModularPack(
  paths: WorkspacePaths,
  projectStore: ProjectStore,
  assetStore: AssetStore,
  presetStore: PresetAndStateStore,
  opts: PackExportOptions
): PackExportResult {
  const zipEntries: Zippable = {};
  const scannedTexts: string[] = [];
  const clipIds: string[] = [];
  const compositionIds: string[] = [];
  let presetCount = 0;
  let projectRec: ProjectRecord | undefined;
  let baseFileName = 'snoakari-pack';

  if (opts.targetType === 'project') {
    if (!opts.projectId || opts.projectId === 'common') {
      throw new Error('Project ID is required for project pack export');
    }
    const proj = projectStore.get(opts.projectId);
    if (!proj) throw new Error(`Project not found: ${opts.projectId}`);
    projectRec = proj;
    baseFileName = `project-${sanitizeFileName(proj.id, 'project')}`;
    zipEntries['project.json'] = strToU8(JSON.stringify(proj, null, 2));

    const clips = scanScenes(paths, [proj]).filter(c => c.projectId === proj.id);
    for (const clip of clips) {
      const clipDir = getClipDir(paths, proj.id, clip.id);
      if (!fs.existsSync(clipDir)) continue;
      clipIds.push(clip.id);
      if (opts.includePresets) {
        presetCount += presetStore.listPresetsForClip(proj.id, clip.id).length;
      }
      addDirFilesToZip(clipDir, `clips/${clip.id}`, opts.includePresets, zipEntries, scannedTexts);
    }

    const compDir = getProjectCompositionsDir(paths, proj.id);
    if (fs.existsSync(compDir)) {
      for (const ent of fs.readdirSync(compDir, { withFileTypes: true })) {
        if (!ent.isFile() || !ent.name.endsWith('.json') || ent.name.startsWith('.')) continue;
        const compId = ent.name.slice(0, -5);
        const absFile = assertInsideDir(compDir, path.join(compDir, ent.name));
        const text = fs.readFileSync(absFile, 'utf8');
        zipEntries[`compositions/${compId}.json`] = strToU8(text);
        scannedTexts.push(text);
        compositionIds.push(compId);
      }
    }
  } else {
    const clipId = opts.clipId;
    if (!clipId) throw new Error('Clip ID is required for clip pack export');
    const projId = opts.projectId && opts.projectId !== 'common' ? opts.projectId : null;
    const clipDir = getClipDir(paths, projId, clipId);
    if (!fs.existsSync(clipDir)) {
      throw new Error(`Clip not found: ${projId ? `project/${projId}/${clipId}` : `common/${clipId}`}`);
    }
    baseFileName = `clip-${sanitizeFileName(clipId, 'clip')}`;
    clipIds.push(clipId);
    if (opts.includePresets) {
      presetCount += presetStore.listPresetsForClip(projId, clipId).length;
    }
    addDirFilesToZip(clipDir, `clips/${clipId}`, opts.includePresets, zipEntries, scannedTexts);
  }

  const packagedResources: PackResourceManifestItem[] = [];
  if (opts.includeResources) {
    const resourceMap = new Map<string, AssetRecord>();

    // For project export, include all project-local resources automatically
    if (opts.targetType === 'project' && projectRec) {
      for (const r of assetStore.listScope(projectRec.id)) {
        resourceMap.set(r.ref, r);
      }
    }
    // Always include all referenced resources (both project-local & common)
    for (const r of extractReferencedAssets(scannedTexts, assetStore)) {
      resourceMap.set(r.ref, r);
    }

    for (const rec of resourceMap.values()) {
      const filePath = assetStore.getFilePath(rec);
      if (!fs.existsSync(filePath)) continue;
      const scopeDir = rec.scope === 'project' ? 'project' : 'common';
      const zipPath = `resources/${scopeDir}/${rec.id}${rec.ext}`;
      zipEntries[zipPath] = new Uint8Array(fs.readFileSync(filePath));

      let thumbZipPath: string | undefined;
      const thumbPath = assetStore.getThumbPath(rec);
      if (thumbPath && fs.existsSync(thumbPath)) {
        thumbZipPath = `resources/thumbs/${scopeDir}_${rec.id}${path.extname(thumbPath)}`;
        zipEntries[thumbZipPath] = new Uint8Array(fs.readFileSync(thumbPath));
      }

      packagedResources.push({
        scope: rec.scope,
        originalRef: rec.ref,
        zipPath,
        thumbZipPath,
        record: rec
      });
    }
  }

  const manifest: PackManifest = {
    format: 'snoakari-pack',
    version: 1,
    targetType: opts.targetType,
    createdAt: new Date().toISOString(),
    includePresets: opts.includePresets,
    includeResources: opts.includeResources,
    project: projectRec,
    clips: clipIds,
    compositions: compositionIds.length ? compositionIds : undefined,
    resources: packagedResources
  };
  zipEntries['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));

  const zipped = zipSync(zipEntries, { level: 6 });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const fileName = `${baseFileName}_${stamp}.zip`;
  const outputPath = assertInsideDir(paths.exports, path.join(paths.exports, fileName));
  fs.mkdirSync(paths.exports, { recursive: true });
  fs.writeFileSync(outputPath, zipped);

  return {
    fileName,
    relativePath: `workspace/exports/${fileName}`,
    outputPath,
    bytes: zipped.byteLength,
    clipCount: clipIds.length,
    presetCount,
    resourceCount: packagedResources.length,
    compositionCount: compositionIds.length
  };
}

function assertSafeZipEntryPath(entryPath: string): string {
  const clean = entryPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || clean.includes('..') || /^[a-zA-Z]:/.test(clean)) {
    throw new Error(`Unsafe zip entry path: ${entryPath}`);
  }
  return clean;
}

export async function importModularPack(
  paths: WorkspacePaths,
  projectStore: ProjectStore,
  assetStore: AssetStore,
  presetStore: PresetAndStateStore,
  zipBytes: Uint8Array,
  opts?: { targetProjectId?: string | null; conflictMode?: 'rename' | 'overwrite' }
): Promise<PackImportResult> {
  const files = unzipSync(zipBytes);
  const manifestBytes = files['manifest.json'];
  if (!manifestBytes) {
    throw new Error('Invalid SnoAkari pack: missing manifest.json');
  }
  const manifest = JSON.parse(strFromU8(manifestBytes)) as PackManifest;
  if (!manifest || manifest.format !== 'snoakari-pack') {
    throw new Error('Invalid SnoAkari pack format');
  }

  const conflictMode = opts?.conflictMode === 'overwrite' ? 'overwrite' : 'rename';
  let destProjectId: string | null = null;
  let projectName: string | undefined;

  if (manifest.targetType === 'project') {
    const meta = manifest.project;
    const created = projectStore.create({
      id: meta?.id,
      name: meta?.name || 'Imported Project',
      description: meta?.description,
      defaultWidth: meta?.defaultWidth,
      defaultHeight: meta?.defaultHeight,
      defaultFps: meta?.defaultFps
    });
    destProjectId = created.id;
    projectName = created.name;
  } else {
    destProjectId =
      opts?.targetProjectId && opts.targetProjectId !== 'common' && projectStore.get(opts.targetProjectId)
        ? opts.targetProjectId
        : null;
  }

  // 1. Restore resources (project-local -> destProjectId, common -> common pool with SHA-256 dedup)
  const refReplacements = new Map<string, string>();
  let importedResources = 0;

  for (const item of manifest.resources || []) {
    const safeZipPath = assertSafeZipEntryPath(item.zipPath);
    const data = files[safeZipPath];
    if (!data) continue;

    const targetScope = item.scope === 'project' ? destProjectId : null;
    let thumbDataUrl: string | undefined;
    if (item.thumbZipPath) {
      const safeThumb = assertSafeZipEntryPath(item.thumbZipPath);
      const tBytes = files[safeThumb];
      if (tBytes) {
        const mime = safeThumb.endsWith('.webp') ? 'image/webp' : 'image/png';
        thumbDataUrl = `data:${mime};base64,${Buffer.from(tBytes).toString('base64')}`;
      }
    }

    const installed = await assetStore.addFile({
      buffer: Buffer.from(data),
      originalName: item.record.name || `${item.record.id}${item.record.ext}`,
      mime: item.record.mime,
      kind: item.record.kind,
      projectId: targetScope,
      width: item.record.width,
      height: item.record.height,
      duration: item.record.duration,
      fps: item.record.fps,
      hasAudio: item.record.hasAudio,
      fontFamily: item.record.fontFamily,
      thumbDataUrl
    });

    if (item.originalRef !== installed.ref) {
      refReplacements.set(item.originalRef, installed.ref);
    }
    importedResources++;
  }

  // 2. Restore clips
  const clipsBaseDir = destProjectId ? getProjectClipsDir(paths, destProjectId) : paths.commonClips;
  fs.mkdirSync(clipsBaseDir, { recursive: true });

  const importedClips: string[] = [];
  const clipIdRemap = new Map<string, string>();
  let importedPresets = 0;

  for (const rawClipId of manifest.clips || []) {
    const baseSlug = sanitizeSlug(rawClipId, 'imported-clip');
    let finalClipId = baseSlug;
    if (conflictMode === 'rename') {
      let suffix = 2;
      while (fs.existsSync(path.join(clipsBaseDir, finalClipId))) {
        finalClipId = `${baseSlug}-${suffix++}`;
      }
    }
    const destClipDir = getClipDir(paths, destProjectId, finalClipId);
    fs.mkdirSync(destClipDir, { recursive: true });

    const prefix = `clips/${rawClipId}/`;
    for (const [rawEntryName, entryBytes] of Object.entries(files)) {
      const safeName = assertSafeZipEntryPath(rawEntryName);
      if (!safeName.startsWith(prefix)) continue;
      const rel = safeName.slice(prefix.length);
      if (!rel || rel.endsWith('/')) continue;

      const outFile = assertInsideDir(destClipDir, path.join(destClipDir, ...rel.split('/')));
      fs.mkdirSync(path.dirname(outFile), { recursive: true });

      if (refReplacements.size > 0 && TEXT_SCAN_EXTS.has(path.extname(outFile).toLowerCase())) {
        let text = strFromU8(entryBytes);
        for (const [from, to] of refReplacements.entries()) {
          if (text.includes(from)) text = text.split(from).join(to);
        }
        fs.writeFileSync(outFile, text, 'utf8');
      } else {
        fs.writeFileSync(outFile, entryBytes);
      }
    }

    presetStore.rewriteThumbUrlsAfterMove(destClipDir, destProjectId, finalClipId);
    const presetFile = path.join(getClipStudioDir(destClipDir), 'presets.json');
    if (fs.existsSync(presetFile)) {
      const arr = readJsonSafe<unknown[]>(presetFile, []);
      if (Array.isArray(arr)) importedPresets += arr.length;
    }

    importedClips.push(finalClipId);
    clipIdRemap.set(rawClipId, finalClipId);
  }

  // 3. Restore project compositions (rewriting resource refs & clip scopeKeys)
  const importedCompositions: string[] = [];
  const oldProjectId = manifest.project?.id;
  if (manifest.targetType === 'project' && destProjectId && Array.isArray(manifest.compositions)) {
    const destCompDir = getProjectCompositionsDir(paths, destProjectId);
    fs.mkdirSync(destCompDir, { recursive: true });
    for (const rawCompId of manifest.compositions) {
      const compBytes = files[`compositions/${rawCompId}.json`];
      if (!compBytes) continue;
      let text = strFromU8(compBytes);
      for (const [from, to] of refReplacements.entries()) {
        if (text.includes(from)) text = text.split(from).join(to);
      }
      if (oldProjectId) {
        for (const [oldClipId, newClipId] of clipIdRemap.entries()) {
          const oldKey = `project/${oldProjectId}/${oldClipId}`;
          const newKey = `project/${destProjectId}/${newClipId}`;
          if (text.includes(oldKey)) text = text.split(oldKey).join(newKey);
        }
      }
      try {
        const parsed = JSON.parse(text) as Record<string, unknown>;
        const cleanId = sanitizeSlug(rawCompId, 'composition');
        parsed.id = cleanId;
        parsed.projectId = destProjectId;
        parsed.scopeKey = buildScopeKey(destProjectId, cleanId);
        writeJsonAtomic(getCompositionFilePath(paths, destProjectId, cleanId), parsed);
        importedCompositions.push(cleanId);
      } catch {
        // skip malformed composition JSON
      }
    }
  }

  return {
    targetType: manifest.targetType,
    projectId: destProjectId,
    projectName,
    importedClips,
    importedResources,
    importedPresets,
    importedCompositions
  };
}
