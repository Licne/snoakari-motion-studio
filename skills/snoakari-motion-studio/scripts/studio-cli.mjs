#!/usr/bin/env node
/**
 * studio-cli.mjs — Zero-dependency CLI for AI agents interacting with local SnoAkari Motion Studio.
 *
 * Usage:
 *   node studio-cli.mjs health
 *   node studio-cli.mjs capabilities
 *   node studio-cli.mjs scenes
 *   node studio-cli.mjs assets [--kind image|audio|font|video|subtitle]
 *   node studio-cli.mjs upload <file-path> [--kind auto|image|audio|font|video|subtitle] [--width N] [--height N] [--duration N] [--font-family NAME]
 *   node studio-cli.mjs state [--scene <id>]
 *   node studio-cli.mjs presets [--scene <id>]
 *   node studio-cli.mjs exports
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
    outJson(
      {
        ok: false,
        status: res.status,
        error: body?.error || `HTTP ${res.status}`,
        url
      },
      1
    );
  }
  return body;
}

async function cmdHealth() {
  const data = await apiJson('/api/health');
  outJson({
    ...data,
    apiUrl: API_BASE,
    studioUrl: STUDIO_URL
  });
}

async function cmdCapabilities() {
  const data = await apiJson('/api/capabilities');
  outJson({ ok: true, capabilities: data });
}

async function cmdScenes() {
  const data = await apiJson('/api/scenes');
  outJson({ ok: true, count: (data.scenes || []).length, scenes: data.scenes || [] });
}

async function cmdAssets(flags) {
  const kind = flags.kind ? `?kind=${encodeURIComponent(flags.kind)}` : '';
  const data = await apiJson(`/api/assets${kind}`);
  const assets = (data.assets || []).map(a => ({
    ...a,
    ref: `asset://${a.id}`
  }));
  outJson({ ok: true, count: assets.length, assets });
}

async function cmdUpload(positional, flags) {
  const filePath = positional[1];
  if (!filePath) {
    outJson({ ok: false, error: 'Missing <file-path>. Usage: studio-cli.mjs upload <file-path> [--kind image|audio|video|font|subtitle]' }, 2);
  }
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    outJson({ ok: false, error: `File not found: ${abs}` }, 2);
  }

  const ext = path.extname(abs).toLowerCase();
  const kind = flags.kind && flags.kind !== 'auto' ? flags.kind : EXT_TO_KIND[ext];
  if (!kind) {
    outJson({ ok: false, error: `Could not infer asset kind for extension "${ext}". Pass --kind image|audio|video|font|subtitle.` }, 2);
  }

  const bytes = fs.readFileSync(abs);
  const mime = EXT_TO_MIME[ext] || 'application/octet-stream';
  const fileName = path.basename(abs);
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: mime }), fileName);
  form.append('kind', kind);

  if (flags.width) form.append('width', String(flags.width));
  if (flags.height) form.append('height', String(flags.height));
  if (flags.duration) form.append('duration', String(flags.duration));
  if (flags.fps) form.append('fps', String(flags.fps));
  if (flags['has-audio']) form.append('hasAudio', String(flags['has-audio']));
  if (flags['font-family']) {
    form.append('fontFamily', String(flags['font-family']));
  } else if (kind === 'font') {
    const family = `Custom_${fileName.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    form.append('fontFamily', family);
  }

  const data = await apiJson('/api/assets', { method: 'POST', body: form });
  const asset = data.asset;
  outJson({
    ok: true,
    ref: `asset://${asset.id}`,
    asset
  });
}

async function cmdState(flags) {
  const data = await apiJson('/api/state');
  if (flags.scene) {
    outJson({
      ok: true,
      sceneId: flags.scene,
      prefs: data.prefs || {},
      memory: (data.memory && data.memory[flags.scene]) || null
    });
  }
  outJson({ ok: true, ...data });
}

async function cmdPresets(flags) {
  const data = await apiJson('/api/presets');
  const all = data.presets || {};
  if (flags.scene) {
    const list = all[flags.scene] || [];
    outJson({ ok: true, sceneId: flags.scene, count: list.length, presets: list });
  }
  outJson({ ok: true, presets: all });
}

async function cmdExports() {
  const data = await apiJson('/api/exports');
  outJson({ ok: true, count: (data.exports || []).length, exports: data.exports || [] });
}

const { positional, flags } = parseArgs(process.argv.slice(2));
const cmd = positional[0];

if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
  console.log(`SnoAkari Motion Studio CLI
Commands:
  health                                  Check Studio API status, workspace path, and FFmpeg support
  capabilities                            Query FFmpeg / ProRes 4444 availability
  scenes                                  List all discovered scenes in workspace/scenes/
  assets [--kind <kind>]                  List uploaded assets and their asset://<id> refs
  upload <file> [--kind <kind>]           Upload local image/audio/video/font/subtitle into Asset Vault
  state [--scene <id>]                    Read user's current UI prefs, params, duration, and backdrop
  presets [--scene <id>]                  List saved named presets
  exports                                 List recent exported media files in workspace/exports/`);
  process.exit(0);
}

switch (cmd) {
  case 'health':
    await cmdHealth();
    break;
  case 'capabilities':
    await cmdCapabilities();
    break;
  case 'scenes':
    await cmdScenes();
    break;
  case 'assets':
    await cmdAssets(flags);
    break;
  case 'upload':
    await cmdUpload(positional, flags);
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
  default:
    outJson({ ok: false, error: `Unknown command: ${cmd}. Run with --help for usage.` }, 2);
}
