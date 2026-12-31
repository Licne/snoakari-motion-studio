import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Film,
  Keyboard,
  LayoutPanelLeft,
  Loader2,
  Monitor,
  RefreshCw,
  RotateCcw,
  Sliders,
  Square,
  Terminal,
  Type
} from 'lucide-react';
import type { BgMode, PreviewQuality } from '@snoakari/core';
import { I18N } from '../i18n/index.js';
import { useStudioStore } from '../store/useStudioStore.js';
import { ModalShell } from './ui/ModalShell.js';

const SCALE_PRESETS: Array<{
  value: number;
  labelKey: 'settingsScaleCompact' | 'settingsScaleStandard' | 'settingsScaleComfort' | 'settingsScaleLarge';
}> = [
  { value: 0.9, labelKey: 'settingsScaleCompact' },
  { value: 1.0, labelKey: 'settingsScaleStandard' },
  { value: 1.1, labelKey: 'settingsScaleComfort' },
  { value: 1.25, labelKey: 'settingsScaleLarge' }
];

const QUALITY_OPTIONS: Array<{ id: PreviewQuality; label?: string; key?: 'qualAuto' }> = [
  { id: 'auto', key: 'qualAuto' },
  { id: 'half', label: '50%' },
  { id: 'full', label: '100%' }
];

const BG_OPTIONS: Array<{ id: BgMode; key: 'bgChecker' | 'bgDark' | 'bgLight' | 'bgGreen' | 'bgBlue' }> = [
  { id: 'checker', key: 'bgChecker' },
  { id: 'dark', key: 'bgDark' },
  { id: 'light', key: 'bgLight' },
  { id: 'green', key: 'bgGreen' },
  { id: 'blue', key: 'bgBlue' }
];

export const SettingsModal: React.FC = () => {
  const open = useStudioStore(s => s.settingsModalOpen);
  const setOpen = useStudioStore(s => s.setSettingsModalOpen);
  const lang = useStudioStore(s => s.lang);
  const setLang = useStudioStore(s => s.setLang);
  const uiScale = useStudioStore(s => s.uiScale);
  const setUiScale = useStudioStore(s => s.setUiScale);
  const previewQuality = useStudioStore(s => s.previewQuality);
  const setPreviewQuality = useStudioStore(s => s.setPreviewQuality);
  const bgMode = useStudioStore(s => s.bgMode);
  const setBgMode = useStudioStore(s => s.setBgMode);
  const resetPanelLayout = useStudioStore(s => s.resetPanelLayout);
  const capabilities = useStudioStore(s => s.capabilities);
  const ffmpegInstall = useStudioStore(s => s.ffmpegInstall);
  const refreshCapabilities = useStudioStore(s => s.refreshCapabilities);
  const configureFfmpegPath = useStudioStore(s => s.configureFfmpegPath);
  const startFfmpegInstall = useStudioStore(s => s.startFfmpegInstall);
  const cancelFfmpegInstall = useStudioStore(s => s.cancelFfmpegInstall);

  const [manualPath, setManualPath] = useState('');
  const [mirrorUrl, setMirrorUrl] = useState('');
  const [showAdvancedFfmpeg, setShowAdvancedFfmpeg] = useState(false);
  const [savingPath, setSavingPath] = useState(false);
  const [reprobing, setReprobing] = useState(false);

  useEffect(() => {
    if (open) {
      setManualPath(capabilities.customFfmpegPath || '');
    }
  }, [open, capabilities.customFfmpegPath]);

  useEffect(() => {
    if (ffmpegInstall.status === 'error') {
      setShowAdvancedFfmpeg(true);
    }
  }, [ffmpegInstall.status]);

  const t = I18N[lang];
  const pct = Math.round(uiScale * 100);
  const isInstallingFfmpeg =
    ffmpegInstall.status === 'downloading' ||
    ffmpegInstall.status === 'extracting' ||
    ffmpegInstall.status === 'installing' ||
    ffmpegInstall.status === 'verifying';
  const sourceLabel =
    t.ffmpegSourceLabels[capabilities.ffmpegSource || 'none'] || capabilities.ffmpegSource || '';

  const handleSaveManualPath = async () => {
    setSavingPath(true);
    try {
      await configureFfmpegPath(manualPath);
    } finally {
      setSavingPath(false);
    }
  };

  const handleReprobe = async () => {
    setReprobing(true);
    try {
      await refreshCapabilities();
    } finally {
      setReprobing(false);
    }
  };

  const shortcuts: Array<{ keys: string; desc: string }> = [
    { keys: 'Space', desc: t.shortcutPlayPause },
    { keys: 'Shift + Space', desc: t.shortcutReplay },
    { keys: '← / →', desc: t.shortcutStepFrame },
    { keys: '0', desc: t.shortcutJumpZero },
    { keys: 'I / O', desc: t.shortcutRangeInOut },
    { keys: '[ / ]', desc: t.shortcutSpeed },
    { keys: 'M', desc: t.shortcutMute },
    { keys: 'Ctrl + K', desc: t.shortcutPalette },
    { keys: 'Ctrl + ,', desc: t.shortcutSettings },
    { keys: 'Ctrl + Z / Shift+Z', desc: t.shortcutUndoRedo },
    { keys: 'Esc', desc: t.shortcutExitClean }
  ];

  return (
    <ModalShell
      open={open}
      onOpenChange={setOpen}
      title={t.settingsTitle}
      description={t.settingsDesc}
      maxWidthClass="max-w-lg"
    >
      <div className="max-h-[72vh] space-y-5 overflow-y-auto pr-1">
        {/* Appearance & Font Scale */}
        <section className="space-y-3">
          <div className="flex items-center gap-1.5 text-[0.6875rem] font-semibold uppercase tracking-wider text-[#7a8094]">
            <Type className="h-3.5 w-3.5 text-[#818cf8]" />
            <span>{t.settingsAppearance}</span>
          </div>

          <div className="space-y-3 rounded-lg border border-[#252832] bg-[#101218] p-3">
            {/* Scale Header */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#e4e7f0]">{t.settingsUiScale}</span>
              <div className="flex items-center gap-2">
                {Math.abs(uiScale - 1) > 0.001 && (
                  <button
                    type="button"
                    onClick={() => setUiScale(1)}
                    className="inline-flex h-6 items-center gap-1 rounded border border-[#2c303e] bg-[#17191f] px-2 text-[0.6875rem] text-[#a5b4fc] transition hover:border-[#6366f1]/60 hover:text-white"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>{t.settingsScaleReset}</span>
                  </button>
                )}
                <span className="tabular-nums rounded-md border border-[#6366f1]/40 bg-[#6366f1]/15 px-2 py-0.5 font-mono text-xs font-semibold text-[#c7d2fe]">
                  {pct}%
                </span>
              </div>
            </div>

            {/* Preset Pills */}
            <div className="grid grid-cols-4 gap-1.5">
              {SCALE_PRESETS.map(item => {
                const active = Math.abs(uiScale - item.value) < 0.01;
                return (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setUiScale(item.value)}
                    className={`flex flex-col items-center justify-center rounded-md border py-1.5 transition ${
                      active
                        ? 'border-[#6366f1] bg-[#6366f1]/20 text-white shadow-sm'
                        : 'border-[#252832] bg-[#17191f] text-[#9ea3b4] hover:border-[#3c4152] hover:text-white'
                    }`}
                  >
                    <span className="text-xs font-medium">{t[item.labelKey]}</span>
                    <span className="tabular-nums font-mono text-[0.6875rem] opacity-75">
                      {Math.round(item.value * 100)}%
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Continuous Slider */}
            <div className="flex items-center gap-2.5 pt-0.5">
              <span className="tabular-nums shrink-0 font-mono text-[0.6875rem] text-[#7a8094]">85%</span>
              <input
                type="range"
                min={0.85}
                max={1.4}
                step={0.05}
                value={uiScale}
                aria-label={t.settingsUiScale}
                onChange={e => setUiScale(parseFloat(e.target.value))}
                className="studio-range flex-1"
              />
              <span className="tabular-nums shrink-0 font-mono text-[0.6875rem] text-[#7a8094]">140%</span>
            </div>

            {/* Live Typography Preview */}
            <div className="rounded-md border border-[#222530] bg-[#151821] px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[0.8125rem] font-medium text-white">{t.settingsScalePreviewTitle}</span>
                <span className="tabular-nums shrink-0 rounded border border-[#2c303e] bg-[#101218] px-1.5 py-0.5 font-mono text-[0.6875rem] text-[#8b90a0]">
                  1920×1080 · 60fps
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[#8b90a0]">{t.settingsScalePreviewBody}</p>
            </div>
          </div>

          {/* Language Row */}
          <div className="flex items-center justify-between gap-3 rounded-lg border border-[#252832] bg-[#101218] px-3 py-2.5">
            <span className="text-xs font-medium text-[#d6d9e4]">{t.settingsLanguage}</span>
            <div className="inline-flex rounded-md border border-[#252832] bg-[#17191f] p-0.5">
              <button
                type="button"
                onClick={() => setLang('zh')}
                className={`rounded px-2.5 py-1 text-xs font-medium transition ${
                  lang === 'zh' ? 'bg-[#6366f1]/25 text-[#c7d2fe]' : 'text-[#8b90a0] hover:text-white'
                }`}
              >
                简体中文
              </button>
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`rounded px-2.5 py-1 text-xs font-medium transition ${
                  lang === 'en' ? 'bg-[#6366f1]/25 text-[#c7d2fe]' : 'text-[#8b90a0] hover:text-white'
                }`}
              >
                English
              </button>
            </div>
          </div>
        </section>

        {/* FFmpeg · ProRes 4444 Tooling */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[0.6875rem] font-semibold uppercase tracking-wider text-[#7a8094]">
              <Film className="h-3.5 w-3.5 text-[#818cf8]" />
              <span>{t.ffmpegSectionTitle}</span>
            </div>
            <button
              type="button"
              disabled={reprobing || isInstallingFfmpeg}
              onClick={() => void handleReprobe()}
              className="inline-flex h-6 items-center gap-1 rounded border border-[#252832] bg-[#17191f] px-2 text-[0.6875rem] text-[#9ea3b4] transition hover:border-[#3c4152] hover:text-white disabled:opacity-45"
            >
              <RefreshCw className={`h-3 w-3 ${reprobing ? 'animate-spin' : ''}`} />
              <span>{t.ffmpegRedetectBtn}</span>
            </button>
          </div>

          <div className="space-y-3 rounded-lg border border-[#252832] bg-[#101218] p-3">
            {/* Status Row */}
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  {capabilities.ffmpegAvailable ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 text-[0.6875rem] font-medium text-emerald-300">
                      <CheckCircle2 className="h-3 w-3" />
                      <span>{t.ffmpegStatusReady}</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/35 bg-amber-500/15 px-2 py-0.5 text-[0.6875rem] font-medium text-amber-200">
                      <AlertCircle className="h-3 w-3" />
                      <span>{t.ffmpegStatusMissing}</span>
                    </span>
                  )}
                  {capabilities.ffmpegAvailable && sourceLabel && (
                    <span className="rounded border border-[#2a2e3a] bg-[#17191f] px-1.5 py-0.5 text-[0.6875rem] text-[#9ea3b4]">
                      {sourceLabel}
                    </span>
                  )}
                </div>

                {capabilities.ffmpegAvailable ? (
                  <div className="space-y-0.5 pt-0.5">
                    {capabilities.ffmpegVersion && (
                      <div className="truncate font-mono text-[0.6875rem] text-[#cfd3e0]" title={capabilities.ffmpegVersion}>
                        {capabilities.ffmpegVersion}
                      </div>
                    )}
                    {capabilities.ffmpegPath && (
                      <div className="truncate font-mono text-[0.6875rem] text-[#7a8094]" title={capabilities.ffmpegPath}>
                        {capabilities.ffmpegPath}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs leading-relaxed text-[#8b90a0]">{t.ffmpegPortableHint}</p>
                )}
              </div>
            </div>

            {/* Active Install Progress */}
            {isInstallingFfmpeg && (
              <div className="space-y-2 rounded-md border border-[#6366f1]/40 bg-[#151824] p-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="flex min-w-0 items-center gap-1.5 text-[#c7d2fe]">
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                    <span className="truncate">{ffmpegInstall.message}</span>
                  </span>
                  <div className="flex shrink-0 items-center gap-2">
                    {ffmpegInstall.progress >= 0 && (
                      <span className="tabular-nums font-mono text-[0.6875rem] font-semibold text-[#a5b4fc]">
                        {ffmpegInstall.progress}%
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => void cancelFfmpegInstall()}
                      className="inline-flex h-6 items-center gap-1 rounded border border-red-500/40 bg-red-500/15 px-2 text-[0.6875rem] text-red-200 hover:bg-red-500/30"
                    >
                      <Square className="h-2.5 w-2.5 fill-current" />
                      <span>{t.ffmpegCancelInstallBtn}</span>
                    </button>
                  </div>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0b0c10]">
                  {ffmpegInstall.progress >= 0 ? (
                    <div
                      className="h-full bg-gradient-to-r from-[#6366f1] to-[#a5b4fc] transition-[width] duration-200"
                      style={{ width: `${Math.max(4, ffmpegInstall.progress)}%` }}
                    />
                  ) : (
                    <div className="h-full w-1/2 animate-pulse rounded-full bg-gradient-to-r from-[#6366f1] to-[#a5b4fc]" />
                  )}
                </div>
              </div>
            )}

            {/* Install Error Box */}
            {ffmpegInstall.status === 'error' && ffmpegInstall.error && (
              <div className="space-y-2 rounded-md border border-red-500/35 bg-red-500/10 p-2.5 text-xs text-red-200">
                <div className="break-words leading-relaxed">{ffmpegInstall.error}</div>
                {capabilities.wingetAvailable && (
                  <button
                    type="button"
                    onClick={() => void startFfmpegInstall({ method: 'winget' })}
                    className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#3c4152] bg-[#17191f] px-2.5 text-xs text-[#e4e7f0] transition hover:border-[#6366f1] hover:text-white"
                  >
                    <Terminal className="h-3.5 w-3.5 text-[#818cf8]" />
                    <span>{t.ffmpegInstallWingetBtn}</span>
                  </button>
                )}
              </div>
            )}

            {/* Primary One-Click Action */}
            {!isInstallingFfmpeg && !capabilities.ffmpegAvailable && (
              <button
                type="button"
                onClick={() =>
                  void startFfmpegInstall({
                    method: 'portable',
                    mirrorUrl: mirrorUrl.trim() || undefined
                  })
                }
                className="inline-flex h-8 w-full items-center justify-center gap-2 rounded-md bg-[#6366f1] px-3 text-xs font-medium text-white shadow-sm transition hover:bg-[#5254e8]"
              >
                <Download className="h-3.5 w-3.5" />
                <span>{t.ffmpegInstallPortableBtn}</span>
              </button>
            )}

            {/* Expandable Manual Path / Mirror / WinGet Fallback */}
            <div className="border-t border-[#1e2028] pt-2">
              <button
                type="button"
                onClick={() => setShowAdvancedFfmpeg(v => !v)}
                className="flex w-full items-center justify-between text-xs text-[#8b90a0] transition hover:text-white"
              >
                <span>{t.ffmpegCustomPathToggle}</span>
                {showAdvancedFfmpeg ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
              </button>

              {showAdvancedFfmpeg && (
                <div className="mt-2.5 space-y-2.5">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={manualPath}
                      onChange={e => setManualPath(e.target.value)}
                      placeholder={t.ffmpegCustomPathPlaceholder}
                      className="h-7 min-w-0 flex-1 rounded-md border border-[#252832] bg-[#0b0c10] px-2.5 font-mono text-xs text-white placeholder-[#5c6275] outline-none focus:border-[#6366f1]"
                    />
                    <button
                      type="button"
                      disabled={savingPath}
                      onClick={() => void handleSaveManualPath()}
                      className="inline-flex h-7 shrink-0 items-center rounded-md border border-[#343846] bg-[#1a1d26] px-2.5 text-xs font-medium text-[#eceef4] transition hover:border-[#6366f1] hover:text-white disabled:opacity-45"
                    >
                      {t.ffmpegSavePathBtn}
                    </button>
                    {capabilities.customFfmpegPath && (
                      <button
                        type="button"
                        disabled={savingPath}
                        onClick={() => {
                          setManualPath('');
                          void configureFfmpegPath('');
                        }}
                        className="inline-flex h-7 shrink-0 items-center rounded-md border border-[#252832] bg-[#14161c] px-2 text-xs text-[#8b90a0] hover:text-white"
                      >
                        {t.ffmpegClearPathBtn}
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      type="text"
                      value={mirrorUrl}
                      onChange={e => setMirrorUrl(e.target.value)}
                      placeholder={t.ffmpegMirrorPlaceholder}
                      className="h-7 min-w-0 flex-1 rounded-md border border-[#252832] bg-[#0b0c10] px-2.5 font-mono text-xs text-white placeholder-[#5c6275] outline-none focus:border-[#6366f1]"
                    />
                    {capabilities.ffmpegAvailable && (
                      <button
                        type="button"
                        disabled={isInstallingFfmpeg}
                        onClick={() =>
                          void startFfmpegInstall({
                            method: 'portable',
                            mirrorUrl: mirrorUrl.trim() || undefined
                          })
                        }
                        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-[#2c303e] bg-[#17191f] px-2.5 text-xs text-[#cfd3e0] transition hover:border-[#6366f1] hover:text-white disabled:opacity-45"
                      >
                        <Download className="h-3 w-3" />
                        <span>{t.ffmpegReinstallPortableBtn}</span>
                      </button>
                    )}
                    {capabilities.wingetAvailable && (
                      <button
                        type="button"
                        disabled={isInstallingFfmpeg}
                        onClick={() => void startFfmpegInstall({ method: 'winget' })}
                        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-[#2c303e] bg-[#17191f] px-2.5 text-xs text-[#cfd3e0] transition hover:border-[#6366f1] hover:text-white disabled:opacity-45"
                      >
                        <Terminal className="h-3 w-3 text-[#818cf8]" />
                        <span>{t.ffmpegInstallWingetBtn}</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Workspace & Stage Defaults */}
        <section className="space-y-2.5">
          <div className="flex items-center gap-1.5 text-[0.6875rem] font-semibold uppercase tracking-wider text-[#7a8094]">
            <Monitor className="h-3.5 w-3.5 text-[#818cf8]" />
            <span>{t.settingsWorkspace}</span>
          </div>

          <div className="space-y-2.5 rounded-lg border border-[#252832] bg-[#101218] p-3">
            {/* Preview Quality */}
            <div className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-1.5 text-xs text-[#cfd3e0]">
                <Sliders className="h-3.5 w-3.5 text-[#7a8094]" />
                <span>{t.settingsDefaultQuality}</span>
              </span>
              <div className="inline-flex rounded-md border border-[#252832] bg-[#17191f] p-0.5">
                {QUALITY_OPTIONS.map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPreviewQuality(opt.id)}
                    className={`rounded px-2 py-0.5 text-xs transition ${
                      previewQuality === opt.id ? 'bg-[#6366f1]/25 text-[#c7d2fe]' : 'text-[#8b90a0] hover:text-white'
                    }`}
                  >
                    {opt.key ? t[opt.key] : opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Stage Background */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-[#cfd3e0]">{t.settingsDefaultBg}</span>
              <div className="flex flex-wrap items-center gap-1">
                {BG_OPTIONS.map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setBgMode(opt.id)}
                    className={`rounded-md border px-2 py-0.5 text-xs transition ${
                      bgMode === opt.id
                        ? 'border-[#6366f1] bg-[#6366f1]/20 text-[#c7d2fe]'
                        : 'border-[#252832] bg-[#17191f] text-[#8b90a0] hover:text-white'
                    }`}
                  >
                    {t[opt.key]}
                  </button>
                ))}
              </div>
            </div>

            {/* Panel Layout Reset */}
            <div className="flex items-center justify-between gap-3 border-t border-[#1e2028] pt-2.5">
              <span className="inline-flex items-center gap-1.5 text-xs text-[#cfd3e0]">
                <LayoutPanelLeft className="h-3.5 w-3.5 text-[#7a8094]" />
                <span>{t.settingsPanelLayout}</span>
              </span>
              <button
                type="button"
                onClick={resetPanelLayout}
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#2c303e] bg-[#17191f] px-2.5 text-xs text-[#d6d9e4] transition hover:border-[#4b5166] hover:text-white"
              >
                <RotateCcw className="h-3 w-3" />
                <span>{t.settingsResetLayout}</span>
              </button>
            </div>
          </div>
        </section>

        {/* Keyboard Shortcuts Reference */}
        <section className="space-y-2">
          <div className="flex items-center gap-1.5 text-[0.6875rem] font-semibold uppercase tracking-wider text-[#7a8094]">
            <Keyboard className="h-3.5 w-3.5 text-[#818cf8]" />
            <span>{t.settingsShortcuts}</span>
          </div>

          <div className="grid grid-cols-1 gap-1.5 rounded-lg border border-[#252832] bg-[#101218] p-2.5 sm:grid-cols-2">
            {shortcuts.map(item => (
              <div
                key={item.keys}
                className="flex items-center justify-between gap-2 rounded bg-[#161820] px-2.5 py-1.5 text-xs"
              >
                <span className="truncate text-[#9ea3b4]">{item.desc}</span>
                <kbd className="shrink-0 rounded border border-[#2e3240] bg-[#0e1014] px-1.5 py-0.5 font-mono text-[0.6875rem] text-[#c7d2fe]">
                  {item.keys}
                </kbd>
              </div>
            ))}
          </div>
        </section>
      </div>
    </ModalShell>
  );
};
