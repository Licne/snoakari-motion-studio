import { create } from 'zustand';
import {
  clamp,
  type AssetKind,
  type AssetRecord,
  type BgMode,
  type ExportFileItem,
  type ExportFinalizeResult,
  type ExportFormat,
  type ExportFps,
  type ExportProgress,
  type ExportQualityPreset,
  type ExportScale,
  type ExportVideoContainer,
  type GlobalPrefs,
  type LangCode,
  type Mp4Codec,
  type PresetEntry,
  type PreviewQuality,
  type SceneMemory,
  type SceneParams,
  type SceneSpec,
  type ServerCapabilities,
  type StageBackdropConfig,
  type WebmCodec
} from '@snoakari/core';
import { I18N, RES_PRESETS, detectInitialLang, tLabel } from '../i18n/index.js';
import { studioEngine, type LoadedSceneRecord } from '../engine/controller.js';

export interface ToastState {
  id: number;
  message: string;
  isError: boolean;
}

interface StudioStore {
  booted: boolean;
  lang: LangCode;
  scenes: LoadedSceneRecord[];
  activeId: string | null;
  activeCategory: string;
  searchQuery: string;
  pinnedIds: string[];

  params: SceneParams;
  bgMode: BgMode;
  backdrop: StageBackdropConfig;
  resPresetId: string;
  customW: number;
  customH: number;
  logicalW: number;
  logicalH: number;
  previewQuality: PreviewQuality;

  duration: number;
  loop: boolean;
  playing: boolean;
  obsMode: boolean;

  sfxEnabled: boolean;
  sfxVolume: number;
  exportContainer: ExportVideoContainer;
  mp4Codec: Mp4Codec;
  codec: WebmCodec;
  exportFps: ExportFps;
  exportQuality: ExportQualityPreset;
  exportScale: ExportScale;
  exportRangeEnabled: boolean;
  exportRangeStart: number;
  exportRangeEnd: number;
  exportMoreOpen: boolean;

  capabilities: ServerCapabilities;
  exportHistory: ExportFileItem[];
  assets: AssetRecord[];
  memoryByScene: Record<string, SceneMemory>;
  presetsByScene: Record<string, PresetEntry[]>;
  selectedPresetName: string;

  isExporting: boolean;
  exportFormat: ExportFormat | null;
  exportProgress: ExportProgress | null;
  lastExport: ExportFinalizeResult | null;

  toast: ToastState | null;
  presetModalOpen: boolean;
  presetModalInitialName: string;

  boot: () => Promise<void>;
  refreshSceneList: () => Promise<void>;
  hotReloadScene: (sceneId: string, ts: number) => Promise<void>;

  setLang: (lang: LangCode) => void;
  setSearchQuery: (q: string) => void;
  setActiveCategory: (cat: string) => void;
  togglePin: (sceneId: string) => void;

  selectScene: (sceneId: string, playAudio?: boolean) => Promise<void>;
  setParam: (key: string, value: unknown) => void;
  resetActiveParams: () => Promise<void>;
  setBgMode: (mode: BgMode) => void;
  updateBackdrop: (patch: Partial<StageBackdropConfig>) => void;
  uploadBackdropAsset: (file: File) => Promise<void>;
  clearBackdrop: () => void;
  setResPresetId: (id: string) => void;
  setCustomResolution: (w: number, h: number) => void;
  setPreviewQuality: (q: PreviewQuality) => void;
  setDuration: (dur: number) => void;
  toggleLoop: () => void;
  setObsMode: (on: boolean) => void;
  setSfxEnabled: (on: boolean) => void;
  setSfxVolume: (vol: number) => void;
  setExportContainer: (container: ExportVideoContainer) => void;
  setMp4Codec: (codec: Mp4Codec) => void;
  setCodec: (codec: WebmCodec) => void;
  setExportFps: (fps: ExportFps) => void;
  setExportQuality: (q: ExportQualityPreset) => void;
  setExportScale: (scale: ExportScale) => void;
  setExportRangeEnabled: (on: boolean) => void;
  setExportRange: (start: number, end: number) => void;
  toggleExportMore: () => void;

  uploadAssetAndBind: (fieldKey: string, file: File, kind: AssetKind) => Promise<void>;
  openPresetModal: (initialName?: string) => void;
  closePresetModal: () => void;
  saveNamedPreset: (name: string) => Promise<void>;
  applyNamedPreset: (name: string) => void;
  deleteNamedPreset: (name: string) => Promise<void>;
  importPresetsFromFile: (file: File) => Promise<void>;
  exportPresetsJson: () => void;

  startExport: (format: ExportFormat) => Promise<void>;
  cancelExport: () => void;
  revealLastExport: () => Promise<void>;
  revealExportPath: (outputPath: string) => Promise<void>;
  deleteExportItem: (name: string) => Promise<void>;
  refreshExportHistory: () => Promise<void>;
  showToast: (message: string, isError?: boolean) => void;
}

let memorySaveTimer: ReturnType<typeof setTimeout> | null = null;
let toastCounter = 0;

export function createDefaultBackdrop(): StageBackdropConfig {
  return {
    enabled: false,
    source: '',
    kind: 'video',
    opacity: 0.85,
    fit: 'contain',
    offsetSec: 0,
    loop: true,
    muted: true,
    volume: 0.8,
    includeInExport: false
  };
}

function normalizeBackdrop(raw?: Partial<StageBackdropConfig> | null): StageBackdropConfig {
  const base = createDefaultBackdrop();
  if (!raw || typeof raw !== 'object') return base;
  return {
    enabled: Boolean(raw.enabled),
    source: typeof raw.source === 'string' ? raw.source : '',
    kind: raw.kind === 'image' ? 'image' : 'video',
    opacity: typeof raw.opacity === 'number' && Number.isFinite(raw.opacity) ? clamp(raw.opacity, 0, 1) : base.opacity,
    fit: raw.fit === 'cover' || raw.fit === 'fill' ? raw.fit : 'contain',
    offsetSec: typeof raw.offsetSec === 'number' && Number.isFinite(raw.offsetSec) ? raw.offsetSec : 0,
    loop: typeof raw.loop === 'boolean' ? raw.loop : true,
    muted: typeof raw.muted === 'boolean' ? raw.muted : true,
    volume: typeof raw.volume === 'number' && Number.isFinite(raw.volume) ? clamp(raw.volume, 0, 1) : base.volume,
    includeInExport: Boolean(raw.includeInExport)
  };
}

function getDefaultsForScene(spec: SceneSpec): SceneParams {
  const defaults: SceneParams = {};
  for (const field of spec.schema || []) {
    defaults[field.key] = field.default;
  }
  return defaults;
}

function computeResolution(
  spec: SceneSpec | null,
  resPresetId: string,
  customW: number,
  customH: number
): { logicalW: number; logicalH: number; effectivePresetId: string } {
  const defW = spec?.meta.width || 1920;
  const defH = spec?.meta.height || 1080;
  const locked = Boolean(spec?.meta.lockAspect);
  if (locked) {
    return { logicalW: defW, logicalH: defH, effectivePresetId: 'default' };
  }
  if (resPresetId === 'custom') {
    const w = clamp(Math.round((customW || defW) / 2) * 2, 240, 7680);
    const h = clamp(Math.round((customH || defH) / 2) * 2, 240, 7680);
    return { logicalW: w, logicalH: h, effectivePresetId: 'custom' };
  }
  if (resPresetId !== 'default') {
    const found = RES_PRESETS.find(p => p.id === resPresetId);
    if (found && found.w && found.h) {
      return { logicalW: found.w, logicalH: found.h, effectivePresetId: resPresetId };
    }
  }
  return { logicalW: defW, logicalH: defH, effectivePresetId: 'default' };
}

function readImageDimensions(file: File): Promise<{ width?: number; height?: number }> {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ width: img.naturalWidth || undefined, height: img.naturalHeight || undefined });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({});
    };
    img.src = url;
  });
}

function readAudioDuration(file: File): Promise<{ duration?: number }> {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const el = document.createElement('audio');
    el.preload = 'metadata';
    el.onloadedmetadata = () => {
      const d = Number.isFinite(el.duration) ? el.duration : undefined;
      URL.revokeObjectURL(url);
      resolve({ duration: d });
    };
    el.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({});
    };
    el.src = url;
  });
}

function readVideoMetadata(file: File): Promise<{ width?: number; height?: number; duration?: number }> {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const el = document.createElement('video');
    el.preload = 'metadata';
    el.muted = true;
    let settled = false;
    const finish = (res: { width?: number; height?: number; duration?: number }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      resolve(res);
    };
    const timer = setTimeout(() => finish({}), 4000);
    el.onloadedmetadata = () => {
      finish({
        width: el.videoWidth || undefined,
        height: el.videoHeight || undefined,
        duration: Number.isFinite(el.duration) ? el.duration : undefined
      });
    };
    el.onerror = () => finish({});
    el.src = url;
  });
}

export const useStudioStore = create<StudioStore>((set, get) => {
  const persistPrefs = () => {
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
      exportMoreOpen: s.exportMoreOpen,
      lastSceneId: s.activeId
    };
    void studioEngine.bridge.saveWorkspacePrefs(prefs).catch(() => {});
  };

  const scheduleMemorySave = (sceneId: string) => {
    if (memorySaveTimer) clearTimeout(memorySaveTimer);
    memorySaveTimer = setTimeout(() => {
      memorySaveTimer = null;
      const s = get();
      if (s.activeId !== sceneId) return;
      const mem: SceneMemory = {
        params: { ...s.params },
        duration: s.duration,
        loop: s.loop,
        backdrop: s.backdrop.source ? { ...s.backdrop } : undefined
      };
      set(st => ({ memoryByScene: { ...st.memoryByScene, [sceneId]: mem } }));
      void studioEngine.bridge.saveSceneMemory(sceneId, mem).catch(() => {});
    }, 220);
  };

  studioEngine.bindStateAccessor({
    getDuration: () => get().duration,
    getLoop: () => get().loop,
    getParams: () => get().params,
    getLogicalSize: () => ({ width: get().logicalW, height: get().logicalH }),
    getPreviewQuality: () => get().previewQuality,
    getBgMode: () => get().bgMode,
    getBackdrop: () => get().backdrop,
    getObsMode: () => get().obsMode,
    getAudioSettings: () => ({ enabled: get().sfxEnabled, volume: get().sfxVolume }),
    getExportSettings: () => {
      const s = get();
      return {
        mp4Codec: s.mp4Codec,
        webmCodec: s.codec,
        fps: s.exportFps,
        quality: s.exportQuality,
        scale: s.exportScale,
        rangeEnabled: s.exportRangeEnabled,
        rangeStart: s.exportRangeStart,
        rangeEnd: s.exportRangeEnd
      };
    }
  });

  studioEngine.subscribePlaying(playing => {
    set({ playing });
  });

  return {
    booted: false,
    lang: detectInitialLang(),
    scenes: [],
    activeId: null,
    activeCategory: '__all__',
    searchQuery: '',
    pinnedIds: [],

    params: {},
    bgMode: 'checker',
    backdrop: createDefaultBackdrop(),
    resPresetId: 'default',
    customW: 1920,
    customH: 1080,
    logicalW: 1920,
    logicalH: 1080,
    previewQuality: 'auto',

    duration: 5.0,
    loop: false,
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
    exportMoreOpen: false,

    capabilities: { ffmpegAvailable: false, proresSupported: false },
    exportHistory: [],
    assets: [],
    memoryByScene: {},
    presetsByScene: {},
    selectedPresetName: '',

    isExporting: false,
    exportFormat: null,
    exportProgress: null,
    lastExport: null,

    toast: null,
    presetModalOpen: false,
    presetModalInitialName: '',

    showToast(message, isError = false) {
      const id = ++toastCounter;
      set({ toast: { id, message, isError } });
      setTimeout(() => {
        if (get().toast?.id === id) set({ toast: null });
      }, 3200);
    },

    async boot() {
      if (get().booted) return;
      const [wsState, assets, presetsByScene, sceneEntries, capabilities, exportHistory] = await Promise.all([
        studioEngine.bridge.getWorkspaceState().catch(() => ({
          prefs: {} as GlobalPrefs,
          pinnedIds: [] as string[],
          memory: {} as Record<string, SceneMemory>
        })),
        studioEngine.bridge.listAssets().catch(() => [] as AssetRecord[]),
        studioEngine.bridge.listAllPresets().catch(() => ({}) as Record<string, PresetEntry[]>),
        studioEngine.bridge.listScenes().catch(() => []),
        studioEngine.bridge.getCapabilities().catch(() => ({ ffmpegAvailable: false, proresSupported: false })),
        studioEngine.bridge.listExports().catch(() => [] as ExportFileItem[])
      ]);

      await studioEngine.preloadPersistedFonts(assets);

      const loaded: LoadedSceneRecord[] = [];
      for (const info of sceneEntries) {
        try {
          const spec = await studioEngine.loadSceneEntry(info);
          if (spec) loaded.push({ info, spec });
        } catch (err) {
          console.error('[SnoAkari] Failed to load scene:', info.id, err);
        }
      }

      const prefs: GlobalPrefs = wsState.prefs || {};
      const urlParams = new URLSearchParams(window.location.search);
      const urlScene = urlParams.get('scene');
      const urlPreset = urlParams.get('preset');
      const urlObs = urlParams.get('obs') === '1';

      set({
        booted: true,
        lang: prefs.lang === 'en' || prefs.lang === 'zh' ? prefs.lang : detectInitialLang(),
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
            : prefs.exportContainer === 'webm' || prefs.exportContainer === 'mp4'
              ? prefs.exportContainer
              : (prefs.bgMode || 'checker') === 'checker'
                ? 'webm'
                : 'mp4',
        mp4Codec: prefs.mp4Codec === 'hevc' ? 'hevc' : 'avc',
        codec: prefs.codec === 'vp9' ? 'vp9' : 'vp8',
        exportFps: prefs.exportFps && [24, 25, 30, 60].includes(prefs.exportFps) ? prefs.exportFps : 60,
        exportQuality:
          prefs.exportQuality && ['medium', 'high', 'very-high'].includes(prefs.exportQuality)
            ? prefs.exportQuality
            : 'high',
        exportScale: prefs.exportScale && [0.5, 1, 2].includes(prefs.exportScale) ? prefs.exportScale : 1,
        exportMoreOpen: Boolean(prefs.exportMoreOpen),
        capabilities,
        exportHistory,
        pinnedIds: wsState.pinnedIds || [],
        memoryByScene: wsState.memory || {},
        assets,
        presetsByScene,
        scenes: loaded,
        obsMode: urlObs
      });

      if (loaded.length > 0) {
        const pickId =
          (urlScene && loaded.some(s => s.spec.meta.id === urlScene) ? urlScene : null) ||
          (prefs.lastSceneId && loaded.some(s => s.spec.meta.id === prefs.lastSceneId) ? prefs.lastSceneId : null) ||
          loaded[0].spec.meta.id;

        await get().selectScene(pickId, false);
        if (urlPreset) {
          get().applyNamedPreset(urlPreset);
        }
      }
    },

    async refreshSceneList() {
      const entries = await studioEngine.bridge.listScenes().catch(() => []);
      const curMap = new Map(get().scenes.map(s => [s.info.id, s]));
      const next: LoadedSceneRecord[] = [];
      for (const info of entries) {
        const existing = curMap.get(info.id);
        if (existing && existing.info.entry === info.entry && existing.info.kind === info.kind) {
          next.push(existing);
        } else {
          try {
            const spec = await studioEngine.loadSceneEntry(info);
            if (spec) next.push({ info, spec });
          } catch (err) {
            console.error('[SnoAkari] Failed loading newly discovered scene:', info.id, err);
          }
        }
      }
      set({ scenes: next });
      const activeId = get().activeId;
      if (!activeId && next.length > 0) {
        await get().selectScene(next[0].spec.meta.id, false);
      } else if (activeId && !next.some(s => s.spec.meta.id === activeId) && next.length > 0) {
        await get().selectScene(next[0].spec.meta.id, false);
      }
    },

    async hotReloadScene(sceneId, ts) {
      const entries = await studioEngine.bridge.listScenes().catch(() => []);
      const matchInfo = entries.find(e => e.id === sceneId);
      if (!matchInfo) {
        await get().refreshSceneList();
        return;
      }

      try {
        const updatedSpec = await studioEngine.loadSceneEntry(matchInfo, ts);
        if (!updatedSpec) return;

        const prevScenes = get().scenes;
        const idx = prevScenes.findIndex(s => s.info.id === sceneId || s.spec.meta.id === updatedSpec.meta.id);
        const nextScenes = [...prevScenes];
        if (idx >= 0) nextScenes[idx] = { info: matchInfo, spec: updatedSpec };
        else nextScenes.push({ info: matchInfo, spec: updatedSpec });

        const isActive = get().activeId === updatedSpec.meta.id || (idx >= 0 && prevScenes[idx].spec.meta.id === get().activeId);
        if (isActive) {
          const defaults = getDefaultsForScene(updatedSpec);
          const mergedParams = { ...defaults, ...get().params };
          const res = computeResolution(updatedSpec, get().resPresetId, get().customW, get().customH);
          set({
            scenes: nextScenes,
            activeId: updatedSpec.meta.id,
            params: mergedParams,
            logicalW: res.logicalW,
            logicalH: res.logicalH,
            resPresetId: res.effectivePresetId
          });
          // Preserve current playback timestamp & playing state in-place!
          await studioEngine.mountScene(updatedSpec, true);
          get().showToast(I18N[get().lang].hmrUpdated(tLabel(updatedSpec.meta.name, get().lang) || updatedSpec.meta.id));
        } else {
          set({ scenes: nextScenes });
        }
      } catch (err) {
        console.error('[SnoAkari] HMR reload error:', err);
        get().showToast(`HMR error (${sceneId}): ${err instanceof Error ? err.message : String(err)}`, true);
      }
    },

    setLang(lang) {
      set({ lang });
      document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
      persistPrefs();
    },

    setSearchQuery(searchQuery) {
      set({ searchQuery });
    },

    setActiveCategory(activeCategory) {
      set({ activeCategory });
    },

    togglePin(sceneId) {
      const cur = new Set(get().pinnedIds);
      if (cur.has(sceneId)) cur.delete(sceneId);
      else cur.add(sceneId);
      const next = Array.from(cur);
      const activeCategory = next.length === 0 && get().activeCategory === '__pinned__' ? '__all__' : get().activeCategory;
      set({ pinnedIds: next, activeCategory });
      void studioEngine.bridge.savePins(next).catch(() => {});
    },

    async selectScene(sceneId, playAudio = false) {
      const rec = get().scenes.find(s => s.spec.meta.id === sceneId);
      if (!rec) return;
      const spec = rec.spec;

      const defaults = getDefaultsForScene(spec);
      const savedMem = get().memoryByScene[spec.meta.id];
      const params = savedMem?.params ? { ...defaults, ...savedMem.params } : defaults;
      const minDur = spec.meta.minDuration ?? 0.5;
      const maxDur = spec.meta.maxDuration ?? 3600;
      const duration =
        typeof savedMem?.duration === 'number' && Number.isFinite(savedMem.duration)
          ? clamp(savedMem.duration, minDur, maxDur)
          : spec.meta.defaultDuration ?? 5.0;
      const loop = typeof savedMem?.loop === 'boolean' ? savedMem.loop : Boolean(spec.meta.defaultLoop);

      const res = computeResolution(spec, get().resPresetId, get().customW, get().customH);
      const backdrop = normalizeBackdrop(savedMem?.backdrop);

      set({
        activeId: spec.meta.id,
        params,
        duration,
        loop,
        backdrop,
        exportRangeEnabled: false,
        exportRangeStart: 0,
        exportRangeEnd: duration,
        logicalW: res.logicalW,
        logicalH: res.logicalH,
        resPresetId: res.effectivePresetId,
        selectedPresetName: ''
      });

      if (backdrop.enabled && backdrop.source) {
        if (backdrop.kind === 'image') void studioEngine.media.ensureImage(backdrop.source);
        else void studioEngine.video.ensureVideo(backdrop.source);
      }

      persistPrefs();
      await studioEngine.mountScene(spec, false);
      studioEngine.replay(playAudio);
    },

    setParam(key, value) {
      const activeId = get().activeId;
      if (!activeId) return;
      set(st => ({ params: { ...st.params, [key]: value } }));
      const activeSpec = get().scenes.find(s => s.spec.meta.id === activeId)?.spec;
      if (activeSpec) {
        studioEngine.preloadPreviewMedia(activeSpec, get().params);
      }
      studioEngine.audio.invalidateCache();
      studioEngine.markDirty();
      scheduleMemorySave(activeId);
    },

    async resetActiveParams() {
      const activeId = get().activeId;
      const rec = get().scenes.find(s => s.spec.meta.id === activeId);
      if (!activeId || !rec) return;

      const spec = rec.spec;
      const defaults = getDefaultsForScene(spec);
      const duration = spec.meta.defaultDuration ?? 5.0;
      const loop = Boolean(spec.meta.defaultLoop);

      set(st => {
        const nextMem = { ...st.memoryByScene };
        delete nextMem[activeId];
        return {
          params: defaults,
          duration,
          loop,
          backdrop: createDefaultBackdrop(),
          selectedPresetName: '',
          memoryByScene: nextMem
        };
      });

      void studioEngine.bridge.deleteSceneMemory(activeId).catch(() => {});
      studioEngine.audio.invalidateCache();
      studioEngine.video.pauseAllPreview();
      studioEngine.replay(false);
    },

    setBgMode(bgMode) {
      set({ bgMode });
      persistPrefs();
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
      if (get().activeId) scheduleMemorySave(get().activeId!);
    },

    async uploadBackdropAsset(file) {
      const t = I18N[get().lang];
      try {
        const isImage = file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg|avif|bmp)$/i.test(file.name);
        const kind: AssetKind = isImage ? 'image' : 'video';
        const meta = isImage ? await readImageDimensions(file) : await readVideoMetadata(file);
        const record = await studioEngine.bridge.uploadAsset(file, kind, meta);
        const existingIdx = get().assets.findIndex(a => a.id === record.id);
        const nextAssets =
          existingIdx >= 0
            ? get().assets.map((a, i) => (i === existingIdx ? record : a))
            : [record, ...get().assets];
        set({ assets: nextAssets });

        const ref = `asset://${record.id}`;
        get().updateBackdrop({
          enabled: true,
          source: ref,
          kind: isImage ? 'image' : 'video'
        });
        get().showToast(t.backdropLoaded(record.name));
      } catch (err) {
        get().showToast(`${t.uploadErr}${err instanceof Error ? err.message : String(err)}`, true);
      }
    },

    clearBackdrop() {
      const next = createDefaultBackdrop();
      set({ backdrop: next });
      studioEngine.video.pauseAllPreview();
      studioEngine.markDirty();
      if (get().activeId) scheduleMemorySave(get().activeId!);
    },

    setResPresetId(resPresetId) {
      const activeSpec = get().scenes.find(s => s.spec.meta.id === get().activeId)?.spec || null;
      const res = computeResolution(activeSpec, resPresetId, get().customW, get().customH);
      set({
        resPresetId: res.effectivePresetId,
        logicalW: res.logicalW,
        logicalH: res.logicalH
      });
      studioEngine.syncCanvasBackingSize();
      studioEngine.markDirty();
      persistPrefs();
    },

    setCustomResolution(w, h) {
      const cw = clamp(Math.round((w || 1920) / 2) * 2, 240, 7680);
      const ch = clamp(Math.round((h || 1080) / 2) * 2, 240, 7680);
      const activeSpec = get().scenes.find(s => s.spec.meta.id === get().activeId)?.spec || null;
      const res = computeResolution(activeSpec, 'custom', cw, ch);
      set({
        customW: cw,
        customH: ch,
        resPresetId: res.effectivePresetId,
        logicalW: res.logicalW,
        logicalH: res.logicalH
      });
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

    setDuration(dur) {
      const activeSpec = get().scenes.find(s => s.spec.meta.id === get().activeId)?.spec || null;
      const min = activeSpec?.meta.minDuration ?? 0.5;
      const max = activeSpec?.meta.maxDuration ?? 3600;
      const clamped = clamp(Number.isFinite(dur) ? dur : 5.0, min, max);
      set({
        duration: clamped,
        exportRangeStart: clamp(get().exportRangeStart, 0, Math.max(0, clamped - 0.1)),
        exportRangeEnd: clamp(get().exportRangeEnd, 0.1, clamped)
      });
      studioEngine.audio.invalidateCache();
      studioEngine.clampCurrentTimeToDuration(clamped);
      if (get().activeId) scheduleMemorySave(get().activeId!);
    },

    toggleLoop() {
      const next = !get().loop;
      set({ loop: next });
      if (get().activeId) scheduleMemorySave(get().activeId!);
    },

    setObsMode(obsMode) {
      set({ obsMode });
      studioEngine.syncCanvasBackingSize();
      studioEngine.markDirty();
      if (obsMode) studioEngine.replay(true);
    },

    setSfxEnabled(sfxEnabled) {
      set({ sfxEnabled });
      if (!sfxEnabled) {
        studioEngine.audio.stop();
      } else if (studioEngine.isPlaying()) {
        void studioEngine.playAudioFrom(studioEngine.getCurrentTime());
      }
      persistPrefs();
    },

    setSfxVolume(sfxVolume) {
      const vol = clamp(sfxVolume, 0, 1);
      set({ sfxVolume: vol });
      studioEngine.audio.setVolume(vol);
      persistPrefs();
    },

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
    },

    setExportRange(start, end) {
      const dur = get().duration;
      const s = clamp(Number.isFinite(start) ? start : 0, 0, Math.max(0, dur - 0.1));
      const e = clamp(Number.isFinite(end) ? end : dur, Math.min(dur, s + 0.1), dur);
      set({ exportRangeStart: Number(s.toFixed(2)), exportRangeEnd: Number(e.toFixed(2)) });
    },

    toggleExportMore() {
      set(st => ({ exportMoreOpen: !st.exportMoreOpen }));
      persistPrefs();
    },

    async uploadAssetAndBind(fieldKey, file, kind) {
      const t = I18N[get().lang];
      try {
        let meta: { width?: number; height?: number; duration?: number; fps?: number; hasAudio?: boolean; fontFamily?: string } = {};
        let fontBuf: ArrayBuffer | null = null;

        if (kind === 'image') {
          meta = await readImageDimensions(file);
        } else if (kind === 'audio') {
          meta = await readAudioDuration(file);
        } else if (kind === 'video') {
          meta = await readVideoMetadata(file);
        } else if (kind === 'font') {
          const family = `Custom_${file.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_')}`;
          fontBuf = await file.arrayBuffer();
          meta = { fontFamily: family };
        }

        const record = await studioEngine.bridge.uploadAsset(file, kind, meta);
        const existingIdx = get().assets.findIndex(a => a.id === record.id);
        const nextAssets =
          existingIdx >= 0
            ? get().assets.map((a, i) => (i === existingIdx ? record : a))
            : [record, ...get().assets];
        set({ assets: nextAssets });

        if (kind === 'font' && fontBuf && record.fontFamily) {
          await studioEngine.registerUploadedFont(record, fontBuf);
          get().setParam(fieldKey, `"${record.fontFamily}", sans-serif`);
          get().showToast(t.fontLoaded(record.fontFamily));
        } else {
          const ref = `asset://${record.id}`;
          get().setParam(fieldKey, ref);
          if (kind === 'image') {
            void studioEngine.media.ensureImage(ref).then(() => studioEngine.markDirty());
          } else if (kind === 'video') {
            void studioEngine.video.ensureVideo(ref).then(() => studioEngine.markDirty());
          } else if (kind === 'subtitle') {
            void studioEngine.subtitles.ensureSubtitles(ref).then(() => studioEngine.markDirty());
          } else if (kind === 'audio') {
            void studioEngine.audioAnalysis.ensureAnalyzed(ref, fieldKey);
            studioEngine.replay(true);
          }
        }
      } catch (err) {
        get().showToast(`${t.uploadErr}${err instanceof Error ? err.message : String(err)}`, true);
      }
    },

    openPresetModal(initialName = '') {
      set({ presetModalOpen: true, presetModalInitialName: initialName });
    },

    closePresetModal() {
      set({ presetModalOpen: false });
    },

    async saveNamedPreset(rawName) {
      const s = get();
      const name = rawName.trim().slice(0, 40);
      if (!s.activeId || !name) return;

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
      const saved = await studioEngine.bridge.savePreset(s.activeId, entry, thumb);

      const prevList = s.presetsByScene[s.activeId] || [];
      const idx = prevList.findIndex(p => p.name === saved.name);
      const nextList = idx >= 0 ? prevList.map((p, i) => (i === idx ? saved : p)) : [...prevList, saved];

      set({
        presetsByScene: { ...s.presetsByScene, [s.activeId]: nextList },
        selectedPresetName: saved.name,
        presetModalOpen: false
      });
      get().showToast(I18N[s.lang].presetSaved(saved.name));
    },

    applyNamedPreset(name) {
      const s = get();
      if (!s.activeId) return;
      if (!name) {
        set({ selectedPresetName: '' });
        return;
      }
      const rec = s.scenes.find(x => x.spec.meta.id === s.activeId);
      const preset = (s.presetsByScene[s.activeId] || []).find(p => p.name === name);
      if (!rec || !preset) return;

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

      scheduleMemorySave(s.activeId);
      persistPrefs();
      studioEngine.syncCanvasBackingSize();
      studioEngine.audio.invalidateCache();
      studioEngine.replay(true);
    },

    async deleteNamedPreset(name) {
      const s = get();
      if (!s.activeId || !name) return;
      await studioEngine.bridge.deletePreset(s.activeId, name);
      const nextList = (s.presetsByScene[s.activeId] || []).filter(p => p.name !== name);
      set({
        presetsByScene: { ...s.presetsByScene, [s.activeId]: nextList },
        selectedPresetName: ''
      });
      get().showToast(I18N[s.lang].presetDeleted(name));
    },

    async importPresetsFromFile(file) {
      const t = I18N[get().lang];
      try {
        const parsed = JSON.parse(await file.text()) as { presets?: Record<string, PresetEntry[]> } | Record<string, PresetEntry[]>;
        const incoming =
          parsed && typeof parsed === 'object' && 'presets' in parsed && parsed.presets && typeof parsed.presets === 'object'
            ? parsed.presets
            : (parsed as Record<string, PresetEntry[]>);
        if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
          throw new Error('Invalid JSON');
        }

        const { importedCount } = await studioEngine.bridge.importPresets(incoming);
        const refreshed = await studioEngine.bridge.listAllPresets();
        const installedIds = new Set(get().scenes.map(s => s.spec.meta.id));
        const missingIds = Object.keys(incoming).filter(id => Array.isArray(incoming[id]) && incoming[id].length > 0 && !installedIds.has(id));

        set({ presetsByScene: refreshed });
        if (missingIds.length > 0) {
          get().showToast(t.presetImportMissing(importedCount, missingIds.join(', ')));
        } else {
          get().showToast(t.presetImportOk(importedCount));
        }
      } catch {
        get().showToast(t.presetImportErr, true);
      }
    },

    exportPresetsJson() {
      const payload = {
        studio: 'SnoAkari Motion Studio',
        version: 2,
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

    cancelExport() {
      studioEngine.cancelExport();
    },

    async revealLastExport() {
      const last = get().lastExport;
      if (!last) return;
      await get().revealExportPath(last.outputPath);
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
        if (last && last.relativePath.endsWith(`/${name}`)) {
          set({ lastExport: null });
        }
        await get().refreshExportHistory();
        get().showToast(I18N[get().lang].deleteExportOk(name));
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : String(err), true);
      }
    },

    async refreshExportHistory() {
      const exportHistory = await studioEngine.bridge.listExports().catch(() => get().exportHistory);
      set({ exportHistory });
    }
  };
});
