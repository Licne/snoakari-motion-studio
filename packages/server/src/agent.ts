import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { assertInsideDir, sanitizeFileName, type WorkspacePaths } from './paths.js';

export interface SceneDiagnosticError {
  phase: 'init' | 'prepareFrame' | 'render' | 'dispose' | 'hmr';
  message: string;
  stack?: string;
  t?: number;
  timestamp: number;
}

export interface LiveTelemetrySnapshot {
  connected: boolean;
  activeKey: string | null;
  playhead: number;
  duration: number;
  playing: boolean;
  playbackRate: number;
  logicalWidth: number;
  logicalHeight: number;
  bgMode: string;
  rangeEnabled: boolean;
  rangeStart: number;
  rangeEnd: number;
  diagnostics: SceneDiagnosticError[];
  updatedAt: number;
}

interface PendingAgentCommand {
  reqId: string;
  action: 'snapshot' | 'export';
  claimed: boolean;
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

const MAX_SAVED_SNAPSHOTS = 30;

export class AgentBridgeManager {
  private paths: WorkspacePaths;
  private telemetry: Omit<LiveTelemetrySnapshot, 'connected'> = {
    activeKey: null,
    playhead: 0,
    duration: 5,
    playing: false,
    playbackRate: 1,
    logicalWidth: 1920,
    logicalHeight: 1080,
    bgMode: 'checker',
    rangeEnabled: false,
    rangeStart: 0,
    rangeEnd: 5,
    diagnostics: [],
    updatedAt: 0
  };
  private pending = new Map<string, PendingAgentCommand>();

  constructor(paths: WorkspacePaths) {
    this.paths = paths;
  }

  updateTelemetry(patch: Partial<Omit<LiveTelemetrySnapshot, 'connected' | 'updatedAt'>>): void {
    this.telemetry = {
      ...this.telemetry,
      ...patch,
      diagnostics: Array.isArray(patch.diagnostics) ? patch.diagnostics.slice(0, 20) : this.telemetry.diagnostics,
      updatedAt: Date.now()
    };
  }

  getTelemetry(connectedClients: number): LiveTelemetrySnapshot {
    return {
      ...this.telemetry,
      connected: connectedClients > 0
    };
  }

  getDiagnosticsCount(): number {
    return this.telemetry.diagnostics.length;
  }

  async dispatchCommand(opts: {
    action: 'snapshot' | 'export';
    payload: Record<string, unknown>;
    timeoutMs: number;
    getConnectedClients: () => number;
    broadcast: (event: string, data: Record<string, unknown>) => void;
  }): Promise<Record<string, unknown>> {
    // Grace window (2.5s) in case a Studio browser tab is mid-reconnect after a Vite reload
    const waitDeadline = Date.now() + 2500;
    while (opts.getConnectedClients() <= 0 && Date.now() < waitDeadline) {
      await new Promise(resolve => setTimeout(resolve, 150));
    }

    if (opts.getConnectedClients() <= 0) {
      const err = new Error(
        'No live SnoAkari Studio browser tab is connected. Open http://127.0.0.1:5173 in your browser so WebGL2/Canvas rendering can execute.'
      ) as Error & { code?: string };
      err.code = 'NO_STUDIO_CLIENT';
      throw err;
    }

    const reqId = `cmd_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;

    return await new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(reqId);
        reject(new Error(`Studio client timed out after ${Math.round(opts.timeoutMs / 1000)}s waiting for ${opts.action}.`));
      }, opts.timeoutMs);

      this.pending.set(reqId, {
        reqId,
        action: opts.action,
        claimed: false,
        resolve,
        reject,
        timer
      });

      opts.broadcast('agent-command', {
        reqId,
        action: opts.action,
        payload: opts.payload
      });
    });
  }

  claimCommand(reqId: string): boolean {
    const entry = this.pending.get(reqId);
    if (!entry || entry.claimed) return false;
    entry.claimed = true;
    return true;
  }

  completeCommand(
    reqId: string,
    result: {
      ok: boolean;
      data?: Record<string, unknown>;
      error?: string;
      imageBytes?: Buffer;
      imageFileName?: string;
    }
  ): boolean {
    const entry = this.pending.get(reqId);
    if (!entry) return false;
    this.pending.delete(reqId);
    clearTimeout(entry.timer);

    if (!result.ok) {
      entry.reject(new Error(result.error || `Agent command "${entry.action}" failed in Studio client.`));
      return true;
    }

    const outData: Record<string, unknown> = { ...(result.data || {}) };

    if (result.imageBytes && result.imageBytes.byteLength > 0) {
      fs.mkdirSync(this.paths.snapshots, { recursive: true });
      const fallbackName = `snapshot_${Date.now()}.png`;
      const safeName = sanitizeFileName(result.imageFileName || fallbackName, fallbackName);
      const imagePath = assertInsideDir(this.paths.snapshots, path.join(this.paths.snapshots, safeName));
      fs.writeFileSync(imagePath, result.imageBytes);
      outData.imagePath = imagePath;
      outData.relativePath = path.relative(this.paths.root, imagePath).replace(/\\/g, '/');
      this.pruneOldSnapshots();
    }

    entry.resolve(outData);
    return true;
  }

  private pruneOldSnapshots(): void {
    try {
      if (!fs.existsSync(this.paths.snapshots)) return;
      const files = fs
        .readdirSync(this.paths.snapshots, { withFileTypes: true })
        .filter(d => d.isFile() && d.name.toLowerCase().endsWith('.png'))
        .map(d => {
          const full = path.join(this.paths.snapshots, d.name);
          return { full, mtimeMs: fs.statSync(full).mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs);

      for (const old of files.slice(MAX_SAVED_SNAPSHOTS)) {
        fs.unlinkSync(old.full);
      }
    } catch {
      // ignore pruning errors
    }
  }

  cancelAll(): void {
    for (const [reqId, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Server shutting down'));
      this.pending.delete(reqId);
    }
  }
}
