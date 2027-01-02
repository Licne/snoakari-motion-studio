export type LangCode = 'en' | 'zh';

export type LocalizedText = string | { en: string; zh?: string };

export type BgMode = 'checker' | 'dark' | 'light' | 'green' | 'blue';

export type PreviewQuality = 'auto' | 'half' | 'full';

export type WebmCodec = 'vp8' | 'vp9';

export type Mp4Codec = 'avc' | 'hevc';

export type ExportVideoContainer = 'mp4' | 'webm' | 'prores-mov' | 'gif';

export type ExportFps = 15 | 24 | 25 | 30 | 60;

export type PlaybackRate = 0.25 | 0.5 | 1 | 1.5 | 2;

export type ExportQualityPreset = 'medium' | 'high' | 'very-high';

export type ExportScale = 0.5 | 1 | 2;

export type AssetKind = 'image' | 'audio' | 'font' | 'video' | 'subtitle';

export type StageBackdropFit = 'contain' | 'cover' | 'fill';

export interface StageBackdropConfig {
  enabled: boolean;
  source: string;
  kind: 'video' | 'image';
  opacity: number;
  fit: StageBackdropFit;
  offsetSec: number;
  loop: boolean;
  muted: boolean;
  volume: number;
  includeInExport: boolean;
}

export interface VideoFrameOptions {
  loop?: boolean;
  playbackRate?: number;
  offsetSec?: number;
  clampToEnd?: boolean;
  /** Optional key separating multiple simultaneous preview instances of the same video asset */
  instanceKey?: string;
  /** Preview-mode audio control for composition video items */
  previewMuted?: boolean;
  previewVolume?: number;
}

export interface VideoAssetMeta {
  width: number;
  height: number;
  duration: number;
  hasAudio: boolean;
  ready: boolean;
}

export interface VideoAudioClip {
  source: string;
  startSec?: number;
  offsetSec?: number;
  durationSec?: number;
  loop?: boolean;
  volume?: number;
}

export interface SubtitleCue {
  index: number;
  start: number;
  end: number;
  duration: number;
  text: string;
  lines: string[];
}

export interface ActiveSubtitleCue {
  cue: SubtitleCue;
  localTime: number;
  progress: number;
}

export interface SubtitleLib {
  parseSrt(raw: string): SubtitleCue[];
  getCues(srcOrRaw: string): SubtitleCue[];
  ensureSubtitles(srcOrRaw: string): Promise<SubtitleCue[]>;
  getActiveCue(srcOrRaw: string | SubtitleCue[], t: number): ActiveSubtitleCue | null;
}

export interface AudioFrameSample {
  rms: number;
  peak: number;
  bass: number;
  mid: number;
  treble: number;
  flux: number;
  bands: number[];
}

export interface AudioAnalysisLib {
  sample(t: number, sourceKey?: string): AudioFrameSample;
  getEnvelope(t: number, sourceKey?: string): number;
  getBand(t: number, bandIndex: number, sourceKey?: string): number;
  ensureAnalyzed(srcOrKey: string, aliasKey?: string): Promise<boolean>;
  hasData(sourceKey?: string): boolean;
}

export interface TimelineMarker {
  time: number;
  label: LocalizedText;
}

export type SchemaFieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'range'
  | 'select'
  | 'color'
  | 'checkbox'
  | 'image'
  | 'audio'
  | 'font'
  | 'video'
  | 'subtitle';

export interface SelectOption {
  value: string;
  label: LocalizedText;
}

export interface SchemaField {
  key: string;
  label?: LocalizedText;
  description?: LocalizedText;
  group?: LocalizedText;
  type?: SchemaFieldType;
  default?: unknown;
  placeholder?: LocalizedText;
  maxLength?: number;
  presets?: string[];
  rows?: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: Array<string | SelectOption>;
}

export interface SceneMeta {
  id: string;
  name: LocalizedText;
  project?: string;
  category?: LocalizedText;
  description?: LocalizedText;
  width?: number;
  height?: number;
  lockAspect?: boolean;
  defaultDuration?: number;
  minDuration?: number;
  maxDuration?: number;
  defaultLoop?: boolean;
  audioAssets?: string[];
  videoAssets?: string[];
  subtitleAssets?: string[];
  audioAnalysisSources?: string[];
  /** Optional display-only timeline jump markers for reviewing longer clips. Does not affect rendering. */
  markers?: TimelineMarker[];
}

export type SceneParams = Record<string, unknown>;

export interface SceneInitContext {
  width: number;
  height: number;
}

export interface WebGLLayerOptions {
  width?: number;
  height?: number;
  alpha?: boolean;
  premultipliedAlpha?: boolean;
  antialias?: boolean;
  depth?: boolean;
  preferWebGL1?: boolean;
}

export interface WebGLLayer {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext | WebGLRenderingContext | null;
  isWebGL2: boolean;
  ok: boolean;
  resize(w: number, h: number): void;
  drawTo(ctx: CanvasRenderingContext2D, dx?: number, dy?: number, dw?: number | null, dh?: number | null): void;
  dispose(): void;
}

export interface ShaderLayerOptions extends WebGLLayerOptions {
  cache?: boolean;
  key?: string;
}

export interface ShaderRenderFrame {
  width?: number;
  height?: number;
  t?: number;
  duration?: number;
  dx?: number;
  dy?: number;
  dw?: number;
  dh?: number;
  clearColor?: [number, number, number, number];
  uniforms?: Record<string, unknown>;
}

export interface ShaderLayer {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext | WebGLRenderingContext | null;
  ok: boolean;
  renderTo(ctx: CanvasRenderingContext2D | null, frame?: ShaderRenderFrame): boolean;
  resize(w: number, h: number): void;
  drawTo(ctx: CanvasRenderingContext2D, dx?: number, dy?: number, dw?: number | null, dh?: number | null): void;
  dispose(): void;
}

export interface EaseFunctions {
  linear(t: number): number;
  outCubic(t: number): number;
  inCubic(t: number): number;
  inOutCubic(t: number): number;
  outQuart(t: number): number;
  outExpo(t: number): number;
  outBack(t: number): number;
  inOutSine(t: number): number;
}

export interface StudioLib {
  width: number;
  height: number;
  aspect: number;
  isPortrait: boolean;
  scaleRef: number;
  clamp(v: number, min: number, max: number): number;
  lerp(a: number, b: number, t: number): number;
  invLerp(a: number, b: number, v: number): number;
  remap(v: number, inMin: number, inMax: number, outMin: number, outMax: number): number;
  ease: EaseFunctions;
  prng(seed: number): () => number;
  fitFontSize(
    ctx: CanvasRenderingContext2D,
    text: string,
    maxWidth: number,
    maxSize: number,
    minSize: number,
    fontSpecFn: (size: number) => string
  ): number;
  wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[];
  getImage(srcOrKey: string): HTMLImageElement | null;
  ensureImage(srcOrKey: string): Promise<HTMLImageElement | null>;
  getVideoFrame(srcOrKey: string, t?: number, opts?: VideoFrameOptions): CanvasImageSource | null;
  prepareVideoFrame(srcOrKey: string, t: number, opts?: VideoFrameOptions): Promise<CanvasImageSource | null>;
  ensureVideo(srcOrKey: string): Promise<VideoAssetMeta | null>;
  getVideoMeta(srcOrKey: string): VideoAssetMeta | null;
  audio: AudioAnalysisLib;
  subtitles: SubtitleLib;
  hexToRgb01(hex: string): [number, number, number];
  createWebGLLayer(opts?: WebGLLayerOptions): WebGLLayer;
  createShaderLayer(fragmentSrc: string, opts?: ShaderLayerOptions): ShaderLayer;
}

export interface ToneOptions {
  freq?: number;
  endFreq?: number;
  start?: number;
  dur?: number;
  type?: OscillatorType;
  gain?: number;
  attack?: number;
  lpFreq?: number | null;
}

export interface WhooshOptions {
  start?: number;
  dur?: number;
  fromFreq?: number;
  toFreq?: number;
  gain?: number;
  q?: number;
  color?: 'white' | 'pink';
}

export interface TickOptions {
  start?: number;
  freq?: number;
  gain?: number;
  dur?: number;
}

export interface ChordOptions {
  gain?: number;
  stagger?: number;
  type?: OscillatorType;
  lpFreq?: number;
}

export interface PlayAudioDataOptions {
  start?: number;
  offset?: number;
  dur?: number | null;
  gain?: number;
}

export interface SfxLib {
  createNoise(ctx: BaseAudioContext, dur?: number, color?: 'white' | 'pink'): AudioBuffer;
  tone(ctx: BaseAudioContext, dest: AudioNode, opts?: ToneOptions): OscillatorNode;
  whoosh(ctx: BaseAudioContext, dest: AudioNode, opts?: WhooshOptions): AudioBufferSourceNode;
  tick(ctx: BaseAudioContext, dest: AudioNode, opts?: TickOptions): OscillatorNode;
  chord(ctx: BaseAudioContext, dest: AudioNode, freqs: number[], start: number, dur: number, opts?: ChordOptions): OscillatorNode[];
  playAudioData(ctx: BaseAudioContext, dest: AudioNode, srcOrKey: string, opts?: PlayAudioDataOptions): AudioBufferSourceNode | null;
}

export interface SceneAudioTrack {
  id: string;
  /** Asset ref (`asset://...`), URL, or `param:<schemaKey>` */
  source: string;
  start?: number;
  offset?: number;
  duration?: number;
  gain?: number;
  loop?: boolean;
  fadeIn?: number;
  fadeOut?: number;
  analyze?: boolean;
  analysisKey?: string;
}

export interface SceneSpec<TParams extends SceneParams = SceneParams> {
  meta: SceneMeta;
  schema?: SchemaField[];
  /**
   * Optional declarative audio tracks (BGM / voiceover / stems).
   * Automatically enables 30s chunked streaming offline export, arbitrary-offset seeking, and `lib.audio` analysis
   * without imposing any visual structure on `render()`.
   */
  audioTracks?: SceneAudioTrack[];
  init?(env: SceneInitContext): void | Promise<void>;
  prepareFrame?(t: number, duration: number, params: TParams, lib: StudioLib): void | Promise<void>;
  render(ctx: CanvasRenderingContext2D, t: number, duration: number, params: TParams, lib: StudioLib): void;
  scheduleAudio?(
    audioCtx: BaseAudioContext,
    dest: AudioNode,
    startTime: number,
    duration: number,
    params: TParams,
    sfx: SfxLib
  ): void;
  /**
   * Optional windowed audio scheduler for long-form clips (10~60 min).
   * Schedules only audio intersecting `[windowStart, windowEnd]`, placing `windowStart` at `audioCtxTimeOffset`.
   */
  scheduleAudioWindow?(
    audioCtx: BaseAudioContext,
    dest: AudioNode,
    windowStart: number,
    windowEnd: number,
    totalDuration: number,
    params: TParams,
    sfx: SfxLib,
    audioCtxTimeOffset?: number
  ): void;
  /** Optional async audio preparation hook (e.g. pre-rendering offset clip SFX buffers for chunked export). */
  prepareAudio?(): Promise<void>;
  /** Optional dynamic media reference collector for export warmup & offline decoders. */
  collectMediaRefs?(params: TParams): {
    images?: string[];
    audio?: string[];
    videos?: string[];
    subtitles?: string[];
  };
  /** Optional timed video audio clips for offline export mixing and live preview. */
  collectVideoAudioClips?(params: TParams): VideoAudioClip[];
  dispose?(): void;
}

export type ResourceScopeKind = 'common' | 'project';

export interface ProjectRecord {
  id: string;
  name: string;
  description?: string;
  defaultWidth?: number;
  defaultHeight?: number;
  defaultFps?: ExportFps;
  clipOrder?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SceneEntryInfo {
  id: string;
  /** Globally unique clip key: `common/<id>` or `project/<projectId>/<id>` */
  scopeKey: string;
  /** `null` means Common area; string means Project ID */
  projectId: string | null;
  kind: 'module' | 'legacy';
  entry: string;
  legacyAssets: string[];
  dirPath?: string;
}

export type ClipEntryInfo = SceneEntryInfo;

export interface AssetRecord {
  id: string;
  scope: ResourceScopeKind;
  projectId?: string;
  ref: string;
  kind: AssetKind;
  name: string;
  mime: string;
  size: number;
  hash: string;
  ext: string;
  url: string;
  thumbUrl?: string;
  width?: number;
  height?: number;
  duration?: number;
  fps?: number;
  hasAudio?: boolean;
  fontFamily?: string;
  createdAt: string;
}

export interface SceneDiagnosticError {
  phase: 'init' | 'prepareFrame' | 'render' | 'dispose' | 'hmr';
  message: string;
  stack?: string;
  t?: number;
  timestamp: number;
}

export interface PackExportOptions {
  targetType: 'clip' | 'project';
  projectId?: string | null;
  clipId?: string;
  includePresets: boolean;
  includeResources: boolean;
}

export interface PackExportResult {
  fileName: string;
  relativePath: string;
  outputPath: string;
  bytes: number;
  clipCount: number;
  presetCount: number;
  resourceCount: number;
  compositionCount?: number;
}

export interface PackImportResult {
  targetType: 'clip' | 'project';
  projectId: string | null;
  projectName?: string;
  importedClips: string[];
  importedResources: number;
  importedPresets: number;
  importedCompositions?: string[];
}

export type WorkspaceMode = 'clips' | 'compose';
export type CompositionTrackKind = 'visual' | 'audio';
export type CompositionItemKind = 'clip' | 'video' | 'image' | 'audio';
export type CompositionTimingMode = 'stretch' | 'loop' | 'hold';
export type CompositionBlendMode = 'source-over' | 'screen' | 'lighter' | 'multiply' | 'overlay';

export interface CompositionItem {
  id: string;
  name: string;
  kind: CompositionItemKind;
  enabled?: boolean;
  start: number;
  duration: number;
  // Visual compositing (clip / video / image)
  opacity?: number;
  x?: number;
  y?: number;
  scale?: number;
  blendMode?: CompositionBlendMode;
  fit?: StageBackdropFit;
  // Audio controls (clip / video / audio)
  muted?: boolean;
  volume?: number;
  fadeIn?: number;
  fadeOut?: number;
  // Clip item specifics
  clipScopeKey?: string;
  presetName?: string;
  params?: SceneParams;
  timingMode?: CompositionTimingMode;
  loopDuration?: number;
  // Media item specifics (video / image / audio)
  assetRef?: string;
  mediaOffset?: number;
  loop?: boolean;
}

export interface CompositionTrack {
  id: string;
  name: string;
  kind: CompositionTrackKind;
  enabled: boolean;
  muted?: boolean;
  solo?: boolean;
  locked?: boolean;
  volume?: number;
  opacity?: number;
  items: CompositionItem[];
}

export interface CompositionSpec {
  id: string;
  /** Globally unique key: `common/<id>` or `project/<projectId>/<id>` */
  scopeKey: string;
  /** `null` means Common area; string means Project ID */
  projectId: string | null;
  name: string;
  description?: string;
  width: number;
  height: number;
  fps: ExportFps;
  duration: number;
  /**
   * Tracks ordered bottom-to-top for rendering:
   * visual index 0 is bottommost (background), highest visual index is topmost (foreground/stinger).
   */
  tracks: CompositionTrack[];
  markers?: TimelineMarker[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateCompositionInput {
  id?: string;
  name: string;
  projectId?: string | null;
  description?: string;
  width?: number;
  height?: number;
  fps?: ExportFps;
  duration?: number;
  tracks?: CompositionTrack[];
}

export type UpdateCompositionPatch = Partial<
  Pick<CompositionSpec, 'name' | 'description' | 'width' | 'height' | 'fps' | 'duration' | 'tracks' | 'markers'>
>;

export interface SceneMemory {
  params: SceneParams;
  duration: number;
  loop: boolean;
  backdrop?: StageBackdropConfig;
}

export interface GlobalPrefs {
  lang?: LangCode;
  bgMode?: BgMode;
  resPresetId?: string;
  customW?: number;
  customH?: number;
  previewQuality?: PreviewQuality;
  sfxEnabled?: boolean;
  sfxVolume?: number;
  exportContainer?: ExportVideoContainer;
  mp4Codec?: Mp4Codec;
  codec?: WebmCodec;
  exportFps?: ExportFps;
  exportQuality?: ExportQualityPreset;
  exportScale?: ExportScale;
  exportMoreOpen?: boolean;
  lastSceneId?: string | null;
  lastProjectFilter?: string;
  lastWorkspaceMode?: WorkspaceMode;
  lastCompositionKey?: string | null;
  leftWidth?: number;
  rightWidth?: number;
  leftCollapsed?: boolean;
  rightCollapsed?: boolean;
  uiScale?: number;
  ffmpegPath?: string;
}

export interface PresetEntry {
  name: string;
  params: SceneParams;
  duration: number;
  loop: boolean;
  bgMode?: BgMode;
  resPresetId?: string;
  customW?: number;
  customH?: number;
  backdrop?: StageBackdropConfig;
  thumbUrl?: string;
  updatedAt?: string;
}

export interface WorkspaceStatePayload {
  prefs: GlobalPrefs;
  pinnedIds: string[];
  memory: Record<string, SceneMemory>;
}

export type ExportFormat = 'mp4' | 'webm' | 'prores-mov' | 'gif' | 'png-still' | 'png-sequence' | 'wav';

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

export interface LiveTelemetrySnapshot {
  connected: boolean;
  activeKey: string | null;
  playhead: number;
  duration: number;
  playing: boolean;
  playbackRate: PlaybackRate;
  logicalWidth: number;
  logicalHeight: number;
  bgMode: BgMode;
  rangeEnabled: boolean;
  rangeStart: number;
  rangeEnd: number;
  diagnostics: SceneDiagnosticError[];
  updatedAt: number;
}

export interface AgentSnapshotFrameMetric {
  t: number;
  pct: number;
  renderMs: number;
  nonEmptyPct: number;
}

export interface AgentSnapshotRequest {
  scopeKey?: string;
  mode?: 'contact-sheet' | 'single';
  times?: number[];
  frames?: number;
  singleTime?: number | 'playhead';
  tileWidth?: number;
  cols?: number;
  bgMode?: BgMode;
  preset?: string;
  params?: SceneParams;
  width?: number;
  height?: number;
}

export interface AgentSnapshotResult {
  scopeKey: string;
  mode: 'contact-sheet' | 'single';
  imagePath: string;
  relativePath: string;
  width: number;
  height: number;
  logicalSize: { width: number; height: number };
  duration: number;
  bgMode: BgMode;
  frames: AgentSnapshotFrameMetric[];
  diagnostics: SceneDiagnosticError[];
}

export interface AgentExportRequest {
  scopeKey?: string;
  format?: ExportFormat;
  preset?: string;
  fps?: ExportFps;
  quality?: ExportQualityPreset;
  scale?: ExportScale;
  bgMode?: BgMode;
  atTime?: number;
}

export interface AgentCommandEvent {
  reqId: string;
  action: 'snapshot' | 'export';
  payload: AgentSnapshotRequest | AgentExportRequest;
}

export interface BatchExportItem {
  id: string;
  label: string;
  scopeKey: string;
  presetName?: string;
  fileNameSuffix?: string;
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

export interface ExportFileItem {
  name: string;
  relativePath: string;
  outputPath: string;
  isDirectory: boolean;
  bytes: number;
  frameCount?: number;
  mtimeMs: number;
}

export interface ExportStartRequest {
  sceneId: string;
  format: ExportFormat;
  fileName: string;
  width?: number;
  height?: number;
  fps?: number;
  hasAudio?: boolean;
  transparent?: boolean;
}

export interface ExportJobStartResult {
  jobId: string;
  outputPath: string;
  relativePath: string;
}

export interface ExportFinalizeResult {
  jobId: string;
  outputPath: string;
  relativePath: string;
  bytes: number;
  frameCount?: number;
}

export interface ExportProgress {
  phase: 'warmup' | 'rendering' | 'audio' | 'muxing' | 'finalizing';
  currentFrame: number;
  totalFrames: number;
  fps: number;
  etaSec: number;
}

/**
 * Abstract host bridge: V1 uses local HTTP (Hono), V2 can swap to Tauri/Electron IPC without touching UI/Core.
 */
export interface StudioBridge {
  listProjects(): Promise<ProjectRecord[]>;
  createProject(input: {
    id?: string;
    name: string;
    description?: string;
    defaultWidth?: number;
    defaultHeight?: number;
    defaultFps?: ExportFps;
  }): Promise<ProjectRecord>;
  updateProject(
    projectId: string,
    patch: Partial<Pick<ProjectRecord, 'name' | 'description' | 'defaultWidth' | 'defaultHeight' | 'defaultFps' | 'clipOrder'>>
  ): Promise<ProjectRecord>;
  deleteProject(projectId: string, mode: 'move-to-common' | 'delete-all'): Promise<void>;

  listScenes(): Promise<SceneEntryInfo[]>;
  createClip(input: {
    id: string;
    name?: string;
    projectId?: string | null;
    template?: 'basic' | 'shader';
  }): Promise<SceneEntryInfo>;
  moveClip(scopeKey: string, targetProjectId: string | null): Promise<{ entry: SceneEntryInfo; migratedResources: number }>;
  duplicateClip(
    scopeKey: string,
    opts?: { newId?: string; newName?: string; includePresets?: boolean }
  ): Promise<SceneEntryInfo>;
  deleteClip(scopeKey: string): Promise<void>;

  listCompositions(opts?: { scope?: 'all' | 'common' | 'project'; projectId?: string }): Promise<CompositionSpec[]>;
  getComposition(scopeKey: string): Promise<CompositionSpec>;
  createComposition(input: CreateCompositionInput): Promise<CompositionSpec>;
  updateComposition(scopeKey: string, patch: UpdateCompositionPatch): Promise<CompositionSpec>;
  duplicateComposition(scopeKey: string, opts?: { newId?: string; newName?: string }): Promise<CompositionSpec>;
  deleteComposition(scopeKey: string): Promise<void>;

  listAssets(opts?: { scope?: 'all' | 'common' | 'project'; projectId?: string; kind?: AssetKind }): Promise<AssetRecord[]>;
  uploadAsset(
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
  ): Promise<AssetRecord>;
  promoteAssetToCommon(
    projectId: string,
    id: string
  ): Promise<{ asset: AssetRecord; oldRef: string; newRef: string; updatedClips: number }>;
  deleteAsset(id: string, projectId?: string | null): Promise<void>;
  resolveAssetUrl(refOrSrc: string): string;
  getWorkspaceState(): Promise<WorkspaceStatePayload>;
  saveWorkspacePrefs(prefs: GlobalPrefs): Promise<void>;
  saveSceneMemory(sceneId: string, memory: SceneMemory): Promise<void>;
  deleteSceneMemory(sceneId: string): Promise<void>;
  savePins(pinnedIds: string[]): Promise<void>;
  listAllPresets(): Promise<Record<string, PresetEntry[]>>;
  savePreset(sceneId: string, entry: PresetEntry, thumbDataUrl?: string): Promise<PresetEntry>;
  deletePreset(sceneId: string, name: string): Promise<void>;
  importPresets(presets: Record<string, PresetEntry[]>): Promise<{ importedCount: number }>;
  exportPack(opts: PackExportOptions): Promise<PackExportResult>;
  importPack(
    file: File,
    opts?: { targetProjectId?: string | null; conflictMode?: 'rename' | 'overwrite' }
  ): Promise<PackImportResult>;
  startExportJob(req: ExportStartRequest): Promise<ExportJobStartResult>;
  writeExportChunk(jobId: string, data: Uint8Array, offset?: number): Promise<void>;
  writeExportFrame(jobId: string, frameIndex: number, pngBytes: Uint8Array): Promise<void>;
  uploadExportAudioWav(jobId: string, wavBytes: Uint8Array): Promise<void>;
  finalizeExportJob(jobId: string): Promise<ExportFinalizeResult>;
  abortExportJob(jobId: string): Promise<void>;
  getCapabilities(): Promise<ServerCapabilities>;
  configureFfmpegPath(ffmpegPath: string): Promise<ServerCapabilities>;
  reprobeFfmpeg(): Promise<ServerCapabilities>;
  startFfmpegInstall(opts?: { method?: FfmpegInstallMethod; mirrorUrl?: string }): Promise<FfmpegInstallState>;
  getFfmpegInstallStatus(): Promise<FfmpegInstallState>;
  cancelFfmpegInstall(): Promise<void>;
  listExports(): Promise<ExportFileItem[]>;
  deleteExport(name: string): Promise<void>;
  revealInExplorer(targetPath: string): Promise<void>;
  reportTelemetry(snapshot: Omit<LiveTelemetrySnapshot, 'connected' | 'updatedAt'>): Promise<void>;
  claimAgentCommand(reqId: string): Promise<boolean>;
  submitAgentCommandResult(
    reqId: string,
    payload: {
      ok: boolean;
      data?: Record<string, unknown>;
      error?: string;
      imageBlob?: Blob;
      imageFileName?: string;
    }
  ): Promise<void>;
}
