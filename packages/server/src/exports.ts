import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { assertInsideDir, sanitizeFileName, type WorkspacePaths } from './paths.js';

export type ExportFormat = 'webm' | 'png-sequence' | 'wav';

interface ActiveExportJob {
  jobId: string;
  sceneId: string;
  format: ExportFormat;
  outputPath: string;
  relativePath: string;
  fileHandle: fs.promises.FileHandle | null;
  bytes: number;
  frameCount: number;
  writeChain: Promise<void>;
}

export class ExportJobManager {
  private paths: WorkspacePaths;
  private jobs = new Map<string, ActiveExportJob>();

  constructor(paths: WorkspacePaths) {
    this.paths = paths;
  }

  async startJob(req: { sceneId: string; format: ExportFormat; fileName: string }): Promise<{
    jobId: string;
    outputPath: string;
    relativePath: string;
  }> {
    fs.mkdirSync(this.paths.exports, { recursive: true });
    const jobId = `exp_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const safeName = sanitizeFileName(req.fileName, `${req.sceneId}_${Date.now()}`);
    const outputPath = assertInsideDir(this.paths.exports, path.join(this.paths.exports, safeName));
    const relativePath = path.relative(this.paths.root, outputPath).replace(/\\/g, '/');

    let fileHandle: fs.promises.FileHandle | null = null;
    if (req.format === 'png-sequence') {
      await fs.promises.mkdir(outputPath, { recursive: true });
    } else {
      fileHandle = await fs.promises.open(outputPath, 'w+');
    }

    this.jobs.set(jobId, {
      jobId,
      sceneId: req.sceneId,
      format: req.format,
      outputPath,
      relativePath,
      fileHandle,
      bytes: 0,
      frameCount: 0,
      writeChain: Promise.resolve()
    });

    return { jobId, outputPath, relativePath };
  }

  async writeChunk(jobId: string, data: Buffer, offset?: number): Promise<void> {
    const job = this.jobs.get(jobId);
    if (!job || !job.fileHandle) {
      throw new Error(`Export job not found or not file-backed: ${jobId}`);
    }

    job.writeChain = job.writeChain.then(async () => {
      if (!job.fileHandle) return;
      const pos = typeof offset === 'number' && Number.isFinite(offset) && offset >= 0 ? offset : job.bytes;
      await job.fileHandle.write(data, 0, data.byteLength, pos);
      const end = pos + data.byteLength;
      if (end > job.bytes) job.bytes = end;
    });

    await job.writeChain;
  }

  async writeFrame(jobId: string, frameIndex: number, pngBuffer: Buffer): Promise<void> {
    const job = this.jobs.get(jobId);
    if (!job || job.format !== 'png-sequence') {
      throw new Error(`PNG sequence job not found: ${jobId}`);
    }

    const name = `frame_${String(Math.max(0, Math.floor(frameIndex))).padStart(5, '0')}.png`;
    const filePath = assertInsideDir(job.outputPath, path.join(job.outputPath, name));
    await fs.promises.writeFile(filePath, pngBuffer);
    job.bytes += pngBuffer.byteLength;
    job.frameCount += 1;
  }

  async finalizeJob(jobId: string): Promise<{
    jobId: string;
    outputPath: string;
    relativePath: string;
    bytes: number;
    frameCount?: number;
  }> {
    const job = this.jobs.get(jobId);
    if (!job) throw new Error(`Export job not found: ${jobId}`);

    await job.writeChain;
    if (job.fileHandle) {
      await job.fileHandle.sync().catch(() => {});
      await job.fileHandle.close();
      job.fileHandle = null;
      const stat = await fs.promises.stat(job.outputPath).catch(() => null);
      if (stat) job.bytes = stat.size;
    }

    this.jobs.delete(jobId);
    return {
      jobId: job.jobId,
      outputPath: job.outputPath,
      relativePath: job.relativePath,
      bytes: job.bytes,
      frameCount: job.format === 'png-sequence' ? job.frameCount : undefined
    };
  }

  async abortJob(jobId: string): Promise<void> {
    const job = this.jobs.get(jobId);
    if (!job) return;
    this.jobs.delete(jobId);

    try {
      await job.writeChain;
    } catch {
      // ignore
    }

    if (job.fileHandle) {
      try {
        await job.fileHandle.close();
      } catch {
        // ignore
      }
      job.fileHandle = null;
    }

    try {
      if (job.format === 'png-sequence') {
        await fs.promises.rm(job.outputPath, { recursive: true, force: true });
      } else if (fs.existsSync(job.outputPath)) {
        await fs.promises.unlink(job.outputPath);
      }
    } catch {
      // ignore
    }
  }

  async abortAll(): Promise<void> {
    const ids = Array.from(this.jobs.keys());
    for (const id of ids) {
      await this.abortJob(id);
    }
  }
}

export function revealPathInOsExplorer(workspaceRoot: string, targetPath: string): void {
  const safePath = assertInsideDir(workspaceRoot, targetPath);
  if (!fs.existsSync(safePath)) {
    throw new Error(`Target path does not exist: ${safePath}`);
  }

  const stat = fs.statSync(safePath);
  if (process.platform === 'win32') {
    if (stat.isDirectory()) {
      spawn('explorer.exe', [safePath], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('explorer.exe', ['/select,', safePath], { detached: true, stdio: 'ignore' }).unref();
    }
  } else if (process.platform === 'darwin') {
    spawn('open', stat.isDirectory() ? [safePath] : ['-R', safePath], { detached: true, stdio: 'ignore' }).unref();
  } else {
    const dir = stat.isDirectory() ? safePath : path.dirname(safePath);
    spawn('xdg-open', [dir], { detached: true, stdio: 'ignore' }).unref();
  }
}
