#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const scenesDir = process.env.SNOAKARI_WORKSPACE
  ? path.join(path.resolve(process.env.SNOAKARI_WORKSPACE), 'scenes')
  : path.join(rootDir, 'workspace', 'scenes');

if (!fs.existsSync(scenesDir)) {
  console.error(`[scene:check] Scenes directory not found: ${scenesDir}`);
  process.exit(1);
}

const entries = fs.readdirSync(scenesDir, { withFileTypes: true });
let checked = 0;
let errors = 0;

for (const entry of entries) {
  if (entry.name.startsWith('.') || entry.name === 'assets') continue;
  if (entry.isDirectory()) {
    const dir = path.join(scenesDir, entry.name);
    const tsEntry = ['index.ts', 'index.tsx', 'index.mjs', 'index.js']
      .map(f => path.join(dir, f))
      .find(f => fs.existsSync(f));
    const legacyEntry = path.join(dir, 'scene.js');

    if (!tsEntry && !fs.existsSync(legacyEntry)) {
      console.warn(`[scene:check] WARN: folder "${entry.name}" has neither index.ts/js nor scene.js`);
      continue;
    }

    if (fs.existsSync(legacyEntry)) {
      try {
        execFileSync(process.execPath, ['--check', legacyEntry], { stdio: 'pipe' });
        console.log(`[scene:check] OK (legacy): ${entry.name}/scene.js`);
        checked++;
      } catch (err) {
        console.error(`[scene:check] FAIL: ${entry.name}/scene.js`);
        console.error(err.stderr?.toString() || err.message);
        errors++;
      }
    }

    if (tsEntry) {
      const content = fs.readFileSync(tsEntry, 'utf8');
      if (!content.includes('export default') && !content.includes('defineScene') && !content.includes('defineSequence')) {
        console.warn(`[scene:check] WARN: ${entry.name}/${path.basename(tsEntry)} should export default defineScene(...) or defineSequence(...)`);
      }
      if (tsEntry.endsWith('.js') || tsEntry.endsWith('.mjs')) {
        try {
          execFileSync(process.execPath, ['--check', tsEntry], { stdio: 'pipe' });
        } catch (err) {
          console.error(`[scene:check] FAIL: ${entry.name}/${path.basename(tsEntry)}`);
          console.error(err.stderr?.toString() || err.message);
          errors++;
          continue;
        }
      }
      console.log(`[scene:check] OK (module): ${entry.name}/${path.basename(tsEntry)}`);
      checked++;
    }
  } else if (entry.isFile() && entry.name.endsWith('.js')) {
    const file = path.join(scenesDir, entry.name);
    try {
      execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
      console.log(`[scene:check] OK (legacy-flat): ${entry.name}`);
      checked++;
    } catch (err) {
      console.error(`[scene:check] FAIL: ${entry.name}`);
      console.error(err.stderr?.toString() || err.message);
      errors++;
    }
  }
}

console.log(`[scene:check] Checked ${checked} scene(s), ${errors} error(s).`);
if (errors > 0) process.exit(1);
