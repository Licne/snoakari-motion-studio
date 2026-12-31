#!/usr/bin/env node
/**
 * lint-scene.mjs — Zero-dependency static pre-flight linter for SnoAkari Motion Studio (v1.2+)
 * Supports modular TS/JS/GLSL scene folders (`defineScene` / `defineSequence`) and legacy `scene.js`.
 *
 * Usage:
 *   node lint-scene.mjs <scene-dir-or-file> [more-targets...]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const VALID_EASE = new Set([
  'linear',
  'outCubic',
  'inCubic',
  'inOutCubic',
  'outQuart',
  'outExpo',
  'outBack',
  'inOutSine'
]);

const CODE_EXTS = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs']);
const GLSL_EXTS = new Set(['.glsl', '.frag', '.fs', '.vert', '.vs']);
const MODULE_ENTRIES = ['index.ts', 'index.tsx', 'index.mjs', 'index.js'];

function getLineNumber(src, index) {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (src.charCodeAt(i) === 10) line++;
  }
  return line;
}

function stripCommentsPreserveLines(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:\\])\/\/[^\n]*/g, (m, p1) => p1 + ' '.repeat(m.length - p1.length));
}

function collectFiles(targetPath) {
  const abs = path.resolve(targetPath);
  if (!fs.existsSync(abs)) {
    return { missing: abs, isDir: false, files: [] };
  }
  const st = fs.statSync(abs);
  if (st.isFile()) {
    return { missing: null, isDir: false, root: path.dirname(abs), files: [abs] };
  }

  const files = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'dist') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (CODE_EXTS.has(ext) || GLSL_EXTS.has(ext)) {
          files.push(full);
        }
      }
    }
  };
  walk(abs);
  return { missing: null, isDir: true, root: abs, files };
}

function lintGlslFile(filePath, src) {
  const errors = [];
  const warnings = [];
  const stripped = stripCommentsPreserveLines(src);

  const fwidthRe = /\bfwidth\s*\(/g;
  let m;
  while ((m = fwidthRe.exec(stripped)) !== null) {
    if (!/#version\s+300\s+es|GL_OES_standard_derivatives/.test(src)) {
      errors.push({
        line: getLineNumber(src, m.index),
        msg: 'GLSL fwidth() used without #version 300 es or GL_OES_standard_derivatives (fails on WebGL1).'
      });
    }
  }
  return { file: filePath, errors, warnings };
}

function lintCodeFile(filePath, isLegacyEntry) {
  const errors = [];
  const warnings = [];
  const src = fs.readFileSync(filePath, 'utf8');
  const ext = path.extname(filePath).toLowerCase();

  if (GLSL_EXTS.has(ext)) {
    return lintGlslFile(filePath, src);
  }

  // 1. JS syntax check for plain JS/MJS files
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
    try {
      execFileSync(process.execPath, ['--check', filePath], { stdio: 'pipe' });
    } catch (err) {
      const msg = (err.stderr?.toString() || err.message || 'Syntax error').trim().split(/\r?\n/)[0];
      errors.push({ line: 0, msg: `JS syntax error: ${msg}` });
      return { file: filePath, errors, warnings };
    }
  }

  const stripped = stripCommentsPreserveLines(src);

  // 2. Forbidden UI / Node imports inside browser scenes
  const forbiddenImportRe = /\bfrom\s+['"](node:[^'"]+|fs|path|child_process|os|crypto|react|react-dom|vue|hono)['"]/g;
  let m;
  while ((m = forbiddenImportRe.exec(stripped)) !== null) {
    errors.push({
      line: getLineNumber(src, m.index),
      msg: `Forbidden import "${m[1]}". Scenes run in the browser and must stay 0-UI / 0-Node.`
    });
  }

  // 3. lib.ease.* whitelist
  const easeRe = /\blib\s*\.\s*ease\s*\.\s*([A-Za-z_$][A-Za-z0-9_$]*)/g;
  while ((m = easeRe.exec(stripped)) !== null) {
    if (!VALID_EASE.has(m[1])) {
      errors.push({
        line: getLineNumber(src, m.index),
        msg: `Undefined easing "lib.ease.${m[1]}". Allowed: ${[...VALID_EASE].join(', ')}`
      });
    }
  }

  // 4. Direct AudioContext construction (breaks OfflineAudioContext export)
  const audioCtxRe = /\bnew\s+(window\.)?(webkit)?AudioContext\s*\(/g;
  while ((m = audioCtxRe.exec(stripped)) !== null) {
    errors.push({
      line: getLineNumber(src, m.index),
      msg: 'Direct AudioContext construction breaks offline export. Use audioCtx passed to scheduleAudio().'
    });
  }

  // 5. Raw <video> creation / manual currentTime seeking (breaks WebCodecs frame-exact offline export)
  const rawVideoRe = /document\s*\.\s*createElement\s*\(\s*['"]video['"]\s*\)/g;
  while ((m = rawVideoRe.exec(stripped)) !== null) {
    errors.push({
      line: getLineNumber(src, m.index),
      msg: 'Raw <video> element breaks WebCodecs offline export. Use schema type "video" + lib.getVideoFrame() / lib.prepareVideoFrame().'
    });
  }

  // 6. Legacy scene.js ES module check
  if (isLegacyEntry) {
    const esmRe = /^\s*(import\s+[\s\S]*?from\s+['"]|export\s+(default|const|let|var|function|class)\b)/gm;
    while ((m = esmRe.exec(stripped)) !== null) {
      errors.push({
        line: getLineNumber(src, m.index),
        msg: 'ES module import/export detected in legacy scene.js. Migrate to index.ts (defineScene) or keep IIFE.'
      });
    }
  }

  // 7. WebGL1 fwidth() trap in inline GLSL strings
  const fwidthRe = /\bfwidth\s*\(/g;
  while ((m = fwidthRe.exec(stripped)) !== null) {
    if (!/#version\s+300\s+es|GL_OES_standard_derivatives/.test(src)) {
      errors.push({
        line: getLineNumber(src, m.index),
        msg: 'GLSL fwidth() used without #version 300 es or GL_OES_standard_derivatives.'
      });
    }
  }

  // 8. Determinism warnings: Math.random(), Date.now(), performance.now()
  const randRe = /\bMath\s*\.\s*random\s*\(/g;
  while ((m = randRe.exec(stripped)) !== null) {
    warnings.push({
      line: getLineNumber(src, m.index),
      msg: 'Math.random() breaks scrubbing & export parity. Use lib.prng(seed) instead.'
    });
  }

  const nowRe = /\b(Date|performance)\s*\.\s*now\s*\(/g;
  while ((m = nowRe.exec(stripped)) !== null) {
    warnings.push({
      line: getLineNumber(src, m.index),
      msg: `${m[0]}) breaks deterministic time rendering. Derive motion from t / localTime instead.`
    });
  }

  // 9. Inline Base64 asset bloat warning (> 4 KB)
  const base64Re = /data:(image|audio|video)\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]{4096,}/g;
  while ((m = base64Re.exec(src)) !== null) {
    warnings.push({
      line: getLineNumber(src, m.index),
      msg: `Large inline Base64 ${m[1]} detected. Upload via studio-cli.mjs upload and bind asset://<id> instead.`
    });
  }

  return { file: filePath, errors, warnings };
}

function lintTarget(target) {
  const collected = collectFiles(target);
  const results = [];

  if (collected.missing) {
    results.push({
      file: collected.missing,
      errors: [{ line: 0, msg: 'Target file or directory not found.' }],
      warnings: []
    });
    return results;
  }

  if (collected.isDir) {
    const modEntry = MODULE_ENTRIES.map(n => path.join(collected.root, n)).find(p => fs.existsSync(p));
    const legacyEntry = path.join(collected.root, 'scene.js');
    const hasLegacy = fs.existsSync(legacyEntry);

    if (!modEntry && !hasLegacy) {
      results.push({
        file: collected.root,
        errors: [{ line: 0, msg: 'Scene directory must contain index.ts/js (Scene Contract v2) or scene.js (legacy).' }],
        warnings: []
      });
    } else if (modEntry) {
      const content = fs.readFileSync(modEntry, 'utf8');
      if (!/export\s+default\b/.test(content) || !/\b(defineScene|defineSequence)\s*[<(]/.test(content)) {
        results.push({
          file: modEntry,
          errors: [],
          warnings: [{ line: 1, msg: 'Module entry should `export default defineScene(...)` or `export default defineSequence(...)`.' }]
        });
      }
    }
  }

  for (const file of collected.files) {
    const isLegacy = path.basename(file) === 'scene.js';
    results.push(lintCodeFile(file, isLegacy));
  }

  return results;
}

const targets = process.argv.slice(2);
if (targets.length === 0) {
  console.error('Usage: node lint-scene.mjs <scene-dir-or-file> [more-targets...]');
  process.exit(2);
}

let totalErrors = 0;
let totalWarnings = 0;

for (const t of targets) {
  const resList = lintTarget(t);
  for (const res of resList) {
    totalErrors += res.errors.length;
    totalWarnings += res.warnings.length;
    const status = res.errors.length > 0 ? 'FAIL' : res.warnings.length > 0 ? 'WARN' : 'PASS';
    console.log(`[${status}] ${res.file} (${res.errors.length} error(s), ${res.warnings.length} warning(s))`);
    for (const e of res.errors) console.log(`  ERROR   L${e.line}: ${e.msg}`);
    for (const w of res.warnings) console.log(`  WARN    L${w.line}: ${w.msg}`);
  }
}

console.log(`\nSummary: ${totalErrors} error(s), ${totalWarnings} warning(s).`);
process.exit(totalErrors > 0 ? 1 : 0);
