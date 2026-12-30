#!/usr/bin/env node
import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const shouldOpen = process.argv.includes('--open');
const studioPort = Number(process.env.SNOAKARI_STUDIO_PORT || 5173);
const studioUrl = `http://127.0.0.1:${studioPort}/`;

const children = [];

function startProcess(label, args) {
  const child = spawn(npmCmd, args, {
    cwd: rootDir,
    stdio: ['ignore', 'inherit', 'inherit'],
    shell: process.platform === 'win32',
    env: { ...process.env }
  });
  child.on('exit', (code, signal) => {
    if (signal) return;
    if (code && code !== 0) {
      console.error(`[dev] ${label} exited with code ${code}`);
      shutdown(code);
    }
  });
  children.push(child);
  return child;
}

function openBrowser(url) {
  if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

function waitAndOpenBrowser(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  const poll = () => {
    if (shuttingDown || Date.now() > deadline) return;
    const req = http.get(url, res => {
      res.resume();
      if (res.statusCode && res.statusCode < 500) {
        console.log(`[SnoAkari Motion Studio] Ready! Opening ${url}`);
        openBrowser(url);
      } else {
        setTimeout(poll, 300);
      }
    });
    req.on('error', () => setTimeout(poll, 300));
    req.setTimeout(1000, () => {
      req.destroy();
      setTimeout(poll, 300);
    });
  };
  setTimeout(poll, 450);
}

let shuttingDown = false;
function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
  }
  setTimeout(() => process.exit(exitCode), 200);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

console.log('[SnoAkari Motion Studio] Starting local server & Vite Studio...');
startProcess('server', ['-w', '@snoakari/server', 'run', 'dev']);
startProcess('studio', ['-w', '@snoakari/studio', 'run', 'dev']);

if (shouldOpen) {
  waitAndOpenBrowser(studioUrl);
}
