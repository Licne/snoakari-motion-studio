import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const workspaceDir = process.env.SNOAKARI_WORKSPACE
  ? path.resolve(process.env.SNOAKARI_WORKSPACE)
  : path.join(repoRoot, 'workspace');
const commonClipsDir = path.join(workspaceDir, 'common', 'clips');
const projectsDir = path.join(workspaceDir, 'projects');
const apiPort = Number(process.env.SNOAKARI_API_PORT || 43120);

function snoakariWorkspacePlugin(): Plugin {
  const normCommonClips = path.resolve(commonClipsDir).replace(/\\/g, '/').toLowerCase();
  const normProjects = path.resolve(projectsDir).replace(/\\/g, '/').toLowerCase();

  const extractClipMeta = (filePath: string): { scopeKey: string; clipId: string; rel: string } | null => {
    const norm = path.resolve(filePath).replace(/\\/g, '/');
    const lower = norm.toLowerCase();

    // Never reload code when .studio/ presets/memory or resources/ files change
    if (
      lower.includes('/.studio/') ||
      lower.endsWith('/.studio') ||
      lower.includes('/resources/') ||
      lower.endsWith('/resources')
    ) {
      return null;
    }

    if (lower.startsWith(normCommonClips + '/')) {
      const rel = norm.slice(normCommonClips.length + 1);
      const clipId = rel.split('/')[0];
      if (!clipId || clipId.startsWith('.')) return null;
      return { scopeKey: `common/${clipId}`, clipId, rel };
    }

    if (lower.startsWith(normProjects + '/')) {
      const rel = norm.slice(normProjects.length + 1);
      const segs = rel.split('/');
      if (segs.length >= 3 && segs[1] === 'clips') {
        const projId = segs[0];
        const clipId = segs[2];
        if (!projId || !clipId || projId.startsWith('.') || clipId.startsWith('.')) return null;
        return { scopeKey: `project/${projId}/${clipId}`, clipId, rel };
      }
    }

    return null;
  };

  return {
    name: 'snoakari-workspace-clips',
    configureServer(server) {
      fs.mkdirSync(commonClipsDir, { recursive: true });
      fs.mkdirSync(projectsDir, { recursive: true });
      server.watcher.add([commonClipsDir, projectsDir]);

      const notifyListChange = (filePath: string) => {
        const info = extractClipMeta(filePath);
        if (info) {
          server.ws.send({
            type: 'custom',
            event: 'snoakari:scenes-changed',
            data: { scopeKey: info.scopeKey, sceneId: info.clipId, ts: Date.now() }
          });
        }
      };

      server.watcher.on('add', notifyListChange);
      server.watcher.on('unlink', notifyListChange);
    },
    handleHotUpdate(ctx) {
      const info = extractClipMeta(ctx.file);
      if (!info) return;

      const visited = new Set<string>();
      const invalidateRecursive = (mod: (typeof ctx.modules)[number]) => {
        if (!mod || (mod.id && visited.has(mod.id))) return;
        if (mod.id) visited.add(mod.id);
        ctx.server.moduleGraph.invalidateModule(mod, undefined, ctx.timestamp, true);
        for (const imp of mod.importers) {
          invalidateRecursive(imp);
        }
      };
      for (const m of ctx.modules) {
        invalidateRecursive(m);
      }

      ctx.server.ws.send({
        type: 'custom',
        event: 'snoakari:scene-update',
        data: { scopeKey: info.scopeKey, sceneId: info.clipId, file: info.rel, ts: ctx.timestamp }
      });

      return [];
    },
    resolveId(source) {
      const clean = source.split('?')[0];
      if (clean.startsWith('/@snoakari-clips/common/')) {
        const rest = decodeURIComponent(clean.slice('/@snoakari-clips/common/'.length));
        const abs = path.resolve(commonClipsDir, rest);
        if (
          abs.toLowerCase().startsWith(normCommonClips.replace(/\//g, path.sep).toLowerCase() + path.sep) &&
          fs.existsSync(abs)
        ) {
          return abs;
        }
      }
      if (clean.startsWith('/@snoakari-clips/project/')) {
        const rest = clean.slice('/@snoakari-clips/project/'.length);
        const segs = rest.split('/').map(s => decodeURIComponent(s));
        if (segs.length >= 3) {
          const [projId, clipId, ...fileSegs] = segs;
          const abs = path.resolve(projectsDir, projId, 'clips', clipId, ...fileSegs);
          if (
            abs.toLowerCase().startsWith(normProjects.replace(/\//g, path.sep).toLowerCase() + path.sep) &&
            fs.existsSync(abs)
          ) {
            return abs;
          }
        }
      }
      return null;
    }
  };
}

export default defineConfig({
  root: __dirname,
  plugins: [tailwindcss(), react(), snoakariWorkspacePlugin()],
  resolve: {
    alias: {
      '@snoakari/core': path.resolve(__dirname, '../core/src/index.ts')
    }
  },
  server: {
    host: '127.0.0.1',
    port: Number(process.env.SNOAKARI_STUDIO_PORT || 5173),
    strictPort: false,
    fs: {
      allow: [repoRoot, workspaceDir]
    },
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${apiPort}`,
        changeOrigin: true
      }
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true
  }
});
