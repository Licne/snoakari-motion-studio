export type LangCode = 'en' | 'zh';

export type LocalizedText = string | { en: string; zh?: string };

export type BgMode = 'checker' | 'dark' | 'light' | 'green' | 'blue';

export type PreviewQuality = 'auto' | 'half' | 'full';

export type WebmCodec = 'vp8' | 'vp9';

export type Mp4Codec = 'avc' | 'hevc';

export type ExportVideoContainer = 'mp4' | 'webm' | 'prores-mov';

export type ExportFps = 24 | 25 | 30 | 60;

export type ExportQualityPreset = 'medium' | 'high' | 'very-high';

export type ExportScale = 0.5 | 1 | 2;

export type AssetKind = 'image' | 'audio' | 'font' | 'video';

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
  | 'font';

export interface SelectOption {
  value: string;
  label: LocalizedText;
}

export interface SchemaField {
  key: string;
  label?: LocalizedText;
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

export interface SceneSpec<TParams extends SceneParams = SceneParams> {
  meta: SceneMeta;
  schema?: SchemaField[];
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
  dispose?(): void;
}

export function defineScene<TParams extends SceneParams = SceneParams>(spec: SceneSpec<TParams>): SceneSpec<TParams> {
  return spec;
}

export interface SceneEntryInfo {
  id: string;
  kind: 'module' | 'legacy';
  entry: string;
  legacyAssets: string[];
}

export interface AssetRecord {
  id: string;
  kind: AssetKind;
  name: string;
  mime: string;
  size: number;
  hash: string;
  ext: string;
  url: string;
  width?: number;
  height?: number;
  duration?: number;
  fontFamily?: string;
  createdAt: string;
}

export interface SceneMemory {
  params: SceneParams;
  duration: number;
  loop: boolean;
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
  thumbUrl?: string;
  updatedAt?: string;
}

export interface WorkspaceStatePayload {
  prefs: GlobalPrefs;
  pinnedIds: string[];
  memory: Record<string, SceneMemory>;
}

export type ExportFormat = 'mp4' | 'webm' | 'prores-mov' | 'png-sequence' | 'wav';

export interface ServerCapabilities {
  ffmpegAvailable: boolean;
  ffmpegVersion?: string;
  proresSupported: boolean;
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
  listScenes(): Promise<SceneEntryInfo[]>;
  listAssets(kind?: AssetKind): Promise<AssetRecord[]>;
  uploadAsset(
    file: File,
    kind: AssetKind,
    meta?: { width?: number; height?: number; duration?: number; fontFamily?: string }
  ): Promise<AssetRecord>;
  deleteAsset(id: string): Promise<void>;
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
  startExportJob(req: ExportStartRequest): Promise<ExportJobStartResult>;
  writeExportChunk(jobId: string, data: Uint8Array, offset?: number): Promise<void>;
  writeExportFrame(jobId: string, frameIndex: number, pngBytes: Uint8Array): Promise<void>;
  uploadExportAudioWav(jobId: string, wavBytes: Uint8Array): Promise<void>;
  finalizeExportJob(jobId: string): Promise<ExportFinalizeResult>;
  abortExportJob(jobId: string): Promise<void>;
  getCapabilities(): Promise<ServerCapabilities>;
  listExports(): Promise<ExportFileItem[]>;
  deleteExport(name: string): Promise<void>;
  revealInExplorer(targetPath: string): Promise<void>;
}
