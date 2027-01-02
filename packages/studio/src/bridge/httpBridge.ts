import {
  resolveAssetApiUrl,
  type AssetKind,
  type AssetRecord,
  type CompositionSpec,
  type CreateCompositionInput,
  type ExportFileItem,
  type ExportFinalizeResult,
  type ExportFps,
  type ExportJobStartResult,
  type ExportStartRequest,
  type FfmpegInstallMethod,
  type FfmpegInstallState,
  type GlobalPrefs,
  type LiveTelemetrySnapshot,
  type PackExportOptions,
  type PackExportResult,
  type PackImportResult,
  type PresetEntry,
  type ProjectRecord,
  type SceneEntryInfo,
  type SceneMemory,
  type ServerCapabilities,
  type StudioBridge,
  type UpdateCompositionPatch,
  type WorkspaceStatePayload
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
    return resolveAssetApiUrl(this.apiBase, refOrSrc);
  }

  // Projects
  async listProjects(): Promise<ProjectRecord[]> {
    const data = await checkJson<{ projects: ProjectRecord[] }>(
      await fetch(`${this.apiBase}/projects`, { cache: 'no-store' })
    );
    return data.projects || [];
  }

  async createProject(input: {
    id?: string;
    name: string;
    description?: string;
    defaultWidth?: number;
    defaultHeight?: number;
    defaultFps?: ExportFps;
  }): Promise<ProjectRecord> {
    const data = await checkJson<{ project: ProjectRecord }>(
      await fetch(`${this.apiBase}/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input)
      })
    );
    return data.project;
  }

  async updateProject(
    projectId: string,
    patch: Partial<Pick<ProjectRecord, 'name' | 'description' | 'defaultWidth' | 'defaultHeight' | 'defaultFps' | 'clipOrder'>>
  ): Promise<ProjectRecord> {
    const data = await checkJson<{ project: ProjectRecord }>(
      await fetch(`${this.apiBase}/projects/${encodeURIComponent(projectId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      })
    );
    return data.project;
  }

  async deleteProject(projectId: string, mode: 'move-to-common' | 'delete-all'): Promise<void> {
    await checkJson(
      await fetch(`${this.apiBase}/projects/${encodeURIComponent(projectId)}?mode=${encodeURIComponent(mode)}`, {
        method: 'DELETE'
      })
    );
  }

  // Clips (Scenes)
  async listScenes(): Promise<SceneEntryInfo[]> {
    const data = await checkJson<{ scenes: SceneEntryInfo[] }>(
      await fetch(`${this.apiBase}/scenes`, { cache: 'no-store' })
    );
    return data.scenes || [];
  }

  async createClip(input: {
    id: string;
    name?: string;
    projectId?: string | null;
    template?: 'basic' | 'shader';
  }): Promise<SceneEntryInfo> {
    const data = await checkJson<{ clip: SceneEntryInfo }>(
      await fetch(`${this.apiBase}/clips`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input)
      })
    );
    return data.clip;
  }

  async moveClip(
    scopeKey: string,
    targetProjectId: string | null
  ): Promise<{ entry: SceneEntryInfo; migratedResources: number }> {
    return await checkJson<{ entry: SceneEntryInfo; migratedResources: number }>(
      await fetch(`${this.apiBase}/clips/move`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scopeKey, targetProjectId })
      })
    );
  }

  async duplicateClip(
    scopeKey: string,
    opts?: { newId?: string; newName?: string; includePresets?: boolean }
  ): Promise<SceneEntryInfo> {
    const data = await checkJson<{ clip: SceneEntryInfo }>(
      await fetch(`${this.apiBase}/clips/duplicate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scopeKey, ...(opts || {}) })
      })
    );
    return data.clip;
  }

  async deleteClip(scopeKey: string): Promise<void> {
    await checkJson(
      await fetch(`${this.apiBase}/clips?scopeKey=${encodeURIComponent(scopeKey)}`, { method: 'DELETE' })
    );
  }

  // Compositions (Multi-Track Compose Station)
  async listCompositions(opts?: {
    scope?: 'all' | 'common' | 'project';
    projectId?: string;
  }): Promise<CompositionSpec[]> {
    const qs = new URLSearchParams();
    if (opts?.scope) qs.set('scope', opts.scope);
    if (opts?.projectId) qs.set('projectId', opts.projectId);
    const q = qs.toString() ? `?${qs.toString()}` : '';
    const data = await checkJson<{ compositions: CompositionSpec[] }>(
      await fetch(`${this.apiBase}/compositions${q}`, { cache: 'no-store' })
    );
    return data.compositions || [];
  }

  async getComposition(scopeKey: string): Promise<CompositionSpec> {
    const data = await checkJson<{ composition: CompositionSpec }>(
      await fetch(`${this.apiBase}/compositions/item?scopeKey=${encodeURIComponent(scopeKey)}`, { cache: 'no-store' })
    );
    return data.composition;
  }

  async createComposition(input: CreateCompositionInput): Promise<CompositionSpec> {
    const data = await checkJson<{ composition: CompositionSpec }>(
      await fetch(`${this.apiBase}/compositions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input)
      })
    );
    return data.composition;
  }

  async updateComposition(scopeKey: string, patch: UpdateCompositionPatch): Promise<CompositionSpec> {
    const data = await checkJson<{ composition: CompositionSpec }>(
      await fetch(`${this.apiBase}/compositions/item`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scopeKey, patch })
      })
    );
    return data.composition;
  }

  async duplicateComposition(
    scopeKey: string,
    opts?: { newId?: string; newName?: string }
  ): Promise<CompositionSpec> {
    const data = await checkJson<{ composition: CompositionSpec }>(
      await fetch(`${this.apiBase}/compositions/duplicate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scopeKey, ...(opts || {}) })
      })
    );
    return data.composition;
  }

  async deleteComposition(scopeKey: string): Promise<void> {
    await checkJson(
      await fetch(`${this.apiBase}/compositions/item?scopeKey=${encodeURIComponent(scopeKey)}`, { method: 'DELETE' })
    );
  }

  // Dual-Layer Resources
  async listAssets(opts?: { scope?: 'all' | 'common' | 'project'; projectId?: string; kind?: AssetKind }): Promise<AssetRecord[]> {
    const qs = new URLSearchParams();
    if (opts?.scope) qs.set('scope', opts.scope);
    if (opts?.projectId) qs.set('projectId', opts.projectId);
    if (opts?.kind) qs.set('kind', opts.kind);
    const q = qs.toString() ? `?${qs.toString()}` : '';
    const data = await checkJson<{ assets: AssetRecord[] }>(
      await fetch(`${this.apiBase}/assets${q}`, { cache: 'no-store' })
    );
    return data.assets || [];
  }

  async uploadAsset(
    file: File,
    kind: AssetKind,
    meta?: {
      width?: number;
      height?: number;
      duration?: number;
      fps?: number;
      hasAudio?: boolean;
      fontFamily?: string;
      thumbDataUrl?: string;
      projectId?: string | null;
    }
  ): Promise<AssetRecord> {
    const form = new FormData();
    form.append('file', file);
    form.append('kind', kind);
    if (meta?.projectId && meta.projectId !== 'common') form.append('projectId', meta.projectId);
    if (meta?.width !== undefined) form.append('width', String(meta.width));
    if (meta?.height !== undefined) form.append('height', String(meta.height));
    if (meta?.duration !== undefined) form.append('duration', String(meta.duration));
    if (meta?.fps !== undefined) form.append('fps', String(meta.fps));
    if (meta?.hasAudio !== undefined) form.append('hasAudio', String(meta.hasAudio));
    if (meta?.fontFamily) form.append('fontFamily', meta.fontFamily);
    if (meta?.thumbDataUrl) form.append('thumbDataUrl', meta.thumbDataUrl);

    const data = await checkJson<{ asset: AssetRecord }>(
      await fetch(`${this.apiBase}/assets`, { method: 'POST', body: form })
    );
    return data.asset;
  }

  async promoteAssetToCommon(
    projectId: string,
    id: string
  ): Promise<{ asset: AssetRecord; oldRef: string; newRef: string; updatedClips: number }> {
    return await checkJson<{ asset: AssetRecord; oldRef: string; newRef: string; updatedClips: number }>(
      await fetch(`${this.apiBase}/assets/promote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, id })
      })
    );
  }

  async deleteAsset(id: string, projectId?: string | null): Promise<void> {
    const url =
      projectId && projectId !== 'common'
        ? `${this.apiBase}/assets/project/${encodeURIComponent(projectId)}/${encodeURIComponent(id)}`
        : `${this.apiBase}/assets/common/${encodeURIComponent(id)}`;
    await checkJson(await fetch(url, { method: 'DELETE' }));
  }

  // Workspace State & Presets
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

  async saveSceneMemory(scopeKey: string, memory: SceneMemory): Promise<void> {
    await checkJson(
      await fetch(`${this.apiBase}/state/memory`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scopeKey, memory })
      })
    );
  }

  async deleteSceneMemory(scopeKey: string): Promise<void> {
    await checkJson(
      await fetch(`${this.apiBase}/state/memory?scopeKey=${encodeURIComponent(scopeKey)}`, { method: 'DELETE' })
    );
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

  async savePreset(scopeKey: string, entry: PresetEntry, thumbDataUrl?: string): Promise<PresetEntry> {
    const data = await checkJson<{ preset: PresetEntry }>(
      await fetch(`${this.apiBase}/presets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scopeKey, entry, thumbDataUrl })
      })
    );
    return data.preset;
  }

  async deletePreset(scopeKey: string, name: string): Promise<void> {
    await checkJson(
      await fetch(
        `${this.apiBase}/presets?scopeKey=${encodeURIComponent(scopeKey)}&name=${encodeURIComponent(name)}`,
        { method: 'DELETE' }
      )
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

  // Modular Pack Export & Import
  async exportPack(opts: PackExportOptions): Promise<PackExportResult> {
    return await checkJson<PackExportResult>(
      await fetch(`${this.apiBase}/packs/export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(opts)
      })
    );
  }

  async importPack(
    file: File,
    opts?: { targetProjectId?: string | null; conflictMode?: 'rename' | 'overwrite' }
  ): Promise<PackImportResult> {
    const form = new FormData();
    form.append('file', file);
    if (opts?.targetProjectId) form.append('targetProjectId', opts.targetProjectId);
    if (opts?.conflictMode) form.append('conflictMode', opts.conflictMode);
    return await checkJson<PackImportResult>(
      await fetch(`${this.apiBase}/packs/import`, {
        method: 'POST',
        body: form
      })
    );
  }

  // Streaming Exports & OS Reveal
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

  async configureFfmpegPath(ffmpegPath: string): Promise<ServerCapabilities> {
    return await checkJson<ServerCapabilities>(
      await fetch(`${this.apiBase}/tools/ffmpeg/path`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ffmpegPath })
      })
    );
  }

  async reprobeFfmpeg(): Promise<ServerCapabilities> {
    return await checkJson<ServerCapabilities>(
      await fetch(`${this.apiBase}/tools/ffmpeg/reprobe`, { method: 'POST' })
    );
  }

  async startFfmpegInstall(opts?: {
    method?: FfmpegInstallMethod;
    mirrorUrl?: string;
  }): Promise<FfmpegInstallState> {
    return await checkJson<FfmpegInstallState>(
      await fetch(`${this.apiBase}/tools/ffmpeg/install`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(opts || {})
      })
    );
  }

  async getFfmpegInstallStatus(): Promise<FfmpegInstallState> {
    return await checkJson<FfmpegInstallState>(
      await fetch(`${this.apiBase}/tools/ffmpeg/install/status`, { cache: 'no-store' })
    );
  }

  async cancelFfmpegInstall(): Promise<void> {
    await fetch(`${this.apiBase}/tools/ffmpeg/install`, { method: 'DELETE' }).catch(() => {});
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

  async reportTelemetry(snapshot: Omit<LiveTelemetrySnapshot, 'connected' | 'updatedAt'>): Promise<void> {
    await fetch(`${this.apiBase}/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(snapshot)
    }).catch(() => {});
  }

  async claimAgentCommand(reqId: string): Promise<boolean> {
    const data = await checkJson<{ claimed: boolean }>(
      await fetch(`${this.apiBase}/agent/commands/${encodeURIComponent(reqId)}/claim`, { method: 'POST' })
    );
    return Boolean(data.claimed);
  }

  async submitAgentCommandResult(
    reqId: string,
    payload: {
      ok: boolean;
      data?: Record<string, unknown>;
      error?: string;
      imageBlob?: Blob;
      imageFileName?: string;
    }
  ): Promise<void> {
    const url = `${this.apiBase}/agent/commands/${encodeURIComponent(reqId)}/result`;
    if (payload.imageBlob) {
      const form = new FormData();
      form.append(
        'meta',
        JSON.stringify({ ok: payload.ok, data: payload.data, error: payload.error })
      );
      form.append('image', payload.imageBlob, payload.imageFileName || 'snapshot.png');
      await checkJson(await fetch(url, { method: 'POST', body: form }));
      return;
    }
    await checkJson(
      await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ok: payload.ok, data: payload.data, error: payload.error })
      })
    );
  }
}
