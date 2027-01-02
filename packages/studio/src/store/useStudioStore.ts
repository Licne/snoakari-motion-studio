import { create } from 'zustand';
import {
  clamp,
  computeCompositionAutoDuration,
  createCompositionScene,
  type AgentExportRequest,
  type AgentSnapshotRequest,
  type AssetRecord,
  type CompositionItem,
  type CompositionSpec,
  type CompositionTrack,
  type ExportFileItem,
  type ExportFinalizeResult,
  type ExportFormat,
  type GlobalPrefs,
  type PlaybackRate,
  type PresetEntry,
  type ProjectRecord,
  type SceneMemory,
  type SceneParams,
  type WorkspaceMode
} from '@snoakari/core';
import { I18N, detectInitialLang, tLabel } from '../i18n/index.js';
import { studioEngine, type LoadedSceneRecord } from '../engine/controller.js';
import { audioAudition } from '../engine/audioAudition.js';
import { inferAssetKindFromFile, probeMediaFile } from '../utils/mediaProbe.js';
import {
  computeResolution,
  createDefaultBackdrop,
  findLoadedClip,
  getDefaultsForScene,
  normalizeBackdrop
} from './helpers.js';
import type { StudioStore } from './types.js';

export type { StudioStore } from './types.js';
export { findLoadedClip } from './helpers.js';

let memorySaveTimer: ReturnType<typeof setTimeout> | null = null;
let composeSaveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingComposeSaveKey: string | null = null;
let prefsSaveTimer: ReturnType<typeof setTimeout> | null = null;
let ffmpegPollTimer: ReturnType<typeof setInterval> | null = null;
let telemetryTimer: ReturnType<typeof setTimeout> | null = null;
let batchCancelRequested = false;
let toastCounter = 0;
let lastParamEditKey = '';
let lastParamEditTs = 0;
let lastComposeUndoKey = '';
let lastComposeUndoTs = 0;

function makeLocalId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function findComposition(list: CompositionSpec[], scopeKey: string | null | undefined): CompositionSpec | null {
  if (!scopeKey) return null;
  return list.find(c => c.scopeKey === scopeKey) || list.find(c => c.id === scopeKey) || null;
}

function resolveActiveProjectId(state: StudioStore): string | null {
  if (state.workspaceMode === 'compose') {
    const activeComp = findComposition(state.compositions, state.activeCompositionKey);
    if (activeComp?.projectId) return activeComp.projectId;
  }
  const activeClip = findLoadedClip(state.scenes, state.activeKey);
  if (activeClip?.info.projectId) return activeClip.info.projectId;
  if (state.activeProjectFilter !== '__all__' && state.activeProjectFilter !== '__common__') {
    return state.activeProjectFilter;
  }
  return null;
}

export const useStudioStore = create<StudioStore>((set, get) => {
  const stopFfmpegPolling = () => {
    if (ffmpegPollTimer) {
      clearInterval(ffmpegPollTimer);
      ffmpegPollTimer = null;
    }
  };

  const startFfmpegPolling = () => {
    if (ffmpegPollTimer) return;
    ffmpegPollTimer = setInterval(async () => {
      try {
        const status = await studioEngine.bridge.getFfmpegInstallStatus();
        set({ ffmpegInstall: status });
        if (status.status === 'done') {
          stopFfmpegPolling();
          const caps = status.capabilities || (await studioEngine.bridge.getCapabilities());
          set({ capabilities: caps });
          get().showToast(I18N[get().lang].ffmpegUnlockedToast);
        } else if (status.status === 'error') {
          stopFfmpegPolling();
          if (status.error) get().showToast(status.error, true);
        } else if (status.status === 'idle') {
          stopFfmpegPolling();
        }
      } catch {
        stopFfmpegPolling();
      }
    }, 450);
  };

  const persistPrefs = (immediate = false) => {
    const flush = () => {
      prefsSaveTimer = null;
      const s = get();
      const prefs: GlobalPrefs = {
        lang: s.lang,
        bgMode: s.bgMode,
        resPresetId: s.resPresetId,
        customW: s.customW,
        customH: s.customH,
        previewQuality: s.previewQuality,
        sfxEnabled: s.sfxEnabled,
        sfxVolume: s.sfxVolume,
        exportContainer: s.exportContainer,
        mp4Codec: s.mp4Codec,
        codec: s.codec,
        exportFps: s.exportFps,
        exportQuality: s.exportQuality,
        exportScale: s.exportScale,
        lastSceneId: s.activeKey,
        lastProjectFilter: s.activeProjectFilter,
        lastWorkspaceMode: s.workspaceMode,
        lastCompositionKey: s.activeCompositionKey,
        leftWidth: s.leftWidth,
        rightWidth: s.rightWidth,
        leftCollapsed: s.leftCollapsed,
        rightCollapsed: s.rightCollapsed,
        uiScale: s.uiScale
      };
      void studioEngine.bridge.saveWorkspacePrefs(prefs).catch(() => {});
    };

    if (prefsSaveTimer) clearTimeout(prefsSaveTimer);
    if (immediate) flush();
    else prefsSaveTimer = setTimeout(flush, 180);
  };

  const scheduleMemorySave = (scopeKey: string) => {
    if (memorySaveTimer) clearTimeout(memorySaveTimer);
    memorySaveTimer = setTimeout(() => {
      memorySaveTimer = null;
      const s = get();
      if (s.activeKey !== scopeKey) return;
      const mem: SceneMemory = {
        params: { ...s.params },
        duration: s.duration,
        loop: s.loop,
        backdrop: s.backdrop.source ? { ...s.backdrop } : undefined
      };
      set(st => ({ memoryByScene: { ...st.memoryByScene, [scopeKey]: mem } }));
      void studioEngine.bridge.saveSceneMemory(scopeKey, mem).catch(() => {});
    }, 220);
  };

  const pushUndoSnapshot = (key: string, prevParams: SceneParams) => {
    const now = Date.now();
    const coalesce = key === lastParamEditKey && now - lastParamEditTs < 450;
    lastParamEditKey = key;
    lastParamEditTs = now;
    if (coalesce) return;
    set(st => ({
      undoStack: [...st.undoStack.slice(-29), { ...prevParams }],
      redoStack: []
    }));
  };

  const scheduleComposeSave = (scopeKey: string) => {
    pendingComposeSaveKey = scopeKey;
    if (composeSaveTimer) clearTimeout(composeSaveTimer);
    composeSaveTimer = setTimeout(() => {
      composeSaveTimer = null;
      const comp = findComposition(get().compositions, scopeKey);
      pendingComposeSaveKey = null;
      if (!comp) return;
      void studioEngine.bridge
        .updateComposition(comp.scopeKey, {
          name: comp.name,
          description: comp.description,
          width: comp.width,
          height: comp.height,
          fps: comp.fps,
          duration: comp.duration,
          tracks: comp.tracks,
          markers: comp.markers
        })
        .catch(err => {
          console.error('[SnoAkari Compose] Failed to persist composition:', err);
        });
    }, 260);
  };

  const mutateActiveComposition = (
    mutator: (draft: CompositionSpec) => void,
    opts?: { undoKey?: string; audioDirty?: boolean; syncSize?: boolean }
  ) => {
    const s = get();
    const cur = findComposition(s.compositions, s.activeCompositionKey);
    if (!cur) return;

    const now = Date.now();
    const uKey = opts?.undoKey || '';
    const coalesce = Boolean(uKey && uKey === lastComposeUndoKey && now - lastComposeUndoTs < 450);
    lastComposeUndoKey = uKey;
    lastComposeUndoTs = now;

    const snapshot = structuredClone(cur);
    const draft = structuredClone(cur);
    mutator(draft);
    draft.updatedAt = new Date().toISOString();

    const nextComps = s.compositions.map(c => (c.scopeKey === cur.scopeKey ? draft : c));
    const nextDuration = Math.max(0.5, draft.duration || s.duration);

    set(st => ({
      compositions: nextComps,
      composeUndoStack: coalesce ? st.composeUndoStack : [...st.composeUndoStack.slice(-29), snapshot],
      composeRedoStack: [],
      ...(st.workspaceMode === 'compose'
        ? {
            duration: nextDuration,
            logicalW: draft.width || st.logicalW,
            logicalH: draft.height || st.logicalH,
            exportRangeStart: clamp(st.exportRangeStart, 0, Math.max(0, nextDuration - 0.1)),
            exportRangeEnd: st.exportRangeEnabled ? clamp(st.exportRangeEnd, 0.1, nextDuration) : nextDuration
          }
        : {})
    }));

    if (s.workspaceMode === 'compose') {
      if (opts?.syncSize) {
        studioEngine.syncCanvasBackingSize();
      }
      if (opts?.audioDirty !== false) {
        studioEngine.invalidateAudioAndWaveform(180);
      }
      studioEngine.clampCurrentTimeToDuration(nextDuration);
      studioEngine.markDirty();
    }
    scheduleComposeSave(cur.scopeKey);
  };

  const resolveClipByScopeKey = (scopeKey: string) => findLoadedClip(get().scenes, scopeKey)?.spec ?? null;

  const scheduleTelemetry = (immediate = false) => {
    const flush = () => {
      telemetryTimer = null;
      const s = get();
      if (!s) return;
      const activeTelemetryKey =
        s.workspaceMode === 'compose' && s.activeCompositionKey ? `compose:${s.activeCompositionKey}` : s.activeKey;
      void studioEngine.bridge.reportTelemetry({
        activeKey: activeTelemetryKey,
        playhead: Number(studioEngine.getCurrentTime().toFixed(3)),
        duration: s.duration,
        playing: s.playing,
        playbackRate: s.playbackRate,
        logicalWidth: s.logicalW,
        logicalHeight: s.logicalH,
        bgMode: s.bgMode,
        rangeEnabled: s.exportRangeEnabled,
        rangeStart: s.exportRangeStart,
        rangeEnd: s.exportRangeEnd,
        diagnostics: s.diagnostics
      });
    };
    if (telemetryTimer) clearTimeout(telemetryTimer);
    if (immediate) flush();
    else telemetryTimer = setTimeout(flush, 320);
  };

  studioEngine.bindStateAccessor({
    getDuration: () => get()?.duration ?? 5,
    getLoop: () => get()?.loop ?? false,
    getPlaybackRate: () => get()?.playbackRate ?? 1,
    getPlaybackRange: () => {
      const s = get();
      return {
        enabled: s?.exportRangeEnabled ?? false,
        start: s?.exportRangeStart ?? 0,
        end: s?.exportRangeEnd ?? (s?.duration ?? 5)
      };
    },
    getParams: () => get()?.params ?? {},
    getLogicalSize: () => ({ width: get()?.logicalW ?? 1920, height: get()?.logicalH ?? 1080 }),
    getPreviewQuality: () => get()?.previewQuality ?? 'auto',
    getBgMode: () => get()?.bgMode ?? 'checker',
    getBackdrop: () => (get()?.workspaceMode === 'compose' ? null : get()?.backdrop ?? null),
    getObsMode: () => get()?.obsMode ?? false,
    getAudioSettings: () => ({ enabled: get()?.sfxEnabled ?? true, volume: get()?.sfxVolume ?? 0.8 }),
    getExportSettings: () => {
      const s = get();
      return {
        mp4Codec: s?.mp4Codec ?? 'avc',
        webmCodec: s?.codec ?? 'vp8',
        fps: s?.exportFps ?? 60,
        quality: s?.exportQuality ?? 'high',
        scale: s?.exportScale ?? 1,
        rangeEnabled: s?.exportRangeEnabled ?? false,
        rangeStart: s?.exportRangeStart ?? 0,
        rangeEnd: s?.exportRangeEnd ?? (s?.duration ?? 5)
      };
    }
  });

  queueMicrotask(() => {
    studioEngine.subscribePlaying(playing => {
      set({ playing });
      scheduleTelemetry();
    });

    studioEngine.subscribeTimeline(() => {
      // Only report timeline playhead updates when paused/scrubbing so 60fps playback stays 0-overhead
      if (!studioEngine.isPlaying() && get()?.booted) {
        scheduleTelemetry();
      }
    });

    studioEngine.subscribeDiagnostics(err => {
      get()?.pushDiagnostic(err);
    });
  });

  return {
    booted: false,
    lang: detectInitialLang(),
    workspaceMode: 'clips',

    projects: [],
    activeProjectFilter: '__all__',
    scenes: [],
    activeKey: null,
    activeCategory: '__all__',
    searchQuery: '',
    pinnedIds: [],

    compositions: [],
    activeCompositionKey: null,
    selectedTrackId: null,
    selectedItemId: null,
    composeUndoStack: [],
    composeRedoStack: [],

    params: {},
    undoStack: [],
    redoStack: [],

    bgMode: 'checker',
    backdrop: createDefaultBackdrop(),
    resPresetId: 'default',
    customW: 1920,
    customH: 1080,
    logicalW: 1920,
    logicalH: 1080,
    previewQuality: 'auto',
    stageZoom: 0,
    stagePanX: 0,
    stagePanY: 0,
    stageGuides: 'none',
    duration: 5.0,
    loop: false,
    playbackRate: 1,
    playing: false,
    obsMode: false,

    sfxEnabled: true,
    sfxVolume: 0.8,
    exportContainer: 'mp4',
    mp4Codec: 'avc',
    codec: 'vp8',
    exportFps: 60,
    exportQuality: 'high',
    exportScale: 1,
    exportRangeEnabled: false,
    exportRangeStart: 0,
    exportRangeEnd: 5.0,
    capabilities: { ffmpegAvailable: false, proresSupported: false },
    ffmpegInstall: { status: 'idle', progress: 0, message: '' },
    exportHistory: [],
    isExporting: false,
    exportFormat: null,
    exportProgress: null,
    batchExportProgress: null,
    lastExport: null,

    assets: [],
    resourceScopeTab: 'project',
    memoryByScene: {},
    presetsByScene: {},
    selectedPresetName: '',

    diagnostics: [],
    diagnosticsOpen: false,
    leftTab: 'clips',
    leftWidth: 272,
    rightWidth: 336,
    leftCollapsed: false,
    rightCollapsed: false,
    uiScale: 1,
    settingsModalOpen: false,
    exportModalOpen: false,
    commandPaletteOpen: false,
    presetModalOpen: false,
    presetModalInitialName: '',
    projectModal: { open: false, mode: 'create' },
    clipCreateModal: { open: false, projectId: null },
    packModal: { open: false, targetType: 'clip', projectId: null, title: '' },
    toast: null,

    showToast(message, isError = false) {
      const id = ++toastCounter;
      set({ toast: { id, message, isError } });
      setTimeout(() => {
        if (get().toast?.id === id) set({ toast: null });
      }, 3400);
    },

    async boot() {
      if (get().booted) return;
      const [
        wsState,
        projects,
        assets,
        presetsByScene,
        sceneEntries,
        compositions,
        capabilities,
        exportHistory,
        ffmpegInstall
      ] = await Promise.all([
          studioEngine.bridge.getWorkspaceState().catch(() => ({
            prefs: {} as GlobalPrefs,
            pinnedIds: [] as string[],
            memory: {} as Record<string, SceneMemory>
          })),
          studioEngine.bridge.listProjects().catch(() => [] as ProjectRecord[]),
          studioEngine.bridge.listAssets({ scope: 'all' }).catch(() => [] as AssetRecord[]),
          studioEngine.bridge.listAllPresets().catch(() => ({}) as Record<string, PresetEntry[]>),
          studioEngine.bridge.listScenes().catch(() => []),
          studioEngine.bridge.listCompositions({ scope: 'all' }).catch(() => [] as CompositionSpec[]),
          studioEngine.bridge.getCapabilities().catch(() => ({ ffmpegAvailable: false, proresSupported: false })),
          studioEngine.bridge.listExports().catch(() => [] as ExportFileItem[]),
          studioEngine.bridge
            .getFfmpegInstallStatus()
            .catch(() => ({ status: 'idle' as const, progress: 0, message: '' }))
        ]);

      await studioEngine.preloadPersistedFonts(assets);

      const loaded: LoadedSceneRecord[] = [];
      for (const info of sceneEntries) {
        try {
          const spec = await studioEngine.loadSceneEntry(info);
          if (spec) loaded.push({ info, spec });
        } catch (err) {
          console.error('[SnoAkari] Failed to load clip:', info.scopeKey, err);
          get().pushDiagnostic({
            phase: 'hmr',
            message: `Failed loading ${info.scopeKey}: ${err instanceof Error ? err.message : String(err)}`,
            stack: err instanceof Error ? err.stack : undefined,
            timestamp: Date.now()
          });
        }
      }

      const prefs: GlobalPrefs = wsState.prefs || {};
      const urlParams = new URLSearchParams(window.location.search);
      const urlScene = urlParams.get('scene');
      const urlCompose = urlParams.get('compose');
      const urlPreset = urlParams.get('preset');
      const urlObs = urlParams.get('obs') === '1';

      const savedProjFilter =
        prefs.lastProjectFilter &&
        (prefs.lastProjectFilter === '__all__' ||
          prefs.lastProjectFilter === '__common__' ||
          projects.some(p => p.id === prefs.lastProjectFilter))
          ? prefs.lastProjectFilter
          : '__all__';

      set({
        booted: true,
        lang: prefs.lang === 'en' || prefs.lang === 'zh' ? prefs.lang : detectInitialLang(),
        projects,
        activeProjectFilter: savedProjFilter,
        bgMode: prefs.bgMode || 'checker',
        resPresetId: prefs.resPresetId || 'default',
        customW: typeof prefs.customW === 'number' ? prefs.customW : 1920,
        customH: typeof prefs.customH === 'number' ? prefs.customH : 1080,
        previewQuality: prefs.previewQuality || 'auto',
        sfxEnabled: typeof prefs.sfxEnabled === 'boolean' ? prefs.sfxEnabled : true,
        sfxVolume: typeof prefs.sfxVolume === 'number' ? prefs.sfxVolume : 0.8,
        exportContainer:
          prefs.exportContainer === 'prores-mov' && capabilities.proresSupported
            ? 'prores-mov'
            : prefs.exportContainer === 'gif' && capabilities.ffmpegAvailable
              ? 'gif'
              : prefs.exportContainer === 'webm' || prefs.exportContainer === 'mp4'
                ? prefs.exportContainer
                : (prefs.bgMode || 'checker') === 'checker'
                  ? 'webm'
                  : 'mp4',
        mp4Codec: prefs.mp4Codec === 'hevc' ? 'hevc' : 'avc',
        codec: prefs.codec === 'vp9' ? 'vp9' : 'vp8',
        exportFps: prefs.exportFps && [15, 24, 25, 30, 60].includes(prefs.exportFps) ? prefs.exportFps : 60,
        exportQuality:
          prefs.exportQuality && ['medium', 'high', 'very-high'].includes(prefs.exportQuality)
            ? prefs.exportQuality
            : 'high',
        exportScale: prefs.exportScale && [0.5, 1, 2].includes(prefs.exportScale) ? prefs.exportScale : 1,
        leftWidth: typeof prefs.leftWidth === 'number' ? clamp(prefs.leftWidth, 210, 480) : 272,
        rightWidth: typeof prefs.rightWidth === 'number' ? clamp(prefs.rightWidth, 260, 520) : 336,
        leftCollapsed: Boolean(prefs.leftCollapsed),
        rightCollapsed: Boolean(prefs.rightCollapsed),
        uiScale:
          typeof prefs.uiScale === 'number' && Number.isFinite(prefs.uiScale)
            ? clamp(Math.round(prefs.uiScale * 100) / 100, 0.85, 1.4)
            : 1,
        capabilities,
        ffmpegInstall,
        exportHistory,
        pinnedIds: wsState.pinnedIds || [],
        memoryByScene: wsState.memory || {},
        assets,
        presetsByScene,
        scenes: loaded,
        compositions,
        obsMode: urlObs
      });

      if (
        ffmpegInstall.status === 'downloading' ||
        ffmpegInstall.status === 'extracting' ||
        ffmpegInstall.status === 'installing' ||
        ffmpegInstall.status === 'verifying'
      ) {
        startFfmpegPolling();
      }

      const initialClip =
        findLoadedClip(loaded, urlScene) ||
        findLoadedClip(loaded, prefs.lastSceneId) ||
        loaded[0] ||
        null;

      const requestedComp =
        findComposition(compositions, urlCompose) ||
        (prefs.lastWorkspaceMode === 'compose' ? findComposition(compositions, prefs.lastCompositionKey) : null);

      if (requestedComp && !urlScene) {
        if (initialClip) {
          set({ activeKey: initialClip.info.scopeKey });
        }
        await get().selectComposition(requestedComp.scopeKey, false);
      } else if (initialClip) {
        await get().selectScene(initialClip.info.scopeKey, false);
        if (urlPreset) get().applyNamedPreset(urlPreset);
      }
    },

    async syncWorkspaceFromServer() {
      const [projects, assets, presetsByScene, wsState, capabilities, serverComps] = await Promise.all([
        studioEngine.bridge.listProjects().catch(() => get().projects),
        studioEngine.bridge.listAssets({ scope: 'all' }).catch(() => get().assets),
        studioEngine.bridge.listAllPresets().catch(() => get().presetsByScene),
        studioEngine.bridge.getWorkspaceState().catch(() => null),
        studioEngine.bridge.getCapabilities().catch(() => get().capabilities),
        studioEngine.bridge.listCompositions({ scope: 'all' }).catch(() => get().compositions)
      ]);

      await studioEngine.preloadPersistedFonts(assets);
      const curFilter = get().activeProjectFilter;
      const validFilter =
        curFilter === '__all__' || curFilter === '__common__' || projects.some(p => p.id === curFilter)
          ? curFilter
          : '__all__';

      // Preserve any local unsaved debounced composition draft during SSE echo
      const mergedComps = pendingComposeSaveKey
        ? serverComps.map(c =>
            c.scopeKey === pendingComposeSaveKey
              ? findComposition(get().compositions, pendingComposeSaveKey) || c
              : c
          )
        : serverComps;

      const curCompKey = get().activeCompositionKey;
      const nextCompKey =
        curCompKey && mergedComps.some(c => c.scopeKey === curCompKey)
          ? curCompKey
          : mergedComps[0]?.scopeKey ?? null;

      set({
        projects,
        activeProjectFilter: validFilter,
        assets,
        presetsByScene,
        capabilities,
        compositions: mergedComps,
        activeCompositionKey: nextCompKey,
        memoryByScene: wsState?.memory ?? get().memoryByScene
      });
      await get().refreshSceneList();
      if (get().workspaceMode === 'compose') {
        const activeComp = findComposition(get().compositions, get().activeCompositionKey);
        if (activeComp) {
          set({
            duration: activeComp.duration,
            logicalW: activeComp.width,
            logicalH: activeComp.height
          });
          studioEngine.invalidateAudioAndWaveform(120);
          studioEngine.markDirty();
        }
      }
    },

    async refreshSceneList() {
      const entries = await studioEngine.bridge.listScenes().catch(() => []);
      const curMap = new Map(get().scenes.map(s => [s.info.scopeKey, s]));
      const next: LoadedSceneRecord[] = [];
      for (const info of entries) {
        const existing = curMap.get(info.scopeKey);
        if (existing && existing.info.entry === info.entry && existing.info.kind === info.kind) {
          next.push({ info, spec: existing.spec });
        } else {
          try {
            const spec = await studioEngine.loadSceneEntry(info);
            if (spec) next.push({ info, spec });
          } catch (err) {
            console.error('[SnoAkari] Failed loading newly discovered clip:', info.scopeKey, err);
            get().pushDiagnostic({
              phase: 'hmr',
              message: `Load error (${info.scopeKey}): ${err instanceof Error ? err.message : String(err)}`,
              stack: err instanceof Error ? err.stack : undefined,
              timestamp: Date.now()
            });
          }
        }
      }
      set({ scenes: next });
      if (get().workspaceMode === 'compose') {
        studioEngine.markDirty();
        return;
      }
      const activeKey = get().activeKey;
      if (!activeKey && next.length > 0) {
        await get().selectScene(next[0].info.scopeKey, false);
      } else if (activeKey && !next.some(s => s.info.scopeKey === activeKey)) {
        if (next.length > 0) await get().selectScene(next[0].info.scopeKey, false);
        else {
          set({ activeKey: null, params: {} });
          await studioEngine.mountScene(null, false);
        }
      }
    },

    async hotReloadScene(scopeKeyOrId, ts) {
      const entries = await studioEngine.bridge.listScenes().catch(() => []);
      const matchInfo =
        entries.find(e => e.scopeKey === scopeKeyOrId) || entries.find(e => e.id === scopeKeyOrId);
      if (!matchInfo) {
        await get().refreshSceneList();
        return;
      }

      try {
        const updatedSpec = await studioEngine.loadSceneEntry(matchInfo, ts);
        if (!updatedSpec) return;

        const prevScenes = get().scenes;
        const idx = prevScenes.findIndex(s => s.info.scopeKey === matchInfo.scopeKey);
        const nextScenes = [...prevScenes];
        if (idx >= 0) nextScenes[idx] = { info: matchInfo, spec: updatedSpec };
        else nextScenes.push({ info: matchInfo, spec: updatedSpec });

        const isActive = get().workspaceMode === 'clips' && get().activeKey === matchInfo.scopeKey;
        if (isActive) {
          const defaults = getDefaultsForScene(updatedSpec);
          const mergedParams = { ...defaults, ...get().params };
          const res = computeResolution(updatedSpec, get().resPresetId, get().customW, get().customH);
          set({
            scenes: nextScenes,
            params: mergedParams,
            logicalW: res.logicalW,
            logicalH: res.logicalH,
            resPresetId: res.effectivePresetId,
            diagnostics: []
          });
          await studioEngine.mountScene(updatedSpec, true);
          get().showToast(I18N[get().lang].hmrUpdated(tLabel(updatedSpec.meta.name, get().lang) || matchInfo.id));
        } else {
          set({ scenes: nextScenes });
          if (get().workspaceMode === 'compose') {
            const activeComp = findComposition(get().compositions, get().activeCompositionKey);
            const usesClip = Boolean(
              activeComp?.tracks.some(tr => tr.items.some(it => it.clipScopeKey === matchInfo.scopeKey))
            );
            if (usesClip) {
              studioEngine.invalidateAudioAndWaveform(120);
              studioEngine.markDirty();
              get().showToast(I18N[get().lang].hmrUpdated(tLabel(updatedSpec.meta.name, get().lang) || matchInfo.id));
            }
          }
        }
      } catch (err) {
        console.error('[SnoAkari] HMR reload error:', err);
        const message = err instanceof Error ? err.message : String(err);
        get().pushDiagnostic({
          phase: 'hmr',
          message: `HMR error (${matchInfo.scopeKey}): ${message}`,
          stack: err instanceof Error ? err.stack : undefined,
          t: studioEngine.getCurrentTime(),
          timestamp: Date.now()
        });
        set({ diagnosticsOpen: true });
        get().showToast(`HMR error (${matchInfo.id}): ${message}`, true);
      }
    },

    async setWorkspaceMode(mode: WorkspaceMode) {
      if (get().workspaceMode === mode) return;
      studioEngine.pause();
      if (mode === 'compose') {
        set({ workspaceMode: 'compose' });
        const s = get();
        const filterProjId =
          s.activeProjectFilter !== '__all__' && s.activeProjectFilter !== '__common__'
            ? s.activeProjectFilter
            : null;
        const picked =
          findComposition(s.compositions, s.activeCompositionKey) ||
          (filterProjId ? s.compositions.find(c => c.projectId === filterProjId) : null) ||
          s.compositions[0] ||
          null;
        if (picked) {
          await get().selectComposition(picked.scopeKey, false);
        } else {
          set({ activeCompositionKey: null, selectedTrackId: null, selectedItemId: null });
          await studioEngine.mountScene(null, false);
          persistPrefs();
          scheduleTelemetry(true);
        }
        return;
      }

      // Switching back to Clip Workshop
      set({ workspaceMode: 'clips' });
      const activeKey = get().activeKey || get().scenes[0]?.info.scopeKey || null;
      if (activeKey) {
        await get().selectScene(activeKey, false);
      } else {
        await studioEngine.mountScene(null, false);
        persistPrefs();
        scheduleTelemetry(true);
      }
    },

    async selectComposition(scopeKey, playAudio = false) {
      const comp = findComposition(get().compositions, scopeKey);
      if (!comp) return;

      const firstTrack = comp.tracks.find(tr => tr.items.length > 0) || comp.tracks[0] || null;
      const firstItem = firstTrack?.items[0] || null;

      set({
        workspaceMode: 'compose',
        activeCompositionKey: comp.scopeKey,
        selectedTrackId: firstTrack?.id ?? null,
        selectedItemId: firstItem?.id ?? null,
        composeUndoStack: [],
        composeRedoStack: [],
        duration: comp.duration,
        logicalW: comp.width,
        logicalH: comp.height,
        exportRangeEnabled: false,
        exportRangeStart: 0,
        exportRangeEnd: comp.duration,
        diagnostics: []
      });

      persistPrefs();
      await studioEngine.mountComposition(
        () => findComposition(get().compositions, comp.scopeKey),
        resolveClipByScopeKey,
        false
      );
      if (playAudio) studioEngine.replay(true);
      else studioEngine.seekTo(0);
      scheduleTelemetry(true);
    },

    async createComposition(input) {
      const s = get();
      const t = I18N[s.lang];
      const targetProjId =
        input?.projectId !== undefined
          ? input.projectId
          : s.activeProjectFilter !== '__all__' && s.activeProjectFilter !== '__common__'
            ? s.activeProjectFilter
            : resolveActiveProjectId(s);
      const proj = targetProjId ? s.projects.find(p => p.id === targetProjId) : null;
      const baseName = input?.name?.trim() || `${t.composeDefaultName} ${s.compositions.length + 1}`;
      try {
        const created = await studioEngine.bridge.createComposition({
          ...input,
          name: baseName,
          projectId: targetProjId,
          width: input?.width ?? proj?.defaultWidth ?? 1920,
          height: input?.height ?? proj?.defaultHeight ?? 1080,
          fps: input?.fps ?? proj?.defaultFps ?? 30,
          duration: input?.duration ?? 15
        });
        set(st => ({
          compositions: [created, ...st.compositions.filter(c => c.scopeKey !== created.scopeKey)]
        }));
        await get().selectComposition(created.scopeKey, false);
        get().showToast(t.composeCreated(created.name));
        return created;
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : String(err), true);
        return null;
      }
    },

    async duplicateComposition(scopeKey) {
      try {
        const dup = await studioEngine.bridge.duplicateComposition(scopeKey);
        set(st => ({
          compositions: [dup, ...st.compositions.filter(c => c.scopeKey !== dup.scopeKey)]
        }));
        await get().selectComposition(dup.scopeKey, false);
        get().showToast(I18N[get().lang].composeDuplicated(dup.name));
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : String(err), true);
      }
    },

    async deleteComposition(scopeKey) {
      const target = findComposition(get().compositions, scopeKey);
      try {
        await studioEngine.bridge.deleteComposition(scopeKey);
        const remaining = get().compositions.filter(c => c.scopeKey !== scopeKey);
        set({ compositions: remaining });
        if (get().activeCompositionKey === scopeKey) {
          if (remaining.length > 0) {
            await get().selectComposition(remaining[0].scopeKey, false);
          } else {
            set({ activeCompositionKey: null, selectedTrackId: null, selectedItemId: null });
            if (get().workspaceMode === 'compose') {
              await studioEngine.mountScene(null, false);
            }
          }
        }
        get().showToast(I18N[get().lang].composeDeleted(target?.name || scopeKey));
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : String(err), true);
      }
    },

    updateCompositionMeta(patch) {
      mutateActiveComposition(
        draft => {
          if (patch.name !== undefined && patch.name.trim()) draft.name = patch.name.trim();
          if (patch.description !== undefined) draft.description = patch.description.trim() || undefined;
          if (patch.width !== undefined && patch.width >= 64) draft.width = Math.round(patch.width / 2) * 2;
          if (patch.height !== undefined && patch.height >= 64) draft.height = Math.round(patch.height / 2) * 2;
          if (patch.fps !== undefined) draft.fps = patch.fps;
          if (patch.duration !== undefined && patch.duration >= 0.5) {
            draft.duration = Math.round(clamp(patch.duration, 0.5, 7200) * 100) / 100;
          }
        },
        { undoKey: 'comp:meta', syncSize: Boolean(patch.width || patch.height) }
      );
    },

    selectCompositionItem(selectedTrackId, selectedItemId) {
      set({ selectedTrackId, selectedItemId });
    },

    addCompositionTrack(kind, name) {
      mutateActiveComposition(draft => {
        const sameKindCount = draft.tracks.filter(tr => tr.kind === kind).length;
        const track: CompositionTrack = {
          id: makeLocalId(kind === 'audio' ? 'a' : 'v'),
          name: name?.trim() || `${kind === 'audio' ? 'A' : 'V'}${sameKindCount + 1}`,
          kind,
          enabled: true,
          muted: false,
          solo: false,
          locked: false,
          volume: 1,
          opacity: 1,
          items: []
        };
        if (kind === 'visual') {
          // Append visual track at the top of the visual stack (before audio tracks)
          const firstAudioIdx = draft.tracks.findIndex(tr => tr.kind === 'audio');
          if (firstAudioIdx >= 0) draft.tracks.splice(firstAudioIdx, 0, track);
          else draft.tracks.push(track);
        } else {
          draft.tracks.push(track);
        }
        set({ selectedTrackId: track.id, selectedItemId: null });
      });
    },

    updateCompositionTrack(trackId, patch) {
      mutateActiveComposition(
        draft => {
          const tr = draft.tracks.find(x => x.id === trackId);
          if (!tr) return;
          Object.assign(tr, patch);
        },
        { undoKey: `track:${trackId}` }
      );
    },

    moveCompositionTrack(trackId, direction) {
      mutateActiveComposition(draft => {
        const target = draft.tracks.find(t => t.id === trackId);
        if (!target) return;
        const sameKindIndices: number[] = [];
        draft.tracks.forEach((tr, idx) => {
          if (tr.kind === target.kind) sameKindIndices.push(idx);
        });
        const posInKind = sameKindIndices.findIndex(idx => draft.tracks[idx].id === trackId);
        if (posInKind < 0) return;
        // For visual tracks: higher array index = higher visual layer ('up' moves to higher index)
        // For audio tracks: 'up' moves to earlier index in audio group
        const swapPos =
          target.kind === 'visual'
            ? direction === 'up'
              ? posInKind + 1
              : posInKind - 1
            : direction === 'up'
              ? posInKind - 1
              : posInKind + 1;
        if (swapPos < 0 || swapPos >= sameKindIndices.length) return;
        const a = sameKindIndices[posInKind];
        const b = sameKindIndices[swapPos];
        const tmp = draft.tracks[a];
        draft.tracks[a] = draft.tracks[b];
        draft.tracks[b] = tmp;
      });
    },

    deleteCompositionTrack(trackId) {
      mutateActiveComposition(draft => {
        const idx = draft.tracks.findIndex(t => t.id === trackId);
        if (idx < 0) return;
        draft.tracks.splice(idx, 1);
        if (get().selectedTrackId === trackId) {
          set({ selectedTrackId: null, selectedItemId: null });
        }
      });
    },

    addClipToComposition(clipScopeKey, opts) {
      const rec = findLoadedClip(get().scenes, clipScopeKey);
      if (!rec) return;
      const s = get();
      const preset = opts?.presetName
        ? (s.presetsByScene[rec.info.scopeKey] || []).find(p => p.name === opts.presetName)
        : undefined;
      const clipName = tLabel(rec.spec.meta.name, s.lang) || rec.info.id;
      const clipDur = Math.max(0.5, preset?.duration ?? rec.spec.meta.defaultDuration ?? 5);
      const isLoopDefault = Boolean(rec.spec.meta.defaultLoop);
      const startSec = Math.max(0, Math.round((opts?.start ?? studioEngine.getCurrentTime()) * 100) / 100);
      const newItemId = makeLocalId('clip');

      mutateActiveComposition(draft => {
        let track = opts?.trackId ? draft.tracks.find(tr => tr.id === opts.trackId && tr.kind === 'visual') : undefined;
        if (!track && s.selectedTrackId) {
          track = draft.tracks.find(tr => tr.id === s.selectedTrackId && tr.kind === 'visual' && !tr.locked);
        }
        if (!track) {
          // Prefer a visual track without overlap at startSec, or top unlocked visual track
          const visualTracks = draft.tracks.filter(tr => tr.kind === 'visual' && !tr.locked);
          track =
            visualTracks.find(
              tr => !tr.items.some(it => startSec < it.start + it.duration - 0.05 && startSec + clipDur > it.start + 0.05)
            ) || visualTracks[visualTracks.length - 1];
        }
        if (!track) {
          track = {
            id: makeLocalId('v'),
            name: `V${draft.tracks.filter(tr => tr.kind === 'visual').length + 1}`,
            kind: 'visual',
            enabled: true,
            items: []
          };
          const firstAudio = draft.tracks.findIndex(tr => tr.kind === 'audio');
          if (firstAudio >= 0) draft.tracks.splice(firstAudio, 0, track);
          else draft.tracks.push(track);
        }

        const item: CompositionItem = {
          id: newItemId,
          name: preset ? `${clipName} · ${preset.name}` : clipName,
          kind: 'clip',
          enabled: true,
          start: startSec,
          duration: clipDur,
          opacity: 1,
          x: 0,
          y: 0,
          scale: 1,
          blendMode: 'source-over',
          muted: false,
          volume: 1,
          clipScopeKey: rec.info.scopeKey,
          presetName: preset?.name,
          params: preset ? { ...preset.params } : {},
          timingMode: isLoopDefault ? 'loop' : 'stretch',
          loopDuration: clipDur
        };
        track.items.push(item);
        track.items.sort((a, b) => a.start - b.start);

        const neededEnd = startSec + clipDur;
        if (neededEnd > draft.duration) {
          draft.duration = Math.ceil(neededEnd * 10) / 10;
        }
        set({ selectedTrackId: track.id, selectedItemId: newItemId });
      });
    },

    addAssetToComposition(asset, opts) {
      if (asset.kind !== 'video' && asset.kind !== 'image' && asset.kind !== 'audio') return;
      const s = get();
      const targetKind = asset.kind === 'audio' ? 'audio' : 'visual';
      const defaultDur =
        asset.kind === 'image'
          ? 5
          : Math.max(0.5, Number.isFinite(asset.duration) && (asset.duration || 0) > 0.1 ? Number(asset.duration) : 10);
      const startSec = Math.max(0, Math.round((opts?.start ?? studioEngine.getCurrentTime()) * 100) / 100);
      const newItemId = makeLocalId(asset.kind);

      mutateActiveComposition(draft => {
        let track = opts?.trackId ? draft.tracks.find(tr => tr.id === opts.trackId && tr.kind === targetKind) : undefined;
        if (!track && s.selectedTrackId) {
          track = draft.tracks.find(tr => tr.id === s.selectedTrackId && tr.kind === targetKind && !tr.locked);
        }
        if (!track) {
          const candidates = draft.tracks.filter(tr => tr.kind === targetKind && !tr.locked);
          track =
            candidates.find(
              tr => !tr.items.some(it => startSec < it.start + it.duration - 0.05 && startSec + defaultDur > it.start + 0.05)
            ) || candidates[0];
        }
        if (!track) {
          track = {
            id: makeLocalId(targetKind === 'audio' ? 'a' : 'v'),
            name: `${targetKind === 'audio' ? 'A' : 'V'}${draft.tracks.filter(tr => tr.kind === targetKind).length + 1}`,
            kind: targetKind,
            enabled: true,
            items: []
          };
          if (targetKind === 'visual') {
            const firstAudio = draft.tracks.findIndex(tr => tr.kind === 'audio');
            if (firstAudio >= 0) draft.tracks.splice(firstAudio, 0, track);
            else draft.tracks.push(track);
          } else {
            draft.tracks.push(track);
          }
        }

        const item: CompositionItem = {
          id: newItemId,
          name: asset.name,
          kind: asset.kind as 'video' | 'image' | 'audio',
          enabled: true,
          start: startSec,
          duration: Math.round(defaultDur * 100) / 100,
          opacity: 1,
          x: 0,
          y: 0,
          scale: 1,
          blendMode: 'source-over',
          fit: 'contain',
          muted: false,
          volume: 1,
          assetRef: asset.ref,
          mediaOffset: 0,
          loop: false
        };
        track.items.push(item);
        track.items.sort((a, b) => a.start - b.start);

        const neededEnd = startSec + item.duration;
        if (neededEnd > draft.duration) {
          draft.duration = Math.ceil(neededEnd * 10) / 10;
        }
        set({ selectedTrackId: track.id, selectedItemId: newItemId });
      });
    },

    updateCompositionItem(itemId, patch, opts) {
      mutateActiveComposition(
        draft => {
          for (const tr of draft.tracks) {
            const it = tr.items.find(x => x.id === itemId);
            if (!it) continue;
            Object.assign(it, patch);
            if (it.start < 0) it.start = 0;
            if (it.duration < 0.05) it.duration = 0.05;
            it.start = Math.round(it.start * 1000) / 1000;
            it.duration = Math.round(it.duration * 1000) / 1000;
            tr.items.sort((a, b) => a.start - b.start);
            break;
          }
        },
        { undoKey: opts?.undoKey ?? `item:${itemId}`, audioDirty: opts?.audioDirty }
      );
    },

    updateCompositionItemParam(itemId, paramKey, value) {
      mutateActiveComposition(
        draft => {
          for (const tr of draft.tracks) {
            const it = tr.items.find(x => x.id === itemId);
            if (!it) continue;
            it.params = { ...(it.params || {}), [paramKey]: value };
            break;
          }
        },
        { undoKey: `itemParam:${itemId}:${paramKey}`, audioDirty: true }
      );
    },

    resetCompositionItemParam(itemId, paramKey) {
      mutateActiveComposition(
        draft => {
          for (const tr of draft.tracks) {
            const it = tr.items.find(x => x.id === itemId);
            if (!it || !it.params) continue;
            const next = { ...it.params };
            delete next[paramKey];
            it.params = next;
            break;
          }
        },
        { undoKey: `itemParamReset:${itemId}:${paramKey}`, audioDirty: true }
      );
    },

    applyPresetToCompositionItem(itemId, presetName) {
      const s = get();
      const comp = findComposition(s.compositions, s.activeCompositionKey);
      if (!comp) return;
      let clipKey = '';
      for (const tr of comp.tracks) {
        const it = tr.items.find(x => x.id === itemId);
        if (it?.clipScopeKey) {
          clipKey = it.clipScopeKey;
          break;
        }
      }
      if (!clipKey) return;
      const preset = (s.presetsByScene[clipKey] || []).find(p => p.name === presetName);
      if (!preset) return;

      mutateActiveComposition(draft => {
        for (const tr of draft.tracks) {
          const it = tr.items.find(x => x.id === itemId);
          if (!it) continue;
          it.presetName = preset.name;
          it.params = { ...(preset.params || {}) };
          break;
        }
      });
    },

    moveCompositionItemToTrack(itemId, targetTrackId, newStart) {
      mutateActiveComposition(
        draft => {
          let found: CompositionItem | null = null;
          let srcTrack: CompositionTrack | null = null;
          for (const tr of draft.tracks) {
            const idx = tr.items.findIndex(x => x.id === itemId);
            if (idx >= 0) {
              found = tr.items[idx];
              srcTrack = tr;
              break;
            }
          }
          const destTrack = draft.tracks.find(tr => tr.id === targetTrackId);
          if (!found || !srcTrack || !destTrack || destTrack.locked) return;
          const itemIsAudio = found.kind === 'audio';
          if ((itemIsAudio && destTrack.kind !== 'audio') || (!itemIsAudio && destTrack.kind !== 'visual')) {
            return;
          }
          if (newStart !== undefined) {
            found.start = Math.max(0, Math.round(newStart * 1000) / 1000);
          }
          if (srcTrack.id !== destTrack.id) {
            srcTrack.items = srcTrack.items.filter(x => x.id !== itemId);
            destTrack.items.push(found);
          }
          destTrack.items.sort((a, b) => a.start - b.start);
          set({ selectedTrackId: destTrack.id, selectedItemId: found.id });
        },
        { undoKey: `moveItem:${itemId}` }
      );
    },

    duplicateCompositionItem(itemId) {
      mutateActiveComposition(draft => {
        for (const tr of draft.tracks) {
          const it = tr.items.find(x => x.id === itemId);
          if (!it) continue;
          const copy: CompositionItem = {
            ...structuredClone(it),
            id: makeLocalId(it.kind),
            start: Math.round((it.start + it.duration) * 1000) / 1000
          };
          tr.items.push(copy);
          tr.items.sort((a, b) => a.start - b.start);
          if (copy.start + copy.duration > draft.duration) {
            draft.duration = Math.ceil((copy.start + copy.duration) * 10) / 10;
          }
          set({ selectedTrackId: tr.id, selectedItemId: copy.id });
          break;
        }
      });
    },

    splitCompositionItemAtPlayhead(itemId) {
      const tNow = Math.round(studioEngine.getCurrentTime() * 1000) / 1000;
      mutateActiveComposition(draft => {
        for (const tr of draft.tracks) {
          const it = tr.items.find(x => x.id === itemId);
          if (!it) continue;
          const end = it.start + it.duration;
          if (tNow <= it.start + 0.08 || tNow >= end - 0.08) return;
          const leftDur = Math.round((tNow - it.start) * 1000) / 1000;
          const rightDur = Math.round((end - tNow) * 1000) / 1000;
          const rightCopy: CompositionItem = {
            ...structuredClone(it),
            id: makeLocalId(it.kind),
            start: tNow,
            duration: rightDur
          };
          if (it.kind === 'video' || it.kind === 'audio') {
            rightCopy.mediaOffset = Math.round(((it.mediaOffset ?? 0) + leftDur) * 1000) / 1000;
          }
          it.duration = leftDur;
          tr.items.push(rightCopy);
          tr.items.sort((a, b) => a.start - b.start);
          set({ selectedTrackId: tr.id, selectedItemId: rightCopy.id });
          break;
        }
      });
    },

    deleteCompositionItem(itemId) {
      mutateActiveComposition(draft => {
        for (const tr of draft.tracks) {
          const before = tr.items.length;
          tr.items = tr.items.filter(x => x.id !== itemId);
          if (tr.items.length !== before) {
            if (get().selectedItemId === itemId) {
              set({ selectedItemId: null });
            }
            break;
          }
        }
      });
    },

    fitCompositionDurationToTracks() {
      mutateActiveComposition(draft => {
        draft.duration = computeCompositionAutoDuration(draft);
      });
    },

    async openClipInWorkshop(clipScopeKey) {
      set({ workspaceMode: 'clips' });
      await get().selectScene(clipScopeKey, false);
    },

    // Projects
    setActiveProjectFilter(activeProjectFilter) {
      const resourceScopeTab = activeProjectFilter === '__common__' ? 'common' : get().resourceScopeTab;
      set({ activeProjectFilter, resourceScopeTab });
      persistPrefs();
    },

    openProjectModal(mode, projectId) {
      set({ projectModal: { open: true, mode, projectId } });
    },

    closeProjectModal() {
      set({ projectModal: { open: false, mode: 'create' } });
    },

    async createProject(input) {
      try {
        const proj = await studioEngine.bridge.createProject(input);
        set(st => ({
          projects: [proj, ...st.projects.filter(p => p.id !== proj.id)],
          activeProjectFilter: proj.id,
          projectModal: { open: false, mode: 'create' }
        }));
        persistPrefs();
        get().showToast(I18N[get().lang].projectCreated(proj.name));
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : String(err), true);
      }
    },

    async updateProject(projectId, patch) {
      try {
        const updated = await studioEngine.bridge.updateProject(projectId, patch);
        set(st => ({
          projects: st.projects.map(p => (p.id === projectId ? updated : p)),
          projectModal: { open: false, mode: 'create' }
        }));
        get().showToast(I18N[get().lang].projectUpdated(updated.name));
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : String(err), true);
      }
    },

    async deleteProject(projectId, mode) {
      const proj = get().projects.find(p => p.id === projectId);
      try {
        await studioEngine.bridge.deleteProject(projectId, mode);
        set({ projectModal: { open: false, mode: 'create' } });
        if (get().activeProjectFilter === projectId) {
          set({ activeProjectFilter: '__all__' });
        }
        await get().syncWorkspaceFromServer();
        get().showToast(I18N[get().lang].projectDeleted(proj?.name || projectId));
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : String(err), true);
      }
    },

    // Clips
    setSearchQuery(searchQuery) {
      set({ searchQuery });
    },

    setActiveCategory(activeCategory) {
      set({ activeCategory });
    },

    togglePin(scopeKey) {
      const cur = new Set(get().pinnedIds);
      if (cur.has(scopeKey)) cur.delete(scopeKey);
      else cur.add(scopeKey);
      const next = Array.from(cur);
      const activeCategory = next.length === 0 && get().activeCategory === '__pinned__' ? '__all__' : get().activeCategory;
      set({ pinnedIds: next, activeCategory });
      void studioEngine.bridge.savePins(next).catch(() => {});
    },

    async selectScene(scopeKeyOrId, playAudio = false) {
      const rec = findLoadedClip(get().scenes, scopeKeyOrId);
      if (!rec) return;
      const spec = rec.spec;
      const scopeKey = rec.info.scopeKey;

      const defaults = getDefaultsForScene(spec);
      const savedMem = get().memoryByScene[scopeKey];
      const params = savedMem?.params ? { ...defaults, ...savedMem.params } : defaults;
      const minDur = spec.meta.minDuration ?? 0.5;
      const maxDur = spec.meta.maxDuration ?? 3600;
      const duration =
        typeof savedMem?.duration === 'number' && Number.isFinite(savedMem.duration)
          ? clamp(savedMem.duration, minDur, maxDur)
          : spec.meta.defaultDuration ?? 5.0;
      const loop = typeof savedMem?.loop === 'boolean' ? savedMem.loop : Boolean(spec.meta.defaultLoop);

      // Apply project default resolution when clip has no explicit lockAspect & preset is default
      let resPresetId = get().resPresetId;
      let customW = get().customW;
      let customH = get().customH;
      const proj = rec.info.projectId ? get().projects.find(p => p.id === rec.info.projectId) : null;
      if (resPresetId === 'default' && proj?.defaultWidth && proj?.defaultHeight && !spec.meta.lockAspect) {
        customW = proj.defaultWidth;
        customH = proj.defaultHeight;
      }

      const res = computeResolution(spec, resPresetId, customW, customH);
      const backdrop = normalizeBackdrop(savedMem?.backdrop);

      set({
        workspaceMode: 'clips',
        activeKey: scopeKey,
        params,
        undoStack: [],
        redoStack: [],
        duration,
        loop,
        backdrop,
        exportRangeEnabled: false,
        exportRangeStart: 0,
        exportRangeEnd: duration,
        logicalW: res.logicalW,
        logicalH: res.logicalH,
        resPresetId: res.effectivePresetId,
        selectedPresetName: '',
        diagnostics: []
      });

      if (backdrop.enabled && backdrop.source) {
        if (backdrop.kind === 'image') void studioEngine.media.ensureImage(backdrop.source);
        else void studioEngine.video.ensureVideo(backdrop.source);
      }

      persistPrefs();
      await studioEngine.mountScene(spec, false);
      studioEngine.replay(playAudio);
      scheduleTelemetry(true);
    },

    openClipCreateModal(projectId) {
      set({ clipCreateModal: { open: true, projectId } });
    },

    closeClipCreateModal() {
      set({ clipCreateModal: { open: false, projectId: null } });
    },

    async createClip(input) {
      try {
        const entry = await studioEngine.bridge.createClip(input);
        set({ clipCreateModal: { open: false, projectId: null } });
        await get().syncWorkspaceFromServer();
        await get().selectScene(entry.scopeKey, false);
        get().showToast(I18N[get().lang].clipCreated(input.name || entry.id));
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : String(err), true);
      }
    },

    async moveClip(scopeKey, targetProjectId) {
      const rec = findLoadedClip(get().scenes, scopeKey);
      const name = rec ? tLabel(rec.spec.meta.name, get().lang) || rec.info.id : scopeKey;
      try {
        const wasActive = get().activeKey === scopeKey;
        const { entry, migratedResources } = await studioEngine.bridge.moveClip(scopeKey, targetProjectId);
        await get().syncWorkspaceFromServer();
        if (wasActive) {
          await get().selectScene(entry.scopeKey, false);
        }
        const targetLabel = targetProjectId
          ? get().projects.find(p => p.id === targetProjectId)?.name || targetProjectId
          : I18N[get().lang].commonArea;
        get().showToast(I18N[get().lang].clipMoved(name, targetLabel, migratedResources));
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : String(err), true);
      }
    },

    async duplicateClip(scopeKey) {
      try {
        const entry = await studioEngine.bridge.duplicateClip(scopeKey);
        await get().syncWorkspaceFromServer();
        await get().selectScene(entry.scopeKey, false);
        const rec = findLoadedClip(get().scenes, entry.scopeKey);
        const name = rec ? tLabel(rec.spec.meta.name, get().lang) || entry.id : entry.id;
        get().showToast(I18N[get().lang].clipDuplicated(name));
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : String(err), true);
      }
    },

    async deleteClip(scopeKey) {
      const rec = findLoadedClip(get().scenes, scopeKey);
      const name = rec ? tLabel(rec.spec.meta.name, get().lang) || rec.info.id : scopeKey;
      try {
        await studioEngine.bridge.deleteClip(scopeKey);
        await get().syncWorkspaceFromServer();
        get().showToast(I18N[get().lang].clipDeleted(name));
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : String(err), true);
      }
    },

    async revealClipFolder(scopeKey) {
      const rec = findLoadedClip(get().scenes, scopeKey);
      if (!rec?.info.dirPath) return;
      try {
        await studioEngine.bridge.revealInExplorer(rec.info.dirPath);
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : String(err), true);
      }
    },

    // Params & Undo/Redo
    setParam(key, value) {
      const activeKey = get().activeKey;
      if (!activeKey) return;
      const prevParams = get().params;
      if (prevParams[key] === value) return;
      pushUndoSnapshot(key, prevParams);
      const nextParams = { ...prevParams, [key]: value };
      set({ params: nextParams });
      const activeSpec = findLoadedClip(get().scenes, activeKey)?.spec;
      if (activeSpec) {
        studioEngine.preloadPreviewMedia(activeSpec, nextParams);
      }
      studioEngine.invalidateAudioAndWaveform();
      studioEngine.markDirty();
      scheduleMemorySave(activeKey);
    },

    resetSingleParam(key) {
      const activeKey = get().activeKey;
      const rec = findLoadedClip(get().scenes, activeKey);
      if (!activeKey || !rec) return;
      const field = (rec.spec.schema || []).find(f => f.key === key);
      if (!field) return;
      get().setParam(key, field.default);
    },

    undoParam() {
      const s = get();
      if (s.workspaceMode === 'compose') {
        const cur = findComposition(s.compositions, s.activeCompositionKey);
        if (!cur || s.composeUndoStack.length === 0) return;
        const prev = s.composeUndoStack[s.composeUndoStack.length - 1];
        set({
          compositions: s.compositions.map(c => (c.scopeKey === cur.scopeKey ? prev : c)),
          composeUndoStack: s.composeUndoStack.slice(0, -1),
          composeRedoStack: [...s.composeRedoStack.slice(-29), structuredClone(cur)],
          duration: prev.duration,
          logicalW: prev.width,
          logicalH: prev.height
        });
        studioEngine.syncCanvasBackingSize();
        studioEngine.invalidateAudioAndWaveform(150);
        studioEngine.clampCurrentTimeToDuration(prev.duration);
        studioEngine.markDirty();
        scheduleComposeSave(cur.scopeKey);
        return;
      }
      if (!s.activeKey || s.undoStack.length === 0) return;
      const prev = s.undoStack[s.undoStack.length - 1];
      set({
        params: { ...prev },
        undoStack: s.undoStack.slice(0, -1),
        redoStack: [...s.redoStack.slice(-29), { ...s.params }]
      });
      studioEngine.invalidateAudioAndWaveform();
      studioEngine.markDirty();
      scheduleMemorySave(s.activeKey);
    },

    redoParam() {
      const s = get();
      if (s.workspaceMode === 'compose') {
        const cur = findComposition(s.compositions, s.activeCompositionKey);
        if (!cur || s.composeRedoStack.length === 0) return;
        const next = s.composeRedoStack[s.composeRedoStack.length - 1];
        set({
          compositions: s.compositions.map(c => (c.scopeKey === cur.scopeKey ? next : c)),
          composeRedoStack: s.composeRedoStack.slice(0, -1),
          composeUndoStack: [...s.composeUndoStack.slice(-29), structuredClone(cur)],
          duration: next.duration,
          logicalW: next.width,
          logicalH: next.height
        });
        studioEngine.syncCanvasBackingSize();
        studioEngine.invalidateAudioAndWaveform(150);
        studioEngine.clampCurrentTimeToDuration(next.duration);
        studioEngine.markDirty();
        scheduleComposeSave(cur.scopeKey);
        return;
      }
      if (!s.activeKey || s.redoStack.length === 0) return;
      const next = s.redoStack[s.redoStack.length - 1];
      set({
        params: { ...next },
        redoStack: s.redoStack.slice(0, -1),
        undoStack: [...s.undoStack.slice(-29), { ...s.params }]
      });
      studioEngine.invalidateAudioAndWaveform();
      studioEngine.markDirty();
      scheduleMemorySave(s.activeKey);
    },

    async resetActiveParams() {
      const activeKey = get().activeKey;
      const rec = findLoadedClip(get().scenes, activeKey);
      if (!activeKey || !rec) return;

      const spec = rec.spec;
      const defaults = getDefaultsForScene(spec);
      const duration = spec.meta.defaultDuration ?? 5.0;
      const loop = Boolean(spec.meta.defaultLoop);

      pushUndoSnapshot('__reset__', get().params);
      set(st => {
        const nextMem = { ...st.memoryByScene };
        delete nextMem[activeKey];
        return {
          params: defaults,
          duration,
          loop,
          backdrop: createDefaultBackdrop(),
          selectedPresetName: '',
          memoryByScene: nextMem
        };
      });

      void studioEngine.bridge.deleteSceneMemory(activeKey).catch(() => {});
      studioEngine.invalidateAudioAndWaveform(120);
      studioEngine.video.pauseAllPreview();
      studioEngine.replay(false);
    },

    // Stage & Viewport
    setLang(lang) {
      set({ lang });
      document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
      persistPrefs(true);
    },

    setBgMode(bgMode) {
      set({ bgMode });
      persistPrefs();
      scheduleTelemetry();
    },

    updateBackdrop(patch) {
      const next = normalizeBackdrop({ ...get().backdrop, ...patch });
      set({ backdrop: next });
      if (next.enabled && next.source) {
        if (next.kind === 'image') {
          void studioEngine.media.ensureImage(next.source).then(() => studioEngine.markDirty());
        } else {
          void studioEngine.video.ensureVideo(next.source).then(() => studioEngine.markDirty());
        }
      } else {
        studioEngine.video.pauseAllPreview();
      }
      studioEngine.markDirty();
      studioEngine.video.syncPreviewPlayback(studioEngine.getCurrentTime(), studioEngine.isPlaying(), next);
      if (get().activeKey) scheduleMemorySave(get().activeKey!);
    },

    bindBackdropRef(ref, kind) {
      get().updateBackdrop({ enabled: true, source: ref, kind });
    },

    async uploadBackdropAsset(file) {
      const t = I18N[get().lang];
      try {
        const inferred = inferAssetKindFromFile(file);
        const kind = inferred === 'image' ? 'image' : 'video';
        const { meta } = await probeMediaFile(file, kind);
        const projectId = resolveActiveProjectId(get());
        const record = await studioEngine.bridge.uploadAsset(file, kind, { ...meta, projectId });
        set(st => ({
          assets: [record, ...st.assets.filter(a => a.ref !== record.ref)]
        }));
        get().updateBackdrop({ enabled: true, source: record.ref, kind });
        get().showToast(t.backdropLoaded(record.name));
      } catch (err) {
        get().showToast(`${t.uploadErr}${err instanceof Error ? err.message : String(err)}`, true);
      }
    },

    clearBackdrop() {
      set({ backdrop: createDefaultBackdrop() });
      studioEngine.video.pauseAllPreview();
      studioEngine.markDirty();
      if (get().activeKey) scheduleMemorySave(get().activeKey!);
    },

    setResPresetId(resPresetId) {
      if (get().workspaceMode === 'compose') {
        const res = computeResolution(null, resPresetId, get().customW, get().customH);
        set({ resPresetId: res.effectivePresetId, logicalW: res.logicalW, logicalH: res.logicalH });
        get().updateCompositionMeta({ width: res.logicalW, height: res.logicalH });
        persistPrefs();
        return;
      }
      const activeSpec = findLoadedClip(get().scenes, get().activeKey)?.spec || null;
      const res = computeResolution(activeSpec, resPresetId, get().customW, get().customH);
      set({ resPresetId: res.effectivePresetId, logicalW: res.logicalW, logicalH: res.logicalH });
      studioEngine.syncCanvasBackingSize();
      studioEngine.markDirty();
      persistPrefs();
    },

    setCustomResolution(w, h) {
      const cw = clamp(Math.round((w || 1920) / 2) * 2, 240, 7680);
      const ch = clamp(Math.round((h || 1080) / 2) * 2, 240, 7680);
      if (get().workspaceMode === 'compose') {
        set({ customW: cw, customH: ch, resPresetId: 'custom', logicalW: cw, logicalH: ch });
        get().updateCompositionMeta({ width: cw, height: ch });
        persistPrefs();
        return;
      }
      const activeSpec = findLoadedClip(get().scenes, get().activeKey)?.spec || null;
      const res = computeResolution(activeSpec, 'custom', cw, ch);
      set({ customW: cw, customH: ch, resPresetId: res.effectivePresetId, logicalW: res.logicalW, logicalH: res.logicalH });
      studioEngine.syncCanvasBackingSize();
      studioEngine.markDirty();
      persistPrefs();
    },

    setPreviewQuality(previewQuality) {
      set({ previewQuality });
      studioEngine.syncCanvasBackingSize();
      studioEngine.markDirty();
      persistPrefs();
    },

    setStageZoom(zoom) {
      set({ stageZoom: zoom <= 0 ? 0 : clamp(Number(zoom.toFixed(2)), 0.25, 4) });
    },

    setStagePan(stagePanX, stagePanY) {
      set({ stagePanX, stagePanY });
    },

    resetStageView() {
      set({ stageZoom: 0, stagePanX: 0, stagePanY: 0 });
    },

    setStageGuides(stageGuides) {
      set({ stageGuides });
    },

    setDuration(dur) {
      if (get().workspaceMode === 'compose') {
        const clamped = clamp(Number.isFinite(dur) ? dur : 15, 0.5, 7200);
        get().updateCompositionMeta({ duration: clamped });
        return;
      }
      const activeSpec = findLoadedClip(get().scenes, get().activeKey)?.spec || null;
      const min = activeSpec?.meta.minDuration ?? 0.5;
      const max = activeSpec?.meta.maxDuration ?? 3600;
      const clamped = clamp(Number.isFinite(dur) ? dur : 5.0, min, max);
      set({
        duration: clamped,
        exportRangeStart: clamp(get().exportRangeStart, 0, Math.max(0, clamped - 0.1)),
        exportRangeEnd: clamp(get().exportRangeEnd, 0.1, clamped)
      });
      studioEngine.invalidateAudioAndWaveform(260);
      studioEngine.clampCurrentTimeToDuration(clamped);
      if (get().activeKey) scheduleMemorySave(get().activeKey!);
    },

    toggleLoop() {
      set(st => ({ loop: !st.loop }));
      if (get().activeKey) scheduleMemorySave(get().activeKey!);
    },

    setPlaybackRate(playbackRate) {
      const valid: PlaybackRate[] = [0.25, 0.5, 1, 1.5, 2];
      const next = valid.includes(playbackRate) ? playbackRate : 1;
      set({ playbackRate: next });
      studioEngine.onPlaybackRateChanged(next);
      scheduleTelemetry();
    },

    setObsMode(obsMode) {
      set({ obsMode });
      studioEngine.syncCanvasBackingSize();
      studioEngine.markDirty();
      if (obsMode) studioEngine.replay(true);
    },

    setSfxEnabled(sfxEnabled) {
      const nextVol = sfxEnabled && get().sfxVolume <= 0.001 ? 0.8 : get().sfxVolume;
      set({ sfxEnabled, sfxVolume: nextVol });
      if (!sfxEnabled) {
        studioEngine.audio.stop();
      } else {
        studioEngine.audio.setVolume(nextVol);
        if (studioEngine.isPlaying()) void studioEngine.playAudioFrom(studioEngine.getCurrentTime());
      }
      persistPrefs();
    },

    setSfxVolume(sfxVolume) {
      const vol = clamp(sfxVolume, 0, 1);
      const wasMuted = !get().sfxEnabled;
      const nextEnabled = vol > 0 ? true : get().sfxEnabled;
      set({ sfxVolume: vol, sfxEnabled: nextEnabled });
      if (vol <= 0) {
        studioEngine.audio.stop();
      } else if (wasMuted && studioEngine.isPlaying()) {
        void studioEngine.playAudioFrom(studioEngine.getCurrentTime());
      } else {
        studioEngine.audio.setVolume(vol);
      }
      persistPrefs();
    },

    // Export Settings & Job Lifecycle
    setExportContainer(exportContainer) {
      set({ exportContainer });
      persistPrefs();
    },
    setMp4Codec(mp4Codec) {
      set({ mp4Codec });
      persistPrefs();
    },
    setCodec(codec) {
      set({ codec });
      persistPrefs();
    },
    setExportFps(exportFps) {
      set({ exportFps });
      persistPrefs();
    },
    setExportQuality(exportQuality) {
      set({ exportQuality });
      persistPrefs();
    },
    setExportScale(exportScale) {
      set({ exportScale });
      persistPrefs();
    },
    setExportRangeEnabled(exportRangeEnabled) {
      const dur = get().duration;
      set({
        exportRangeEnabled,
        exportRangeStart: clamp(get().exportRangeStart, 0, Math.max(0, dur - 0.1)),
        exportRangeEnd: clamp(get().exportRangeEnd || dur, 0.1, dur)
      });
      scheduleTelemetry();
    },
    setExportRange(start, end) {
      const dur = get().duration;
      const s = clamp(Number.isFinite(start) ? start : 0, 0, Math.max(0, dur - 0.1));
      const e = clamp(Number.isFinite(end) ? end : dur, Math.min(dur, s + 0.1), dur);
      set({ exportRangeStart: Number(s.toFixed(2)), exportRangeEnd: Number(e.toFixed(2)) });
      scheduleTelemetry();
    },
    setExportModalOpen(exportModalOpen) {
      set({ exportModalOpen });
    },

    async startExport(format) {
      if (get().isExporting) return;
      const t = I18N[get().lang];
      set({
        isExporting: true,
        exportFormat: format,
        exportProgress: { phase: 'warmup', currentFrame: 0, totalFrames: 1, fps: 0, etaSec: 0 }
      });
      try {
        const result = await studioEngine.runExport(format, progress => {
          set({ exportProgress: progress });
        });
        if (result) {
          set({ lastExport: result });
          get().showToast(t.exportSaved(result.relativePath));
          void get().refreshExportHistory();
        } else {
          get().showToast(t.exportCanceled);
        }
      } catch (err) {
        console.error('[SnoAkari] Export failed:', err);
        get().showToast(`${t.errExportFail}${err instanceof Error ? err.message : String(err)}`, true);
      } finally {
        set({ isExporting: false, exportFormat: null, exportProgress: null });
      }
    },

    async exportStillPng() {
      await get().startExport('png-still');
    },

    async startBatchExport(items, format) {
      if (get().isExporting || items.length === 0) return;
      const t = I18N[get().lang];
      batchCancelRequested = false;

      const prevActiveKey = get().activeKey;
      const prevTime = studioEngine.getCurrentTime();
      const completed: ExportFinalizeResult[] = [];
      const failed: Array<{ label: string; error: string }> = [];

      set({
        isExporting: true,
        exportFormat: format,
        exportProgress: { phase: 'warmup', currentFrame: 0, totalFrames: 1, fps: 0, etaSec: 0 },
        batchExportProgress: {
          currentIndex: 1,
          totalJobs: items.length,
          currentLabel: items[0].label,
          completed: [],
          failed: []
        }
      });

      try {
        for (let i = 0; i < items.length; i++) {
          if (batchCancelRequested) break;
          const item = items[i];
          set(st => ({
            exportProgress: { phase: 'warmup', currentFrame: 0, totalFrames: 1, fps: 0, etaSec: 0 },
            batchExportProgress: st.batchExportProgress
              ? { ...st.batchExportProgress, currentIndex: i + 1, currentLabel: item.label }
              : null
          }));

          try {
            if (get().activeKey !== item.scopeKey) {
              await get().selectScene(item.scopeKey, false);
              studioEngine.pause();
            }

            const rec = findLoadedClip(get().scenes, item.scopeKey);
            if (!rec) throw new Error(`Clip not found: ${item.scopeKey}`);

            const s = get();
            let overrides: Parameters<typeof studioEngine.runExport>[2] = {
              fileNamePrefix: item.fileNameSuffix ? `${rec.spec.meta.id}_${item.fileNameSuffix}` : rec.spec.meta.id
            };

            if (item.presetName) {
              const preset = (s.presetsByScene[item.scopeKey] || []).find(p => p.name === item.presetName);
              if (preset) {
                const defaults = getDefaultsForScene(rec.spec);
                const mergedParams = { ...defaults, ...(preset.params || {}) };
                const res = computeResolution(
                  rec.spec,
                  preset.resPresetId || s.resPresetId,
                  preset.customW || s.customW,
                  preset.customH || s.customH
                );
                overrides = {
                  params: mergedParams,
                  duration: typeof preset.duration === 'number' ? preset.duration : s.duration,
                  bgMode: preset.bgMode || s.bgMode,
                  logicalWidth: res.logicalW,
                  logicalHeight: res.logicalH,
                  backdrop: preset.backdrop ? normalizeBackdrop(preset.backdrop) : s.backdrop,
                  rangeEnabled: false,
                  fileNamePrefix: `${rec.spec.meta.id}_${item.fileNameSuffix || preset.name}`
                };
              }
            }

            const res = await studioEngine.runExport(format, progress => {
              set({ exportProgress: progress });
            }, overrides);

            if (res) {
              completed.push(res);
              set(st => ({
                lastExport: res,
                batchExportProgress: st.batchExportProgress
                  ? { ...st.batchExportProgress, completed: [...completed] }
                  : null
              }));
            } else {
              batchCancelRequested = true;
              break;
            }
          } catch (err) {
            failed.push({ label: item.label, error: err instanceof Error ? err.message : String(err) });
            set(st => ({
              batchExportProgress: st.batchExportProgress
                ? { ...st.batchExportProgress, failed: [...failed] }
                : null
            }));
          }
        }
      } finally {
        if (prevActiveKey && get().activeKey !== prevActiveKey) {
          await get().selectScene(prevActiveKey, false);
          studioEngine.pause();
          studioEngine.seekTo(prevTime);
        }
        set({
          isExporting: false,
          exportFormat: null,
          exportProgress: null,
          batchExportProgress: null
        });
        void get().refreshExportHistory();
        if (batchCancelRequested) {
          get().showToast(t.batchCanceledToast(completed.length));
        } else {
          get().showToast(t.batchDoneToast(completed.length, failed.length), failed.length > 0 && completed.length === 0);
        }
        batchCancelRequested = false;
      }
    },

    cancelExport() {
      batchCancelRequested = true;
      studioEngine.cancelExport();
    },

    async revealLastExport() {
      const last = get().lastExport;
      if (last) await get().revealExportPath(last.outputPath);
    },

    async revealExportPath(outputPath) {
      try {
        await studioEngine.bridge.revealInExplorer(outputPath);
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : String(err), true);
      }
    },

    async deleteExportItem(name) {
      try {
        await studioEngine.bridge.deleteExport(name);
        const last = get().lastExport;
        if (last && last.relativePath.endsWith(`/${name}`)) set({ lastExport: null });
        await get().refreshExportHistory();
        get().showToast(I18N[get().lang].deleteExportOk(name));
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : String(err), true);
      }
    },

    async refreshExportHistory() {
      const exportHistory = await studioEngine.bridge.listExports().catch(() => get().exportHistory);
      set({ exportHistory });
    },

    // Dual-Layer Resources
    setResourceScopeTab(resourceScopeTab) {
      set({ resourceScopeTab });
    },

    async uploadAssetAndBind(fieldKey, file, kind, targetScope) {
      const t = I18N[get().lang];
      try {
        const { meta, fontBuf } = await probeMediaFile(file, kind);
        // Fonts default to common unless explicitly targeting project; other assets follow active project
        const projectId =
          targetScope === 'common'
            ? null
            : targetScope === 'project'
              ? resolveActiveProjectId(get())
              : kind === 'font'
                ? null
                : resolveActiveProjectId(get());

        const record = await studioEngine.bridge.uploadAsset(file, kind, { ...meta, projectId });
        set(st => ({
          assets: [record, ...st.assets.filter(a => a.ref !== record.ref)]
        }));

        if (kind === 'font' && fontBuf && record.fontFamily) {
          await studioEngine.registerUploadedFont(record, fontBuf);
          get().setParam(fieldKey, `"${record.fontFamily}", sans-serif`);
          get().showToast(t.fontLoaded(record.fontFamily));
        } else {
          get().setParam(fieldKey, record.ref);
          if (kind === 'image') void studioEngine.media.ensureImage(record.ref).then(() => studioEngine.markDirty());
          else if (kind === 'video') void studioEngine.video.ensureVideo(record.ref).then(() => studioEngine.markDirty());
          else if (kind === 'subtitle') void studioEngine.subtitles.ensureSubtitles(record.ref).then(() => studioEngine.markDirty());
          else if (kind === 'audio') {
            void studioEngine.audioAnalysis.ensureAnalyzed(record.ref, fieldKey);
            studioEngine.replay(true);
          }
        }
      } catch (err) {
        get().showToast(`${t.uploadErr}${err instanceof Error ? err.message : String(err)}`, true);
      }
    },

    async uploadStandaloneResource(file, scope) {
      const t = I18N[get().lang];
      const kind = inferAssetKindFromFile(file);
      if (!kind) {
        get().showToast(`${t.uploadErr}Unsupported file type (${file.name})`, true);
        return;
      }
      try {
        const { meta, fontBuf } = await probeMediaFile(file, kind);
        const projectId = scope === 'project' ? resolveActiveProjectId(get()) : null;
        const record = await studioEngine.bridge.uploadAsset(file, kind, { ...meta, projectId });
        set(st => ({
          assets: [record, ...st.assets.filter(a => a.ref !== record.ref)]
        }));
        if (kind === 'font' && fontBuf && record.fontFamily) {
          await studioEngine.registerUploadedFont(record, fontBuf);
          get().showToast(t.fontLoaded(record.fontFamily));
        } else {
          get().showToast(`${record.name}`);
        }
      } catch (err) {
        get().showToast(`${t.uploadErr}${err instanceof Error ? err.message : String(err)}`, true);
      }
    },

    async promoteResourceToCommon(projectId, id) {
      const t = I18N[get().lang];
      try {
        const res = await studioEngine.bridge.promoteAssetToCommon(projectId, id);
        // Update live params & backdrop in memory if currently referencing oldRef
        const curParams = { ...get().params };
        let touched = false;
        for (const [k, v] of Object.entries(curParams)) {
          if (v === res.oldRef) {
            curParams[k] = res.newRef;
            touched = true;
          }
        }
        if (touched) set({ params: curParams });
        if (get().backdrop.source === res.oldRef) {
          set(st => ({ backdrop: { ...st.backdrop, source: res.newRef } }));
        }
        await get().syncWorkspaceFromServer();
        get().showToast(t.promotedToast(res.asset.name, res.updatedClips));
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : String(err), true);
      }
    },

    async deleteResource(record) {
      try {
        if (audioAudition.isActiveRef(record.ref)) {
          audioAudition.stop();
        }
        await studioEngine.bridge.deleteAsset(record.id, record.scope === 'project' ? record.projectId : null);
        set(st => ({ assets: st.assets.filter(a => a.ref !== record.ref) }));
        get().showToast(I18N[get().lang].resourceDeleted(record.name));
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : String(err), true);
      }
    },

    // Presets
    openPresetModal(initialName = '') {
      set({ presetModalOpen: true, presetModalInitialName: initialName });
    },
    closePresetModal() {
      set({ presetModalOpen: false });
    },

    async saveNamedPreset(rawName) {
      const s = get();
      const name = rawName.trim().slice(0, 40);
      if (!s.activeKey || !name) return;

      const entry: PresetEntry = {
        name,
        params: { ...s.params },
        duration: s.duration,
        loop: s.loop,
        bgMode: s.bgMode,
        resPresetId: s.resPresetId,
        customW: s.customW,
        customH: s.customH,
        backdrop: s.backdrop.source ? { ...s.backdrop } : undefined
      };
      const thumb = studioEngine.captureThumbnailDataUrl(320);
      const saved = await studioEngine.bridge.savePreset(s.activeKey, entry, thumb);

      const prevList = s.presetsByScene[s.activeKey] || [];
      const idx = prevList.findIndex(p => p.name === saved.name);
      const nextList = idx >= 0 ? prevList.map((p, i) => (i === idx ? saved : p)) : [...prevList, saved];

      set({
        presetsByScene: { ...s.presetsByScene, [s.activeKey]: nextList },
        selectedPresetName: saved.name,
        presetModalOpen: false
      });
      get().showToast(I18N[s.lang].presetSaved(saved.name));
    },

    applyNamedPreset(name) {
      const s = get();
      if (!s.activeKey) return;
      if (!name) {
        set({ selectedPresetName: '' });
        return;
      }
      const rec = findLoadedClip(s.scenes, s.activeKey);
      const preset = (s.presetsByScene[s.activeKey] || []).find(p => p.name === name);
      if (!rec || !preset) return;

      pushUndoSnapshot('__preset__', s.params);
      const defaults = getDefaultsForScene(rec.spec);
      const params = { ...defaults, ...(preset.params || {}) };
      const min = rec.spec.meta.minDuration ?? 0.5;
      const max = rec.spec.meta.maxDuration ?? 3600;
      const duration = typeof preset.duration === 'number' ? clamp(preset.duration, min, max) : s.duration;
      const loop = typeof preset.loop === 'boolean' ? preset.loop : s.loop;
      const bgMode = preset.bgMode || s.bgMode;
      const customW = preset.customW || s.customW;
      const customH = preset.customH || s.customH;
      const res = computeResolution(rec.spec, preset.resPresetId || s.resPresetId, customW, customH);

      set({
        params,
        duration,
        loop,
        bgMode,
        backdrop: preset.backdrop ? normalizeBackdrop(preset.backdrop) : s.backdrop,
        customW,
        customH,
        resPresetId: res.effectivePresetId,
        logicalW: res.logicalW,
        logicalH: res.logicalH,
        selectedPresetName: preset.name
      });

      scheduleMemorySave(s.activeKey);
      persistPrefs();
      studioEngine.syncCanvasBackingSize();
      studioEngine.invalidateAudioAndWaveform(120);
      studioEngine.replay(true);
    },

    async deleteNamedPreset(name) {
      const s = get();
      if (!s.activeKey || !name) return;
      await studioEngine.bridge.deletePreset(s.activeKey, name);
      const nextList = (s.presetsByScene[s.activeKey] || []).filter(p => p.name !== name);
      set({
        presetsByScene: { ...s.presetsByScene, [s.activeKey]: nextList },
        selectedPresetName: ''
      });
      get().showToast(I18N[s.lang].presetDeleted(name));
    },

    async importPresetsFromFile(file) {
      const t = I18N[get().lang];
      try {
        const parsed = JSON.parse(await file.text()) as
          | { presets?: Record<string, PresetEntry[]> }
          | Record<string, PresetEntry[]>;
        const incoming =
          parsed && typeof parsed === 'object' && 'presets' in parsed && parsed.presets && typeof parsed.presets === 'object'
            ? parsed.presets
            : (parsed as Record<string, PresetEntry[]>);
        if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
          throw new Error('Invalid JSON');
        }
        const { importedCount } = await studioEngine.bridge.importPresets(incoming);
        const refreshed = await studioEngine.bridge.listAllPresets();
        set({ presetsByScene: refreshed });
        get().showToast(t.presetImportOk(importedCount));
      } catch {
        get().showToast(t.presetImportErr, true);
      }
    },

    exportPresetsJson() {
      const payload = {
        studio: 'SnoAkari Motion Studio',
        version: 3,
        exportedAt: new Date().toISOString(),
        presets: get().presetsByScene
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'snoakari_presets.json';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        a.remove();
        URL.revokeObjectURL(url);
      }, 1000);
    },

    // Modular Packs
    openPackModal(opts) {
      set({ packModal: { open: true, ...opts } });
    },
    closePackModal() {
      set(st => ({ packModal: { ...st.packModal, open: false } }));
    },
    async exportPack(opts) {
      const t = I18N[get().lang];
      try {
        const res = await studioEngine.bridge.exportPack(opts);
        set(st => ({ packModal: { ...st.packModal, open: false } }));
        await get().refreshExportHistory();
        get().showToast(t.packExportSuccess(res.fileName, res.clipCount, res.resourceCount));
        void studioEngine.bridge.revealInExplorer(res.outputPath).catch(() => {});
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : String(err), true);
      }
    },
    async importPackFile(file, targetProjectId) {
      const t = I18N[get().lang];
      try {
        const res = await studioEngine.bridge.importPack(file, { targetProjectId, conflictMode: 'rename' });
        await get().syncWorkspaceFromServer();
        if (res.projectId) {
          set({ activeProjectFilter: res.projectId });
        }
        get().showToast(t.packImportSuccess(res.importedClips.length, res.importedResources));
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : String(err), true);
      }
    },

    // Layout & Diagnostics
    setLeftTab(leftTab) {
      set({ leftTab });
    },
    setLeftWidth(w) {
      set({ leftWidth: clamp(Math.round(w), 210, 480) });
      persistPrefs();
    },
    setRightWidth(w) {
      set({ rightWidth: clamp(Math.round(w), 260, 520) });
      persistPrefs();
    },
    toggleLeftCollapsed() {
      set(st => ({ leftCollapsed: !st.leftCollapsed }));
      persistPrefs();
    },
    toggleRightCollapsed() {
      set(st => ({ rightCollapsed: !st.rightCollapsed }));
      persistPrefs();
    },
    resetPanelLayout() {
      set({ leftWidth: 272, rightWidth: 336, leftCollapsed: false, rightCollapsed: false });
      persistPrefs(true);
      get().showToast(I18N[get().lang].settingsLayoutResetToast);
    },
    setUiScale(scale) {
      const safe = clamp(Math.round(scale * 100) / 100, 0.85, 1.4);
      set({ uiScale: safe });
      persistPrefs();
    },
    setSettingsModalOpen(settingsModalOpen) {
      set({ settingsModalOpen });
    },
    async refreshCapabilities() {
      const t = I18N[get().lang];
      try {
        const caps = await studioEngine.bridge.reprobeFfmpeg();
        set({ capabilities: caps });
        get().showToast(caps.ffmpegAvailable ? t.ffmpegUnlockedToast : t.ffmpegNotFoundToast, !caps.ffmpegAvailable);
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : String(err), true);
      }
    },
    async configureFfmpegPath(ffmpegPath) {
      const t = I18N[get().lang];
      try {
        const caps = await studioEngine.bridge.configureFfmpegPath(ffmpegPath);
        set({ capabilities: caps });
        if (ffmpegPath.trim()) {
          get().showToast(t.ffmpegPathSavedToast);
        } else {
          get().showToast(t.ffmpegPathClearedToast);
        }
        return true;
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : String(err), true);
        return false;
      }
    },
    async startFfmpegInstall(opts) {
      try {
        const state = await studioEngine.bridge.startFfmpegInstall(opts);
        set({ ffmpegInstall: state });
        if (state.status === 'done') {
          const caps = state.capabilities || (await studioEngine.bridge.getCapabilities());
          set({ capabilities: caps });
          get().showToast(I18N[get().lang].ffmpegUnlockedToast);
        } else if (state.status === 'error') {
          if (state.error) get().showToast(state.error, true);
        } else if (state.status !== 'idle') {
          startFfmpegPolling();
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        set({ ffmpegInstall: { status: 'error', progress: 0, message: msg, error: msg } });
        get().showToast(msg, true);
      }
    },
    async cancelFfmpegInstall() {
      stopFfmpegPolling();
      await studioEngine.bridge.cancelFfmpegInstall();
      set({ ffmpegInstall: { status: 'idle', progress: 0, message: '' } });
      get().showToast(I18N[get().lang].ffmpegInstallCanceledToast);
    },
    setCommandPaletteOpen(commandPaletteOpen) {
      set({ commandPaletteOpen });
    },

    pushDiagnostic(err) {
      set(st => {
        const existingIdx = st.diagnostics.findIndex(d => d.phase === err.phase && d.message === err.message);
        if (existingIdx >= 0) {
          const updated = [...st.diagnostics];
          updated[existingIdx] = err;
          return { diagnostics: updated };
        }
        return { diagnostics: [err, ...st.diagnostics].slice(0, 20) };
      });
      scheduleTelemetry(true);
    },
    clearDiagnostics() {
      set({ diagnostics: [], diagnosticsOpen: false });
      scheduleTelemetry(true);
    },
    setDiagnosticsOpen(diagnosticsOpen) {
      set({ diagnosticsOpen });
    },

    buildAiDiagnosticContext() {
      const s = get();
      const rec = findLoadedClip(s.scenes, s.activeKey);
      const proj = rec?.info.projectId ? s.projects.find(p => p.id === rec.info.projectId) : null;
      const lines = [
        '### SnoAkari Motion Studio · Context Snapshot',
        `- **Project**: ${proj ? `${proj.name} (\`${proj.id}\`)` : 'Common Area'}`,
        `- **Clip**: ${rec ? `${tLabel(rec.spec.meta.name, s.lang)} (\`${rec.info.scopeKey}\`)` : 'None'}`,
        rec?.info.dirPath ? `- **Source Dir**: \`${rec.info.dirPath}\`` : '',
        `- **Playhead**: ${studioEngine.getCurrentTime().toFixed(2)}s / ${s.duration.toFixed(2)}s (${s.logicalW}×${s.logicalH})`,
        '',
        '**Current Params**:',
        '```json',
        JSON.stringify(s.params, null, 2),
        '```'
      ].filter(Boolean);

      if (s.diagnostics.length > 0) {
        lines.push('', '**Errors**:');
        for (const d of s.diagnostics) {
          lines.push(`- [${d.phase}] ${d.message}`);
          if (d.stack) {
            lines.push('```', d.stack.split('\n').slice(0, 8).join('\n'), '```');
          }
        }
      }
      return lines.join('\n');
    },

    reportTelemetryNow() {
      scheduleTelemetry(true);
    },

    async handleAgentCommand(cmd) {
      const claimed = await studioEngine.bridge.claimAgentCommand(cmd.reqId).catch(() => false);
      if (!claimed) return;

      try {
        if (cmd.action === 'snapshot') {
          const req = (cmd.payload || {}) as AgentSnapshotRequest;
          const s0 = get();
          const rawTarget =
            req.scopeKey ||
            (s0.workspaceMode === 'compose' && s0.activeCompositionKey ? `compose:${s0.activeCompositionKey}` : s0.activeKey);

          if (rawTarget && rawTarget.startsWith('compose:')) {
            const compKey = rawTarget.slice('compose:'.length);
            let comp = findComposition(get().compositions, compKey);
            if (!comp) {
              await get().syncWorkspaceFromServer();
              comp = findComposition(get().compositions, compKey);
            }
            if (!comp) {
              throw new Error(`Composition not found in Studio: ${compKey}`);
            }
            const compSpec = createCompositionScene(comp, {
              media: studioEngine.media,
              video: studioEngine.video,
              subtitles: studioEngine.subtitles,
              audioAnalysis: studioEngine.audioAnalysis,
              resolveClip: resolveClipByScopeKey
            });
            const s = get();
            const isActiveScene = s.workspaceMode === 'compose' && s.activeCompositionKey === comp.scopeKey;
            const output = await studioEngine.renderAgentSnapshot({
              scopeKey: `compose:${comp.scopeKey}`,
              spec: compSpec,
              isActiveScene,
              duration: comp.duration,
              params: {},
              logicalWidth: typeof req.width === 'number' && req.width >= 64 ? Math.round(req.width) : comp.width,
              logicalHeight: typeof req.height === 'number' && req.height >= 64 ? Math.round(req.height) : comp.height,
              bgMode: req.bgMode || s.bgMode,
              backdrop: null,
              req
            });
            await studioEngine.bridge.submitAgentCommandResult(cmd.reqId, {
              ok: true,
              data: output.data,
              imageBlob: output.pngBlob,
              imageFileName: output.imageFileName
            });
            return;
          }

          let targetKey = rawTarget;
          let rec = findLoadedClip(get().scenes, targetKey);
          if (!rec) {
            await get().syncWorkspaceFromServer();
            targetKey = req.scopeKey || get().activeKey;
            rec = findLoadedClip(get().scenes, targetKey);
          }
          if (!rec) {
            throw new Error(`Clip not found in Studio: ${targetKey || '(none active)'}`);
          }

          const s = get();
          const isActiveScene = rec.info.scopeKey === s.activeKey;
          const defaults = getDefaultsForScene(rec.spec);
          const preset = req.preset
            ? (s.presetsByScene[rec.info.scopeKey] || []).find(p => p.name === req.preset)
            : undefined;
          const savedMem = s.memoryByScene[rec.info.scopeKey];

          let params: SceneParams = preset
            ? { ...defaults, ...(preset.params || {}) }
            : isActiveScene
              ? { ...s.params }
              : savedMem?.params
                ? { ...defaults, ...savedMem.params }
                : defaults;
          if (req.params && typeof req.params === 'object') {
            params = { ...params, ...req.params };
          }

          const duration =
            typeof preset?.duration === 'number'
              ? preset.duration
              : isActiveScene
                ? s.duration
                : typeof savedMem?.duration === 'number'
                  ? savedMem.duration
                  : rec.spec.meta.defaultDuration ?? 5;

          const bgMode = req.bgMode || preset?.bgMode || s.bgMode;
          const backdrop = preset?.backdrop
            ? normalizeBackdrop(preset.backdrop)
            : isActiveScene
              ? s.backdrop
              : normalizeBackdrop(savedMem?.backdrop);

          const baseRes = computeResolution(
            rec.spec,
            preset?.resPresetId || (isActiveScene ? s.resPresetId : 'default'),
            preset?.customW || s.customW,
            preset?.customH || s.customH
          );
          const logicalWidth =
            typeof req.width === 'number' && req.width >= 64 ? Math.round(req.width) : baseRes.logicalW;
          const logicalHeight =
            typeof req.height === 'number' && req.height >= 64 ? Math.round(req.height) : baseRes.logicalH;

          const output = await studioEngine.renderAgentSnapshot({
            scopeKey: rec.info.scopeKey,
            spec: rec.spec,
            isActiveScene,
            duration,
            params,
            logicalWidth,
            logicalHeight,
            bgMode,
            backdrop,
            req
          });

          await studioEngine.bridge.submitAgentCommandResult(cmd.reqId, {
            ok: true,
            data: output.data,
            imageBlob: output.pngBlob,
            imageFileName: output.imageFileName
          });
          return;
        }

        if (cmd.action === 'export') {
          if (get().isExporting) {
            throw new Error('Studio is currently running another export job.');
          }
          const req = (cmd.payload || {}) as AgentExportRequest;
          const s0 = get();
          const rawTarget =
            req.scopeKey ||
            (s0.workspaceMode === 'compose' && s0.activeCompositionKey ? `compose:${s0.activeCompositionKey}` : s0.activeKey);

          if (rawTarget && rawTarget.startsWith('compose:')) {
            const compKey = rawTarget.slice('compose:'.length);
            let comp = findComposition(get().compositions, compKey);
            if (!comp) {
              await get().syncWorkspaceFromServer();
              comp = findComposition(get().compositions, compKey);
            }
            if (!comp) {
              throw new Error(`Composition not found in Studio: ${compKey}`);
            }
            const prevMode = get().workspaceMode;
            const prevCompKey = get().activeCompositionKey;
            const prevClipKey = get().activeKey;
            const prevTime = studioEngine.getCurrentTime();
            const format: ExportFormat = req.format || get().exportContainer;
            try {
              if (get().workspaceMode !== 'compose' || get().activeCompositionKey !== comp.scopeKey) {
                await get().selectComposition(comp.scopeKey, false);
                studioEngine.pause();
              }
              set({
                isExporting: true,
                exportFormat: format,
                exportProgress: { phase: 'warmup', currentFrame: 0, totalFrames: 1, fps: 0, etaSec: 0 }
              });
              const result = await studioEngine.runExport(
                format,
                progress => set({ exportProgress: progress }),
                {
                  fps: req.fps ?? comp.fps,
                  quality: req.quality,
                  scale: req.scale,
                  bgMode: req.bgMode,
                  atTime: req.atTime,
                  fileNamePrefix: `compose_${comp.id}`
                }
              );
              if (!result) throw new Error('Export was canceled');
              set({ lastExport: result });
              void get().refreshExportHistory();
              await studioEngine.bridge.submitAgentCommandResult(cmd.reqId, {
                ok: true,
                data: { scopeKey: `compose:${comp.scopeKey}`, format, ...result }
              });
            } finally {
              set({ isExporting: false, exportFormat: null, exportProgress: null });
              if (prevMode === 'clips' && prevClipKey) {
                await get().selectScene(prevClipKey, false);
                studioEngine.pause();
                studioEngine.seekTo(prevTime);
              } else if (prevCompKey && prevCompKey !== comp.scopeKey) {
                await get().selectComposition(prevCompKey, false);
                studioEngine.pause();
                studioEngine.seekTo(prevTime);
              }
            }
            return;
          }

          let targetKey = rawTarget;
          let rec = findLoadedClip(get().scenes, targetKey);
          if (!rec) {
            await get().syncWorkspaceFromServer();
            targetKey = req.scopeKey || get().activeKey;
            rec = findLoadedClip(get().scenes, targetKey);
          }
          if (!rec) {
            throw new Error(`Clip not found in Studio: ${targetKey || '(none active)'}`);
          }

          const prevKey = get().activeKey;
          const prevTime = studioEngine.getCurrentTime();
          const format: ExportFormat = req.format || get().exportContainer;

          try {
            if (get().activeKey !== rec.info.scopeKey) {
              await get().selectScene(rec.info.scopeKey, false);
              studioEngine.pause();
            }

            const s = get();
            const preset = req.preset
              ? (s.presetsByScene[rec.info.scopeKey] || []).find(p => p.name === req.preset)
              : undefined;
            const overrides: Parameters<typeof studioEngine.runExport>[2] = {
              fps: req.fps,
              quality: req.quality,
              scale: req.scale,
              bgMode: req.bgMode,
              atTime: req.atTime
            };
            if (preset) {
              const defaults = getDefaultsForScene(rec.spec);
              const res = computeResolution(
                rec.spec,
                preset.resPresetId || s.resPresetId,
                preset.customW || s.customW,
                preset.customH || s.customH
              );
              overrides.params = { ...defaults, ...(preset.params || {}) };
              overrides.duration = typeof preset.duration === 'number' ? preset.duration : s.duration;
              overrides.bgMode = req.bgMode || preset.bgMode || s.bgMode;
              overrides.logicalWidth = res.logicalW;
              overrides.logicalHeight = res.logicalH;
              overrides.backdrop = preset.backdrop ? normalizeBackdrop(preset.backdrop) : s.backdrop;
              overrides.fileNamePrefix = `${rec.spec.meta.id}_${preset.name}`;
            }

            set({
              isExporting: true,
              exportFormat: format,
              exportProgress: { phase: 'warmup', currentFrame: 0, totalFrames: 1, fps: 0, etaSec: 0 }
            });
            const result = await studioEngine.runExport(
              format,
              progress => set({ exportProgress: progress }),
              overrides
            );
            if (!result) throw new Error('Export was canceled');
            set({ lastExport: result });
            void get().refreshExportHistory();
            await studioEngine.bridge.submitAgentCommandResult(cmd.reqId, {
              ok: true,
              data: { scopeKey: rec.info.scopeKey, format, ...result }
            });
          } finally {
            set({ isExporting: false, exportFormat: null, exportProgress: null });
            if (prevKey && get().activeKey !== prevKey) {
              await get().selectScene(prevKey, false);
              studioEngine.pause();
              studioEngine.seekTo(prevTime);
            }
          }
          return;
        }

        throw new Error(`Unsupported agent command action: ${String(cmd.action)}`);
      } catch (err) {
        await studioEngine.bridge
          .submitAgentCommandResult(cmd.reqId, {
            ok: false,
            error: err instanceof Error ? err.message : String(err)
          })
          .catch(() => {});
      }
    }
  };
});
