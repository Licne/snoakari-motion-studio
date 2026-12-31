import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { unzip, type Unzipped } from 'fflate';
import { assertInsideDir, readJsonSafe, type WorkspacePaths } from './paths.js';
import type { PresetAndStateStore, WorkspaceStateFile } from './presets.js';

export type FfmpegSource = 'custom' | 'env' | 'portable' | 'path' | 'winget' | 'none';
export type FfmpegInstallMethod = 'portable' | 'winget';

export interface ServerCapabilities {
  ffmpegAvailable: boolean;
  ffmpegVersion?: string;
  ffmpegPath?: string;
  ffmpegSource?: FfmpegSource;
  customFfmpegPath?: string;
  wingetAvailable?: boolean;
  platform?: string;
  proresSupported: boolean;
  gifSupported?: boolean;
}

export interface FfmpegInstallState {
  status: 'idle' | 'downloading' | 'extracting' | 'installing' | 'verifying' | 'done' | 'error';
  method?: FfmpegInstallMethod;
  progress: number;
  downloadedBytes?: number;
  totalBytes?: number;
  message: string;
  error?: string;
  capabilities?: ServerCapabilities;
}

const IS_WIN = process.platform === 'win32';
const FFMPEG_BIN_NAME = IS_WIN ? 'ffmpeg.exe' : 'ffmpeg';

function stripSurroundingQuotes(raw: string): string {
  const s = String(raw || '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function normalizeUserBinaryPath(raw: string): string {
  const cleaned = stripSurroundingQuotes(raw);
  if (!cleaned) return '';
  try {
    if (fs.existsSync(cleaned) && fs.statSync(cleaned).isDirectory()) {
      const direct = path.join(cleaned, FFMPEG_BIN_NAME);
      if (fs.existsSync(direct)) return direct;
      const inBin = path.join(cleaned, 'bin', FFMPEG_BIN_NAME);
      if (fs.existsSync(inBin)) return inBin;
    }
  } catch {
    // ignore stat errors
  }
  return cleaned;
}

function probeBinary(bin: string): { ok: boolean; version?: string; error?: string } {
  try {
    const out = execFileSync(bin, ['-version'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 4000,
      encoding: 'utf8',
      windowsHide: true
    });
    const firstLine = (out || '').split(/\r?\n/)[0]?.trim() || 'ffmpeg';
    return { ok: true, version: firstLine };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function detectWingetAvailable(): boolean {
  if (!IS_WIN) return false;
  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    const winApps = path.join(localAppData, 'Microsoft', 'WindowsApps', 'winget.exe');
    if (fs.existsSync(winApps)) return true;
  }
  try {
    execFileSync('where.exe', ['winget'], { stdio: 'ignore', timeout: 2000, windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

function findWingetFfmpegBin(): string | null {
  if (!IS_WIN) return null;
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) return null;

  const linkPath = path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe');
  if (fs.existsSync(linkPath)) return linkPath;

  const packagesDir = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
  if (!fs.existsSync(packagesDir)) return null;

  try {
    const entries = fs.readdirSync(packagesDir, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      if (!ent.name.toLowerCase().includes('ffmpeg')) continue;
      const pkgRoot = path.join(packagesDir, ent.name);
      const directBin = path.join(pkgRoot, 'bin', 'ffmpeg.exe');
      if (fs.existsSync(directBin)) return directBin;
      const directExe = path.join(pkgRoot, 'ffmpeg.exe');
      if (fs.existsSync(directExe)) return directExe;

      const subEntries = fs.readdirSync(pkgRoot, { withFileTypes: true });
      for (const sub of subEntries) {
        if (!sub.isDirectory()) continue;
        const nested = path.join(pkgRoot, sub.name, 'bin', 'ffmpeg.exe');
        if (fs.existsSync(nested)) return nested;
      }
    }
  } catch {
    // ignore scan errors
  }
  return null;
}

function detectWindowsSystemProxy(): string | null {
  if (!IS_WIN) return null;
  if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.ALL_PROXY) return null;
  try {
    const enableOut = execFileSync(
      'reg.exe',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v', 'ProxyEnable'],
      { stdio: ['ignore', 'pipe', 'ignore'], timeout: 1500, encoding: 'utf8', windowsHide: true }
    );
    if (!/0x1\b/i.test(enableOut)) return null;

    const serverOut = execFileSync(
      'reg.exe',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v', 'ProxyServer'],
      { stdio: ['ignore', 'pipe', 'ignore'], timeout: 1500, encoding: 'utf8', windowsHide: true }
    );
    const m = serverOut.match(/ProxyServer\s+REG_SZ\s+(.+)/i);
    const raw = m?.[1]?.trim();
    if (!raw) return null;

    let hostPort = raw;
    if (raw.includes('=')) {
      const parts = raw.split(';').map(p => p.trim());
      const httpsPart = parts.find(p => p.toLowerCase().startsWith('https='));
      const httpPart = parts.find(p => p.toLowerCase().startsWith('http='));
      const picked = httpsPart || httpPart || parts[0];
      hostPort = picked.split('=').slice(1).join('=').trim();
    }
    if (!hostPort) return null;
    return /^[a-z]+:\/\//i.test(hostPort) ? hostPort : `http://${hostPort}`;
  } catch {
    return null;
  }
}

function parseLastContentLength(headerFile: string): number {
  try {
    if (!fs.existsSync(headerFile)) return 0;
    const raw = fs.readFileSync(headerFile, 'utf8');
    const matches = Array.from(raw.matchAll(/^content-length:\s*(\d+)/gim));
    if (matches.length === 0) return 0;
    const last = parseInt(matches[matches.length - 1][1], 10);
    return Number.isFinite(last) && last > 0 ? last : 0;
  } catch {
    return 0;
  }
}

function extractFfmpegFromZipAsync(zipBytes: Uint8Array): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    unzip(
      zipBytes,
      {
        filter: file => {
          const norm = file.name.replace(/\\/g, '/');
          return /(^|\/)ffmpeg(\.exe)?$/i.test(norm) && file.originalSize > 0;
        }
      },
      (err, files: Unzipped) => {
        if (err) {
          reject(err);
          return;
        }
        const entry = Object.entries(files).find(([name, data]) => {
          const norm = name.replace(/\\/g, '/');
          return /(^|\/)ffmpeg(\.exe)?$/i.test(norm) && data && data.byteLength > 0;
        });
        if (!entry) {
          reject(new Error('Downloaded archive did not contain an ffmpeg executable.'));
          return;
        }
        resolve(entry[1]);
      }
    );
  });
}

function getPortableDownloadUrls(mirrorUrl?: string): string[] {
  const urls: string[] = [];
  const custom = String(mirrorUrl || '').trim();
  if (custom) {
    if (!/^https?:\/\//i.test(custom)) {
      throw new Error('Mirror URL must start with http:// or https://');
    }
    urls.push(custom);
  }

  if (process.platform === 'win32') {
    urls.push(
      'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip',
      'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip'
    );
  } else if (process.platform === 'darwin') {
    urls.push('https://evermeet.cx/ffmpeg/getrelease/zip');
  }

  return urls;
}

export class FfmpegManager {
  private paths: WorkspacePaths;
  private presetStore: PresetAndStateStore;
  private onCapabilitiesChanged?: (caps: ServerCapabilities) => void;
  private wingetAvailable: boolean;
  private resolvedBin = 'ffmpeg';
  private capabilities: ServerCapabilities;

  private installState: FfmpegInstallState = {
    status: 'idle',
    progress: 0,
    message: ''
  };
  private activeProc: ChildProcess | null = null;
  private activeAbort: AbortController | null = null;
  private installCanceled = false;

  constructor(
    paths: WorkspacePaths,
    presetStore: PresetAndStateStore,
    onCapabilitiesChanged?: (caps: ServerCapabilities) => void
  ) {
    this.paths = paths;
    this.presetStore = presetStore;
    this.onCapabilitiesChanged = onCapabilitiesChanged;
    this.wingetAvailable = detectWingetAvailable();
    this.capabilities = {
      ffmpegAvailable: false,
      ffmpegSource: 'none',
      wingetAvailable: this.wingetAvailable,
      platform: process.platform,
      proresSupported: false,
      gifSupported: false
    };
    this.reprobe();
  }

  private readSavedCustomPath(): string {
    const state = readJsonSafe<WorkspaceStateFile>(this.paths.stateFile, { prefs: {}, pinnedIds: [] });
    const raw = state?.prefs && typeof state.prefs.ffmpegPath === 'string' ? state.prefs.ffmpegPath : '';
    return normalizeUserBinaryPath(raw);
  }

  private getPortableBinPath(): string {
    return assertInsideDir(this.paths.tools, path.join(this.paths.ffmpegDir, FFMPEG_BIN_NAME));
  }

  getCapabilities(): ServerCapabilities {
    return { ...this.capabilities };
  }

  getResolvedBin(): string {
    return this.resolvedBin || 'ffmpeg';
  }

  getInstallStatus(): FfmpegInstallState {
    return { ...this.installState };
  }

  reprobe(): ServerCapabilities {
    const customPath = this.readSavedCustomPath();
    const envPath = normalizeUserBinaryPath(process.env.FFMPEG_PATH || '');
    const portablePath = this.getPortableBinPath();
    const wingetPath = findWingetFfmpegBin();

    const candidates: Array<{ source: FfmpegSource; bin: string }> = [];
    if (customPath) candidates.push({ source: 'custom', bin: customPath });
    if (envPath) candidates.push({ source: 'env', bin: envPath });
    if (fs.existsSync(portablePath)) candidates.push({ source: 'portable', bin: portablePath });
    candidates.push({ source: 'path', bin: 'ffmpeg' });
    if (wingetPath) candidates.push({ source: 'winget', bin: wingetPath });

    for (const cand of candidates) {
      const res = probeBinary(cand.bin);
      if (res.ok) {
        this.resolvedBin = cand.bin;
        this.capabilities = {
          ffmpegAvailable: true,
          ffmpegVersion: res.version,
          ffmpegPath: cand.bin,
          ffmpegSource: cand.source,
          customFfmpegPath: customPath || undefined,
          wingetAvailable: this.wingetAvailable,
          platform: process.platform,
          proresSupported: true,
          gifSupported: true
        };
        return this.getCapabilities();
      }
    }

    this.resolvedBin = 'ffmpeg';
    this.capabilities = {
      ffmpegAvailable: false,
      ffmpegSource: 'none',
      customFfmpegPath: customPath || undefined,
      wingetAvailable: this.wingetAvailable,
      platform: process.platform,
      proresSupported: false,
      gifSupported: false
    };
    return this.getCapabilities();
  }

  configureCustomPath(rawPath: string): ServerCapabilities {
    const normalized = normalizeUserBinaryPath(rawPath);
    if (!normalized) {
      this.presetStore.savePrefs({ ffmpegPath: '' });
      const caps = this.reprobe();
      this.onCapabilitiesChanged?.(caps);
      return caps;
    }

    const res = probeBinary(normalized);
    if (!res.ok) {
      throw new Error(`Invalid FFmpeg executable at "${normalized}": ${res.error || 'failed to run -version'}`);
    }

    this.presetStore.savePrefs({ ffmpegPath: normalized });
    const caps = this.reprobe();
    this.onCapabilitiesChanged?.(caps);
    return caps;
  }

  startInstall(opts?: { method?: FfmpegInstallMethod; mirrorUrl?: string }): FfmpegInstallState {
    if (
      this.installState.status === 'downloading' ||
      this.installState.status === 'extracting' ||
      this.installState.status === 'installing' ||
      this.installState.status === 'verifying'
    ) {
      return this.getInstallStatus();
    }

    const method: FfmpegInstallMethod = opts?.method === 'winget' ? 'winget' : 'portable';
    this.installCanceled = false;

    if (method === 'winget') {
      if (!this.wingetAvailable) {
        throw new Error('WinGet is not available on this machine.');
      }
      this.installState = {
        status: 'installing',
        method: 'winget',
        progress: -1,
        message: 'Starting winget install Gyan.FFmpeg...'
      };
      void this.runWingetInstall();
      return this.getInstallStatus();
    }

    const urls = getPortableDownloadUrls(opts?.mirrorUrl);
    if (urls.length === 0) {
      throw new Error(
        `Automatic portable download is not preconfigured for platform "${process.platform}". Please install FFmpeg via your package manager or specify a custom binary path / .zip URL.`
      );
    }

    this.installState = {
      status: 'downloading',
      method: 'portable',
      progress: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      message: 'Connecting to FFmpeg release server...'
    };
    void this.runPortableInstall(urls);
    return this.getInstallStatus();
  }

  cancelInstall(): void {
    this.installCanceled = true;
    try {
      this.activeAbort?.abort();
    } catch {
      // ignore
    }
    this.activeAbort = null;
    try {
      this.activeProc?.kill();
    } catch {
      // ignore
    }
    this.activeProc = null;

    if (
      this.installState.status === 'downloading' ||
      this.installState.status === 'extracting' ||
      this.installState.status === 'installing' ||
      this.installState.status === 'verifying'
    ) {
      this.installState = {
        status: 'idle',
        progress: 0,
        message: ''
      };
    }
  }

  private async downloadArchiveWithCurl(
    url: string,
    destZip: string,
    headerFile: string
  ): Promise<void> {
    const curlBin = IS_WIN ? 'curl.exe' : 'curl';
    const sysProxy = detectWindowsSystemProxy();
    const args = [
      '-L',
      '--fail',
      '--silent',
      '--show-error',
      '--connect-timeout',
      '20',
      '--max-time',
      '600',
      '-D',
      headerFile,
      '-o',
      destZip
    ];
    if (sysProxy) {
      args.push('--proxy', sysProxy);
    }
    args.push(url);

    await new Promise<void>((resolve, reject) => {
      let stderr = '';
      const proc = spawn(curlBin, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
      this.activeProc = proc;

      proc.stderr?.on('data', chunk => {
        stderr = (stderr + chunk.toString('utf8')).slice(-1500);
      });

      const poll = setInterval(() => {
        if (this.installCanceled) return;
        let downloaded = 0;
        try {
          if (fs.existsSync(destZip)) downloaded = fs.statSync(destZip).size;
        } catch {
          // ignore
        }
        const total = parseLastContentLength(headerFile);
        const pct = total > 0 ? Math.min(82, Math.round((downloaded / total) * 82)) : -1;
        this.installState = {
          ...this.installState,
          status: 'downloading',
          progress: pct,
          downloadedBytes: downloaded,
          totalBytes: total > 0 ? total : undefined,
          message:
            total > 0
              ? `Downloading FFmpeg (${(downloaded / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB)...`
              : downloaded > 0
                ? `Downloading FFmpeg (${(downloaded / 1048576).toFixed(1)} MB)...`
                : 'Connecting to FFmpeg release server...'
        };
      }, 250);

      proc.on('error', err => {
        clearInterval(poll);
        if (this.activeProc === proc) this.activeProc = null;
        reject(err);
      });

      proc.on('close', code => {
        clearInterval(poll);
        if (this.activeProc === proc) this.activeProc = null;
        if (this.installCanceled) {
          reject(new Error('Install canceled.'));
          return;
        }
        if (code === 0 && fs.existsSync(destZip) && fs.statSync(destZip).size > 100_000) {
          resolve();
        } else {
          reject(new Error(stderr.trim() || `curl exited with code ${code ?? -1}`));
        }
      });
    });
  }

  private async downloadArchiveWithFetch(url: string, destZip: string): Promise<void> {
    const ac = new AbortController();
    this.activeAbort = ac;
    try {
      const res = await fetch(url, { redirect: 'follow', signal: ac.signal });
      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      const total = parseInt(res.headers.get('content-length') || '0', 10) || 0;
      const ws = fs.createWriteStream(destZip);
      let downloaded = 0;
      const reader = res.body.getReader();

      try {
        while (true) {
          if (this.installCanceled) throw new Error('Install canceled.');
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            downloaded += value.byteLength;
            ws.write(Buffer.from(value));
            const pct = total > 0 ? Math.min(82, Math.round((downloaded / total) * 82)) : -1;
            this.installState = {
              ...this.installState,
              status: 'downloading',
              progress: pct,
              downloadedBytes: downloaded,
              totalBytes: total > 0 ? total : undefined,
              message:
                total > 0
                  ? `Downloading FFmpeg (${(downloaded / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB)...`
                  : `Downloading FFmpeg (${(downloaded / 1048576).toFixed(1)} MB)...`
            };
          }
        }
      } finally {
        await new Promise<void>(resolve => ws.end(() => resolve()));
      }
    } finally {
      if (this.activeAbort === ac) this.activeAbort = null;
    }
  }

  private async runPortableInstall(urls: string[]): Promise<void> {
    fs.mkdirSync(this.paths.ffmpegDir, { recursive: true });
    const destZip = assertInsideDir(this.paths.tools, path.join(this.paths.ffmpegDir, '.ffmpeg-download.zip'));
    const headerFile = assertInsideDir(this.paths.tools, path.join(this.paths.ffmpegDir, '.ffmpeg-headers.txt'));
    const tmpBin = assertInsideDir(this.paths.tools, path.join(this.paths.ffmpegDir, `.${FFMPEG_BIN_NAME}.tmp`));
    const finalBin = this.getPortableBinPath();

    const cleanupTemp = () => {
      for (const f of [destZip, headerFile, tmpBin]) {
        try {
          if (fs.existsSync(f)) fs.unlinkSync(f);
        } catch {
          // ignore
        }
      }
    };

    try {
      let lastErr: unknown = null;
      let downloadedOk = false;

      for (let i = 0; i < urls.length; i++) {
        if (this.installCanceled) return;
        const url = urls[i];
        cleanupTemp();
        this.installState = {
          ...this.installState,
          status: 'downloading',
          progress: 0,
          downloadedBytes: 0,
          totalBytes: undefined,
          message: i === 0 ? 'Downloading FFmpeg portable archive...' : `Trying fallback mirror (${i + 1}/${urls.length})...`
        };

        try {
          try {
            await this.downloadArchiveWithCurl(url, destZip, headerFile);
          } catch (curlErr) {
            if (this.installCanceled) return;
            const code = (curlErr as NodeJS.ErrnoException)?.code;
            if (code === 'ENOENT') {
              await this.downloadArchiveWithFetch(url, destZip);
            } else {
              throw curlErr;
            }
          }
          downloadedOk = true;
          break;
        } catch (err) {
          lastErr = err;
          if (this.installCanceled) return;
        }
      }

      if (!downloadedOk) {
        throw lastErr instanceof Error ? lastErr : new Error(String(lastErr || 'Download failed.'));
      }
      if (this.installCanceled) return;

      this.installState = {
        ...this.installState,
        status: 'extracting',
        progress: 86,
        message: `Extracting ${FFMPEG_BIN_NAME}...`
      };

      const zipBuf = await fs.promises.readFile(destZip);
      const binBytes = await extractFfmpegFromZipAsync(new Uint8Array(zipBuf.buffer, zipBuf.byteOffset, zipBuf.byteLength));
      if (this.installCanceled) return;

      await fs.promises.writeFile(tmpBin, binBytes);
      if (!IS_WIN) {
        await fs.promises.chmod(tmpBin, 0o755);
      }
      await fs.promises.rename(tmpBin, finalBin);
      cleanupTemp();

      this.installState = {
        ...this.installState,
        status: 'verifying',
        progress: 96,
        message: 'Verifying FFmpeg binary...'
      };

      // Clear any invalid custom override so portable binary takes effect cleanly
      const curCustom = this.readSavedCustomPath();
      if (curCustom && !probeBinary(curCustom).ok) {
        this.presetStore.savePrefs({ ffmpegPath: '' });
      }

      const caps = this.reprobe();
      if (!caps.ffmpegAvailable) {
        throw new Error('Extracted FFmpeg binary failed self-check (-version).');
      }

      this.onCapabilitiesChanged?.(caps);
      this.installState = {
        status: 'done',
        method: 'portable',
        progress: 100,
        message: caps.ffmpegVersion || 'FFmpeg installed and ready.',
        capabilities: caps
      };
    } catch (err) {
      cleanupTemp();
      if (this.installCanceled) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.installState = {
        status: 'error',
        method: 'portable',
        progress: 0,
        message: 'FFmpeg installation failed.',
        error: msg
      };
    }
  }

  private async runWingetInstall(): Promise<void> {
    try {
      const args = [
        'install',
        '-e',
        '--id',
        'Gyan.FFmpeg',
        '--accept-source-agreements',
        '--accept-package-agreements',
        '--disable-interactivity'
      ];

      await new Promise<void>((resolve, reject) => {
        let outputTail = '';
        const proc = spawn('winget', args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
        this.activeProc = proc;

        const onData = (chunk: Buffer) => {
          const text = chunk.toString('utf8');
          outputTail = (outputTail + text).slice(-2000);
          const lines = text
            .split(/[\r\n]+/)
            .map(l => l.replace(/[^\x20-\x7E\u4e00-\u9fff]+/g, ' ').trim())
            .filter(l => l.length >= 4 && !/^[-\\|/]+$/.test(l));
          if (lines.length > 0 && !this.installCanceled) {
            this.installState = {
              ...this.installState,
              status: 'installing',
              progress: -1,
              message: lines[lines.length - 1].slice(0, 120)
            };
          }
        };

        proc.stdout?.on('data', onData);
        proc.stderr?.on('data', onData);

        proc.on('error', err => {
          if (this.activeProc === proc) this.activeProc = null;
          reject(err);
        });

        proc.on('close', code => {
          if (this.activeProc === proc) this.activeProc = null;
          if (this.installCanceled) {
            reject(new Error('Install canceled.'));
            return;
          }
          // 0 = success, -1978335189 (0x8A15002B) = already installed with no upgrade
          if (code === 0 || code === -1978335189 || code === 2316632107) {
            resolve();
          } else {
            reject(new Error(outputTail.trim().split(/\r?\n/).slice(-3).join(' ') || `winget exited with code ${code}`));
          }
        });
      });

      if (this.installCanceled) return;

      this.installState = {
        ...this.installState,
        status: 'verifying',
        progress: 95,
        message: 'Locating WinGet FFmpeg installation...'
      };

      const curCustom = this.readSavedCustomPath();
      if (curCustom && !probeBinary(curCustom).ok) {
        this.presetStore.savePrefs({ ffmpegPath: '' });
      }

      const caps = this.reprobe();
      if (!caps.ffmpegAvailable) {
        throw new Error('WinGet completed, but ffmpeg.exe was not found automatically. Try clicking Re-detect or specify the path manually.');
      }

      this.onCapabilitiesChanged?.(caps);
      this.installState = {
        status: 'done',
        method: 'winget',
        progress: 100,
        message: caps.ffmpegVersion || 'FFmpeg installed via WinGet.',
        capabilities: caps
      };
    } catch (err) {
      if (this.installCanceled) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.installState = {
        status: 'error',
        method: 'winget',
        progress: 0,
        message: 'WinGet installation failed.',
        error: msg
      };
    }
  }
}
