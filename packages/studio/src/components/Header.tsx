import React, { useMemo } from 'react';
import {
  Download,
  Eye,
  Film,
  Folder,
  Globe,
  Layers,
  PanelLeft,
  PanelRight,
  Search,
  Settings,
  Square
} from 'lucide-react';
import { I18N, RES_PRESETS, tLabel } from '../i18n/index.js';
import { findLoadedClip, useStudioStore } from '../store/useStudioStore.js';
import { StudioSelect } from './StudioSelect.js';

export const Header: React.FC = () => {
  const lang = useStudioStore(s => s.lang);
  const setLang = useStudioStore(s => s.setLang);
  const workspaceMode = useStudioStore(s => s.workspaceMode);
  const setWorkspaceMode = useStudioStore(s => s.setWorkspaceMode);
  const projects = useStudioStore(s => s.projects);
  const scenes = useStudioStore(s => s.scenes);
  const activeKey = useStudioStore(s => s.activeKey);
  const compositions = useStudioStore(s => s.compositions);
  const activeCompositionKey = useStudioStore(s => s.activeCompositionKey);
  const resPresetId = useStudioStore(s => s.resPresetId);
  const customW = useStudioStore(s => s.customW);
  const customH = useStudioStore(s => s.customH);
  const logicalW = useStudioStore(s => s.logicalW);
  const logicalH = useStudioStore(s => s.logicalH);
  const setResPresetId = useStudioStore(s => s.setResPresetId);
  const setCustomResolution = useStudioStore(s => s.setCustomResolution);
  const obsMode = useStudioStore(s => s.obsMode);
  const setObsMode = useStudioStore(s => s.setObsMode);
  const leftCollapsed = useStudioStore(s => s.leftCollapsed);
  const rightCollapsed = useStudioStore(s => s.rightCollapsed);
  const toggleLeftCollapsed = useStudioStore(s => s.toggleLeftCollapsed);
  const toggleRightCollapsed = useStudioStore(s => s.toggleRightCollapsed);
  const isExporting = useStudioStore(s => s.isExporting);
  const exportProgress = useStudioStore(s => s.exportProgress);
  const setExportModalOpen = useStudioStore(s => s.setExportModalOpen);
  const cancelExport = useStudioStore(s => s.cancelExport);
  const setCommandPaletteOpen = useStudioStore(s => s.setCommandPaletteOpen);
  const setSettingsModalOpen = useStudioStore(s => s.setSettingsModalOpen);

  const t = I18N[lang];
  const isCompose = workspaceMode === 'compose';
  const activeRec = findLoadedClip(scenes, activeKey);
  const activeSpec = activeRec?.spec ?? null;
  const activeComp = compositions.find(c => c.scopeKey === activeCompositionKey) ?? null;
  const activeProjId = isCompose ? activeComp?.projectId ?? null : activeRec?.info.projectId ?? null;
  const activeProj = activeProjId ? projects.find(p => p.id === activeProjId) : null;
  const activeBreadcrumbTitle = isCompose
    ? activeComp?.name || t.composeEmptyTitle
    : activeSpec
      ? tLabel(activeSpec.meta.name, lang) || activeRec?.info.id
      : '—';
  const hasExportableTarget = isCompose ? Boolean(activeComp) : Boolean(activeSpec);
  const locked = !isCompose && Boolean(activeSpec?.meta.lockAspect);

  const resOptions = useMemo(
    () =>
      RES_PRESETS.map(p => ({
        value: p.id,
        label: p.labelKey ? t[p.labelKey] : tLabel(p.label, lang)
      })),
    [lang, t]
  );

  const pct =
    exportProgress && exportProgress.totalFrames > 0
      ? Math.min(100, Math.round((exportProgress.currentFrame / exportProgress.totalFrames) * 100))
      : 0;

  return (
    <header
      data-obs-hide="true"
      className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[#252832] bg-[#111216] px-3 select-none"
    >
      {/* Left: Brand + Panel toggle + Quick Switcher */}
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          onClick={toggleLeftCollapsed}
          title="Toggle Left Panel"
          className={`inline-flex h-7 w-7 items-center justify-center rounded-md border transition ${
            leftCollapsed
              ? 'border-[#252832] bg-[#17191f] text-[#8b90a0] hover:text-white'
              : 'border-transparent text-[#a1a6b8] hover:bg-[#1b1d24] hover:text-white'
          }`}
        >
          <PanelLeft className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-2">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
            <defs>
              <linearGradient id="snoakariGrad" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#ffffff" />
                <stop offset="100%" stopColor="#818cf8" />
              </linearGradient>
            </defs>
            <rect
              x="4.5"
              y="4.5"
              width="15"
              height="15"
              rx="2.5"
              transform="rotate(45 12 12)"
              stroke="url(#snoakariGrad)"
              strokeWidth="1.7"
            />
            <rect x="9.5" y="9.5" width="5" height="5" rx="1" transform="rotate(45 12 12)" fill="url(#snoakariGrad)" />
          </svg>
          <span className="hidden text-sm font-semibold tracking-tight text-white sm:inline">SnoAkari</span>
        </div>

        {/* Top-Level Workspace Switcher: Clip Workshop | Compose Station */}
        <div
          role="tablist"
          aria-label="Workspace Mode"
          className="inline-flex items-center rounded-lg border border-[#252832] bg-[#0b0c10] p-0.5 text-xs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={!isCompose}
            onClick={() => void setWorkspaceMode('clips')}
            className={`inline-flex h-6 items-center gap-1.5 rounded-md px-2.5 font-medium transition ${
              !isCompose
                ? 'bg-[#6366f1]/24 text-white shadow-sm'
                : 'text-[#8b90a0] hover:text-white'
            }`}
          >
            <Film className="h-3.5 w-3.5 text-[#a5b4fc]" />
            <span>{t.workspaceClips}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isCompose}
            onClick={() => void setWorkspaceMode('compose')}
            className={`inline-flex h-6 items-center gap-1.5 rounded-md px-2.5 font-medium transition ${
              isCompose
                ? 'bg-[#6366f1]/24 text-white shadow-sm'
                : 'text-[#8b90a0] hover:text-white'
            }`}
          >
            <Layers className="h-3.5 w-3.5 text-[#a5b4fc]" />
            <span>{t.workspaceCompose}</span>
            {compositions.length > 0 && (
              <span className="tabular-nums rounded bg-[#17191f] px-1 font-mono text-[0.625rem] text-[#9ca3b8]">
                {compositions.length}
              </span>
            )}
          </button>
        </div>

        {/* Breadcrumb / Command Palette trigger */}
        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          className="flex min-w-0 max-w-[19rem] items-center gap-1.5 rounded-md border border-[#252832] bg-[#17191f] px-2.5 py-1 text-xs text-[#d6d9e4] transition hover:border-[#3c4152] hover:text-white"
        >
          {activeProj ? (
            <Folder className="h-3.5 w-3.5 shrink-0 text-[#818cf8]" />
          ) : (
            <Globe className="h-3.5 w-3.5 shrink-0 text-[#8b90a0]" />
          )}
          <span className="truncate text-[#8b90a0]">{activeProj ? activeProj.name : t.commonArea}</span>
          <span className="text-[#4a4f60]">/</span>
          <span className="truncate font-medium text-white">{activeBreadcrumbTitle}</span>
          <kbd className="ml-1 hidden rounded border border-[#2e3240] bg-[#111216] px-1 py-0.5 font-mono text-[0.6875rem] text-[#7a8094] xl:inline">
            Ctrl K
          </kbd>
          <Search className="ml-0.5 h-3 w-3 shrink-0 text-[#7a8094] xl:hidden" />
        </button>
      </div>

      {/* Center: Resolution controls */}
      <div className="hidden items-center gap-2 lg:flex">
        <StudioSelect
          value={resPresetId}
          options={resOptions}
          onChange={setResPresetId}
          disabled={locked}
          compact
          inline
          ariaLabel="Resolution"
        />
        {!locked && resPresetId === 'custom' && (
          <div className="flex items-center gap-1 text-xs text-[#8b90a0]">
            <input
              type="number"
              min={240}
              max={7680}
              step={2}
              value={customW}
              aria-label="Width"
              onChange={e => setCustomResolution(parseInt(e.target.value, 10) || 1920, customH)}
              className="h-7 w-16 rounded-md border border-[#252832] bg-[#0f1014] px-1.5 text-center font-mono text-xs text-white outline-none focus:border-[#6366f1]"
            />
            <span>×</span>
            <input
              type="number"
              min={240}
              max={7680}
              step={2}
              value={customH}
              aria-label="Height"
              onChange={e => setCustomResolution(customW, parseInt(e.target.value, 10) || 1080)}
              className="h-7 w-16 rounded-md border border-[#252832] bg-[#0f1014] px-1.5 text-center font-mono text-xs text-white outline-none focus:border-[#6366f1]"
            />
          </div>
        )}
        <span className="tabular-nums rounded-full border border-[#252832] bg-[#17191f] px-2.5 py-0.5 font-mono text-xs text-[#8b90a0]">
          {locked ? `${logicalW}×${logicalH} · ${t.resLocked}` : `${logicalW}×${logicalH}`}
        </span>
      </div>

      {/* Right: Export button / Live Progress + Clean View + Lang + Right toggle */}
      <div className="flex items-center gap-2">
        {isExporting ? (
          <div className="flex items-center gap-2 rounded-md border border-[#6366f1]/45 bg-[#6366f1]/15 px-2.5 py-1 text-xs">
            <button
              type="button"
              onClick={() => setExportModalOpen(true)}
              className="flex items-center gap-2 text-[#c7d2fe] hover:text-white"
            >
              <span className="h-2 w-2 animate-pulse rounded-full bg-red-400" />
              <span className="tabular-nums font-mono font-semibold">{pct}%</span>
              <span className="hidden font-mono text-xs text-[#a5b4fc] sm:inline">
                {exportProgress && exportProgress.fps > 0
                  ? `${exportProgress.fps.toFixed(1)}fps · ${exportProgress.etaSec.toFixed(0)}s`
                  : exportProgress?.phase}
              </span>
            </button>
            <button
              type="button"
              onClick={cancelExport}
              title={t.cancelExport}
              className="inline-flex h-5 w-5 items-center justify-center rounded bg-red-500/20 text-red-300 hover:bg-red-500/35"
            >
              <Square className="h-2.5 w-2.5 fill-current" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={!hasExportableTarget}
            onClick={() => setExportModalOpen(true)}
            className="inline-flex h-7 items-center gap-1.5 rounded-md bg-[#6366f1] px-3 text-xs font-medium text-white shadow-sm transition hover:bg-[#5254e8] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{t.exportBtn}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setObsMode(!obsMode)}
          title={t.obsMode}
          className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#252832] bg-[#17191f] px-2.5 text-xs text-[#c7cbd8] transition hover:border-[#3c4152] hover:text-white"
        >
          <Eye className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">{t.obsMode}</span>
        </button>

        <div className="inline-flex rounded-md border border-[#252832] bg-[#0f1014] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setLang('en')}
            className={`rounded px-1.5 py-0.5 font-medium transition ${
              lang === 'en' ? 'bg-[#6366f1]/22 text-[#a5b4fc]' : 'text-[#8b90a0] hover:text-white'
            }`}
          >
            EN
          </button>
          <button
            type="button"
            onClick={() => setLang('zh')}
            className={`rounded px-1.5 py-0.5 font-medium transition ${
              lang === 'zh' ? 'bg-[#6366f1]/22 text-[#a5b4fc]' : 'text-[#8b90a0] hover:text-white'
            }`}
          >
            中
          </button>
        </div>

        <button
          type="button"
          onClick={() => setSettingsModalOpen(true)}
          title={`${t.settingsTitle} (Ctrl+,)`}
          aria-label={t.settingsTitle}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#252832] bg-[#17191f] text-[#a1a6b8] transition hover:border-[#3c4152] hover:text-white"
        >
          <Settings className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={toggleRightCollapsed}
          title="Toggle Right Panel"
          className={`inline-flex h-7 w-7 items-center justify-center rounded-md border transition ${
            rightCollapsed
              ? 'border-[#252832] bg-[#17191f] text-[#8b90a0] hover:text-white'
              : 'border-transparent text-[#a1a6b8] hover:bg-[#1b1d24] hover:text-white'
          }`}
        >
          <PanelRight className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
};
