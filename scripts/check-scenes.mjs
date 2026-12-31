#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const workspaceDir = process.env.SNOAKARI_WORKSPACE
  ? path.resolve(process.env.SNOAKARI_WORKSPACE)
  : path.join(rootDir, 'workspace');

const commonClipsDir = path.join(workspaceDir, 'common', 'clips');
const projectsDir = path.join(workspaceDir, 'projects');

let checked = 0;
let errors = 0;

function checkClipsInDir(clipsDir, scopeLabel) {
  if (!fs.existsSync(clipsDir)) return;
  const entries = fs.readdirSync(clipsDir, { withFileTypes: true });

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'assets') continue;
    const dir = path.join(clipsDir, entry.name);
    const tsEntry = ['index.ts', 'index.tsx', 'index.mjs', 'index.js']
      .map(f => path.join(dir, f))
      .find(f => fs.existsSync(f));
    const legacyEntry = path.join(dir, 'scene.js');

    if (!tsEntry && !fs.existsSync(legacyEntry)) {
      console.warn(`[scene:check] WARN: folder "${scopeLabel}/${entry.name}" has neither index.ts/js nor scene.js`);
      continue;
    }

    if (fs.existsSync(legacyEntry)) {
      try {
        execFileSync(process.execPath, ['--check', legacyEntry], { stdio: 'pipe' });
        console.log(`[scene:check] OK (legacy): ${scopeLabel}/${entry.name}/scene.js`);
        checked++;
      } catch (err) {
        console.error(`[scene:check] FAIL: ${scopeLabel}/${entry.name}/scene.js`);
        console.error(err.stderr?.toString() || err.message);
        errors++;
      }
    }

    if (tsEntry) {
      const content = fs.readFileSync(tsEntry, 'utf8');
      if (!content.includes('export default') && !content.includes('defineScene') && !content.includes('defineSequence')) {
        console.warn(`[scene:check] WARN: ${scopeLabel}/${entry.name}/${path.basename(tsEntry)} should export default defineScene(...) or defineSequence(...)`);
      }
      if (tsEntry.endsWith('.js') || tsEntry.endsWith('.mjs')) {
        try {
          execFileSync(process.execPath, ['--check', tsEntry], { stdio: 'pipe' });
        } catch (err) {
          console.error(`[scene:check] FAIL: ${scopeLabel}/${entry.name}/${path.basename(tsEntry)}`);
          console.error(err.stderr?.toString() || err.message);
          errors++;
          continue;
        }
      }
      console.log(`[scene:check] OK (module): ${scopeLabel}/${entry.name}/${path.basename(tsEntry)}`);
      checked++;
    }
  }
}

checkClipsInDir(commonClipsDir, 'common');
if (fs.existsSync(projectsDir)) {
  for (const ent of fs.readdirSync(projectsDir, { withFileTypes: true })) {
    if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
    checkClipsInDir(path.join(projectsDir, ent.name, 'clips'), `project/${ent.name}`);
  }
}

console.log(`[scene:check] Checked ${checked} clip(s), ${errors} error(s).`);
if (errors > 0 || checked === 0) process.exit(1);
