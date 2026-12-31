#!/usr/bin/env node
/**
 * studio-cli.mjs — Zero-dependency CLI for AI agents interacting with local SnoAkari Motion Studio (v1.3+).
 *
 * Creative Essentials:
 *   node studio-cli.mjs health
 *   node studio-cli.mjs clip create <id> [--name "Title"] [--project <projId>] [--template basic|shader]
 *   node studio-cli.mjs snapshot [scopeKey] [--frames 6] [--times 0.5,2,4] [--single <t|playhead>] [--bg checker|dark]
 *   node studio-cli.mjs live                                (current playhead, active clip, params & runtime errors)
 *   node studio-cli.mjs audio analyze <asset://...|file>    (exact BPM, beats, ±16ms onsets, energy sections & silences)
 *   node studio-cli.mjs render [scopeKey] [--format mp4|webm|prores-mov|gif|png-still|png-sequence|wav] [--preset "..."]
 *   node studio-cli.mjs resources [--project <projId>] [--scope all|project|common] [--kind image|audio|video|font|subtitle]
 *   node studio-cli.mjs upload <file-path> [--project <projId>|common] [--kind auto|image|audio|video|font|subtitle]
 *
 * Project & Clip Organization (atomic server ops — never hand-edit JSON or mv folders):
 *   node studio-cli.mjs project list
 *   node studio-cli.mjs project create <name> [--id slug] [--desc "..."] [--width 1920] [--height 1080]
 *   node studio-cli.mjs project update <projectId> [--name "..."] [--desc "..."] [--width N] [--height N]
 *   node studio-cli.mjs project delete <projectId> [--mode move-to-common|delete-all]
 *   node studio-cli.mjs clip list [--project <projId>|common]
 *   node studio-cli.mjs clip move <scopeKey> --to <projectId|common>
 *   node studio-cli.mjs clip duplicate <scopeKey> [--id <slug>] [--name "..."] [--no-presets]
 *   node studio-cli.mjs clip delete <scopeKey>
 *   node studio-cli.mjs resource promote <projectId> <assetId>
 *   node studio-cli.mjs pack export --type clip|project [--project <projId>] [--clip <id>] [--no-presets] [--no-resources]
 *   node studio-cli.mjs pack import <zip-path> [--project <projId>] [--conflict rename|overwrite]
 */
import fs from 'node:fs';
import path from 'node:path';

const API_BASE = (process.env.SNOAKARI_API_URL || 'http://127.0.0.1:43120').replace(/\/$/, '');
const STUDIO_URL = (process.env.SNOAKARI_STUDIO_URL || 'http://127.0.0.1:5173').replace(/\/$/, '');

const EXT_TO_KIND = {
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.webp': 'image',
  '.gif': 'image',
  '.svg': 'image',
  '.avif': 'image',
  '.bmp': 'image',
  '.mp3': 'audio',
  '.wav': 'audio',
  '.ogg': 'audio',
  '.m4a': 'audio',
  '.aac': 'audio',
  '.flac': 'audio',
  '.mp4': 'video',
  '.webm': 'video',
  '.mov': 'video',
  '.ttf': 'font',
  '.otf': 'font',
  '.woff': 'font',
  '.woff2': 'font',
  '.srt': 'subtitle',
  '.vtt': 'subtitle'
};

const EXT_TO_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.srt': 'text/plain; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8'
};

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = 'true';
      }
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

function outJson(data, exitCode = 0) {
  process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
  process.exit(exitCode);
}

async function apiJson(route, init) {
  const url = `${API_BASE}${route}`;
  let res;
  try {
    res = await fetch(url, init);
  } catch (err) {
    outJson(
      {
        ok: false,
        needs_studio_start: true,
        apiUrl: API_BASE,
        studioUrl: STUDIO_URL,
        error: err instanceof Error ? err.message : String(err),
        hint: 'SnoAkari Motion Studio local server is not reachable. Start it via start.bat, ./start.sh, or `npm start`.'
      },
      1
    );
  }

  let body;
  try {
    body = await res.json();
  } catch {
    body = null;
  }

  if (!res.ok) {
    outJson({ ok: false, status: res.status, error: body?.error || `HTTP ${res.status}`, url }, 1);
  }
  return body;
}

async function cmdHealth() {
  const data = await apiJson('/api/health');
  outJson({ ...data, apiUrl: API_BASE, studioUrl: STUDIO_URL });
}

async function cmdCapabilities() {
  const data = await apiJson('/api/capabilities');
  outJson({ ok: true, capabilities: data });
}

async function cmdProjects(positional, flags) {
  const sub = positional[1] || 'list';
  if (sub === 'list') {
    const data = await apiJson('/api/projects');
    outJson({ ok: true, count: (data.projects || []).length, projects: data.projects || [] });
  }
  if (sub === 'create') {
    const name = positional[2] || flags.name;
    if (!name) outJson({ ok: false, error: 'Missing project name. Usage: project create <name>' }, 2);
    const payload = {
      id: flags.id,
      name,
      description: flags.desc || flags.description,
      defaultWidth: flags.width ? Number(flags.width) : undefined,
      defaultHeight: flags.height ? Number(flags.height) : undefined
    };
    const data = await apiJson('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    outJson({ ok: true, project: data.project });
  }
  if (sub === 'update') {
    const id = positional[2];
    if (!id) outJson({ ok: false, error: 'Missing projectId. Usage: project update <projectId> [--name ...]' }, 2);
    const payload = {
      name: flags.name,
      description: flags.desc ?? flags.description,
      defaultWidth: flags.width ? Number(flags.width) : undefined,
      defaultHeight: flags.height ? Number(flags.height) : undefined
    };
    const data = await apiJson(`/api/projects/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    outJson({ ok: true, project: data.project });
  }
  if (sub === 'delete') {
    const id = positional[2];
    if (!id) outJson({ ok: false, error: 'Missing projectId. Usage: project delete <projectId> [--mode move-to-common|delete-all]' }, 2);
    const mode = flags.mode === 'delete-all' ? 'delete-all' : 'move-to-common';
    await apiJson(`/api/projects/${encodeURIComponent(id)}?mode=${encodeURIComponent(mode)}`, { method: 'DELETE' });
    outJson({ ok: true, deleted: id, mode });
  }
  outJson({ ok: false, error: `Unknown project subcommand: ${sub}` }, 2);
}

async function cmdClips(positional, flags) {
  const sub = positional[1] || 'list';
  if (sub === 'list') {
    const q = flags.project ? `?projectId=${encodeURIComponent(flags.project)}` : '';
    const data = await apiJson(`/api/clips${q}`);
    const clips = data.clips || data.scenes || [];
    outJson({ ok: true, count: clips.length, clips, scenes: clips });
  }
  if (sub === 'create') {
    const id = positional[2] || flags.id;
    if (!id) outJson({ ok: false, error: 'Missing clip id. Usage: clip create <id> [--project <projId>] [--template basic|shader]' }, 2);
    const projectId = flags.project && flags.project !== 'common' ? flags.project : null;
    const data = await apiJson('/api/clips', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id,
        name: flags.name || id,
        projectId,
        template: flags.template === 'shader' ? 'shader' : 'basic'
      })
    });
    const clip = data.clip;
    outJson({
      ok: true,
      clip,
      entryFile: path.join(clip.dirPath, 'index.ts'),
      studioUrl: `${STUDIO_URL}/?scene=${encodeURIComponent(clip.scopeKey)}`
    });
  }
  if (sub === 'move') {
    const scopeKey = positional[2];
    const target = flags.to ?? flags.project;
    if (!scopeKey || target === undefined) {
      outJson({ ok: false, error: 'Usage: clip move <scopeKey> --to <projectId|common>' }, 2);
    }
    const targetProjectId = target === 'common' || target === 'null' ? null : target;
    const data = await apiJson('/api/clips/move', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scopeKey, targetProjectId })
    });
    outJson({ ok: true, ...data });
  }
  if (sub === 'duplicate' || sub === 'clone') {
    const scopeKey = positional[2];
    if (!scopeKey) {
      outJson({ ok: false, error: 'Usage: clip duplicate <scopeKey> [--id <slug>] [--name "..."] [--no-presets]' }, 2);
    }
    const data = await apiJson('/api/clips/duplicate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scopeKey,
        newId: flags.id,
        newName: flags.name,
        includePresets: flags['no-presets'] !== 'true'
      })
    });
    const clip = data.clip;
    outJson({
      ok: true,
      clip,
      entryFile: clip?.dirPath ? path.join(clip.dirPath, 'index.ts') : undefined,
      studioUrl: clip ? `${STUDIO_URL}/?scene=${encodeURIComponent(clip.scopeKey)}` : undefined
    });
  }
  if (sub === 'delete') {
    const scopeKey = positional[2];
    if (!scopeKey) outJson({ ok: false, error: 'Usage: clip delete <scopeKey>' }, 2);
    await apiJson(`/api/clips?scopeKey=${encodeURIComponent(scopeKey)}`, { method: 'DELETE' });
    outJson({ ok: true, deleted: scopeKey });
  }
  outJson({ ok: false, error: `Unknown clip subcommand: ${sub}` }, 2);
}

async function cmdResourcesList(flags) {
  const qs = new URLSearchParams();
  if (flags.scope) qs.set('scope', flags.scope);
  if (flags.project && flags.project !== 'common') qs.set('projectId', flags.project);
  else if (flags.project === 'common') qs.set('scope', 'common');
  if (flags.kind) qs.set('kind', flags.kind);
  const q = qs.toString() ? `?${qs.toString()}` : '';
  const data = await apiJson(`/api/assets${q}`);
  const assets = (data.assets || []).map(a => ({
    ...a,
    ref: a.ref || `asset://common/${a.id}`
  }));
  outJson({ ok: true, count: assets.length, resources: assets, assets });
}

async function cmdUpload(filePath, flags) {
  if (!filePath) {
    outJson({ ok: false, error: 'Missing <file-path>. Usage: upload <file-path> [--project <projId>|common] [--kind ...]' }, 2);
  }
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    outJson({ ok: false, error: `File not found: ${abs}` }, 2);
  }

  const ext = path.extname(abs).toLowerCase();
  const kind = flags.kind && flags.kind !== 'auto' ? flags.kind : EXT_TO_KIND[ext];
  if (!kind) {
    outJson({ ok: false, error: `Could not infer kind for "${ext}". Pass --kind image|audio|video|font|subtitle.` }, 2);
  }

  const bytes = fs.readFileSync(abs);
  const mime = EXT_TO_MIME[ext] || 'application/octet-stream';
  const fileName = path.basename(abs);
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: mime }), fileName);
  form.append('kind', kind);

  if (flags.project && flags.project !== 'common') form.append('projectId', flags.project);
  if (flags.width) form.append('width', String(flags.width));
  if (flags.height) form.append('height', String(flags.height));
  if (flags.duration) form.append('duration', String(flags.duration));
  if (flags.fps) form.append('fps', String(flags.fps));
  if (flags['has-audio']) form.append('hasAudio', String(flags['has-audio']));
  if (flags['font-family']) {
    form.append('fontFamily', String(flags['font-family']));
  } else if (kind === 'font') {
    form.append('fontFamily', `Custom_${fileName.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_')}`);
  }

  const data = await apiJson('/api/assets', { method: 'POST', body: form });
  const asset = data.asset;
  outJson({ ok: true, ref: asset.ref, resource: asset, asset });
}

async function cmdResource(positional, flags) {
  const sub = positional[1] || 'list';
  if (sub === 'list') return cmdResourcesList(flags);
  if (sub === 'import' || sub === 'upload') return cmdUpload(positional[2], flags);
  if (sub === 'promote') {
    const projectId = positional[2] || flags.project;
    const id = positional[3] || flags.id;
    if (!projectId || !id) {
      outJson({ ok: false, error: 'Usage: resource promote <projectId> <assetId>' }, 2);
    }
    const data = await apiJson('/api/assets/promote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId, id })
    });
    outJson({ ok: true, ...data });
  }
  outJson({ ok: false, error: `Unknown resource subcommand: ${sub}` }, 2);
}

async function cmdPack(positional, flags) {
  const sub = positional[1];
  if (sub === 'export') {
    const targetType = flags.type === 'project' ? 'project' : 'clip';
    const data = await apiJson('/api/packs/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetType,
        projectId: flags.project && flags.project !== 'common' ? flags.project : null,
        clipId: flags.clip,
        includePresets: flags['no-presets'] !== 'true',
        includeResources: flags['no-resources'] !== 'true'
      })
    });
    outJson({ ok: true, pack: data });
  }
  if (sub === 'import') {
    const zipPath = positional[2];
    if (!zipPath) outJson({ ok: false, error: 'Usage: pack import <zip-path> [--project <projId>]' }, 2);
    const abs = path.resolve(zipPath);
    if (!fs.existsSync(abs)) outJson({ ok: false, error: `Pack not found: ${abs}` }, 2);
    const form = new FormData();
    form.append('file', new Blob([fs.readFileSync(abs)], { type: 'application/zip' }), path.basename(abs));
    if (flags.project && flags.project !== 'common') form.append('targetProjectId', flags.project);
    if (flags.conflict) form.append('conflictMode', flags.conflict);
    const data = await apiJson('/api/packs/import', { method: 'POST', body: form });
    outJson({ ok: true, ...data });
  }
  outJson({ ok: false, error: 'Usage: pack export|import ...' }, 2);
}

async function cmdState(flags) {
  const data = await apiJson('/api/state');
  const key = flags.clip || flags.scene;
  if (key) {
    outJson({
      ok: true,
      clip: key,
      prefs: data.prefs || {},
      memory: (data.memory && (data.memory[key] || data.memory[`common/${key}`])) || null
    });
  }
  outJson({ ok: true, ...data });
}

async function cmdPresets(flags) {
  const data = await apiJson('/api/presets');
  const all = data.presets || {};
  const key = flags.clip || flags.scene;
  if (key) {
    const list = all[key] || all[`common/${key}`] || [];
    outJson({ ok: true, clip: key, count: list.length, presets: list });
  }
  outJson({ ok: true, presets: all });
}

async function cmdExports() {
  const data = await apiJson('/api/exports');
  outJson({ ok: true, count: (data.exports || []).length, exports: data.exports || [] });
}

async function cmdLive() {
  const [telData, stateData] = await Promise.all([apiJson('/api/telemetry'), apiJson('/api/state')]);
  const telemetry = telData.telemetry || {};
  const activeKey = telemetry.activeKey || stateData.prefs?.lastSceneId || null;
  const activeMemory =
    activeKey && stateData.memory
      ? stateData.memory[activeKey] || stateData.memory[`common/${activeKey}`] || null
      : null;
  outJson({
    ok: true,
    telemetry,
    activeKey,
    activeMemory,
    studioUrl: activeKey ? `${STUDIO_URL}/?scene=${encodeURIComponent(activeKey)}` : STUDIO_URL
  });
}

async function cmdSnapshot(positional, flags) {
  const scopeKey = positional[1] || flags.clip || flags.scene || undefined;
  const payload = {
    scopeKey,
    mode: flags.single !== undefined ? 'single' : 'contact-sheet',
    frames: flags.frames ? Number(flags.frames) : undefined,
    cols: flags.cols ? Number(flags.cols) : undefined,
    tileWidth: flags.width ? Number(flags.width) : undefined,
    bgMode: flags.bg || flags.bgMode || undefined,
    preset: flags.preset || undefined
  };

  if (flags.times) {
    payload.times = String(flags.times)
      .split(',')
      .map(s => Number(s.trim()))
      .filter(n => Number.isFinite(n));
  }
  if (flags.single !== undefined) {
    payload.singleTime =
      flags.single === 'true' || flags.single === 'playhead' ? 'playhead' : Number(flags.single);
  }

  const data = await apiJson('/api/agent/snapshot', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  outJson(data);
}

async function cmdRender(positional, flags) {
  const scopeKey = positional[1] || flags.clip || flags.scene || undefined;
  const payload = {
    scopeKey,
    format: flags.format || undefined,
    preset: flags.preset || undefined,
    fps: flags.fps ? Number(flags.fps) : undefined,
    quality: flags.quality || undefined,
    scale: flags.scale ? Number(flags.scale) : undefined,
    bgMode: flags.bg || flags.bgMode || undefined,
    atTime: flags.at !== undefined ? Number(flags.at) : undefined
  };
  const data = await apiJson('/api/agent/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  outJson(data);
}

async function cmdAudio(positional, flags) {
  const sub = positional[1];
  const target = sub === 'analyze' ? positional[2] || flags.ref || flags.file : sub || flags.ref || flags.file;
  if (!target) {
    outJson(
      {
        ok: false,
        error:
          'Missing audio target. Usage: audio analyze <asset://...|local-file> [--start S] [--end E] [--max-onsets N] [--min-gap S] [--silence-db -34]'
      },
      2
    );
  }

  const opts = {
    startSec: flags.start !== undefined ? Number(flags.start) : undefined,
    endSec: flags.end !== undefined ? Number(flags.end) : undefined,
    maxDurationSec: flags['max-duration'] !== undefined ? Number(flags['max-duration']) : undefined,
    maxOnsets: flags['max-onsets'] !== undefined ? Number(flags['max-onsets']) : undefined,
    minOnsetGapSec: flags['min-gap'] !== undefined ? Number(flags['min-gap']) : undefined,
    silenceDb: flags['silence-db'] !== undefined ? Number(flags['silence-db']) : undefined,
    minSilenceSec: flags['min-silence'] !== undefined ? Number(flags['min-silence']) : undefined,
    curvePoints: flags['curve-points'] !== undefined ? Number(flags['curve-points']) : undefined
  };

  if (target.startsWith('asset://')) {
    const data = await apiJson('/api/audio/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: target, ...opts })
    });
    outJson(data);
  }

  const abs = path.resolve(target);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    outJson({ ok: false, error: `File not found: ${abs}` }, 2);
  }
  const ext = path.extname(abs).toLowerCase();
  const mime = EXT_TO_MIME[ext] || 'application/octet-stream';
  const form = new FormData();
  form.append('file', new Blob([fs.readFileSync(abs)], { type: mime }), path.basename(abs));
  for (const [k, v] of Object.entries(opts)) {
    if (v !== undefined && Number.isFinite(v)) form.append(k, String(v));
  }
  const data = await apiJson('/api/audio/analyze', { method: 'POST', body: form });
  outJson(data);
}

const { positional, flags } = parseArgs(process.argv.slice(2));
const cmd = positional[0];

if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
  console.log(`SnoAkari Motion Studio CLI (v1.5)
Creative Essentials, Visual & Audio Self-Check:
  health                                        Check API status, connected Studio tabs & FFmpeg support
  clip create <id> [--project <p>] [--template] Create a clip scaffold and return its index.ts path
  snapshot [scopeKey] [--frames 6] [--times ..] Render a visual contact-sheet (or --single <t|playhead>) PNG
  live | diagnostics                            Read live Studio playhead, active params & runtime/WebGL errors
  audio analyze <asset://...|file> [flags]      Extract BPM, beats, ±16ms onsets, energy sections & silences
  render [scopeKey] [--format mp4|gif|...]      Trigger GPU render export from CLI into workspace/exports/
  resources [--project <p>] [--kind <k>]        List project & common resources with asset:// refs
  upload <file> [--project <p>|common]          Upload local image/video/audio/font/subtitle resource

Workspace Organization:
  project list|create|update|delete             Manage Projects (workspace/projects/)
  clip list|create|move|duplicate|delete        List, scaffold, move, duplicate, or delete Clips
  resource list|import|promote                  Manage dual-layer Project & Common Resources
  pack export|import                            Export/import modular .zip packs (presets & resources optional)
  state|presets|exports|capabilities            Inspect UI state, presets, rendered exports, and FFmpeg`);
  process.exit(0);
}

switch (cmd) {
  case 'health':
    await cmdHealth();
    break;
  case 'capabilities':
    await cmdCapabilities();
    break;
  case 'project':
  case 'projects':
    await cmdProjects(positional, flags);
    break;
  case 'clip':
  case 'clips':
    await cmdClips(positional, flags);
    break;
  case 'scenes':
    await cmdClips(['clip', 'list'], flags);
    break;
  case 'resources':
  case 'assets':
    await cmdResourcesList(flags);
    break;
  case 'resource':
    await cmdResource(positional, flags);
    break;
  case 'upload':
    await cmdUpload(positional[1], flags);
    break;
  case 'pack':
    await cmdPack(positional, flags);
    break;
  case 'state':
    await cmdState(flags);
    break;
  case 'presets':
    await cmdPresets(flags);
    break;
  case 'exports':
    await cmdExports();
    break;
  case 'live':
  case 'diagnostics':
    await cmdLive();
    break;
  case 'snapshot':
    await cmdSnapshot(positional, flags);
    break;
  case 'render':
    await cmdRender(positional, flags);
    break;
  case 'audio':
    await cmdAudio(positional, flags);
    break;
  default:
    outJson({ ok: false, error: `Unknown command: ${cmd}. Run with --help for usage.` }, 2);
}
