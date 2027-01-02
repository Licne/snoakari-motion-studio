import type {
  AgentCommandEvent,
  AssetKind,
  AssetRecord,
  BatchExportItem,
  BgMode,
  CompositionItem,
  CompositionSpec,
  CompositionTrack,
  CompositionTrackKind,
  CreateCompositionInput,
  ExportFileItem,
  ExportFinalizeResult,
  ExportFormat,
  ExportFps,
  ExportProgress,
  ExportQualityPreset,
  ExportScale,
  ExportVideoContainer,
  FfmpegInstallMethod,
  FfmpegInstallState,
  LangCode,
  Mp4Codec,
  PackExportOptions,
  PlaybackRate,
  PresetEntry,
  PreviewQuality,
  ProjectRecord,
  SceneDiagnosticError,
  SceneMemory,
  SceneParams,
  ServerCapabilities,
  StageBackdropConfig,
  UpdateCompositionPatch,
  WebmCodec,
  WorkspaceMode
} from '@snoakari/core';
import type { LoadedSceneRecord } from '../engine/controller.js';

export interface ToastState {
  id: number;
  message: string;
  isError: boolean;
}

export type ProjectFilterValue = '__all__' | '__common__' | string;
export type LeftDockTab = 'clips' | 'resources';
export type ResourceScopeTab = 'project' | 'common';
export type StageGuideMode = 'none' | 'safe' | 'thirds';

export interface ProjectModalState {
  open: boolean;
  mode: 'create' | 'edit' | 'delete';
  projectId?: string;
}

export interface ClipCreateModalState {
  open: boolean;
  projectId: string | null;
}

export interface PackModalState {
  open: boolean;
  targetType: 'clip' | 'project';
  projectId: string | null;
  clipId?: string;
  title: string;
}

export interface BatchExportProgressState {
  currentIndex: number;
  totalJobs: number;
  currentLabel: string;
  completed: ExportFinalizeResult[];
  failed: Array<{ label: string; error: string }>;
}

export interface StudioStore {
  booted: boolean;
  lang: LangCode;
  workspaceMode: WorkspaceMode;

  // Projects & Clips
  projects: ProjectRecord[];
  activeProjectFilter: ProjectFilterValue;
  scenes: LoadedSceneRecord[];
  /** Globally unique `info.scopeKey` (`common/<id>` or `project/<proj>/<id>`) */
  activeKey: string | null;
  activeCategory: string;
  searchQuery: string;
  pinnedIds: string[];

  // Compose Station (Multi-Track Compositions)
  compositions: CompositionSpec[];
  activeCompositionKey: string | null;
  selectedTrackId: string | null;
  selectedItemId: string | null;
  composeUndoStack: CompositionSpec[];
  composeRedoStack: CompositionSpec[];

  // Params + Undo/Redo
  params: SceneParams;
  undoStack: SceneParams[];
  redoStack: SceneParams[];

  // Stage & Playback
  bgMode: BgMode;
  backdrop: StageBackdropConfig;
  resPresetId: string;
  customW: number;
  customH: number;
  logicalW: number;
  logicalH: number;
  previewQuality: PreviewQuality;
  stageZoom: number; // 0 = auto fit, > 0 = explicit scale (e.g. 1 = 100%)
  stagePanX: number;
  stagePanY: number;
  stageGuides: StageGuideMode;
  duration: number;
  loop: boolean;
  playbackRate: PlaybackRate;
  playing: boolean;
  obsMode: boolean;

  // Audio & Export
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
  capabilities: ServerCapabilities;
  ffmpegInstall: FfmpegInstallState;
  exportHistory: ExportFileItem[];
  isExporting: boolean;
  exportFormat: ExportFormat | null;
  exportProgress: ExportProgress | null;
  batchExportProgress: BatchExportProgressState | null;
  lastExport: ExportFinalizeResult | null;

  // Dual-Layer Resources, Memory & Presets
  assets: AssetRecord[];
  resourceScopeTab: ResourceScopeTab;
  memoryByScene: Record<string, SceneMemory>;
  presetsByScene: Record<string, PresetEntry[]>;
  selectedPresetName: string;

  // Diagnostics & Layout UI
  diagnostics: SceneDiagnosticError[];
  diagnosticsOpen: boolean;
  leftTab: LeftDockTab;
  leftWidth: number;
  rightWidth: number;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
  uiScale: number;
  settingsModalOpen: boolean;
  exportModalOpen: boolean;
  commandPaletteOpen: boolean;
  presetModalOpen: boolean;
  presetModalInitialName: string;
  projectModal: ProjectModalState;
  clipCreateModal: ClipCreateModalState;
  packModal: PackModalState;
  toast: ToastState | null;

  // Boot & Live Sync
  boot: () => Promise<void>;
  syncWorkspaceFromServer: () => Promise<void>;
  refreshSceneList: () => Promise<void>;
  hotReloadScene: (scopeKeyOrId: string, ts: number) => Promise<void>;
  setWorkspaceMode: (mode: WorkspaceMode) => Promise<void>;

  // Compose Station
  selectComposition: (scopeKey: string, playAudio?: boolean) => Promise<void>;
  createComposition: (input?: Partial<CreateCompositionInput>) => Promise<CompositionSpec | null>;
  duplicateComposition: (scopeKey: string) => Promise<void>;
  deleteComposition: (scopeKey: string) => Promise<void>;
  updateCompositionMeta: (patch: UpdateCompositionPatch) => void;
  selectCompositionItem: (trackId: string | null, itemId: string | null) => void;
  addCompositionTrack: (kind: CompositionTrackKind, name?: string) => void;
  updateCompositionTrack: (trackId: string, patch: Partial<Omit<CompositionTrack, 'id' | 'items'>>) => void;
  moveCompositionTrack: (trackId: string, direction: 'up' | 'down') => void;
  deleteCompositionTrack: (trackId: string) => void;
  addClipToComposition: (
    clipScopeKey: string,
    opts?: { trackId?: string; start?: number; presetName?: string }
  ) => void;
  addAssetToComposition: (asset: AssetRecord, opts?: { trackId?: string; start?: number }) => void;
  updateCompositionItem: (
    itemId: string,
    patch: Partial<CompositionItem>,
    opts?: { undoKey?: string; audioDirty?: boolean }
  ) => void;
  updateCompositionItemParam: (itemId: string, paramKey: string, value: unknown) => void;
  resetCompositionItemParam: (itemId: string, paramKey: string) => void;
  applyPresetToCompositionItem: (itemId: string, presetName: string) => void;
  moveCompositionItemToTrack: (itemId: string, targetTrackId: string, newStart?: number) => void;
  duplicateCompositionItem: (itemId: string) => void;
  splitCompositionItemAtPlayhead: (itemId: string) => void;
  deleteCompositionItem: (itemId: string) => void;
  fitCompositionDurationToTracks: () => void;
  openClipInWorkshop: (clipScopeKey: string) => Promise<void>;

  // Projects
  setActiveProjectFilter: (filter: ProjectFilterValue) => void;
  openProjectModal: (mode: 'create' | 'edit' | 'delete', projectId?: string) => void;
  closeProjectModal: () => void;
  createProject: (input: {
    name: string;
    description?: string;
    defaultWidth?: number;
    defaultHeight?: number;
  }) => Promise<void>;
  updateProject: (
    projectId: string,
    patch: Partial<Pick<ProjectRecord, 'name' | 'description' | 'defaultWidth' | 'defaultHeight' | 'clipOrder'>>
  ) => Promise<void>;
  deleteProject: (projectId: string, mode: 'move-to-common' | 'delete-all') => Promise<void>;

  // Clips
  setSearchQuery: (q: string) => void;
  setActiveCategory: (cat: string) => void;
  togglePin: (scopeKey: string) => void;
  selectScene: (scopeKeyOrId: string, playAudio?: boolean) => Promise<void>;
  openClipCreateModal: (projectId: string | null) => void;
  closeClipCreateModal: () => void;
  createClip: (input: {
    id: string;
    name?: string;
    projectId: string | null;
    template?: 'basic' | 'shader';
  }) => Promise<void>;
  moveClip: (scopeKey: string, targetProjectId: string | null) => Promise<void>;
  duplicateClip: (scopeKey: string) => Promise<void>;
  deleteClip: (scopeKey: string) => Promise<void>;
  revealClipFolder: (scopeKey: string) => Promise<void>;

  // Params & Undo/Redo
  setParam: (key: string, value: unknown) => void;
  resetSingleParam: (key: string) => void;
  undoParam: () => void;
  redoParam: () => void;
  resetActiveParams: () => Promise<void>;

  // Stage & Viewport
  setLang: (lang: LangCode) => void;
  setBgMode: (mode: BgMode) => void;
  updateBackdrop: (patch: Partial<StageBackdropConfig>) => void;
  uploadBackdropAsset: (file: File) => Promise<void>;
  bindBackdropRef: (ref: string, kind: 'image' | 'video') => void;
  clearBackdrop: () => void;
  setResPresetId: (id: string) => void;
  setCustomResolution: (w: number, h: number) => void;
  setPreviewQuality: (q: PreviewQuality) => void;
  setStageZoom: (zoom: number) => void;
  setStagePan: (x: number, y: number) => void;
  resetStageView: () => void;
  setStageGuides: (guides: StageGuideMode) => void;
  setDuration: (dur: number) => void;
  toggleLoop: () => void;
  setPlaybackRate: (rate: PlaybackRate) => void;
  setObsMode: (on: boolean) => void;
  setSfxEnabled: (on: boolean) => void;
  setSfxVolume: (vol: number) => void;

  // Export
  setExportContainer: (container: ExportVideoContainer) => void;
  setMp4Codec: (codec: Mp4Codec) => void;
  setCodec: (codec: WebmCodec) => void;
  setExportFps: (fps: ExportFps) => void;
  setExportQuality: (q: ExportQualityPreset) => void;
  setExportScale: (scale: ExportScale) => void;
  setExportRangeEnabled: (on: boolean) => void;
  setExportRange: (start: number, end: number) => void;
  setExportModalOpen: (open: boolean) => void;
  startExport: (format: ExportFormat) => Promise<void>;
  exportStillPng: () => Promise<void>;
  startBatchExport: (items: BatchExportItem[], format: ExportFormat) => Promise<void>;
  cancelExport: () => void;
  revealLastExport: () => Promise<void>;
  revealExportPath: (outputPath: string) => Promise<void>;
  deleteExportItem: (name: string) => Promise<void>;
  refreshExportHistory: () => Promise<void>;

  // Resources
  setResourceScopeTab: (tab: ResourceScopeTab) => void;
  uploadAssetAndBind: (fieldKey: string, file: File, kind: AssetKind, targetScope?: 'project' | 'common') => Promise<void>;
  uploadStandaloneResource: (file: File, scope: 'project' | 'common') => Promise<void>;
  promoteResourceToCommon: (projectId: string, id: string) => Promise<void>;
  deleteResource: (record: AssetRecord) => Promise<void>;

  // Presets
  openPresetModal: (initialName?: string) => void;
  closePresetModal: () => void;
  saveNamedPreset: (name: string) => Promise<void>;
  applyNamedPreset: (name: string) => void;
  deleteNamedPreset: (name: string) => Promise<void>;
  importPresetsFromFile: (file: File) => Promise<void>;
  exportPresetsJson: () => void;

  // Modular Packs
  openPackModal: (opts: Omit<PackModalState, 'open'>) => void;
  closePackModal: () => void;
  exportPack: (opts: PackExportOptions) => Promise<void>;
  importPackFile: (file: File, targetProjectId?: string | null) => Promise<void>;

  // Layout, Diagnostics & Toasts
  setLeftTab: (tab: LeftDockTab) => void;
  setLeftWidth: (w: number) => void;
  setRightWidth: (w: number) => void;
  toggleLeftCollapsed: () => void;
  toggleRightCollapsed: () => void;
  resetPanelLayout: () => void;
  setUiScale: (scale: number) => void;
  setSettingsModalOpen: (open: boolean) => void;
  refreshCapabilities: () => Promise<void>;
  configureFfmpegPath: (ffmpegPath: string) => Promise<boolean>;
  startFfmpegInstall: (opts?: { method?: FfmpegInstallMethod; mirrorUrl?: string }) => Promise<void>;
  cancelFfmpegInstall: () => Promise<void>;
  setCommandPaletteOpen: (open: boolean) => void;
  pushDiagnostic: (err: SceneDiagnosticError) => void;
  clearDiagnostics: () => void;
  setDiagnosticsOpen: (open: boolean) => void;
  buildAiDiagnosticContext: () => string;
  reportTelemetryNow: () => void;
  handleAgentCommand: (cmd: AgentCommandEvent) => Promise<void>;
  showToast: (message: string, isError?: boolean) => void;
}
