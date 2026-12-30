import type { BgMode, LangCode, LocalizedText, SelectOption } from '@snoakari/core';

export const BG_EXPORT_FILLS: Record<BgMode, string | null> = {
  checker: null,
  dark: '#0a0b0e',
  light: '#e2e4ea',
  green: '#00ff00',
  blue: '#0000ff'
};

export interface ResPresetItem {
  id: string;
  labelKey?: 'resDefault' | 'resCustom';
  label?: LocalizedText;
  w: number;
  h: number;
}

export const RES_PRESETS: ResPresetItem[] = [
  { id: 'default', labelKey: 'resDefault', w: 0, h: 0 },
  { id: '1920x1080', label: { en: '16:9 HD (1920×1080)', zh: '16:9 横屏 (1920×1080)' }, w: 1920, h: 1080 },
  { id: '3840x2160', label: { en: '16:9 4K (3840×2160)', zh: '16:9 4K (3840×2160)' }, w: 3840, h: 2160 },
  { id: '1080x1920', label: { en: '9:16 Vertical (1080×1920)', zh: '9:16 竖屏 (1080×1920)' }, w: 1080, h: 1920 },
  { id: '1440x1080', label: { en: '4:3 Classic (1440×1080)', zh: '4:3 复古 (1440×1080)' }, w: 1440, h: 1080 },
  { id: '1080x1440', label: { en: '3:4 Portrait (1080×1440)', zh: '3:4 竖版 (1080×1440)' }, w: 1080, h: 1440 },
  { id: '2560x1080', label: { en: '21:9 Cinema (2560×1080)', zh: '21:9 电影宽屏 (2560×1080)' }, w: 2560, h: 1080 },
  { id: '1080x1080', label: { en: '1:1 Square (1080×1080)', zh: '1:1 方形 (1080×1080)' }, w: 1080, h: 1080 },
  { id: 'custom', labelKey: 'resCustom', w: 0, h: 0 }
];

export const DEFAULT_FONT_OPTIONS: SelectOption[] = [
  { value: '"Inter", "PingFang SC", "Microsoft YaHei", sans-serif', label: { en: 'Sans-Serif (Clean)', zh: '黑体无衬线（现代简洁）' } },
  { value: '"Songti SC", "Noto Serif SC", "STSong", "SimSun", Georgia, serif', label: { en: 'Serif (Editorial)', zh: '宋体衬线（文艺杂志）' } },
  { value: '"KaiTi", "STKaiti", "BiauKai", serif', label: { en: 'KaiTi (Calligraphy)', zh: '楷体（书卷风）' } },
  { value: '"JetBrains Mono", "Consolas", "Courier New", monospace', label: { en: 'Monospace (Code/HUD)', zh: '等宽字体（代码/数码）' } },
  { value: '"Impact", "Arial Black", "Microsoft YaHei", sans-serif', label: { en: 'Heavy Display', zh: '粗体标题（冲击感）' } }
];

export const I18N = {
  en: {
    obsMode: 'OBS / Clean View',
    libraryTitle: 'Scenes',
    searchPlaceholder: 'Filter scenes or categories...',
    catAll: 'All',
    catPinned: '★ Pinned',
    emptyScenes: 'No matching scenes.',
    pinTip: 'Pin to top',
    libraryFooterPrefix: 'Drop scenes in ',
    libraryFooterSuffix: ' — auto-discovered with live HMR.',
    bgChecker: 'Alpha Grid',
    bgDark: 'Dark',
    bgLight: 'Light',
    bgGreen: 'Green',
    bgBlue: 'Blue',
    previewLabel: 'Preview',
    qualAuto: 'Auto',
    shortcutHint: 'Space: Replay · Esc: Exit Clean View',
    replay: '▶ Replay',
    pause: '⏸ Pause',
    resume: '▶ Resume',
    loopOn: '🔁 Loop: On',
    loopOff: '🔁 Loop: Off',
    duration: 'Duration',
    inspectorTitle: 'Inspector',
    resetDefaults: 'Reset',
    exportPresets: 'Export',
    importPresets: 'Import',
    savePreset: 'Save',
    savePresetTitle: 'Save Preset',
    savePresetDesc: 'Save current parameters, duration, background, aspect ratio, and preview thumbnail to disk.',
    presetNamePlaceholder: 'e.g. Vertical Gold Edition',
    cancel: 'Cancel',
    confirmSave: 'Save',
    presetSaved: (name: string) => `Saved preset "${name}".`,
    presetDeleted: (name: string) => `Deleted preset "${name}".`,
    presetPlaceholder: (count: number) => (count ? `Presets (${count})...` : 'No saved presets'),
    presetImportOk: (n: number) => `Imported ${n} preset(s).`,
    presetImportMissing: (n: number, names: string) => `Imported ${n} preset(s). Uninstalled scene(s): ${names} (saved for later).`,
    presetImportErr: 'Invalid preset JSON file.',
    noParams: 'This scene has no editable parameters.',
    chooseImage: 'Upload',
    chooseAudio: 'Upload',
    loadFontFile: 'Upload .ttf/.woff2',
    clearMedia: 'Clear',
    reuseAsset: 'Reuse library asset...',
    noImage: 'No image selected',
    noAudio: 'No audio selected',
    imageLoaded: 'Image asset ready',
    audioLoaded: 'Audio asset ready',
    fontLoaded: (name: string) => `Saved & loaded font "${name}".`,
    fontLoadErr: 'Failed to load font file.',
    uploadErr: 'Asset upload failed: ',
    exportTitle: 'Export to Disk',
    exportMore: 'More Options',
    exportLess: 'Less',
    enableAudio: 'Enable Procedural Audio',
    volume: 'Volume',
    codecLabel: 'Codec',
    codecVp8: 'VP8 · Smooth',
    codecVp9: 'VP9 · High Quality',
    codecAvc: 'H.264 (AVC) · Universal',
    codecHevc: 'H.265 (HEVC) · Compact',
    formatLabel: 'Format',
    fmtMp4: 'MP4 · Universal Video',
    fmtWebm: 'WebM · Alpha / Web',
    fmtProres: 'ProRes 4444 (.mov · Alpha)',
    fpsLabel: 'FPS',
    qualityLabel: 'Quality',
    qualMedium: 'Draft',
    qualHigh: 'High',
    qualVeryHigh: 'Master',
    scaleLabel: 'Scale',
    rangeToggle: 'Export Range (In ~ Out)',
    rangeIn: 'In',
    rangeOut: 'Out',
    setCurrent: 'Now',
    mp4AlphaHint: 'MP4 has no alpha channel (exports black backdrop). Pick WebM or ProRes for transparency.',
    ffmpegHintUnavailable: 'Install FFmpeg on PATH (or set FFMPEG_PATH) to unlock ProRes 4444 (.mov) alpha export.',
    exportVideoPrimary: (label: string, spec: string) => `Export ${label} (${spec})`,
    exportPngSeq: (fps: number) => `${fps}fps PNG Folder`,
    exportWav: 'Audio Only (.wav)',
    recentExports: (n: number) => `Recent Exports (${n})`,
    revealShort: 'Reveal',
    deleteExportOk: (name: string) => `Deleted export "${name}".`,
    cancelExport: 'Cancel',
    exportCanceled: 'Export canceled and cleaned up.',
    exportSaved: (relPath: string) => `Saved to ${relPath}`,
    revealInExplorer: 'Reveal in Folder',
    ffmpegSummary: 'FFmpeg ProRes 4444 Alpha Commands',
    obsToast: 'Clean Transparent Mode · Space to replay · Esc to exit',
    recWarmup: 'Warming up assets & GPU...',
    recAudio: 'Rendering & encoding audio...',
    recMuxing: 'Finalizing container...',
    recOffline: (modeLabel: string, cur: number, tot: number, fps: number, eta: number) =>
      `Rendering (${modeLabel}) ${cur}/${tot} · ${fps.toFixed(1)} fps · ETA ${eta.toFixed(1)}s`,
    recPng: (cur: number, tot: number, fps: number, eta: number) =>
      `Writing PNG ${cur}/${tot} · ${fps.toFixed(1)} fps · ETA ${eta.toFixed(1)}s`,
    hmrUpdated: (id: string) => `Hot-reloaded "${id}" in place.`,
    bgModeLabels: {
      checker: 'Transparent Alpha',
      dark: 'Dark BG',
      light: 'Light BG',
      green: 'Green Screen',
      blue: 'Blue Screen'
    } as Record<BgMode, string>,
    resDefault: 'Scene Default',
    resCustom: 'Custom...',
    resLocked: 'Locked',
    errExportFail: 'Export failed: '
  },
  zh: {
    obsMode: '纯净全屏 / OBS',
    libraryTitle: '场景素材库',
    searchPlaceholder: '搜索场景名称或分类...',
    catAll: '全部',
    catPinned: '★ 置顶',
    emptyScenes: '未找到匹配的场景。',
    pinTip: '置顶常用素材',
    libraryFooterPrefix: '在 ',
    libraryFooterSuffix: ' 添加场景目录即可自动发现并支持原地热更新。',
    bgChecker: '透明棋盘格',
    bgDark: '深色',
    bgLight: '浅色',
    bgGreen: '绿幕',
    bgBlue: '蓝幕',
    previewLabel: '预览',
    qualAuto: '自动',
    shortcutHint: 'Space 重播 · Esc 退出纯净模式',
    replay: '▶ 重播',
    pause: '⏸ 暂停',
    resume: '▶ 继续',
    loopOn: '🔁 循环: 开',
    loopOff: '🔁 循环: 关',
    duration: '时长',
    inspectorTitle: '参数配置',
    resetDefaults: '重置',
    exportPresets: '导出',
    importPresets: '导入',
    savePreset: '存预设',
    savePresetTitle: '保存命名预设',
    savePresetDesc: '将把当前参数、时长、循环、画布底色、画幅与当前帧缩略图持久化到本地磁盘。',
    presetNamePlaceholder: '例如：高分金版 / 竖屏版',
    cancel: '取消',
    confirmSave: '保存',
    presetSaved: (name: string) => `已保存预设「${name}」`,
    presetDeleted: (name: string) => `已删除预设「${name}」`,
    presetPlaceholder: (count: number) => (count ? `已存预设 (${count})...` : '暂无已存预设'),
    presetImportOk: (n: number) => `已成功导入 ${n} 条预设。`,
    presetImportMissing: (n: number, names: string) => `已导入 ${n} 条预设（含未安装场景：${names}，放入对应目录后自动可用）。`,
    presetImportErr: '预设 JSON 文件格式无效。',
    noParams: '此场景无自定义参数。',
    chooseImage: '上传',
    chooseAudio: '上传',
    loadFontFile: '上传本地字体 (.ttf/.woff2)',
    clearMedia: '清除',
    reuseAsset: '复用素材库文件...',
    noImage: '未选择图片',
    noAudio: '未选择音频',
    imageLoaded: '图片素材已就绪',
    audioLoaded: '音频素材已就绪',
    fontLoaded: (name: string) => `已持久化并载入字体「${name}」`,
    fontLoadErr: '字体文件解析失败。',
    uploadErr: '素材上传失败：',
    exportTitle: '导出到本地',
    exportMore: '更多设置',
    exportLess: '收起',
    enableAudio: '启用程序化音效',
    volume: '音量',
    codecLabel: '视频编码',
    codecVp8: 'VP8 · 流畅优先',
    codecVp9: 'VP9 · 高画质压缩',
    codecAvc: 'H.264 (AVC) · 全平台兼容',
    codecHevc: 'H.265 (HEVC) · 高压缩率',
    formatLabel: '封装格式',
    fmtMp4: 'MP4 · 通用成片',
    fmtWebm: 'WebM · 支持透明通道',
    fmtProres: 'ProRes 4444 (.mov · 无损透明)',
    fpsLabel: '帧率',
    qualityLabel: '画质',
    qualMedium: '草稿',
    qualHigh: '高画质',
    qualVeryHigh: '母带',
    scaleLabel: '倍率',
    rangeToggle: '仅导出时间区间',
    rangeIn: '入点',
    rangeOut: '出点',
    setCurrent: '当前',
    mp4AlphaHint: 'MP4 不支持透明通道（棋盘格底将按黑底导出）；如需透明请选 WebM 或 ProRes 4444。',
    ffmpegHintUnavailable: '本机安装 FFmpeg 并加入 PATH（或配置 FFMPEG_PATH）可解锁 ProRes 4444 (.mov) 无损透明直出。',
    exportVideoPrimary: (label: string, spec: string) => `导出 ${label} (${spec})`,
    exportPngSeq: (fps: number) => `${fps}fps PNG 序列`,
    exportWav: '独立音效 (.wav)',
    recentExports: (n: number) => `最近导出 (${n})`,
    revealShort: '定位',
    deleteExportOk: (name: string) => `已删除导出文件「${name}」`,
    cancelExport: '取消导出',
    exportCanceled: '已取消导出并清理临时文件。',
    exportSaved: (relPath: string) => `已落盘至 ${relPath}`,
    revealInExplorer: '在资源管理器中显示',
    ffmpegSummary: 'FFmpeg 转 ProRes 4444 无损透明命令',
    obsToast: '纯净透明模式 · 按 Space 重播 · 按 Esc 退出',
    recWarmup: '正在预热素材与 GPU 着色器...',
    recAudio: '正在离线渲染并编码音频...',
    recMuxing: '正在封装写入磁盘...',
    recOffline: (modeLabel: string, cur: number, tot: number, fps: number, eta: number) =>
      `GPU 渲染 (${modeLabel}) ${cur}/${tot} · ${fps.toFixed(1)} fps · 剩余 ${eta.toFixed(1)}s`,
    recPng: (cur: number, tot: number, fps: number, eta: number) =>
      `写入 PNG ${cur}/${tot} · ${fps.toFixed(1)} fps · 剩余 ${eta.toFixed(1)}s`,
    hmrUpdated: (id: string) => `已原地热更新场景「${id}」`,
    bgModeLabels: {
      checker: '透明通道',
      dark: '深色底',
      light: '浅色底',
      green: '绿幕',
      blue: '蓝幕'
    } as Record<BgMode, string>,
    resDefault: '跟随模块默认',
    resCustom: '自定义尺寸...',
    resLocked: '比例锁定',
    errExportFail: '导出失败：'
  }
} as const;

export function detectInitialLang(): LangCode {
  if (typeof navigator !== 'undefined' && (navigator.language || '').toLowerCase().startsWith('zh')) {
    return 'zh';
  }
  return 'en';
}

export function tLabel(val: LocalizedText | undefined | null, lang: LangCode): string {
  if (val && typeof val === 'object') {
    return val[lang] || val.en || val.zh || '';
  }
  return val ?? '';
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes || 0))} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
