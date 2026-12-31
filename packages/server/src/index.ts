import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { streamSSE } from 'hono/streaming';
import { serve } from '@hono/node-server';
import chokidar from 'chokidar';
import { assertInsideDir, resolveWorkspacePaths } from './paths.js';
import { scanScenes } from './scenes.js';
import { AssetStore, type AssetKind } from './assets.js';
import { PresetAndStateStore, type PresetEntry, type SceneMemory } from './presets.js';
import { ExportJobManager, revealPathInOsExplorer, type ExportFormat } from './exports.js';

const paths = resolveWorkspacePaths();
const assetStore = new AssetStore(paths);
const presetStore = new PresetAndStateStore(paths);
const exportManager = new ExportJobManager(paths);

const app = new Hono();
app.use('/api/*', cors());

// SSE listeners for workspace scene changes (useful in non-Vite / external agent workflows)
type SseSender = (event: string, data: Record<string, unknown>) => void;
const sseClients = new Set<SseSender>();

const watcher = chokidar.watch(paths.scenes, {
  ignoreInitial: true,
  depth: 4,
  ignored: /(^|[\/\\])\../
});

let watchTimer: NodeJS.Timeout | null = null;
const broadcastSceneEvent = (eventType: string, changedPath: string) => {
  const rel = path.relative(paths.scenes, changedPath).replace(/\\/g, '/');
  if (watchTimer) clearTimeout(watchTimer);
  watchTimer = setTimeout(() => {
    watchTimer = null;
    for (const send of sseClients) {
      send('scenes-changed', { type: eventType, file: rel, ts: Date.now() });
    }
  }, 120);
};

watcher.on('add', p => broadcastSceneEvent('add', p));
watcher.on('unlink', p => broadcastSceneEvent('unlink', p));
watcher.on('change', p => broadcastSceneEvent('change', p));

// ---------------------------------------------------------------------------
// Health & Events
// ---------------------------------------------------------------------------
app.get('/api/health', c => {
  return c.json({
    ok: true,
    workspace: paths.root,
    scenesCount: scanScenes(paths).length,
    capabilities: exportManager.getCapabilities()
  });
});

app.get('/api/capabilities', c => {
  return c.json(exportManager.getCapabilities());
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
// Scenes Discovery + Legacy Raw Script Serving
// ---------------------------------------------------------------------------
app.get('/api/scenes', c => {
  return c.json({ scenes: scanScenes(paths) });
});

app.get('/api/scenes/raw/*', c => {
  const rawSuffix = c.req.path.slice('/api/scenes/raw/'.length);
  const decoded = rawSuffix
    .split('/')
    .map(seg => decodeURIComponent(seg))
    .join(path.sep);
  let target: string;
  try {
    target = assertInsideDir(paths.scenes, path.join(paths.scenes, decoded));
  } catch {
    return c.json({ error: 'Forbidden path' }, 403);
  }
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    return c.json({ error: 'Scene file not found' }, 404);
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
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'no-store'
    }
  });
});

// ---------------------------------------------------------------------------
// Asset Vault (Images, Audio, Fonts, reserved Video)
// ---------------------------------------------------------------------------
app.get('/api/assets', c => {
  const kind = c.req.query('kind');
  return c.json({ assets: assetStore.list(kind) });
});

app.post('/api/assets', async c => {
  try {
    const form = await c.req.formData();
    const file = form.get('file');
    const kind = String(form.get('kind') || '') as AssetKind;
    if (!(file instanceof File)) {
      return c.json({ error: 'Missing file in form data' }, 400);
    }

    const buf = Buffer.from(await file.arrayBuffer());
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
      buffer: buf,
      originalName: file.name,
      mime: file.type,
      kind,
      width: numOrUndef(form.get('width')),
      height: numOrUndef(form.get('height')),
      duration: numOrUndef(form.get('duration')),
      fps: numOrUndef(form.get('fps')),
      hasAudio: boolOrUndef(form.get('hasAudio')),
      fontFamily: form.get('fontFamily') ? String(form.get('fontFamily')) : undefined
    });
    return c.json({ asset: record }, 201);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.on('HEAD', '/api/assets/:id/raw', c => {
  const rec = assetStore.getById(c.req.param('id'));
  if (!rec) return c.body(null, 404);
  const filePath = assetStore.getFilePath(rec);
  if (!fs.existsSync(filePath)) return c.body(null, 404);
  const stat = fs.statSync(filePath);
  return new Response(null, {
    status: 200,
    headers: {
      'Content-Type': rec.mime,
      'Content-Length': String(stat.size),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=31536000, immutable'
    }
  });
});

app.get('/api/assets/:id/raw', c => {
  const rec = assetStore.getById(c.req.param('id'));
  if (!rec) return c.json({ error: 'Asset not found' }, 404);
  const filePath = assetStore.getFilePath(rec);
  if (!fs.existsSync(filePath)) return c.json({ error: 'Asset file missing on disk' }, 404);

  const stat = fs.statSync(filePath);
  const range = c.req.header('range');
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match) {
      let start = match[1] ? Number(match[1]) : 0;
      let end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
      if (!match[1] && match[2]) {
        // Suffix byte range: bytes=-N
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
        headers: {
          'Content-Range': `bytes */${stat.size}`
        }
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
});

app.delete('/api/assets/:id', c => {
  const ok = assetStore.delete(c.req.param('id'));
  return c.json({ ok });
});

// ---------------------------------------------------------------------------
// Workspace State & Named Presets
// ---------------------------------------------------------------------------
app.get('/api/state', c => {
  return c.json(presetStore.getWorkspaceState());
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

app.put('/api/state/memory/:sceneId', async c => {
  const body = (await c.req.json()) as SceneMemory;
  presetStore.saveSceneMemory(c.req.param('sceneId'), body);
  return c.json({ ok: true });
});

app.delete('/api/state/memory/:sceneId', c => {
  presetStore.deleteSceneMemory(c.req.param('sceneId'));
  return c.json({ ok: true });
});

app.get('/api/presets', c => {
  return c.json({ presets: presetStore.listAllPresets() });
});

app.post('/api/presets/:sceneId', async c => {
  const body = (await c.req.json()) as { entry: PresetEntry; thumbDataUrl?: string };
  if (!body?.entry?.name) return c.json({ error: 'Missing preset name' }, 400);
  const saved = presetStore.savePreset(c.req.param('sceneId'), body.entry, body.thumbDataUrl);
  return c.json({ preset: saved });
});

app.delete('/api/presets/:sceneId/:name', c => {
  presetStore.deletePreset(c.req.param('sceneId'), decodeURIComponent(c.req.param('name')));
  return c.json({ ok: true });
});

app.post('/api/presets/import', async c => {
  const body = (await c.req.json()) as { presets?: Record<string, PresetEntry[]> };
  const importedCount = presetStore.importPresets(body?.presets || {});
  return c.json({ importedCount });
});

app.get('/api/presets/thumbs/:file', c => {
  const name = path.basename(c.req.param('file'));
  const abs = path.join(paths.presetThumbs, name);
  if (!fs.existsSync(abs)) return c.json({ error: 'Thumbnail not found' }, 404);
  const ext = path.extname(name).toLowerCase();
  return new Response(fs.readFileSync(abs), {
    headers: {
      'Content-Type': ext === '.webp' ? 'image/webp' : 'image/png',
      'Cache-Control': 'no-cache'
    }
  });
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
  await watcher.close().catch(() => {});
  await exportManager.abortAll();
  server.close();
  process.exit(0);
}

process.on('SIGINT', () => void gracefulExit());
process.on('SIGTERM', () => void gracefulExit());
