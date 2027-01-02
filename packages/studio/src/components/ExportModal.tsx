import React, { useEffect, useMemo, useState } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import {
  Camera,
  Download,
  FileAudio,
  FolderOpen,
  History,
  Images,
  Layers,
  Square,
  Trash2,
  Video
} from 'lucide-react';
import type {
  BatchExportItem,
  ExportFps,
  ExportQualityPreset,
  ExportScale,
  ExportVideoContainer,
  Mp4Codec,
  WebmCodec
} from '@snoakari/core';
import { I18N, formatBytes, tLabel } from '../i18n/index.js';
import { studioEngine } from '../engine/controller.js';
import { findLoadedClip, useStudioStore } from '../store/useStudioStore.js';
import { StudioSelect } from './StudioSelect.js';
import { ModalShell } from './ui/ModalShell.js';

export const ExportModal: React.FC = () => {
  const open = useStudioStore(s => s.exportModalOpen);
  const setOpen = useStudioStore(s => s.setExportModalOpen);
  const lang = useStudioStore(s => s.lang);
  const workspaceMode = useStudioStore(s => s.workspaceMode);
  const scenes = useStudioStore(s => s.scenes);
  const activeKey = useStudioStore(s => s.activeKey);
  const compositions = useStudioStore(s => s.compositions);
  const activeCompositionKey = useStudioStore(s => s.activeCompositionKey);
  const activeProjectFilter = useStudioStore(s => s.activeProjectFilter);
  const presetsByScene = useStudioStore(s => s.presetsByScene);
  const bgMode = useStudioStore(s => s.bgMode);
  const backdrop = useStudioStore(s => s.backdrop);
  const logicalW = useStudioStore(s => s.logicalW);
  const logicalH = useStudioStore(s => s.logicalH);
  const duration = useStudioStore(s => s.duration);
  const sfxEnabled = useStudioStore(s => s.sfxEnabled);
  const setSfxEnabled = useStudioStore(s => s.setSfxEnabled);
  const sfxVolume = useStudioStore(s => s.sfxVolume);
  const setSfxVolume = useStudioStore(s => s.setSfxVolume);

  const exportContainer = useStudioStore(s => s.exportContainer);
  const setExportContainer = useStudioStore(s => s.setExportContainer);
  const mp4Codec = useStudioStore(s => s.mp4Codec);
  const setMp4Codec = useStudioStore(s => s.setMp4Codec);
  const codec = useStudioStore(s => s.codec);
  const setCodec = useStudioStore(s => s.setCodec);
  const exportFps = useStudioStore(s => s.exportFps);
  const setExportFps = useStudioStore(s => s.setExportFps);
  const exportQuality = useStudioStore(s => s.exportQuality);
  const setExportQuality = useStudioStore(s => s.setExportQuality);
  const exportScale = useStudioStore(s => s.exportScale);
  const setExportScale = useStudioStore(s => s.setExportScale);
  const exportRangeEnabled = useStudioStore(s => s.exportRangeEnabled);
  const setExportRangeEnabled = useStudioStore(s => s.setExportRangeEnabled);
  const exportRangeStart = useStudioStore(s => s.exportRangeStart);
  const exportRangeEnd = useStudioStore(s => s.exportRangeEnd);
  const setExportRange = useStudioStore(s => s.setExportRange);

  const capabilities = useStudioStore(s => s.capabilities);
  const setSettingsModalOpen = useStudioStore(s => s.setSettingsModalOpen);
  const exportHistory = useStudioStore(s => s.exportHistory);
  const isExporting = useStudioStore(s => s.isExporting);
  const exportProgress = useStudioStore(s => s.exportProgress);
  const batchExportProgress = useStudioStore(s => s.batchExportProgress);
  const lastExport = useStudioStore(s => s.lastExport);
  const startExport = useStudioStore(s => s.startExport);
  const exportStillPng = useStudioStore(s => s.exportStillPng);
  const startBatchExport = useStudioStore(s => s.startBatchExport);
  const cancelExport = useStudioStore(s => s.cancelExport);
  const revealLastExport = useStudioStore(s => s.revealLastExport);
  const revealExportPath = useStudioStore(s => s.revealExportPath);
  const deleteExportItem = useStudioStore(s => s.deleteExportItem);

  const [batchMode, setBatchMode] = useState<'presets' | 'clips'>('presets');
  const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>([]);

  const t = I18N[lang];
  const isCompose = workspaceMode === 'compose';
  const activeRec = findLoadedClip(scenes, activeKey);
  const activeSpec = activeRec?.spec ?? null;
  const activeComp = isCompose
    ? compositions.find(c => c.scopeKey === activeCompositionKey) ?? null
    : null;
  const hasExportableTarget = isCompose ? Boolean(activeComp) : Boolean(activeSpec);
  const activePresets = useMemo(
    () => (activeKey ? presetsByScene[activeKey] || [] : []),
    [activeKey, presetsByScene]
  );

  const batchCandidates = useMemo<BatchExportItem[]>(() => {
    if (batchMode === 'presets') {
      if (!activeRec) return [];
      const list: BatchExportItem[] = [
        {
          id: '__current__',
          label: t.batchCurrentParams,
          scopeKey: activeRec.info.scopeKey,
          fileNameSuffix: 'current'
        }
      ];
      for (const p of activePresets) {
        list.push({
          id: `preset:${p.name}`,
          label: p.name,
          scopeKey: activeRec.info.scopeKey,
          presetName: p.name,
          fileNameSuffix: p.name
        });
      }
      return list;
    }

    const scoped =
      activeProjectFilter === '__all__'
        ? scenes
        : activeProjectFilter === '__common__'
          ? scenes.filter(s => s.info.projectId === null)
          : scenes.filter(s => s.info.projectId === activeProjectFilter);
    return scoped.map(({ info, spec }) => ({
      id: `clip:${info.scopeKey}`,
      label: tLabel(spec.meta.name, lang) || info.id,
      scopeKey: info.scopeKey
    }));
  }, [batchMode, activeRec, activePresets, activeProjectFilter, scenes, lang, t.batchCurrentParams]);

  useEffect(() => {
    if (open) {
      if (batchMode === 'presets' && activePresets.length > 0) {
        setSelectedBatchIds(activePresets.map(p => `preset:${p.name}`));
      } else {
        setSelectedBatchIds(batchCandidates.map(c => c.id));
      }
    }
  }, [open, batchMode, activeKey, activePresets.length, batchCandidates.length]);

  const toggleBatchId = (id: string) => {
    setSelectedBatchIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };
  const hasSceneAudio = isCompose
    ? Boolean(activeComp && activeComp.tracks.some(tr => tr.enabled && !tr.muted && tr.items.some(it => it.enabled !== false && !it.muted)))
    : typeof activeSpec?.scheduleAudio === 'function' || typeof activeSpec?.scheduleAudioWindow === 'function';
  const hasBackdropBaked = Boolean(!isCompose && backdrop.enabled && backdrop.source && backdrop.includeInExport);
  const hasBackdropAudio = Boolean(
    hasBackdropBaked && backdrop.kind === 'video' && !backdrop.muted && backdrop.volume > 0
  );
  const hasAudio = hasSceneAudio || hasBackdropAudio;

  const outW = Math.max(2, Math.round((logicalW * exportScale) / 2) * 2);
  const outH = Math.max(2, Math.round((logicalH * exportScale) / 2) * 2);

  const formatOptions = useMemo(() => {
    const list: Array<{ value: ExportVideoContainer; label: string }> = [
      { value: 'mp4', label: 'MP4' },
      { value: 'webm', label: bgMode === 'checker' ? 'WebM Alpha' : 'WebM' }
    ];
    if (capabilities.proresSupported) {
      list.push({ value: 'prores-mov', label: 'ProRes 4444' });
    }
    if (capabilities.ffmpegAvailable) {
      list.push({ value: 'gif', label: 'GIF' });
    }
    return list;
  }, [bgMode, capabilities.proresSupported, capabilities.ffmpegAvailable]);

  const fpsOptions = useMemo(
    () => [
      { value: '15', label: '15 fps' },
      { value: '24', label: '24 fps' },
      { value: '25', label: '25 fps' },
      { value: '30', label: '30 fps' },
      { value: '60', label: '60 fps' }
    ],
    []
  );

  const qualityOptions = useMemo(
    () => [
      { value: 'medium', label: t.qualMedium },
      { value: 'high', label: t.qualHigh },
      { value: 'very-high', label: t.qualVeryHigh }
    ],
    [t]
  );

  const scaleOptions = useMemo(
    () => [
      { value: '0.5', label: '0.5x' },
      { value: '1', label: '1x' },
      { value: '2', label: '2x' }
    ],
    []
  );

  const codecOptions = useMemo(
    () =>
      exportContainer === 'mp4'
        ? [
            { value: 'avc', label: t.codecAvc },
            { value: 'hevc', label: t.codecHevc }
          ]
        : [
            { value: 'vp8', label: t.codecVp8 },
            { value: 'vp9', label: t.codecVp9 }
          ],
    [exportContainer, t]
  );

  const primaryFormatLabel = (() => {
    if (exportContainer === 'mp4') return `MP4 (${mp4Codec === 'hevc' ? 'H.265' : 'H.264'})`;
    if (exportContainer === 'prores-mov') return 'ProRes 4444 (.mov)';
    if (exportContainer === 'gif') return bgMode === 'checker' ? 'GIF Alpha (.gif)' : 'GIF (.gif)';
    return bgMode === 'checker' ? `WebM ${t.bgModeLabels.checker}` : `WebM (${t.bgModeLabels[bgMode]})`;
  })();

  const effectiveExportFps = exportContainer === 'gif' ? Math.min(30, exportFps) : exportFps;
  const primarySpecText = `${outW}×${outH} · ${effectiveExportFps}fps`;
  const pct =
    exportProgress && exportProgress.totalFrames > 0
      ? Math.min(100, Math.round((exportProgress.currentFrame / exportProgress.totalFrames) * 100))
      : 0;
  const selectedBatchItems = batchCandidates.filter(c => selectedBatchIds.includes(c.id));

  return (
    <ModalShell open={open} onOpenChange={setOpen} title={t.exportTitle} maxWidthClass="max-w-lg">
      <Tabs.Root defaultValue="render" className="flex flex-col gap-3">
        <Tabs.List className="grid grid-cols-3 gap-1 rounded-lg border border-[#252832] bg-[#0c0d10] p-1">
          <Tabs.Trigger
            value="render"
            className="flex h-7 items-center justify-center gap-1.5 rounded-md text-xs font-medium text-[#8b90a0] transition hover:text-white data-[state=active]:bg-[#1e212b] data-[state=active]:text-white"
          >
            <Video className="h-3.5 w-3.5" />
            <span>{t.exportTabRender}</span>
          </Tabs.Trigger>
          <Tabs.Trigger
            value="batch"
            className="flex h-7 items-center justify-center gap-1.5 rounded-md text-xs font-medium text-[#8b90a0] transition hover:text-white data-[state=active]:bg-[#1e212b] data-[state=active]:text-white"
          >
            <Layers className="h-3.5 w-3.5" />
            <span>{t.exportTabBatch}</span>
          </Tabs.Trigger>
          <Tabs.Trigger
            value="history"
            className="flex h-7 items-center justify-center gap-1.5 rounded-md text-xs font-medium text-[#8b90a0] transition hover:text-white data-[state=active]:bg-[#1e212b] data-[state=active]:text-white"
          >
            <History className="h-3.5 w-3.5" />
            <span>{t.recentExports(exportHistory.length)}</span>
          </Tabs.Trigger>
        </Tabs.List>

        <Tabs.Content value="render" className="flex flex-col gap-3 outline-none">
          {/* Format switch */}
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-[#8b90a0]">{t.formatLabel}</span>
            <div className="grid grid-flow-col gap-1 rounded-lg border border-[#252832] bg-[#0c0d10] p-1">
              {formatOptions.map(opt => (
                <button
                  key={opt.value}
                  type="button"
                  disabled={isExporting}
                  onClick={() => setExportContainer(opt.value)}
                  className={`h-7 rounded-md text-xs font-medium transition disabled:opacity-45 ${
                    exportContainer === opt.value
                      ? 'bg-[#6366f1]/22 text-[#c7d2fe]'
                      : 'text-[#8b90a0] hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {exportContainer === 'mp4' && bgMode === 'checker' && (
            <div className="rounded-lg border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-xs leading-relaxed text-amber-200">
              {t.mp4AlphaHint}
            </div>
          )}

          {exportContainer === 'prores-mov' && (
            <div className="rounded-lg border border-indigo-400/25 bg-indigo-500/10 px-3 py-2 text-xs leading-relaxed text-indigo-200">
              {t.proresPlayerHint}
            </div>
          )}

          {exportContainer === 'gif' && (
            <div className="rounded-lg border border-indigo-400/25 bg-indigo-500/10 px-3 py-2 text-xs leading-relaxed text-indigo-200">
              {t.gifFormatHint}
            </div>
          )}

          {hasBackdropBaked && (
            <div className="rounded-lg border border-emerald-400/25 bg-emerald-400/10 px-3 py-2 text-xs leading-relaxed text-emerald-200">
              {t.exportBackdropBakedHint}
            </div>
          )}

          {/* FPS / Quality / Scale */}
          <div className="grid grid-cols-3 gap-2">
            <div className="flex flex-col gap-1">
              <span className="text-xs text-[#8b90a0]">{t.fpsLabel}</span>
              <StudioSelect
                value={String(exportFps)}
                options={fpsOptions}
                disabled={isExporting}
                compact
                onChange={v => setExportFps(Number(v) as ExportFps)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-xs text-[#8b90a0]">{t.qualityLabel}</span>
              <StudioSelect
                value={exportQuality}
                options={qualityOptions}
                disabled={isExporting || exportContainer === 'prores-mov' || exportContainer === 'gif'}
                compact
                onChange={v => setExportQuality(v as ExportQualityPreset)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-xs text-[#8b90a0]">{t.scaleLabel}</span>
              <StudioSelect
                value={String(exportScale)}
                options={scaleOptions}
                disabled={isExporting}
                compact
                onChange={v => setExportScale(Number(v) as ExportScale)}
              />
            </div>
          </div>

          {/* Codec */}
          {exportContainer !== 'prores-mov' && exportContainer !== 'gif' && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-[#8b90a0]">{t.codecLabel}</span>
              <div className="w-60">
                <StudioSelect
                  value={exportContainer === 'mp4' ? mp4Codec : codec}
                  options={codecOptions}
                  disabled={isExporting}
                  compact
                  onChange={val => {
                    if (exportContainer === 'mp4') setMp4Codec(val as Mp4Codec);
                    else setCodec(val as WebmCodec);
                  }}
                />
              </div>
            </div>
          )}

          {/* Range box */}
          <div className="flex flex-col gap-2 rounded-lg border border-[#252832] bg-[#17191f] p-2.5">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-[#eceef4]">
              <input
                type="checkbox"
                checked={exportRangeEnabled}
                disabled={isExporting}
                onChange={e => setExportRangeEnabled(e.target.checked)}
                className="accent-[#6366f1]"
              />
              <span>{t.rangeToggle}</span>
            </label>

            {exportRangeEnabled && (
              <div className="grid grid-cols-2 gap-3 pt-1">
                <div className="flex flex-col gap-1">
                  <span className="text-[0.6875rem] text-[#8b90a0]">{t.rangeIn}</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={0}
                      max={Math.max(0, duration - 0.1)}
                      step={0.1}
                      value={exportRangeStart}
                      disabled={isExporting}
                      onChange={e => setExportRange(parseFloat(e.target.value), exportRangeEnd)}
                      className="h-7 flex-1 rounded border border-[#252832] bg-[#0c0d10] px-2 font-mono text-xs text-white outline-none focus:border-[#6366f1]"
                    />
                    <button
                      type="button"
                      disabled={isExporting}
                      onClick={() => setExportRange(studioEngine.getCurrentTime(), exportRangeEnd)}
                      className="text-xs text-[#818cf8] hover:underline"
                    >
                      {t.setCurrent}
                    </button>
                  </div>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-[0.6875rem] text-[#8b90a0]">{t.rangeOut}</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={0.1}
                      max={duration}
                      step={0.1}
                      value={exportRangeEnd}
                      disabled={isExporting}
                      onChange={e => setExportRange(exportRangeStart, parseFloat(e.target.value))}
                      className="h-7 flex-1 rounded border border-[#252832] bg-[#0c0d10] px-2 font-mono text-xs text-white outline-none focus:border-[#6366f1]"
                    />
                    <button
                      type="button"
                      disabled={isExporting}
                      onClick={() => setExportRange(exportRangeStart, studioEngine.getCurrentTime())}
                      className="text-xs text-[#818cf8] hover:underline"
                    >
                      {t.setCurrent}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Audio box */}
          {hasAudio && (
            <div className="flex flex-col gap-2 rounded-lg border border-[#252832] bg-[#17191f] p-2.5">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-[#eceef4]">
                <input
                  type="checkbox"
                  checked={sfxEnabled}
                  onChange={e => setSfxEnabled(e.target.checked)}
                  className="accent-[#6366f1]"
                />
                <span>{t.enableAudio}</span>
              </label>
              <div className="flex items-center gap-2 text-xs text-[#8b90a0]">
                <span className="shrink-0">{t.volume}</span>
                <input
                  type="range"
                  className="studio-range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={sfxVolume}
                  onChange={e => setSfxVolume(parseFloat(e.target.value))}
                />
                <span className="tabular-nums w-8 text-right font-mono">{Math.round(sfxVolume * 100)}%</span>
              </div>
            </div>
          )}

          {/* Compose transparent overlay workflow tip */}
          {isCompose && (
            <div className="rounded-lg border border-[#6366f1]/35 bg-[#6366f1]/10 px-3 py-2 text-xs text-[#c7d2fe]">
              {t.composeExportTransparentTip}
            </div>
          )}

          {/* Primary Action or Progress */}
          {!isExporting ? (
            <button
              type="button"
              disabled={!hasExportableTarget}
              onClick={() => void startExport(exportContainer)}
              className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-[#6366f1] text-xs font-semibold text-white shadow transition hover:bg-[#5254e8] disabled:opacity-45"
            >
              <Download className="h-4 w-4" />
              <span>{t.exportVideoPrimary(primaryFormatLabel, primarySpecText)}</span>
            </button>
          ) : (
            <div className="flex flex-col gap-2 rounded-lg border border-[#6366f1]/40 bg-[#17191f] p-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="tabular-nums font-mono font-bold text-[#a5b4fc]">{pct}%</span>
                <span className="tabular-nums flex-1 text-right font-mono text-xs text-[#8b90a0]">
                  {exportProgress && exportProgress.fps > 0
                    ? `${exportProgress.fps.toFixed(1)} fps · ETA ${exportProgress.etaSec.toFixed(1)}s`
                    : exportProgress?.phase ?? ''}
                </span>
                <button
                  type="button"
                  onClick={cancelExport}
                  className="inline-flex h-6 items-center gap-1 rounded border border-red-500/40 bg-red-500/15 px-2 text-xs text-red-200 hover:bg-red-500/30"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                  <span>{t.cancelExport}</span>
                </button>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0c0d10]">
                <div
                  className="h-full bg-gradient-to-r from-[#6366f1] to-[#a5b4fc] transition-[width] duration-100"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          )}

          {/* Secondary Export Buttons */}
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              disabled={!hasExportableTarget || isExporting}
              onClick={() => void exportStillPng()}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-[#252832] bg-[#17191f] px-2 text-xs text-[#d6d9e4] transition hover:border-[#3c4152] hover:text-white disabled:opacity-40"
            >
              <Camera className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{t.exportStillPng}</span>
            </button>
            <button
              type="button"
              disabled={!hasExportableTarget || isExporting}
              onClick={() => void startExport('png-sequence')}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-[#252832] bg-[#17191f] px-2 text-xs text-[#d6d9e4] transition hover:border-[#3c4152] hover:text-white disabled:opacity-40"
            >
              <Images className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{t.exportPngSeq(exportFps)}</span>
            </button>
            <button
              type="button"
              disabled={!hasExportableTarget || !hasAudio || isExporting}
              onClick={() => void startExport('wav')}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-[#252832] bg-[#17191f] px-2 text-xs text-[#d6d9e4] transition hover:border-[#3c4152] hover:text-white disabled:opacity-40"
            >
              <FileAudio className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{t.exportWav}</span>
            </button>
          </div>

          {lastExport && !isExporting && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate font-mono text-xs text-emerald-200">{lastExport.relativePath}</div>
                <div className="tabular-nums text-[0.6875rem] text-[#8b90a0]">
                  {formatBytes(lastExport.bytes)}
                  {typeof lastExport.frameCount === 'number' ? ` · ${lastExport.frameCount}f` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void revealLastExport()}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-emerald-400/35 bg-emerald-500/15 px-2.5 text-xs text-emerald-100 hover:bg-emerald-500/25"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                <span>{t.revealInExplorer}</span>
              </button>
            </div>
          )}

          {!capabilities.ffmpegAvailable && (
            <div className="flex items-center justify-between gap-2.5 rounded-lg border border-[#2a2e3a] bg-[#101218] px-3 py-2">
              <p className="text-[0.6875rem] leading-relaxed text-[#8b90a0]">{t.ffmpegHintUnavailable}</p>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setSettingsModalOpen(true);
                }}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-[#6366f1]/45 bg-[#6366f1]/15 px-2.5 text-xs font-medium text-[#c7d2fe] transition hover:bg-[#6366f1]/30 hover:text-white"
              >
                <span>{t.ffmpegOpenSettingsBtn}</span>
              </button>
            </div>
          )}
        </Tabs.Content>

        <Tabs.Content value="batch" className="flex flex-col gap-3 outline-none">
          {/* Batch Mode Switch */}
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex rounded-lg border border-[#252832] bg-[#0c0d10] p-0.5">
              <button
                type="button"
                disabled={isExporting}
                onClick={() => setBatchMode('presets')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  batchMode === 'presets' ? 'bg-[#6366f1]/22 text-[#c7d2fe]' : 'text-[#8b90a0] hover:text-white'
                }`}
              >
                {t.batchModePresets}
              </button>
              <button
                type="button"
                disabled={isExporting}
                onClick={() => setBatchMode('clips')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  batchMode === 'clips' ? 'bg-[#6366f1]/22 text-[#c7d2fe]' : 'text-[#8b90a0] hover:text-white'
                }`}
              >
                {t.batchModeClips}
              </button>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                disabled={isExporting}
                onClick={() => setSelectedBatchIds(batchCandidates.map(c => c.id))}
                className="text-[#818cf8] hover:underline disabled:opacity-40"
              >
                {t.batchSelectAll}
              </button>
              <button
                type="button"
                disabled={isExporting}
                onClick={() => setSelectedBatchIds([])}
                className="text-[#8b90a0] hover:text-white disabled:opacity-40"
              >
                {t.batchSelectNone}
              </button>
            </div>
          </div>

          {/* Checklist */}
          <div className="flex max-h-52 flex-col gap-1 overflow-y-auto rounded-lg border border-[#252832] bg-[#0e1014] p-2">
            {batchMode === 'presets' && activePresets.length === 0 ? (
              <div className="py-5 text-center text-xs text-[#7a8094]">{t.batchEmptyPresets}</div>
            ) : batchCandidates.length === 0 ? (
              <div className="py-5 text-center text-xs text-[#7a8094]">{t.batchEmptyClips}</div>
            ) : (
              batchCandidates.map(item => {
                const checked = selectedBatchIds.includes(item.id);
                return (
                  <label
                    key={item.id}
                    className={`flex cursor-pointer items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs transition ${
                      checked
                        ? 'border-[#6366f1]/45 bg-[#6366f1]/12 text-[#eceef4]'
                        : 'border-transparent bg-[#15171e] text-[#9ea3b4] hover:border-[#2a2e3a]'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={isExporting}
                        onChange={() => toggleBatchId(item.id)}
                        className="accent-[#6366f1]"
                      />
                      <span className="truncate font-medium">{item.label}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[0.6875rem] text-[#7a8094]">
                      {item.presetName ? 'Preset' : item.scopeKey}
                    </span>
                  </label>
                );
              })
            )}
          </div>

          {/* Batch Format Summary */}
          <div className="flex items-center justify-between rounded-lg border border-[#252832] bg-[#15171e] px-3 py-2 text-xs text-[#9ea3b4]">
            <span>{t.formatLabel}</span>
            <span className="font-mono text-[#c7d2fe]">
              {primaryFormatLabel} · {primarySpecText}
            </span>
          </div>

          {/* Batch Action or Progress */}
          {!isExporting ? (
            <button
              type="button"
              disabled={selectedBatchItems.length === 0}
              onClick={() => void startBatchExport(selectedBatchItems, exportContainer)}
              className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-[#6366f1] text-xs font-semibold text-white shadow transition hover:bg-[#5254e8] disabled:opacity-45"
            >
              <Layers className="h-4 w-4" />
              <span>{t.batchStartBtn(selectedBatchItems.length, primaryFormatLabel)}</span>
            </button>
          ) : (
            <div className="flex flex-col gap-2 rounded-lg border border-[#6366f1]/40 bg-[#17191f] p-3">
              {batchExportProgress && (
                <div className="truncate text-xs font-medium text-[#e2e6f5]">
                  {t.batchProgressLabel(
                    batchExportProgress.currentIndex,
                    batchExportProgress.totalJobs,
                    batchExportProgress.currentLabel
                  )}
                </div>
              )}
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="tabular-nums font-mono font-bold text-[#a5b4fc]">{pct}%</span>
                <span className="tabular-nums flex-1 text-right font-mono text-xs text-[#8b90a0]">
                  {exportProgress && exportProgress.fps > 0
                    ? `${exportProgress.fps.toFixed(1)} fps · ETA ${exportProgress.etaSec.toFixed(1)}s`
                    : exportProgress?.phase ?? ''}
                </span>
                <button
                  type="button"
                  onClick={cancelExport}
                  className="inline-flex h-6 items-center gap-1 rounded border border-red-500/40 bg-red-500/15 px-2 text-xs text-red-200 hover:bg-red-500/30"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                  <span>{t.cancelExport}</span>
                </button>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0c0d10]">
                <div
                  className="h-full bg-gradient-to-r from-[#6366f1] to-[#a5b4fc] transition-[width] duration-100"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          )}
        </Tabs.Content>

        <Tabs.Content value="history" className="outline-none">
          {exportHistory.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#6f7588]">{t.noExportsYet}</div>
          ) : (
            <div className="flex max-h-80 flex-col gap-1.5 overflow-y-auto pr-1">
              {exportHistory.map(item => (
                <div
                  key={item.name}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[#252832] bg-[#0e1014] px-3 py-2"
                >
                  <div className="min-w-0 flex-1" title={item.outputPath}>
                    <div className="truncate font-mono text-xs text-[#eceef4]">{item.name}</div>
                    <div className="tabular-nums text-[0.6875rem] text-[#7a8094]">
                      {formatBytes(item.bytes)}
                      {typeof item.frameCount === 'number' ? ` · ${item.frameCount}f` : ''}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void revealExportPath(item.outputPath)}
                      className="inline-flex h-6 items-center gap-1 rounded border border-[#2a2e3a] bg-[#17191f] px-2 text-xs text-[#c7cbd8] hover:text-white"
                    >
                      <FolderOpen className="h-3 w-3" />
                      <span>{t.revealShort}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteExportItem(item.name)}
                      className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#2a2e3a] bg-[#17191f] text-[#8b90a0] hover:border-red-500/40 hover:text-red-300"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Tabs.Content>
      </Tabs.Root>
    </ModalShell>
  );
};
