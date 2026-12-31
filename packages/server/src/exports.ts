import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { assertInsideDir, sanitizeFileName, type WorkspacePaths } from './paths.js';
import type { FfmpegManager, ServerCapabilities } from './ffmpeg.js';

export type ExportFormat = 'mp4' | 'webm' | 'prores-mov' | 'gif' | 'png-still' | 'png-sequence' | 'wav';
export type { ServerCapabilities };

export interface ExportFileItem {
  name: string;
  relativePath: string;
  outputPath: string;
  isDirectory: boolean;
  bytes: number;
  frameCount?: number;
  mtimeMs: number;
}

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
  // FFmpeg streaming fields (ProRes 4444 & GIF)
  fps?: number;
  hasAudio?: boolean;
  transparent?: boolean;
  tempAudioPath?: string;
  ffmpegProc?: ChildProcess | null;
  ffmpegDone?: Promise<void> | null;
  ffmpegStderr?: string;
}

export class ExportJobManager {
  private paths: WorkspacePaths;
  private ffmpegManager: FfmpegManager;
  private jobs = new Map<string, ActiveExportJob>();

  constructor(paths: WorkspacePaths, ffmpegManager: FfmpegManager) {
    this.paths = paths;
    this.ffmpegManager = ffmpegManager;
  }

  getCapabilities(): ServerCapabilities {
    return this.ffmpegManager.getCapabilities();
  }

  async startJob(req: {
    sceneId: string;
    format: ExportFormat;
    fileName: string;
    width?: number;
    height?: number;
    fps?: number;
    hasAudio?: boolean;
    transparent?: boolean;
  }): Promise<{
    jobId: string;
    outputPath: string;
    relativePath: string;
  }> {
    if (
      (req.format === 'prores-mov' || req.format === 'gif') &&
      !this.ffmpegManager.getCapabilities().ffmpegAvailable
    ) {
      throw new Error('FFmpeg is not installed or configured. Open Preferences to install or configure FFmpeg.');
    }

    fs.mkdirSync(this.paths.exports, { recursive: true });
    const jobId = `exp_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const safeName = sanitizeFileName(req.fileName, `${req.sceneId}_${Date.now()}`);
    const outputPath = assertInsideDir(this.paths.exports, path.join(this.paths.exports, safeName));
    const relativePath = path.relative(this.paths.root, outputPath).replace(/\\/g, '/');

    let fileHandle: fs.promises.FileHandle | null = null;
    if (req.format === 'png-sequence') {
      await fs.promises.mkdir(outputPath, { recursive: true });
    } else if (req.format !== 'prores-mov' && req.format !== 'gif') {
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
      writeChain: Promise.resolve(),
      fps: req.fps || (req.format === 'gif' ? 24 : 60),
      hasAudio: Boolean(req.hasAudio),
      transparent: Boolean(req.transparent),
      ffmpegProc: null,
      ffmpegDone: null,
      ffmpegStderr: ''
    });

    return { jobId, outputPath, relativePath };
  }

  async uploadAudioWav(jobId: string, wavBuffer: Buffer): Promise<void> {
    const job = this.jobs.get(jobId);
    if (!job || job.format !== 'prores-mov') {
      throw new Error(`ProRes export job not found: ${jobId}`);
    }
    const tmpAudio = assertInsideDir(this.paths.exports, path.join(this.paths.exports, `.tmp_${jobId}.wav`));
    await fs.promises.writeFile(tmpAudio, wavBuffer);
    job.tempAudioPath = tmpAudio;
  }

  private ensureProResFfmpegSpawned(job: ActiveExportJob): ChildProcess {
    if (job.ffmpegProc) return job.ffmpegProc;
    const bin = this.ffmpegManager.getResolvedBin();
    const args: string[] = [
      '-y',
      '-f',
      'image2pipe',
      '-vcodec',
      'png',
      '-framerate',
      String(job.fps || 60),
      '-i',
      'pipe:0'
    ];
    if (job.tempAudioPath && fs.existsSync(job.tempAudioPath)) {
      args.push('-i', job.tempAudioPath);
    }
    args.push(
      '-vf',
      'scale=out_color_matrix=bt709:flags=accurate_rnd+full_chroma_int',
      '-c:v',
      'prores_ks',
      '-profile:v',
      '4444',
      '-alpha_bits',
      '16',
      '-pix_fmt',
      'yuva444p10le',
      '-colorspace',
      'bt709',
      '-color_primaries',
      'bt709',
      '-color_trc',
      'bt709',
      '-vendor',
      'apl0'
    );
    if (job.tempAudioPath && fs.existsSync(job.tempAudioPath)) {
      args.push('-c:a', 'pcm_s16le', '-shortest');
    }
    args.push('-movflags', '+faststart', job.outputPath);

    const proc = spawn(bin, args, { stdio: ['pipe', 'ignore', 'pipe'] });
    job.ffmpegProc = proc;
    job.ffmpegStderr = '';
    proc.stderr?.on('data', chunk => {
      job.ffmpegStderr = ((job.ffmpegStderr || '') + chunk.toString('utf8')).slice(-4000);
    });

    job.ffmpegDone = new Promise<void>((resolve, reject) => {
      proc.on('error', err => reject(err));
      proc.on('close', code => {
        if (code === 0) resolve();
        else reject(new Error(`FFmpeg exited with code ${code}: ${(job.ffmpegStderr || '').slice(-400)}`));
      });
    });
    return proc;
  }

  private ensureGifFfmpegSpawned(job: ActiveExportJob): ChildProcess {
    if (job.ffmpegProc) return job.ffmpegProc;
    const bin = this.ffmpegManager.getResolvedBin();
    const fps = Math.min(30, Math.max(10, job.fps || 24));
    const filter = job.transparent
      ? `fps=${fps},split[s0][s1];[s0]palettegen=stats_mode=diff:reserve_transparent=1:transparency_color=ffffff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle:alpha_threshold=128`
      : `fps=${fps},split[s0][s1];[s0]palettegen=stats_mode=diff:reserve_transparent=0[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle`;

    const args: string[] = [
      '-y',
      '-f',
      'image2pipe',
      '-vcodec',
      'png',
      '-framerate',
      String(fps),
      '-i',
      'pipe:0',
      '-lavfi',
      filter,
      '-loop',
      '0',
      job.outputPath
    ];

    const proc = spawn(bin, args, { stdio: ['pipe', 'ignore', 'pipe'] });
    job.ffmpegProc = proc;
    job.ffmpegStderr = '';
    proc.stderr?.on('data', chunk => {
      job.ffmpegStderr = ((job.ffmpegStderr || '') + chunk.toString('utf8')).slice(-4000);
    });

    job.ffmpegDone = new Promise<void>((resolve, reject) => {
      proc.on('error', err => reject(err));
      proc.on('close', code => {
        if (code === 0) resolve();
        else reject(new Error(`FFmpeg GIF exited with code ${code}: ${(job.ffmpegStderr || '').slice(-400)}`));
      });
    });
    return proc;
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
    if (!job) {
      throw new Error(`Export job not found: ${jobId}`);
    }

    if (job.format === 'prores-mov' || job.format === 'gif') {
      job.writeChain = job.writeChain.then(async () => {
        const proc =
          job.format === 'gif' ? this.ensureGifFfmpegSpawned(job) : this.ensureProResFfmpegSpawned(job);
        if (!proc.stdin || proc.stdin.destroyed) {
          throw new Error('FFmpeg stdin pipe closed unexpectedly');
        }
        const ok = proc.stdin.write(pngBuffer);
        if (!ok) {
          await new Promise<void>((resolve, reject) => {
            const onDrain = () => {
              cleanup();
              resolve();
            };
            const onErr = (err: Error) => {
              cleanup();
              reject(err);
            };
            const cleanup = () => {
              proc.stdin?.off('drain', onDrain);
              proc.stdin?.off('error', onErr);
            };
            proc.stdin?.once('drain', onDrain);
            proc.stdin?.once('error', onErr);
          });
        }
        job.frameCount += 1;
      });
      await job.writeChain;
      return;
    }

    if (job.format !== 'png-sequence') {
      throw new Error(`Job ${jobId} does not accept PNG frames`);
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

    if (job.format === 'prores-mov' || job.format === 'gif') {
      try {
        if (job.ffmpegProc?.stdin && !job.ffmpegProc.stdin.destroyed) {
          job.ffmpegProc.stdin.end();
        }
        if (job.ffmpegDone) {
          await job.ffmpegDone;
        }
      } finally {
        if (job.tempAudioPath && fs.existsSync(job.tempAudioPath)) {
          await fs.promises.unlink(job.tempAudioPath).catch(() => {});
        }
      }
      const stat = await fs.promises.stat(job.outputPath).catch(() => null);
      if (stat) job.bytes = stat.size;
    } else if (job.fileHandle) {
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

    if (job.ffmpegProc) {
      try {
        job.ffmpegProc.stdin?.destroy();
        job.ffmpegProc.kill('SIGKILL');
      } catch {
        // ignore
      }
      job.ffmpegProc = null;
    }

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

    if (job.tempAudioPath && fs.existsSync(job.tempAudioPath)) {
      await fs.promises.unlink(job.tempAudioPath).catch(() => {});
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

  listExports(): ExportFileItem[] {
    if (!fs.existsSync(this.paths.exports)) return [];
    const activeOutputs = new Set(Array.from(this.jobs.values()).map(j => path.resolve(j.outputPath)));
    const entries = fs.readdirSync(this.paths.exports, { withFileTypes: true });
    const items: ExportFileItem[] = [];

    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(this.paths.exports, entry.name);
      if (activeOutputs.has(path.resolve(full))) continue;

      try {
        const st = fs.statSync(full);
        const rel = path.relative(this.paths.root, full).replace(/\\/g, '/');
        if (entry.isDirectory()) {
          const files = fs.readdirSync(full).filter(f => f.toLowerCase().endsWith('.png'));
          let totalBytes = 0;
          for (const f of files) {
            try {
              totalBytes += fs.statSync(path.join(full, f)).size;
            } catch {
              // ignore
            }
          }
          items.push({
            name: entry.name,
            relativePath: rel,
            outputPath: full,
            isDirectory: true,
            bytes: totalBytes,
            frameCount: files.length,
            mtimeMs: st.mtimeMs
          });
        } else if (entry.isFile()) {
          items.push({
            name: entry.name,
            relativePath: rel,
            outputPath: full,
            isDirectory: false,
            bytes: st.size,
            mtimeMs: st.mtimeMs
          });
        }
      } catch {
        // ignore transient errors
      }
    }

    return items.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, 30);
  }

  async deleteExport(name: string): Promise<void> {
    const baseName = path.basename(name);
    if (!baseName || baseName.startsWith('.')) {
      throw new Error('Invalid export name');
    }
    const target = assertInsideDir(this.paths.exports, path.join(this.paths.exports, baseName));
    if (!fs.existsSync(target)) return;
    await fs.promises.rm(target, { recursive: true, force: true });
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
