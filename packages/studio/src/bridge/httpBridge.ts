import type {
  AssetKind,
  AssetRecord,
  ExportFileItem,
  ExportFinalizeResult,
  ExportJobStartResult,
  ExportStartRequest,
  GlobalPrefs,
  PresetEntry,
  SceneEntryInfo,
  SceneMemory,
  ServerCapabilities,
  StudioBridge,
  WorkspaceStatePayload
} from '@snoakari/core';

async function checkJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body?.error) msg = body.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export class HttpStudioBridge implements StudioBridge {
  private apiBase: string;

  constructor(apiBase = '/api') {
    this.apiBase = apiBase.replace(/\/$/, '');
  }

  resolveAssetUrl(refOrSrc: string): string {
    if (!refOrSrc || typeof refOrSrc !== 'string') return '';
    if (refOrSrc.startsWith('asset://')) {
      const id = refOrSrc.slice('asset://'.length).trim();
      return id ? `${this.apiBase}/assets/${encodeURIComponent(id)}/raw` : '';
    }
    return refOrSrc;
  }

  async listScenes(): Promise<SceneEntryInfo[]> {
    const data = await checkJson<{ scenes: SceneEntryInfo[] }>(await fetch(`${this.apiBase}/scenes`, { cache: 'no-store' }));
    return data.scenes || [];
  }

  async listAssets(kind?: AssetKind): Promise<AssetRecord[]> {
    const q = kind ? `?kind=${encodeURIComponent(kind)}` : '';
    const data = await checkJson<{ assets: AssetRecord[] }>(await fetch(`${this.apiBase}/assets${q}`, { cache: 'no-store' }));
    return data.assets || [];
  }

  async uploadAsset(
    file: File,
    kind: AssetKind,
    meta?: { width?: number; height?: number; duration?: number; fps?: number; hasAudio?: boolean; fontFamily?: string }
  ): Promise<AssetRecord> {
    const form = new FormData();
    form.append('file', file);
    form.append('kind', kind);
    if (meta?.width !== undefined) form.append('width', String(meta.width));
    if (meta?.height !== undefined) form.append('height', String(meta.height));
    if (meta?.duration !== undefined) form.append('duration', String(meta.duration));
    if (meta?.fps !== undefined) form.append('fps', String(meta.fps));
    if (meta?.hasAudio !== undefined) form.append('hasAudio', String(meta.hasAudio));
    if (meta?.fontFamily) form.append('fontFamily', meta.fontFamily);

    const data = await checkJson<{ asset: AssetRecord }>(
      await fetch(`${this.apiBase}/assets`, { method: 'POST', body: form })
    );
    return data.asset;
  }

  async deleteAsset(id: string): Promise<void> {
    await checkJson(await fetch(`${this.apiBase}/assets/${encodeURIComponent(id)}`, { method: 'DELETE' }));
  }

  async getWorkspaceState(): Promise<WorkspaceStatePayload> {
    return await checkJson<WorkspaceStatePayload>(await fetch(`${this.apiBase}/state`, { cache: 'no-store' }));
  }

  async saveWorkspacePrefs(prefs: GlobalPrefs): Promise<void> {
    await checkJson(
      await fetch(`${this.apiBase}/state/prefs`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(prefs)
      })
    );
  }

  async saveSceneMemory(sceneId: string, memory: SceneMemory): Promise<void> {
    await checkJson(
      await fetch(`${this.apiBase}/state/memory/${encodeURIComponent(sceneId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(memory)
      })
    );
  }

  async deleteSceneMemory(sceneId: string): Promise<void> {
    await checkJson(await fetch(`${this.apiBase}/state/memory/${encodeURIComponent(sceneId)}`, { method: 'DELETE' }));
  }

  async savePins(pinnedIds: string[]): Promise<void> {
    await checkJson(
      await fetch(`${this.apiBase}/state/pins`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pinnedIds })
      })
    );
  }

  async listAllPresets(): Promise<Record<string, PresetEntry[]>> {
    const data = await checkJson<{ presets: Record<string, PresetEntry[]> }>(
      await fetch(`${this.apiBase}/presets`, { cache: 'no-store' })
    );
    return data.presets || {};
  }

  async savePreset(sceneId: string, entry: PresetEntry, thumbDataUrl?: string): Promise<PresetEntry> {
    const data = await checkJson<{ preset: PresetEntry }>(
      await fetch(`${this.apiBase}/presets/${encodeURIComponent(sceneId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entry, thumbDataUrl })
      })
    );
    return data.preset;
  }

  async deletePreset(sceneId: string, name: string): Promise<void> {
    await checkJson(
      await fetch(`${this.apiBase}/presets/${encodeURIComponent(sceneId)}/${encodeURIComponent(name)}`, {
        method: 'DELETE'
      })
    );
  }

  async importPresets(presets: Record<string, PresetEntry[]>): Promise<{ importedCount: number }> {
    return await checkJson<{ importedCount: number }>(
      await fetch(`${this.apiBase}/presets/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ presets })
      })
    );
  }

  async startExportJob(req: ExportStartRequest): Promise<ExportJobStartResult> {
    return await checkJson<ExportJobStartResult>(
      await fetch(`${this.apiBase}/exports/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req)
      })
    );
  }

  async writeExportChunk(jobId: string, data: Uint8Array, offset?: number): Promise<void> {
    const q = offset !== undefined ? `?offset=${offset}` : '';
    const body = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
    await checkJson(
      await fetch(`${this.apiBase}/exports/${encodeURIComponent(jobId)}/chunk${q}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream' },
        body
      })
    );
  }

  async writeExportFrame(jobId: string, frameIndex: number, pngBytes: Uint8Array): Promise<void> {
    const body = pngBytes.buffer.slice(pngBytes.byteOffset, pngBytes.byteOffset + pngBytes.byteLength) as ArrayBuffer;
    await checkJson(
      await fetch(`${this.apiBase}/exports/${encodeURIComponent(jobId)}/frame/${frameIndex}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/png' },
        body
      })
    );
  }

  async uploadExportAudioWav(jobId: string, wavBytes: Uint8Array): Promise<void> {
    const body = wavBytes.buffer.slice(wavBytes.byteOffset, wavBytes.byteOffset + wavBytes.byteLength) as ArrayBuffer;
    await checkJson(
      await fetch(`${this.apiBase}/exports/${encodeURIComponent(jobId)}/audio`, {
        method: 'PUT',
        headers: { 'Content-Type': 'audio/wav' },
        body
      })
    );
  }

  async finalizeExportJob(jobId: string): Promise<ExportFinalizeResult> {
    return await checkJson<ExportFinalizeResult>(
      await fetch(`${this.apiBase}/exports/${encodeURIComponent(jobId)}/finalize`, {
        method: 'POST'
      })
    );
  }

  async abortExportJob(jobId: string): Promise<void> {
    await fetch(`${this.apiBase}/exports/${encodeURIComponent(jobId)}`, { method: 'DELETE' }).catch(() => {});
  }

  async getCapabilities(): Promise<ServerCapabilities> {
    return await checkJson<ServerCapabilities>(await fetch(`${this.apiBase}/capabilities`, { cache: 'no-store' }));
  }

  async listExports(): Promise<ExportFileItem[]> {
    const data = await checkJson<{ exports: ExportFileItem[] }>(
      await fetch(`${this.apiBase}/exports`, { cache: 'no-store' })
    );
    return data.exports || [];
  }

  async deleteExport(name: string): Promise<void> {
    await checkJson(await fetch(`${this.apiBase}/exports/file/${encodeURIComponent(name)}`, { method: 'DELETE' }));
  }

  async revealInExplorer(targetPath: string): Promise<void> {
    await checkJson(
      await fetch(`${this.apiBase}/reveal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: targetPath })
      })
    );
  }
}
