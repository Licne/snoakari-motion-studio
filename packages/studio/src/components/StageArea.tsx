import React, { useEffect, useRef, useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Grid3x3,
  Maximize2,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Volume1,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut
} from 'lucide-react';
import type { BgMode, PlaybackRate, PreviewQuality } from '@snoakari/core';
import { I18N, tLabel } from '../i18n/index.js';
import { studioEngine } from '../engine/controller.js';
import { findLoadedClip, useStudioStore } from '../store/useStudioStore.js';
import { BackdropPopover } from './BackdropPopover.js';
import { RESOURCE_DRAG_MIME } from './ResourcesPanel.js';

const BG_CHIPS: Array<{ id: BgMode; key: 'bgChecker' | 'bgDark' | 'bgLight' | 'bgGreen' | 'bgBlue' }> = [
  { id: 'checker', key: 'bgChecker' },
  { id: 'dark', key: 'bgDark' },
  { id: 'light', key: 'bgLight' },
  { id: 'green', key: 'bgGreen' },
  { id: 'blue', key: 'bgBlue' }
];

const QUALITY_CHIPS: Array<{ id: PreviewQuality; label?: string; key?: 'qualAuto' }> = [
  { id: 'auto', key: 'qualAuto' },
  { id: 'half', label: '50%' },
  { id: 'full', label: '100%' }
];

const PLAYBACK_RATES: PlaybackRate[] = [0.25, 0.5, 1, 1.5, 2];

function formatTimecode(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return mins > 0
    ? `${String(mins).padStart(2, '0')}:${rem.toFixed(2).padStart(5, '0')}`
    : `${safe.toFixed(2)}s`;
}

export const StageArea: React.FC<{ mode?: 'clips' | 'compose' }> = ({ mode = 'clips' }) => {
  const isCompose = mode === 'compose';
  const lang = useStudioStore(s => s.lang);
  const bgMode = useStudioStore(s => s.bgMode);
  const setBgMode = useStudioStore(s => s.setBgMode);
  const previewQuality = useStudioStore(s => s.previewQuality);
  const setPreviewQuality = useStudioStore(s => s.setPreviewQuality);
  const stageZoom = useStudioStore(s => s.stageZoom);
  const stagePanX = useStudioStore(s => s.stagePanX);
  const stagePanY = useStudioStore(s => s.stagePanY);
  const stageGuides = useStudioStore(s => s.stageGuides);
  const setStageZoom = useStudioStore(s => s.setStageZoom);
  const setStagePan = useStudioStore(s => s.setStagePan);
  const resetStageView = useStudioStore(s => s.resetStageView);
  const setStageGuides = useStudioStore(s => s.setStageGuides);
  const logicalW = useStudioStore(s => s.logicalW);
  const logicalH = useStudioStore(s => s.logicalH);
  const obsMode = useStudioStore(s => s.obsMode);
  const duration = useStudioStore(s => s.duration);
  const setDuration = useStudioStore(s => s.setDuration);
  const loop = useStudioStore(s => s.loop);
  const toggleLoop = useStudioStore(s => s.toggleLoop);
  const playbackRate = useStudioStore(s => s.playbackRate);
  const setPlaybackRate = useStudioStore(s => s.setPlaybackRate);
  const exportRangeEnabled = useStudioStore(s => s.exportRangeEnabled);
  const exportRangeStart = useStudioStore(s => s.exportRangeStart);
  const exportRangeEnd = useStudioStore(s => s.exportRangeEnd);
  const setExportRangeEnabled = useStudioStore(s => s.setExportRangeEnabled);
  const setExportRange = useStudioStore(s => s.setExportRange);
  const sfxEnabled = useStudioStore(s => s.sfxEnabled);
  const setSfxEnabled = useStudioStore(s => s.setSfxEnabled);
  const sfxVolume = useStudioStore(s => s.sfxVolume);
  const setSfxVolume = useStudioStore(s => s.setSfxVolume);
  const exportStillPng = useStudioStore(s => s.exportStillPng);
  const playing = useStudioStore(s => s.playing);
  const exportFps = useStudioStore(s => s.exportFps);
  const scenes = useStudioStore(s => s.scenes);
  const activeKey = useStudioStore(s => s.activeKey);
  const compositions = useStudioStore(s => s.compositions);
  const activeCompositionKey = useStudioStore(s => s.activeCompositionKey);
  const isExporting = useStudioStore(s => s.isExporting);
  const exportFormat = useStudioStore(s => s.exportFormat);
  const exportProgress = useStudioStore(s => s.exportProgress);
  const cancelExport = useStudioStore(s => s.cancelExport);
  const uploadBackdropAsset = useStudioStore(s => s.uploadBackdropAsset);
  const bindBackdropRef = useStudioStore(s => s.bindBackdropRef);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sliderRef = useRef<HTMLInputElement | null>(null);
  const waveformCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scrubberWrapRef = useRef<HTMLDivElement | null>(null);
  const timeReadoutRef = useRef<HTMLSpanElement | null>(null);
  const renderMsRef = useRef<HTMLSpanElement | null>(null);
  const markerReadoutRef = useRef<HTMLSpanElement | null>(null);
  const resumeAfterScrubRef = useRef(false);
  const isScrubbingRef = useRef(false);
  const panDragRef = useRef<{ active: boolean; sx: number; sy: number; ox: number; oy: number }>({
    active: false,
    sx: 0,
    sy: 0,
    ox: 0,
    oy: 0
  });
  const [isDropOver, setIsDropOver] = useState(false);
  const [waveform, setWaveform] = useState<Float32Array | null>(null);

  const t = I18N[lang];
  const activeRec = findLoadedClip(scenes, activeKey);
  const activeSpec = activeRec?.spec ?? null;
  const activeComp = isCompose
    ? compositions.find(c => c.scopeKey === activeCompositionKey) ?? null
    : null;
  const hasActiveTarget = isCompose ? Boolean(activeComp) : Boolean(activeSpec);
  const activeTitle = isCompose
    ? activeComp?.name || '—'
    : activeSpec
      ? tLabel(activeSpec.meta.name, lang) || activeRec?.info.id
      : '—';
  const timelineMarkers = React.useMemo(() => {
    const raw = isCompose ? activeComp?.markers : activeSpec?.meta.markers;
    if (!Array.isArray(raw) || raw.length === 0) return [];
    return [...raw]
      .filter(m => m && Number.isFinite(m.time))
      .sort((a, b) => a.time - b.time);
  }, [isCompose, activeComp, activeSpec]);
  const isMuted = !sfxEnabled || sfxVolume <= 0.001;
  const effectiveVolPct = isMuted ? 0 : Math.round(sfxVolume * 100);

  // Mount canvas to engine once
  useEffect(() => {
    studioEngine.attachCanvas(canvasRef.current, wrapperRef.current);
    return () => {
      studioEngine.attachCanvas(null, null);
    };
  }, []);

  // Subscribe to timeline waveform peaks (fires only on scene/param/duration change, 0 calls during 60fps playback)
  useEffect(() => {
    return studioEngine.subscribeWaveform(peaks => {
      setWaveform(peaks);
    });
  }, []);

  // Paint waveform canvas only when peaks, mute state, or scrubber width changes
  useEffect(() => {
    const cv = waveformCanvasRef.current;
    const host = scrubberWrapRef.current;
    if (!cv || !host || !waveform || waveform.length === 0) return;

    const draw = () => {
      const rect = host.getBoundingClientRect();
      const cssW = Math.max(40, Math.floor(rect.width));
      const cssH = Math.max(16, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const bw = Math.floor(cssW * dpr);
      const bh = Math.floor(cssH * dpr);
      if (cv.width !== bw || cv.height !== bh) {
        cv.width = bw;
        cv.height = bh;
      }
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      const midY = cssH * 0.5;
      // Subtle center rail
      ctx.fillStyle = 'rgba(139, 144, 160, 0.16)';
      ctx.fillRect(0, midY - 0.5, cssW, 1);

      const count = waveform.length;
      const step = cssW / count;
      const barW = Math.max(1, Math.min(2.5, step * 0.68));
      const maxHalfH = Math.max(2, cssH * 0.44);

      ctx.fillStyle = isMuted ? 'rgba(139, 144, 160, 0.25)' : 'rgba(129, 140, 248, 0.52)';
      for (let i = 0; i < count; i++) {
        const amp = waveform[i];
        if (amp < 0.015) continue;
        const h = Math.max(1.5, amp * maxHalfH);
        const x = i * step + (step - barW) * 0.5;
        ctx.fillRect(x, midY - h, barW, h * 2);
      }
    };

    draw();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(draw) : null;
    if (ro) ro.observe(host);
    return () => ro?.disconnect();
  }, [waveform, isMuted]);

  // Transient 60fps timeline subscription (ZERO React re-renders during playback)
  useEffect(() => {
    return studioEngine.subscribeTimeline(({ currentTime, duration: dur, lastRenderMs }) => {
      if (sliderRef.current) {
        sliderRef.current.max = dur.toFixed(2);
        sliderRef.current.value = currentTime.toFixed(2);
      }
      if (timeReadoutRef.current) {
        timeReadoutRef.current.textContent = `${formatTimecode(currentTime)} / ${formatTimecode(dur)}`;
      }
      if (renderMsRef.current) {
        renderMsRef.current.textContent = lastRenderMs > 0 ? `${lastRenderMs.toFixed(1)}ms` : '';
      }
      if (markerReadoutRef.current) {
        if (timelineMarkers.length > 0) {
          let activeIdx = 0;
          for (let i = 0; i < timelineMarkers.length; i++) {
            if (currentTime + 0.01 >= timelineMarkers[i].time) activeIdx = i;
            else break;
          }
          const mk = timelineMarkers[activeIdx];
          const label = tLabel(mk.label, lang);
          markerReadoutRef.current.textContent = label ? `[${activeIdx + 1}/${timelineMarkers.length}] ${label}` : '';
        } else {
          markerReadoutRef.current.textContent = '';
        }
      }
    });
  }, [timelineMarkers, lang]);

  // Fit canvas wrapper inside stage viewport
  useEffect(() => {
    const fit = () => {
      if (obsMode) return;
      const vp = viewportRef.current;
      const wrap = wrapperRef.current;
      if (!vp || !wrap) return;
      const vw = Math.max(60, vp.clientWidth - 24);
      const vh = Math.max(60, vp.clientHeight - 24);
      const baseScale = Math.min(vw / logicalW, vh / logicalH);
      const effectiveScale = stageZoom > 0 ? baseScale * stageZoom : baseScale;
      wrap.style.width = `${Math.floor(logicalW * effectiveScale)}px`;
      wrap.style.height = `${Math.floor(logicalH * effectiveScale)}px`;
      if (previewQuality === 'auto') {
        studioEngine.syncCanvasBackingSize();
      }
    };

    fit();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null;
    if (ro && viewportRef.current) ro.observe(viewportRef.current);
    window.addEventListener('resize', fit);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', fit);
    };
  }, [logicalW, logicalH, obsMode, previewQuality, stageZoom]);

  const cycleGuides = () => {
    setStageGuides(stageGuides === 'none' ? 'safe' : stageGuides === 'safe' ? 'thirds' : 'none');
  };

  const cyclePlaybackRate = () => {
    const idx = PLAYBACK_RATES.indexOf(playbackRate);
    const next = PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length];
    setPlaybackRate(next);
  };

  const handleSetIn = () => {
    const cur = studioEngine.getCurrentTime();
    const end = exportRangeEnd > cur + 0.1 ? exportRangeEnd : duration;
    setExportRange(cur, end);
    setExportRangeEnabled(true);
    if (!loop) toggleLoop();
  };

  const handleSetOut = () => {
    const cur = studioEngine.getCurrentTime();
    const start = exportRangeStart < cur - 0.1 ? exportRangeStart : 0;
    setExportRange(start, cur);
    setExportRangeEnabled(true);
    if (!loop) toggleLoop();
  };

  const rangeStartPct = duration > 0 ? Math.min(100, Math.max(0, (exportRangeStart / duration) * 100)) : 0;
  const rangeEndPct = duration > 0 ? Math.min(100, Math.max(rangeStartPct, (exportRangeEnd / duration) * 100)) : 100;

  const handleViewportWheel = (e: React.WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const current = stageZoom > 0 ? stageZoom : 1;
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setStageZoom(current * factor);
  };

  const handleStageDrop = (e: React.DragEvent) => {
    setIsDropOver(false);
    if (isCompose) return;
    const resRaw = e.dataTransfer.getData(RESOURCE_DRAG_MIME);
    if (resRaw) {
      e.preventDefault();
      try {
        const parsed = JSON.parse(resRaw) as { ref: string; kind: string };
        if (parsed.ref && (parsed.kind === 'image' || parsed.kind === 'video')) {
          bindBackdropRef(parsed.ref, parsed.kind);
        }
      } catch {
        // ignore
      }
      return;
    }
    const file = e.dataTransfer.files?.[0];
    if (file) {
      e.preventDefault();
      void uploadBackdropAsset(file);
    }
  };

  const exportBannerText = (() => {
    if (!isExporting || !exportProgress) return '';
    const modeLabel = t.bgModeLabels[bgMode];
    if (exportProgress.phase === 'warmup') return t.recWarmup;
    if (exportProgress.phase === 'audio') return t.recAudio;
    if (exportProgress.phase === 'muxing' || exportProgress.phase === 'finalizing') return t.recMuxing;
    if (exportFormat === 'png-sequence') {
      return t.recPng(exportProgress.currentFrame, exportProgress.totalFrames, exportProgress.fps, exportProgress.etaSec);
    }
    return t.recOffline(
      modeLabel,
      exportProgress.currentFrame,
      exportProgress.totalFrames,
      exportProgress.fps,
      exportProgress.etaSec
    );
  })();

  const zoomLabel = stageZoom > 0 ? `${Math.round(stageZoom * 100)}%` : t.zoomFit;

  return (
    <section
      data-obs-stage="true"
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-[radial-gradient(circle_at_50%_45%,#14161e_0%,#0b0c0f_100%)]"
    >
      {/* Top Stage Toolbar */}
      <div
        data-obs-hide="true"
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#252832]/80 bg-[#101116]/90 px-3 py-1.5 select-none"
      >
        <div className="flex flex-wrap items-center gap-1">
          {BG_CHIPS.map(c => (
            <button
              key={c.id}
              type="button"
              onClick={() => setBgMode(c.id)}
              className={`h-6 rounded-md border px-2 text-xs transition ${
                bgMode === c.id
                  ? 'border-[#6366f1]/55 bg-[#6366f1]/18 text-[#c7d2fe]'
                  : 'border-[#252832] bg-[#17191f] text-[#8b90a0] hover:border-[#3c4152] hover:text-white'
              }`}
            >
              {t[c.key]}
            </button>
          ))}
          {!isCompose && (
            <>
              <div className="mx-1 h-4 w-px bg-[#252832]" />
              <BackdropPopover />
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Quick Single-Frame Still PNG */}
          <button
            type="button"
            disabled={!hasActiveTarget || isExporting}
            onClick={() => void exportStillPng()}
            title={t.stillPngTip}
            className="inline-flex h-6 items-center gap-1 rounded-md border border-[#252832] bg-[#17191f] px-2 text-xs text-[#9ea3b4] transition hover:border-[#3c4152] hover:text-white disabled:opacity-40"
          >
            <Camera className="h-3 w-3" />
            <span className="hidden lg:inline">{t.stillPngBtn}</span>
          </button>

          {/* Guides Toggle */}
          <button
            type="button"
            onClick={cycleGuides}
            title={t.guidesBtn}
            className={`inline-flex h-6 items-center gap-1 rounded-md border px-2 text-xs transition ${
              stageGuides !== 'none'
                ? 'border-[#6366f1]/55 bg-[#6366f1]/18 text-[#c7d2fe]'
                : 'border-[#252832] bg-[#17191f] text-[#8b90a0] hover:border-[#3c4152] hover:text-white'
            }`}
          >
            <Grid3x3 className="h-3 w-3" />
            <span>{stageGuides === 'safe' ? 'Safe' : stageGuides === 'thirds' ? '3×3' : t.guidesBtn}</span>
          </button>

          {/* Zoom Controls */}
          <div className="inline-flex items-center rounded-md border border-[#252832] bg-[#17191f] p-0.5">
            <button
              type="button"
              onClick={() => setStageZoom((stageZoom > 0 ? stageZoom : 1) * 0.8)}
              className="inline-flex h-5 w-5 items-center justify-center rounded text-[#8b90a0] hover:text-white"
              title="Zoom Out"
            >
              <ZoomOut className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={resetStageView}
              className="tabular-nums min-w-[2.75rem] px-1 font-mono text-[0.6875rem] text-[#c7cbd8] hover:text-white"
              title="Reset Fit"
            >
              {zoomLabel}
            </button>
            <button
              type="button"
              onClick={() => setStageZoom((stageZoom > 0 ? stageZoom : 1) * 1.25)}
              className="inline-flex h-5 w-5 items-center justify-center rounded text-[#8b90a0] hover:text-white"
              title="Zoom In"
            >
              <ZoomIn className="h-3 w-3" />
            </button>
            {(stageZoom > 0 || stagePanX !== 0 || stagePanY !== 0) && (
              <button
                type="button"
                onClick={resetStageView}
                className="inline-flex h-5 w-5 items-center justify-center rounded text-[#818cf8] hover:text-white"
                title="Fit to Viewport"
              >
                <Maximize2 className="h-3 w-3" />
              </button>
            )}
          </div>

          {/* Preview Quality */}
          <div className="inline-flex items-center gap-0.5 rounded-md border border-[#252832] bg-[#17191f] p-0.5">
            {QUALITY_CHIPS.map(q => (
              <button
                key={q.id}
                type="button"
                onClick={() => setPreviewQuality(q.id)}
                className={`h-5 rounded px-1.5 text-[0.6875rem] transition ${
                  previewQuality === q.id
                    ? 'bg-[#6366f1]/22 text-[#c7d2fe]'
                    : 'text-[#8b90a0] hover:text-white'
                }`}
              >
                {q.key ? t[q.key] : q.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Interactive Canvas Viewport */}
      <div
        ref={viewportRef}
        onWheel={handleViewportWheel}
        onMouseDown={e => {
          if (e.button === 1 || (e.button === 0 && e.altKey)) {
            e.preventDefault();
            panDragRef.current = { active: true, sx: e.clientX, sy: e.clientY, ox: stagePanX, oy: stagePanY };
          }
        }}
        onMouseMove={e => {
          if (!panDragRef.current.active) return;
          setStagePan(
            panDragRef.current.ox + (e.clientX - panDragRef.current.sx),
            panDragRef.current.oy + (e.clientY - panDragRef.current.sy)
          );
        }}
        onMouseUp={() => {
          panDragRef.current.active = false;
        }}
        onMouseLeave={() => {
          panDragRef.current.active = false;
        }}
        onDragOver={e => {
          if (e.dataTransfer.types.includes(RESOURCE_DRAG_MIME) || e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            setIsDropOver(true);
          }
        }}
        onDragLeave={() => setIsDropOver(false)}
        onDrop={handleStageDrop}
        className={`relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-3 ${
          isDropOver ? 'ring-2 ring-inset ring-[#6366f1]/70 bg-[#6366f1]/5' : ''
        }`}
      >
        <div
          ref={wrapperRef}
          data-obs-canvas-wrap="true"
          className={`relative shrink-0 overflow-hidden rounded-lg border border-[#2a2d38] shadow-[0_24px_64px_rgba(0,0,0,0.62)] canvas-bg-${bgMode}`}
          style={{
            aspectRatio: `${logicalW} / ${logicalH}`,
            transform: stagePanX || stagePanY ? `translate3d(${stagePanX}px, ${stagePanY}px, 0)` : undefined
          }}
        >
          <canvas ref={canvasRef} id="renderCanvas" width={1920} height={1080} className="block h-full w-full" />

          {/* Non-exported Visual Guides Overlay */}
          {!obsMode && stageGuides !== 'none' && (
            <svg
              className="pointer-events-none absolute inset-0 h-full w-full"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
            >
              {stageGuides === 'safe' ? (
                <>
                  <rect x="5" y="5" width="90" height="90" fill="none" stroke="rgba(165,180,252,0.45)" strokeWidth="0.25" strokeDasharray="1.5 1.5" />
                  <rect x="10" y="10" width="80" height="80" fill="none" stroke="rgba(52,211,153,0.45)" strokeWidth="0.25" />
                  <line x1="50" y1="47" x2="50" y2="53" stroke="rgba(255,255,255,0.45)" strokeWidth="0.25" />
                  <line x1="47" y1="50" x2="53" y2="50" stroke="rgba(255,255,255,0.45)" strokeWidth="0.25" />
                </>
              ) : (
                <>
                  <line x1="33.33" y1="0" x2="33.33" y2="100" stroke="rgba(255,255,255,0.28)" strokeWidth="0.22" />
                  <line x1="66.66" y1="0" x2="66.66" y2="100" stroke="rgba(255,255,255,0.28)" strokeWidth="0.22" />
                  <line x1="0" y1="33.33" x2="100" y2="33.33" stroke="rgba(255,255,255,0.28)" strokeWidth="0.22" />
                  <line x1="0" y1="66.66" x2="100" y2="66.66" stroke="rgba(255,255,255,0.28)" strokeWidth="0.22" />
                </>
              )}
            </svg>
          )}

          {isExporting && (
            <div className="absolute left-3 top-3 flex items-center gap-2 rounded-full border border-red-500/55 bg-[#0f1014]/92 px-3 py-1 text-xs text-red-200 shadow-lg">
              <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
              <span className="tabular-nums font-mono">{exportBannerText}</span>
              <button
                type="button"
                onClick={cancelExport}
                className="ml-1 rounded-full border border-red-500/45 bg-red-500/20 px-2 py-0.5 text-xs hover:bg-red-500/35"
              >
                {t.cancelExport}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Clean Playback Bar */}
      <div
        data-obs-hide="true"
        className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-t border-[#252832] bg-[#111216] px-3 py-2 select-none"
      >
        {/* Transport Controls */}
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1">
          <button
            type="button"
            disabled={isExporting}
            onClick={() => studioEngine.togglePlayPause()}
            title={playing ? t.pause : t.resume}
            className="inline-flex h-7 w-8 items-center justify-center rounded-md bg-[#6366f1] text-white transition hover:bg-[#5254e8] disabled:opacity-45"
          >
            {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 fill-current" />}
          </button>

          <button
            type="button"
            disabled={isExporting}
            onClick={() => studioEngine.replay(true)}
            title={`${t.replay} (Shift+Space)`}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#252832] bg-[#17191f] text-[#c7cbd8] transition hover:border-[#3c4152] hover:text-white disabled:opacity-45"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            disabled={isExporting}
            onClick={() => studioEngine.stepFrames(-1, exportFps)}
            title="Prev Frame (←)"
            className="inline-flex h-7 w-6 items-center justify-center rounded-md border border-[#252832] bg-[#17191f] text-[#9ea3b4] transition hover:border-[#3c4152] hover:text-white disabled:opacity-45"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={isExporting}
            onClick={() => studioEngine.stepFrames(1, exportFps)}
            title="Next Frame (→)"
            className="inline-flex h-7 w-6 items-center justify-center rounded-md border border-[#252832] bg-[#17191f] text-[#9ea3b4] transition hover:border-[#3c4152] hover:text-white disabled:opacity-45"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            disabled={isExporting}
            onClick={toggleLoop}
            title={loop ? t.loopOn : t.loopOff}
            className={`inline-flex h-7 w-7 items-center justify-center rounded-md border transition disabled:opacity-45 ${
              loop
                ? 'border-[#6366f1]/55 bg-[#6366f1]/20 text-[#a5b4fc]'
                : 'border-[#252832] bg-[#17191f] text-[#8b90a0] hover:text-white'
            }`}
          >
            <Repeat className="h-3.5 w-3.5" />
          </button>

          {/* Playback Speed */}
          <button
            type="button"
            disabled={isExporting}
            onClick={cyclePlaybackRate}
            title={t.speedTip}
            className={`tabular-nums inline-flex h-7 min-w-[2.5rem] items-center justify-center rounded-md border px-1.5 font-mono text-[0.6875rem] font-medium transition disabled:opacity-45 ${
              playbackRate !== 1
                ? 'border-amber-400/50 bg-amber-400/15 text-amber-200'
                : 'border-[#252832] bg-[#17191f] text-[#9ea3b4] hover:border-[#3c4152] hover:text-white'
            }`}
          >
            {playbackRate}x
          </button>

          {/* A-B In/Out Range Loop */}
          <div className="inline-flex items-center rounded-md border border-[#252832] bg-[#17191f] p-0.5">
            <button
              type="button"
              disabled={isExporting}
              onClick={handleSetIn}
              title={t.rangeInBtn}
              className="inline-flex h-5 items-center justify-center rounded px-1.5 font-mono text-[0.6875rem] font-semibold text-[#9ea3b4] transition hover:bg-[#252832] hover:text-white disabled:opacity-45"
            >
              I
            </button>
            <button
              type="button"
              disabled={isExporting}
              onClick={handleSetOut}
              title={t.rangeOutBtn}
              className="inline-flex h-5 items-center justify-center rounded px-1.5 font-mono text-[0.6875rem] font-semibold text-[#9ea3b4] transition hover:bg-[#252832] hover:text-white disabled:opacity-45"
            >
              O
            </button>
            <button
              type="button"
              disabled={isExporting}
              onClick={() => {
                const next = !exportRangeEnabled;
                setExportRangeEnabled(next);
                if (next && !loop) toggleLoop();
              }}
              title={exportRangeEnabled ? t.rangeClearTip : t.rangeLoopBtn}
              className={`inline-flex h-5 items-center justify-center rounded px-1.5 font-mono text-[0.6875rem] font-semibold transition disabled:opacity-45 ${
                exportRangeEnabled
                  ? 'bg-[#6366f1]/28 text-[#c7d2fe]'
                  : 'text-[#7a8094] hover:text-white'
              }`}
            >
              A-B
            </button>
          </div>

          {/* Quick Mute + Volume Popover */}
          <div className="inline-flex items-center rounded-md border border-[#252832] bg-[#17191f] p-0.5">
            <button
              type="button"
              onClick={() => setSfxEnabled(isMuted)}
              title={isMuted ? t.unmuteAudioTip : t.muteAudioTip}
              aria-label={isMuted ? t.unmuteAudioTip : t.muteAudioTip}
              className={`inline-flex h-5 w-6 items-center justify-center rounded transition ${
                isMuted
                  ? 'bg-red-500/18 text-red-300 hover:bg-red-500/28'
                  : 'text-[#9ea3b4] hover:bg-[#252832] hover:text-white'
              }`}
            >
              {isMuted ? (
                <VolumeX className="h-3.5 w-3.5" />
              ) : sfxVolume < 0.5 ? (
                <Volume1 className="h-3.5 w-3.5" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
            </button>

            <Popover.Root>
              <Popover.Trigger asChild>
                <button
                  type="button"
                  title={t.volumePopoverTitle}
                  className={`tabular-nums inline-flex h-5 min-w-[2.1rem] items-center justify-center rounded px-1 font-mono text-[0.6875rem] transition ${
                    isMuted
                      ? 'text-[#6f7588] hover:text-[#c7cbd8]'
                      : 'text-[#9ea3b4] hover:bg-[#252832] hover:text-white'
                  }`}
                >
                  {effectiveVolPct}%
                </button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  side="top"
                  align="center"
                  sideOffset={8}
                  className="z-[10040] w-52 rounded-lg border border-[#343846] bg-[#14161c] p-3 text-xs text-[#eceef4] shadow-2xl outline-none"
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="font-medium text-[#d6d9e4]">{t.volumePopoverTitle}</span>
                    <span className="tabular-nums font-mono text-[#a5b4fc]">{effectiveVolPct}%</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSfxEnabled(isMuted)}
                      title={isMuted ? t.unmuteAudioTip : t.muteAudioTip}
                      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border transition ${
                        isMuted
                          ? 'border-red-500/40 bg-red-500/15 text-red-300'
                          : 'border-[#252832] bg-[#1a1d25] text-[#c7cbd8] hover:text-white'
                      }`}
                    >
                      {isMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                    </button>
                    <input
                      type="range"
                      className="studio-range flex-1"
                      min={0}
                      max={1}
                      step={0.01}
                      value={isMuted ? 0 : sfxVolume}
                      aria-label={t.volumePopoverTitle}
                      onChange={e => setSfxVolume(parseFloat(e.target.value))}
                    />
                  </div>
                  <div className="mt-2.5 grid grid-cols-4 gap-1">
                    {[0, 0.5, 0.8, 1].map(preset => {
                      const active = (preset === 0 && isMuted) || (!isMuted && Math.abs(sfxVolume - preset) < 0.02);
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => {
                            if (preset === 0) setSfxEnabled(false);
                            else setSfxVolume(preset);
                          }}
                          className={`tabular-nums rounded border py-0.5 font-mono text-[0.6875rem] transition ${
                            active
                              ? 'border-[#6366f1]/60 bg-[#6366f1]/22 text-[#c7d2fe]'
                              : 'border-[#252832] bg-[#17191f] text-[#8b90a0] hover:text-white'
                          }`}
                        >
                          {Math.round(preset * 100)}%
                        </button>
                      );
                    })}
                  </div>
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          </div>
        </div>

        {/* Scrubber + Optional Sequence Shot Strip */}
        <div className="flex min-w-[8rem] flex-1 flex-col gap-1 px-1">
          <div className="flex items-center justify-between gap-2 text-xs text-[#8b90a0]">
            <div className="flex items-center gap-2">
              <span ref={timeReadoutRef} className="tabular-nums font-mono text-[#d6d9e4]">
                0.00s / {duration.toFixed(2)}s
              </span>
              {exportRangeEnabled && (
                <button
                  type="button"
                  onClick={() => setExportRangeEnabled(false)}
                  title={t.rangeClearTip}
                  className="tabular-nums rounded border border-[#6366f1]/40 bg-[#6366f1]/15 px-1.5 py-0.2 font-mono text-[0.6875rem] text-[#c7d2fe] hover:bg-[#6366f1]/28"
                >
                  A-B {exportRangeStart.toFixed(2)}–{exportRangeEnd.toFixed(2)}s ×
                </button>
              )}
              <span ref={renderMsRef} className="tabular-nums hidden font-mono text-[0.6875rem] text-[#696f82] sm:inline" />
            </div>

            <div className="flex min-w-0 items-center gap-2">
              {timelineMarkers.length > 0 && (
                <span
                  ref={markerReadoutRef}
                  className="max-w-[14rem] truncate rounded border border-[#6366f1]/35 bg-[#6366f1]/15 px-1.5 py-0.2 font-mono text-[0.6875rem] text-[#a5b4fc]"
                />
              )}
              <span className="hidden truncate text-xs text-[#7a8094] md:inline">{activeTitle}</span>
            </div>
          </div>

          {timelineMarkers.length > 0 && duration > 0 && (
            <div className="relative h-4 overflow-hidden rounded border border-[#252832] bg-[#0c0d10]">
              {timelineMarkers.map((mk, idx) => {
                const start = Math.max(0, Math.min(duration, mk.time));
                const nextTime = idx + 1 < timelineMarkers.length ? Math.min(duration, timelineMarkers[idx + 1].time) : duration;
                const span = Math.max(0.05, nextTime - start);
                const leftPct = Math.min(100, Math.max(0, (start / duration) * 100));
                const widthPct = Math.min(100 - leftPct, Math.max(1.2, (span / duration) * 100));
                const label = tLabel(mk.label, lang) || `${start.toFixed(1)}s`;
                return (
                  <button
                    key={`${mk.time}-${idx}`}
                    type="button"
                    disabled={isExporting}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                    title={`#${idx + 1} ${label} (${start.toFixed(2)}s)`}
                    onClick={() => {
                      studioEngine.pause();
                      studioEngine.seekTo(start);
                    }}
                    className={`absolute inset-y-0 truncate border-r border-[#0b0c0f] px-1.5 text-left text-[0.6875rem] text-[#e2e6f5] transition hover:bg-[#6366f1]/50 disabled:opacity-45 ${
                      idx % 2 === 1 ? 'bg-[#818cf8]/20' : 'bg-[#6366f1]/28'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}

          {!isCompose && (
            <div
              ref={scrubberWrapRef}
              className={`relative flex items-center ${
                waveform ? 'h-7 overflow-hidden rounded border border-[#252832]/85 bg-[#0c0d10]/90' : 'h-4'
              }`}
            >
              {waveform && (
                <canvas
                  ref={waveformCanvasRef}
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 h-full w-full"
                />
              )}
              {exportRangeEnabled && (
                <div
                  aria-hidden="true"
                  className={`pointer-events-none absolute ${
                    waveform
                      ? 'inset-y-0 border-x border-[#818cf8]/75 bg-[#6366f1]/22'
                      : 'top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-[#6366f1]/55'
                  }`}
                  style={{
                    left: `${rangeStartPct}%`,
                    width: `${Math.max(1, rangeEndPct - rangeStartPct)}%`
                  }}
                />
              )}
              <input
                ref={sliderRef}
                type="range"
                className={`studio-range relative z-10 ${waveform ? 'studio-range-wave' : ''}`}
                min={0}
                max={duration.toFixed(2)}
                step={0.01}
                defaultValue={0}
                disabled={isExporting}
                onPointerDown={() => {
                  if (!isScrubbingRef.current) {
                    resumeAfterScrubRef.current = studioEngine.isPlaying();
                    isScrubbingRef.current = true;
                  }
                }}
                onChange={e => {
                  studioEngine.pause();
                  studioEngine.seekTo(parseFloat(e.target.value));
                }}
                onPointerUp={() => {
                  const shouldResume = resumeAfterScrubRef.current;
                  resumeAfterScrubRef.current = false;
                  isScrubbingRef.current = false;
                  if (shouldResume && studioEngine.getCurrentTime() < duration - 0.02) {
                    studioEngine.resume();
                  }
                }}
              />
            </div>
          )}
        </div>

        {/* Duration Input */}
        <div className="flex shrink-0 items-center gap-1.5 text-xs text-[#8b90a0]">
          <label htmlFor="durationInput" className="hidden sm:inline">
            {t.duration}
          </label>
          <input
            id="durationInput"
            type="number"
            min={activeSpec?.meta.minDuration ?? 0.5}
            max={activeSpec?.meta.maxDuration ?? 3600}
            step={0.5}
            value={duration}
            disabled={isExporting}
            onChange={e => {
              const v = parseFloat(e.target.value);
              if (Number.isFinite(v)) setDuration(v);
            }}
            className="tabular-nums h-7 w-16 rounded-md border border-[#252832] bg-[#0c0d10] px-1.5 text-center font-mono text-xs text-white outline-none focus:border-[#6366f1]"
          />
          <span>s</span>
        </div>
      </div>
    </section>
  );
};
