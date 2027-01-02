import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { streamSSE } from 'hono/streaming';
import { serve } from '@hono/node-server';
import chokidar from 'chokidar';
import { assertInsideDir, getClipDir, resolveWorkspacePaths } from './paths.js';
import { ProjectStore, type CreateProjectInput, type UpdateProjectPatch } from './projects.js';
import {
  createClip,
  deleteClip,
  duplicateClip,
  moveClip,
  promoteProjectAssetToCommon,
  scanScenes
} from './scenes.js';
import { AssetStore, type AssetKind, type AssetRecord } from './assets.js';
import { PresetAndStateStore, type PresetEntry, type SceneMemory } from './presets.js';
import { exportModularPack, importModularPack, type PackExportOptions } from './packs.js';
import { FfmpegManager, type FfmpegInstallMethod } from './ffmpeg.js';
import { ExportJobManager, revealPathInOsExplorer, type ExportFormat } from './exports.js';
import { AgentBridgeManager } from './agent.js';
import { ServerAudioAnalyzer, type AudioAnalyzeOptions } from './audioAnalysis.js';
import {
  CompositionStore,
  type CreateCompositionInput,
  type UpdateCompositionPatch
} from './compositions.js';

const paths = resolveWorkspacePaths();
const projectStore = new ProjectStore(paths);
const assetStore = new AssetStore(paths);
const presetStore = new PresetAndStateStore(paths);
const compositionStore = new CompositionStore(paths);

const app = new Hono();
app.use('/api/*', cors());

// ---------------------------------------------------------------------------
// SSE Live Workspace Sync (used by both Studio UI and external AI CLI flows)
// ---------------------------------------------------------------------------
type SseSender = (event: string, data: Record<string, unknown>) => void;
const sseClients = new Set<SseSender>();

function broadcastWorkspaceEvent(event: string, data: Record<string, unknown>): void {
  for (const send of sseClients) {
    send(event, { ...data, ts: Date.now() });
  }
}

const ffmpegManager = new FfmpegManager(paths, presetStore, () => {
  broadcastWorkspaceEvent('workspace-changed', { reason: 'capabilities-changed' });
});
const exportManager = new ExportJobManager(paths, ffmpegManager);
const agentBridge = new AgentBridgeManager(paths);
const audioAnalyzer = new ServerAudioAnalyzer(ffmpegManager);

const watcher = chokidar.watch([paths.commonClips, paths.commonCompositions, paths.projects], {
  ignoreInitial: true,
  depth: 5,
  ignored: (p: string) => {
    const norm = p.replace(/\\/g, '/');
    return (
      norm.endsWith('.tmp') ||
      norm.includes('/.studio/') ||
      norm.endsWith('/.studio') ||
      norm.includes('/resources/') ||
      norm.endsWith('/resources') ||
      norm.includes('/thumbs/') ||
      norm.includes('/node_modules/')
    );
  }
});

let watchTimer: NodeJS.Timeout | null = null;
const scheduleWatchBroadcast = (eventType: string, changedPath: string) => {
  const rel = path.relative(paths.root, changedPath).replace(/\\/g, '/');
  if (watchTimer) clearTimeout(watchTimer);
  watchTimer = setTimeout(() => {
    watchTimer = null;
    broadcastWorkspaceEvent('scenes-changed', { type: eventType, file: rel });
    broadcastWorkspaceEvent('workspace-changed', { reason: 'fs', type: eventType, file: rel });
  }, 120);
};

watcher.on('add', p => scheduleWatchBroadcast('add', p));
watcher.on('unlink', p => scheduleWatchBroadcast('unlink', p));
watcher.on('addDir', p => scheduleWatchBroadcast('addDir', p));
watcher.on('unlinkDir', p => scheduleWatchBroadcast('unlinkDir', p));

function listAllClips() {
  return scanScenes(paths, projectStore.list());
}

// ---------------------------------------------------------------------------
// Health, Capabilities & SSE Events
// ---------------------------------------------------------------------------
app.get('/api/health', c => {
  const projects = projectStore.list();
  const clips = scanScenes(paths, projects);
  const compositions = compositionStore.list(projects, { scope: 'all' });
  return c.json({
    ok: true,
    workspace: paths.root,
    projectsCount: projects.length,
    scenesCount: clips.length,
    clipsCount: clips.length,
    compositionsCount: compositions.length,
    connectedClients: sseClients.size,
    diagnosticsCount: agentBridge.getDiagnosticsCount(),
    capabilities: exportManager.getCapabilities()
  });
});

// ---------------------------------------------------------------------------
// Live Studio Telemetry & Agent Visual Self-Check / Render RPC Bridge
// ---------------------------------------------------------------------------
app.get('/api/telemetry', c => {
  return c.json({ telemetry: agentBridge.getTelemetry(sseClients.size) });
});

app.post('/api/telemetry', async c => {
  try {
    const body = (await c.req.json()) as Record<string, unknown>;
    agentBridge.updateTelemetry(body || {});
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.post('/api/agent/snapshot', async c => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const timeoutMs = Math.min(120_000, Math.max(5_000, Number(body.timeoutMs) || 35_000));
    const result = await agentBridge.dispatchCommand({
      action: 'snapshot',
      payload: body,
      timeoutMs,
      getConnectedClients: () => sseClients.size,
      broadcast: broadcastWorkspaceEvent
    });
    return c.json({ ok: true, ...result });
  } catch (err) {
    const code = err instanceof Error && 'code' in err ? String((err as { code?: string }).code) : undefined;
    return c.json(
      {
        ok: false,
        no_studio_client: code === 'NO_STUDIO_CLIENT',
        error: err instanceof Error ? err.message : String(err)
      },
      code === 'NO_STUDIO_CLIENT' ? 503 : 500
    );
  }
});

app.post('/api/agent/export', async c => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const timeoutMs = Math.min(600_000, Math.max(10_000, Number(body.timeoutMs) || 240_000));
    const result = await agentBridge.dispatchCommand({
      action: 'export',
      payload: body,
      timeoutMs,
      getConnectedClients: () => sseClients.size,
      broadcast: broadcastWorkspaceEvent
    });
    return c.json({ ok: true, ...result });
  } catch (err) {
    const code = err instanceof Error && 'code' in err ? String((err as { code?: string }).code) : undefined;
    return c.json(
      {
        ok: false,
        no_studio_client: code === 'NO_STUDIO_CLIENT',
        error: err instanceof Error ? err.message : String(err)
      },
      code === 'NO_STUDIO_CLIENT' ? 503 : 500
    );
  }
});

app.post('/api/agent/commands/:reqId/claim', c => {
  const claimed = agentBridge.claimCommand(c.req.param('reqId'));
  return c.json({ claimed });
});

app.post('/api/agent/commands/:reqId/result', async c => {
  try {
    const reqId = c.req.param('reqId');
    const contentType = c.req.header('content-type') || '';
    if (contentType.includes('multipart/form-data')) {
      const form = await c.req.formData();
      const rawMeta = String(form.get('meta') || '{}');
      const parsed = JSON.parse(rawMeta) as { ok?: boolean; data?: Record<string, unknown>; error?: string };
      const imageFile = form.get('image');
      let imageBytes: Buffer | undefined;
      let imageFileName: string | undefined;
      if (imageFile instanceof File) {
        imageBytes = Buffer.from(await imageFile.arrayBuffer());
        imageFileName = imageFile.name || undefined;
      }
      const matched = agentBridge.completeCommand(reqId, {
        ok: parsed.ok !== false,
        data: parsed.data,
        error: parsed.error,
        imageBytes,
        imageFileName
      });
      return c.json({ ok: matched });
    }
    const body = (await c.req.json()) as { ok?: boolean; data?: Record<string, unknown>; error?: string };
    const matched = agentBridge.completeCommand(reqId, {
      ok: body?.ok !== false,
      data: body?.data,
      error: body?.error
    });
    return c.json({ ok: matched });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.get('/api/capabilities', c => {
  return c.json(ffmpegManager.getCapabilities());
});

// ---------------------------------------------------------------------------
// Deterministic Offline Audio Structure Analysis (BPM, Onsets, Sections, Silences)
// ---------------------------------------------------------------------------
app.post('/api/audio/analyze', async c => {
  const contentType = c.req.header('content-type') || '';
  const parseOpts = (raw: Record<string, unknown>): AudioAnalyzeOptions => ({
    startSec: raw.startSec !== undefined && raw.startSec !== '' ? Number(raw.startSec) : undefined,
    endSec: raw.endSec !== undefined && raw.endSec !== '' ? Number(raw.endSec) : undefined,
    maxDurationSec:
      raw.maxDurationSec !== undefined && raw.maxDurationSec !== '' ? Number(raw.maxDurationSec) : undefined,
    maxOnsets: raw.maxOnsets !== undefined && raw.maxOnsets !== '' ? Number(raw.maxOnsets) : undefined,
    minOnsetGapSec:
      raw.minOnsetGapSec !== undefined && raw.minOnsetGapSec !== '' ? Number(raw.minOnsetGapSec) : undefined,
    silenceDb: raw.silenceDb !== undefined && raw.silenceDb !== '' ? Number(raw.silenceDb) : undefined,
    minSilenceSec:
      raw.minSilenceSec !== undefined && raw.minSilenceSec !== '' ? Number(raw.minSilenceSec) : undefined,
    curvePoints: raw.curvePoints !== undefined && raw.curvePoints !== '' ? Number(raw.curvePoints) : undefined
  });

  try {
    if (contentType.includes('multipart/form-data')) {
      const form = await c.req.formData();
      const file = form.get('file');
      if (!(file instanceof File)) {
        return c.json({ ok: false, error: 'Missing audio file in multipart form' }, 400);
      }
      const ext = path.extname(file.name || '').toLowerCase() || '.bin';
      const safeExt = /^\.[a-z0-9]{1,8}$/.test(ext) ? ext : '.bin';
      fs.mkdirSync(paths.snapshots, { recursive: true });
      const tmpPath = assertInsideDir(
        paths.snapshots,
        path.join(paths.snapshots, `.tmp_analyze_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${safeExt}`)
      );

      try {
        const bytes = Buffer.from(await file.arrayBuffer());
        await fs.promises.writeFile(tmpPath, bytes);
        const rawOpts: Record<string, unknown> = {};
        for (const key of [
          'startSec',
          'endSec',
          'maxDurationSec',
          'maxOnsets',
          'minOnsetGapSec',
          'silenceDb',
          'minSilenceSec',
          'curvePoints'
        ]) {
          const val = form.get(key);
          if (val !== null) rawOpts[key] = String(val);
        }
        const report = await audioAnalyzer.analyzeFile(tmpPath, file.name || 'upload', parseOpts(rawOpts));
        return c.json({ ok: true, analysis: report });
      } finally {
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch {
          // ignore cleanup failure
        }
      }
    }

    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const ref = typeof body.ref === 'string' ? body.ref.trim() : '';
    if (!ref) {
      return c.json({ ok: false, error: 'Missing `ref` (e.g. asset://project/<id>/<assetId> or asset://common/<assetId>)' }, 400);
    }
    const record = assetStore.getByRef(ref);
    if (!record) {
      return c.json({ ok: false, error: `Resource not found: ${ref}` }, 404);
    }
    if (record.kind !== 'audio' && record.kind !== 'video') {
      return c.json({ ok: false, error: `Resource "${ref}" is kind "${record.kind}", expected "audio" or "video"` }, 400);
    }
    const absPath = assetStore.getFilePath(record);
    const report = await audioAnalyzer.analyzeFile(absPath, record.ref, parseOpts(body), `${record.hash}:${record.id}`);
    return c.json({
      ok: true,
      resource: {
        ref: record.ref,
        name: record.name,
        kind: record.kind,
        size: record.size
      },
      analysis: report
    });
  } catch (err) {
    const code = err instanceof Error && 'code' in err ? String((err as { code?: string }).code) : undefined;
    return c.json(
      {
        ok: false,
        needs_ffmpeg: code === 'NEEDS_FFMPEG',
        error: err instanceof Error ? err.message : String(err)
      },
      code === 'NEEDS_FFMPEG' ? 422 : 500
    );
  }
});

app.post('/api/tools/ffmpeg/reprobe', c => {
  const caps = ffmpegManager.reprobe();
  broadcastWorkspaceEvent('workspace-changed', { reason: 'capabilities-changed' });
  return c.json(caps);
});

app.put('/api/tools/ffmpeg/path', async c => {
  try {
    const body = (await c.req.json()) as { ffmpegPath?: string };
    const caps = ffmpegManager.configureCustomPath(typeof body?.ffmpegPath === 'string' ? body.ffmpegPath : '');
    return c.json(caps);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.post('/api/tools/ffmpeg/install', async c => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as {
      method?: FfmpegInstallMethod;
      mirrorUrl?: string;
    };
    const state = ffmpegManager.startInstall(body);
    return c.json(state, 202);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.get('/api/tools/ffmpeg/install/status', c => {
  return c.json(ffmpegManager.getInstallStatus());
});

app.delete('/api/tools/ffmpeg/install', c => {
  ffmpegManager.cancelInstall();
  return c.json({ ok: true });
});

app.get('/api/events', c => {
  return streamSSE(c, async stream => {
    const send: SseSender = (event, data) => {
      void stream.writeSSE({ event, data: JSON.stringify(data) });
    };
    sseClients.add(send);
    await stream.writeSSE({ event: 'ready', data: JSON.stringify({ ts: Date.now() }) });

    const keepAlive = setInterval(() => {
      void stream.writeSSE({ event: 'ping', data: String(Date.now()) });
    }, 25000);

    stream.onAbort(() => {
      clearInterval(keepAlive);
      sseClients.delete(send);
    });

    await new Promise<void>(resolve => {
      stream.onAbort(() => resolve());
    });
  });
});

// ---------------------------------------------------------------------------
// Projects API
// ---------------------------------------------------------------------------
app.get('/api/projects', c => {
  return c.json({ projects: projectStore.list() });
});

app.post('/api/projects', async c => {
  try {
    const body = (await c.req.json()) as CreateProjectInput;
    const project = projectStore.create(body);
    broadcastWorkspaceEvent('workspace-changed', { reason: 'project-created', projectId: project.id });
    return c.json({ project }, 201);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.patch('/api/projects/:projectId', async c => {
  try {
    const body = (await c.req.json()) as UpdateProjectPatch;
    const project = projectStore.update(c.req.param('projectId'), body || {});
    broadcastWorkspaceEvent('workspace-changed', { reason: 'project-updated', projectId: project.id });
    return c.json({ project });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.delete('/api/projects/:projectId', c => {
  try {
    const projectId = c.req.param('projectId');
    const mode = c.req.query('mode') === 'delete-all' ? 'delete-all' : 'move-to-common';
    if (!projectStore.get(projectId)) {
      return c.json({ error: `Project not found: ${projectId}` }, 404);
    }

    if (mode === 'move-to-common') {
      const allProjects = projectStore.list();
      const clips = listAllClips().filter(cl => cl.projectId === projectId);
      for (const clip of clips) {
        const moved = moveClip(paths, assetStore, presetStore, clip.scopeKey, null);
        compositionStore.rewriteClipScopeKey(allProjects, clip.scopeKey, moved.entry.scopeKey);
      }
      compositionStore.moveProjectCompositionsToCommon(projectId);
    }
    projectStore.removeFolder(projectId);
    broadcastWorkspaceEvent('workspace-changed', { reason: 'project-deleted', projectId, mode });
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

// ---------------------------------------------------------------------------
// Clips (Scenes) Discovery, Atomic Create/Move/Delete & Legacy Raw Serving
// ---------------------------------------------------------------------------
app.get('/api/scenes', c => {
  const projectFilter = c.req.query('projectId');
  let clips = listAllClips();
  if (projectFilter === 'common') {
    clips = clips.filter(cl => cl.projectId === null);
  } else if (projectFilter) {
    clips = clips.filter(cl => cl.projectId === projectFilter);
  }
  return c.json({ scenes: clips, clips });
});

app.get('/api/clips', c => {
  const projectFilter = c.req.query('projectId');
  let clips = listAllClips();
  if (projectFilter === 'common') {
    clips = clips.filter(cl => cl.projectId === null);
  } else if (projectFilter) {
    clips = clips.filter(cl => cl.projectId === projectFilter);
  }
  return c.json({ clips, scenes: clips });
});

app.post('/api/clips', async c => {
  try {
    const body = (await c.req.json()) as {
      id: string;
      name?: string;
      projectId?: string | null;
      template?: 'basic' | 'shader';
    };
    if (!body?.id) return c.json({ error: 'Missing clip id' }, 400);
    if (body.projectId && body.projectId !== 'common' && !projectStore.get(body.projectId)) {
      return c.json({ error: `Project not found: ${body.projectId}` }, 404);
    }
    const entry = createClip(paths, {
      ...body,
      template: body.template === 'shader' ? 'shader' : 'basic'
    });
    broadcastWorkspaceEvent('workspace-changed', { reason: 'clip-created', scopeKey: entry.scopeKey });
    return c.json({ clip: entry, scene: entry }, 201);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.post('/api/clips/move', async c => {
  try {
    const body = (await c.req.json()) as { scopeKey: string; targetProjectId: string | null };
    if (!body?.scopeKey) return c.json({ error: 'Missing scopeKey' }, 400);
    const target = body.targetProjectId && body.targetProjectId !== 'common' ? body.targetProjectId : null;
    if (target && !projectStore.get(target)) {
      return c.json({ error: `Target project not found: ${target}` }, 404);
    }
    const result = moveClip(paths, assetStore, presetStore, body.scopeKey, target);
    compositionStore.rewriteClipScopeKey(projectStore.list(), body.scopeKey, result.entry.scopeKey);
    broadcastWorkspaceEvent('workspace-changed', {
      reason: 'clip-moved',
      from: body.scopeKey,
      to: result.entry.scopeKey
    });
    return c.json(result);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.post('/api/clips/duplicate', async c => {
  try {
    const body = (await c.req.json()) as {
      scopeKey: string;
      newId?: string;
      newName?: string;
      includePresets?: boolean;
    };
    if (!body?.scopeKey) return c.json({ error: 'Missing scopeKey' }, 400);
    const entry = duplicateClip(paths, presetStore, body.scopeKey, {
      newId: body.newId,
      newName: body.newName,
      includePresets: body.includePresets
    });
    broadcastWorkspaceEvent('workspace-changed', {
      reason: 'clip-duplicated',
      from: body.scopeKey,
      to: entry.scopeKey
    });
    return c.json({ clip: entry, scene: entry }, 201);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.delete('/api/clips', c => {
  try {
    const scopeKey = c.req.query('scopeKey');
    if (!scopeKey) return c.json({ error: 'Missing scopeKey' }, 400);
    deleteClip(paths, scopeKey);
    broadcastWorkspaceEvent('workspace-changed', { reason: 'clip-deleted', scopeKey });
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

// ---------------------------------------------------------------------------
// Compositions (Multi-Track Layer Assembly) API
// ---------------------------------------------------------------------------
app.get('/api/compositions', c => {
  const scope = (c.req.query('scope') || 'all') as 'all' | 'common' | 'project';
  const projectId = c.req.query('projectId') || undefined;
  const compositions = compositionStore.list(projectStore.list(), { scope, projectId });
  return c.json({ compositions });
});

app.get('/api/compositions/item', c => {
  const scopeKey = c.req.query('scopeKey') || '';
  if (!scopeKey) return c.json({ error: 'Missing scopeKey' }, 400);
  const comp = compositionStore.get(scopeKey);
  if (!comp) return c.json({ error: `Composition not found: ${scopeKey}` }, 404);
  return c.json({ composition: comp });
});

app.post('/api/compositions', async c => {
  try {
    const body = (await c.req.json()) as CreateCompositionInput;
    const projId = body?.projectId && body.projectId !== 'common' ? body.projectId : null;
    const proj = projId ? projectStore.get(projId) : null;
    if (projId && !proj) {
      return c.json({ error: `Project not found: ${projId}` }, 404);
    }
    const composition = compositionStore.create(
      { ...body, projectId: projId },
      proj
        ? {
            width: proj.defaultWidth,
            height: proj.defaultHeight,
            fps: proj.defaultFps
          }
        : undefined
    );
    broadcastWorkspaceEvent('workspace-changed', {
      reason: 'composition-created',
      scopeKey: composition.scopeKey
    });
    return c.json({ composition }, 201);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.patch('/api/compositions/item', async c => {
  try {
    const body = (await c.req.json()) as { scopeKey?: string; patch?: UpdateCompositionPatch };
    const scopeKey = body?.scopeKey || c.req.query('scopeKey') || '';
    if (!scopeKey) return c.json({ error: 'Missing scopeKey' }, 400);
    const composition = compositionStore.update(scopeKey, body?.patch || {});
    broadcastWorkspaceEvent('workspace-changed', {
      reason: 'composition-updated',
      scopeKey: composition.scopeKey
    });
    return c.json({ composition });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.post('/api/compositions/duplicate', async c => {
  try {
    const body = (await c.req.json()) as { scopeKey?: string; newId?: string; newName?: string };
    if (!body?.scopeKey) return c.json({ error: 'Missing scopeKey' }, 400);
    const composition = compositionStore.duplicate(body.scopeKey, {
      newId: body.newId,
      newName: body.newName
    });
    broadcastWorkspaceEvent('workspace-changed', {
      reason: 'composition-duplicated',
      scopeKey: composition.scopeKey
    });
    return c.json({ composition }, 201);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.delete('/api/compositions/item', c => {
  try {
    const scopeKey = c.req.query('scopeKey') || '';
    if (!scopeKey) return c.json({ error: 'Missing scopeKey' }, 400);
    compositionStore.delete(scopeKey);
    broadcastWorkspaceEvent('workspace-changed', { reason: 'composition-deleted', scopeKey });
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

function serveLegacyClipFile(projectId: string | null, clipId: string, relSuffix: string) {
  let clipDir: string;
  let target: string;
  try {
    clipDir = getClipDir(paths, projectId, clipId);
    const decoded = relSuffix
      .split('/')
      .filter(Boolean)
      .map(seg => decodeURIComponent(seg))
      .join(path.sep);
    target = assertInsideDir(clipDir, path.join(clipDir, decoded));
  } catch {
    return new Response(JSON.stringify({ error: 'Forbidden path' }), { status: 403 });
  }
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    return new Response(JSON.stringify({ error: 'Clip file not found' }), { status: 404 });
  }
  const content = fs.readFileSync(target);
  const ext = path.extname(target).toLowerCase();
  const contentType =
    ext === '.js' || ext === '.mjs'
      ? 'application/javascript; charset=utf-8'
      : ext === '.json'
        ? 'application/json; charset=utf-8'
        : 'text/plain; charset=utf-8';
  return new Response(content, {
    headers: { 'Content-Type': contentType, 'Cache-Control': 'no-store' }
  });
}

app.get('/api/clips/raw/common/:clipId/*', c => {
  const clipId = c.req.param('clipId');
  const prefix = `/api/clips/raw/common/${encodeURIComponent(clipId)}/`;
  const idx = c.req.path.indexOf(prefix);
  const suffix = idx >= 0 ? c.req.path.slice(idx + prefix.length) : '';
  return serveLegacyClipFile(null, clipId, suffix);
});

app.get('/api/clips/raw/project/:projectId/:clipId/*', c => {
  const projectId = c.req.param('projectId');
  const clipId = c.req.param('clipId');
  const prefix = `/api/clips/raw/project/${encodeURIComponent(projectId)}/${encodeURIComponent(clipId)}/`;
  const idx = c.req.path.indexOf(prefix);
  const suffix = idx >= 0 ? c.req.path.slice(idx + prefix.length) : '';
  return serveLegacyClipFile(projectId, clipId, suffix);
});

// ---------------------------------------------------------------------------
// Dual-Layer Resource Vault (Project-local + Common, Streaming Range 206)
// ---------------------------------------------------------------------------
function streamAssetResponse(rec: AssetRecord | undefined, rangeHeader: string | undefined, headOnly: boolean): Response {
  if (!rec) {
    return headOnly
      ? new Response(null, { status: 404 })
      : new Response(JSON.stringify({ error: 'Resource not found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' }
        });
  }

  const filePath = assetStore.getFilePath(rec);
  if (!fs.existsSync(filePath)) {
    return headOnly
      ? new Response(null, { status: 404 })
      : new Response(JSON.stringify({ error: 'Resource file missing on disk' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' }
        });
  }

  const stat = fs.statSync(filePath);
  if (headOnly) {
    return new Response(null, {
      status: 200,
      headers: {
        'Content-Type': rec.mime,
        'Content-Length': String(stat.size),
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'public, max-age=31536000, immutable'
      }
    });
  }

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
    if (match) {
      let start = match[1] ? Number(match[1]) : 0;
      let end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
      if (!match[1] && match[2]) {
        const suffixLen = Number(match[2]);
        start = Math.max(0, stat.size - suffixLen);
        end = stat.size - 1;
      }
      if (start <= end && start >= 0 && start < stat.size) {
        const chunkLen = end - start + 1;
        const stream = Readable.toWeb(fs.createReadStream(filePath, { start, end })) as ReadableStream;
        return new Response(stream, {
          status: 206,
          headers: {
            'Content-Type': rec.mime,
            'Content-Range': `bytes ${start}-${end}/${stat.size}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': String(chunkLen),
            'Cache-Control': 'public, max-age=31536000, immutable'
          }
        });
      }
      return new Response(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${stat.size}` }
      });
    }
  }

  const stream = Readable.toWeb(fs.createReadStream(filePath)) as ReadableStream;
  return new Response(stream, {
    headers: {
      'Content-Type': rec.mime,
      'Content-Length': String(stat.size),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=31536000, immutable'
    }
  });
}

function serveAssetThumb(rec: AssetRecord | undefined): Response {
  if (!rec) return new Response(null, { status: 404 });
  const thumbPath = assetStore.getThumbPath(rec);
  if (!thumbPath || !fs.existsSync(thumbPath)) return new Response(null, { status: 404 });
  const ext = path.extname(thumbPath).toLowerCase();
  return new Response(fs.readFileSync(thumbPath), {
    headers: {
      'Content-Type': ext === '.webp' ? 'image/webp' : 'image/png',
      'Cache-Control': 'public, max-age=86400'
    }
  });
}

app.get('/api/assets', c => {
  const scope = (c.req.query('scope') || 'all') as 'all' | 'common' | 'project';
  const projectId = c.req.query('projectId') || undefined;
  const kind = c.req.query('kind') || undefined;
  const assets = assetStore.list({ scope, projectId, kind });
  return c.json({ assets, resources: assets });
});

app.post('/api/assets', async c => {
  try {
    const form = await c.req.formData();
    const file = form.get('file');
    const kind = String(form.get('kind') || '') as AssetKind;
    if (!(file instanceof File)) {
      return c.json({ error: 'Missing file in form data' }, 400);
    }

    const rawProjectId = form.get('projectId') ? String(form.get('projectId')).trim() : '';
    const projectId = rawProjectId && rawProjectId !== 'common' ? rawProjectId : null;
    if (projectId && !projectStore.get(projectId)) {
      return c.json({ error: `Project not found: ${projectId}` }, 404);
    }

    const numOrUndef = (v: unknown) => {
      if (v === null || v === undefined || v === '') return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };
    const boolOrUndef = (v: unknown) => {
      if (v === 'true' || v === '1') return true;
      if (v === 'false' || v === '0') return false;
      return undefined;
    };

    const record = await assetStore.addFile({
      file,
      originalName: file.name,
      mime: file.type,
      kind,
      projectId,
      width: numOrUndef(form.get('width')),
      height: numOrUndef(form.get('height')),
      duration: numOrUndef(form.get('duration')),
      fps: numOrUndef(form.get('fps')),
      hasAudio: boolOrUndef(form.get('hasAudio')),
      fontFamily: form.get('fontFamily') ? String(form.get('fontFamily')) : undefined,
      thumbDataUrl: form.get('thumbDataUrl') ? String(form.get('thumbDataUrl')) : undefined
    });
    broadcastWorkspaceEvent('workspace-changed', {
      reason: 'asset-uploaded',
      ref: record.ref,
      projectId: record.projectId || null
    });
    return c.json({ asset: record, resource: record }, 201);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.post('/api/assets/promote', async c => {
  try {
    const body = (await c.req.json()) as { projectId: string; id: string };
    if (!body?.projectId || !body?.id) {
      return c.json({ error: 'Missing projectId or id' }, 400);
    }
    const result = promoteProjectAssetToCommon(paths, assetStore, body.projectId, body.id);
    compositionStore.rewriteAssetRef(projectStore.list(), result.oldRef, result.newRef);
    broadcastWorkspaceEvent('workspace-changed', {
      reason: 'asset-promoted',
      oldRef: result.oldRef,
      newRef: result.newRef
    });
    return c.json(result);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

// Scoped Asset Raw + Thumb + Delete routes
app.on('HEAD', '/api/assets/common/:id/raw', c =>
  streamAssetResponse(assetStore.getByScopeAndId(null, c.req.param('id')), undefined, true)
);
app.get('/api/assets/common/:id/raw', c =>
  streamAssetResponse(assetStore.getByScopeAndId(null, c.req.param('id')), c.req.header('range'), false)
);
app.get('/api/assets/common/:id/thumb', c =>
  serveAssetThumb(assetStore.getByScopeAndId(null, c.req.param('id')))
);
app.delete('/api/assets/common/:id', c => {
  const ok = assetStore.delete(c.req.param('id'), null);
  broadcastWorkspaceEvent('workspace-changed', { reason: 'asset-deleted', scope: 'common', id: c.req.param('id') });
  return c.json({ ok });
});

app.on('HEAD', '/api/assets/project/:projectId/:id/raw', c =>
  streamAssetResponse(assetStore.getByScopeAndId(c.req.param('projectId'), c.req.param('id')), undefined, true)
);
app.get('/api/assets/project/:projectId/:id/raw', c =>
  streamAssetResponse(
    assetStore.getByScopeAndId(c.req.param('projectId'), c.req.param('id')),
    c.req.header('range'),
    false
  )
);
app.get('/api/assets/project/:projectId/:id/thumb', c =>
  serveAssetThumb(assetStore.getByScopeAndId(c.req.param('projectId'), c.req.param('id')))
);
app.delete('/api/assets/project/:projectId/:id', c => {
  const ok = assetStore.delete(c.req.param('id'), c.req.param('projectId'));
  broadcastWorkspaceEvent('workspace-changed', {
    reason: 'asset-deleted',
    scope: 'project',
    projectId: c.req.param('projectId'),
    id: c.req.param('id')
  });
  return c.json({ ok });
});

// Legacy flat asset routes -> resolve against common pool
app.on('HEAD', '/api/assets/:id/raw', c =>
  streamAssetResponse(assetStore.getByScopeAndId(null, c.req.param('id')), undefined, true)
);
app.get('/api/assets/:id/raw', c =>
  streamAssetResponse(assetStore.getByScopeAndId(null, c.req.param('id')), c.req.header('range'), false)
);
app.delete('/api/assets/:id', c => {
  const ok = assetStore.delete(c.req.param('id'), null);
  broadcastWorkspaceEvent('workspace-changed', { reason: 'asset-deleted', scope: 'common', id: c.req.param('id') });
  return c.json({ ok });
});

// ---------------------------------------------------------------------------
// Workspace State & Clip-Colocated Presets
// ---------------------------------------------------------------------------
app.get('/api/state', c => {
  return c.json(presetStore.getWorkspaceState(listAllClips()));
});

app.put('/api/state/prefs', async c => {
  const body = (await c.req.json()) as Record<string, unknown>;
  presetStore.savePrefs(body || {});
  return c.json({ ok: true });
});

app.put('/api/state/pins', async c => {
  const body = (await c.req.json()) as { pinnedIds?: string[] };
  presetStore.savePins(Array.isArray(body?.pinnedIds) ? body.pinnedIds : []);
  return c.json({ ok: true });
});

app.put('/api/state/memory', async c => {
  const body = (await c.req.json()) as { scopeKey: string; memory: SceneMemory };
  if (!body?.scopeKey) return c.json({ error: 'Missing scopeKey' }, 400);
  presetStore.saveSceneMemory(body.scopeKey, body.memory);
  return c.json({ ok: true });
});

app.delete('/api/state/memory', c => {
  const scopeKey = c.req.query('scopeKey');
  if (!scopeKey) return c.json({ error: 'Missing scopeKey' }, 400);
  presetStore.deleteSceneMemory(scopeKey);
  return c.json({ ok: true });
});

// Legacy memory endpoints
app.put('/api/state/memory/:sceneId', async c => {
  const body = (await c.req.json()) as SceneMemory;
  presetStore.saveSceneMemory(decodeURIComponent(c.req.param('sceneId')), body);
  return c.json({ ok: true });
});

app.delete('/api/state/memory/:sceneId', c => {
  presetStore.deleteSceneMemory(decodeURIComponent(c.req.param('sceneId')));
  return c.json({ ok: true });
});

app.get('/api/presets', c => {
  return c.json({ presets: presetStore.listAllPresets(listAllClips()) });
});

app.post('/api/presets', async c => {
  try {
    const body = (await c.req.json()) as { scopeKey: string; entry: PresetEntry; thumbDataUrl?: string };
    if (!body?.scopeKey || !body?.entry?.name) return c.json({ error: 'Missing scopeKey or preset name' }, 400);
    const saved = presetStore.savePreset(body.scopeKey, body.entry, body.thumbDataUrl);
    return c.json({ preset: saved });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.delete('/api/presets', c => {
  const scopeKey = c.req.query('scopeKey');
  const name = c.req.query('name');
  if (!scopeKey || !name) return c.json({ error: 'Missing scopeKey or name' }, 400);
  presetStore.deletePreset(scopeKey, name);
  return c.json({ ok: true });
});

app.post('/api/presets/import', async c => {
  const body = (await c.req.json()) as { presets?: Record<string, PresetEntry[]> };
  const importedCount = presetStore.importPresets(body?.presets || {});
  return c.json({ importedCount });
});

// Legacy preset endpoints
app.post('/api/presets/:sceneId', async c => {
  try {
    const body = (await c.req.json()) as { entry: PresetEntry; thumbDataUrl?: string };
    if (!body?.entry?.name) return c.json({ error: 'Missing preset name' }, 400);
    const saved = presetStore.savePreset(decodeURIComponent(c.req.param('sceneId')), body.entry, body.thumbDataUrl);
    return c.json({ preset: saved });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.delete('/api/presets/:sceneId/:name', c => {
  presetStore.deletePreset(decodeURIComponent(c.req.param('sceneId')), decodeURIComponent(c.req.param('name')));
  return c.json({ ok: true });
});

app.get('/api/presets/thumbs/common/:clipId/:file', c => {
  const abs = presetStore.getPresetThumbFile(null, c.req.param('clipId'), c.req.param('file'));
  if (!abs) return c.json({ error: 'Thumbnail not found' }, 404);
  const ext = path.extname(abs).toLowerCase();
  return new Response(fs.readFileSync(abs), {
    headers: { 'Content-Type': ext === '.webp' ? 'image/webp' : 'image/png', 'Cache-Control': 'no-cache' }
  });
});

app.get('/api/presets/thumbs/project/:projectId/:clipId/:file', c => {
  const abs = presetStore.getPresetThumbFile(c.req.param('projectId'), c.req.param('clipId'), c.req.param('file'));
  if (!abs) return c.json({ error: 'Thumbnail not found' }, 404);
  const ext = path.extname(abs).toLowerCase();
  return new Response(fs.readFileSync(abs), {
    headers: { 'Content-Type': ext === '.webp' ? 'image/webp' : 'image/png', 'Cache-Control': 'no-cache' }
  });
});

// ---------------------------------------------------------------------------
// Modular Pack Export & Import (.zip with optional presets & resources)
// ---------------------------------------------------------------------------
app.post('/api/packs/export', async c => {
  try {
    const body = (await c.req.json()) as PackExportOptions;
    const result = exportModularPack(paths, projectStore, assetStore, presetStore, {
      targetType: body.targetType === 'project' ? 'project' : 'clip',
      projectId: body.projectId ?? null,
      clipId: body.clipId,
      includePresets: body.includePresets !== false,
      includeResources: body.includeResources !== false
    });
    return c.json(result, 201);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.post('/api/packs/import', async c => {
  try {
    const form = await c.req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return c.json({ error: 'Missing pack .zip file' }, 400);
    }
    const targetProjectId = form.get('targetProjectId') ? String(form.get('targetProjectId')).trim() : null;
    const conflictMode = form.get('conflictMode') === 'overwrite' ? 'overwrite' : 'rename';
    const bytes = new Uint8Array(await file.arrayBuffer());
    const result = await importModularPack(paths, projectStore, assetStore, presetStore, bytes, {
      targetProjectId,
      conflictMode
    });
    broadcastWorkspaceEvent('workspace-changed', {
      reason: 'pack-imported',
      projectId: result.projectId,
      clips: result.importedClips
    });
    return c.json(result, 201);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

// ---------------------------------------------------------------------------
// Direct-to-Disk Streaming Exports, History & OS Reveal
// ---------------------------------------------------------------------------
app.get('/api/exports', c => {
  return c.json({ exports: exportManager.listExports() });
});

app.delete('/api/exports/file/:name', async c => {
  try {
    await exportManager.deleteExport(decodeURIComponent(c.req.param('name')));
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.post('/api/exports/start', async c => {
  try {
    const body = (await c.req.json()) as {
      sceneId: string;
      format: ExportFormat;
      fileName: string;
      width?: number;
      height?: number;
      fps?: number;
      hasAudio?: boolean;
      transparent?: boolean;
    };
    const result = await exportManager.startJob(body);
    return c.json(result);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.put('/api/exports/:jobId/audio', async c => {
  try {
    const buf = Buffer.from(await c.req.arrayBuffer());
    await exportManager.uploadAudioWav(c.req.param('jobId'), buf);
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.put('/api/exports/:jobId/chunk', async c => {
  try {
    const offsetParam = c.req.query('offset');
    const offset = offsetParam !== undefined ? Number(offsetParam) : undefined;
    const buf = Buffer.from(await c.req.arrayBuffer());
    await exportManager.writeChunk(c.req.param('jobId'), buf, offset);
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.put('/api/exports/:jobId/frame/:index', async c => {
  try {
    const idx = Number(c.req.param('index'));
    const buf = Buffer.from(await c.req.arrayBuffer());
    await exportManager.writeFrame(c.req.param('jobId'), idx, buf);
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.post('/api/exports/:jobId/finalize', async c => {
  try {
    const res = await exportManager.finalizeJob(c.req.param('jobId'));
    return c.json(res);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.delete('/api/exports/:jobId', async c => {
  await exportManager.abortJob(c.req.param('jobId'));
  return c.json({ ok: true });
});

app.post('/api/reveal', async c => {
  try {
    const body = (await c.req.json()) as { path: string };
    revealPathInOsExplorer(paths.root, body.path);
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

const port = Number(process.env.SNOAKARI_API_PORT || 43120);
const server = serve({
  fetch: app.fetch,
  port,
  hostname: '127.0.0.1'
});

console.log(`[SnoAkari Server] http://127.0.0.1:${port}  (workspace: ${paths.root})`);

async function gracefulExit() {
  agentBridge.cancelAll();
  await watcher.close().catch(() => {});
  await exportManager.abortAll();
  server.close();
  process.exit(0);
}

process.on('SIGINT', () => void gracefulExit());
process.on('SIGTERM', () => void gracefulExit());
