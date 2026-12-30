import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const workspaceDir = process.env.SNOAKARI_WORKSPACE
  ? path.resolve(process.env.SNOAKARI_WORKSPACE)
  : path.join(repoRoot, 'workspace');
const scenesDir = path.join(workspaceDir, 'scenes');
const apiPort = Number(process.env.SNOAKARI_API_PORT || 43120);

function snoakariWorkspacePlugin(): Plugin {
  const normScenesDir = path.resolve(scenesDir).replace(/\\/g, '/').toLowerCase();

  return {
    name: 'snoakari-workspace-scenes',
    configureServer(server) {
      // Watch workspace/scenes for add/unlink so new scenes appear immediately without restart
      server.watcher.add(scenesDir);

      const extractSceneId = (filePath: string): string | null => {
        const norm = path.resolve(filePath).replace(/\\/g, '/');
        const lower = norm.toLowerCase();
        if (!lower.startsWith(normScenesDir + '/')) return null;
        const rel = norm.slice(normScenesDir.length + 1);
        const firstSeg = rel.split('/')[0];
        if (!firstSeg || firstSeg.startsWith('.') || firstSeg === 'assets') return null;
        return firstSeg.endsWith('.js') ? firstSeg.slice(0, -3) : firstSeg;
      };

      const notifyListChange = (filePath: string) => {
        const sceneId = extractSceneId(filePath);
        if (sceneId) {
          server.ws.send({
            type: 'custom',
            event: 'snoakari:scenes-changed',
            data: { sceneId, ts: Date.now() }
          });
        }
      };

      server.watcher.on('add', notifyListChange);
      server.watcher.on('unlink', notifyListChange);
    },
    handleHotUpdate(ctx) {
      const normFile = path.resolve(ctx.file).replace(/\\/g, '/');
      const lower = normFile.toLowerCase();
      if (!lower.startsWith(normScenesDir + '/')) return;

      const rel = normFile.slice(normScenesDir.length + 1);
      const firstSeg = rel.split('/')[0];
      const sceneId = firstSeg?.endsWith('.js') ? firstSeg.slice(0, -3) : firstSeg;
      if (!sceneId) return;

      // Invalidate edited module and all its importers inside Vite's module graph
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

      // Send targeted custom HMR event so Studio reloads scene in-place preserving `t` & `params`
      ctx.server.ws.send({
        type: 'custom',
        event: 'snoakari:scene-update',
        data: { sceneId, file: rel, ts: ctx.timestamp }
      });

      // Prevent Vite full-page reload
      return [];
    },
    resolveId(source) {
      if (source.startsWith('/@snoakari-scenes/')) {
        const clean = source.slice('/@snoakari-scenes/'.length).split('?')[0];
        const abs = path.resolve(scenesDir, clean);
        if (abs.toLowerCase().startsWith(normScenesDir.replace(/\//g, path.sep).toLowerCase()) && fs.existsSync(abs)) {
          return abs;
        }
      }
      return null;
    }
  };
}

export default defineConfig({
  root: __dirname,
  plugins: [react(), snoakariWorkspacePlugin()],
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
