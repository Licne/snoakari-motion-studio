import React, { useEffect, useRef } from 'react';
import type { BgMode, PreviewQuality } from '@snoakari/core';
import { I18N, tLabel } from '../i18n/index.js';
import { studioEngine } from '../engine/controller.js';
import { useStudioStore } from '../store/useStudioStore.js';
import { BackdropPopover } from './BackdropPopover.js';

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

export const StageArea: React.FC = () => {
  const lang = useStudioStore(s => s.lang);
  const bgMode = useStudioStore(s => s.bgMode);
  const setBgMode = useStudioStore(s => s.setBgMode);
  const previewQuality = useStudioStore(s => s.previewQuality);
  const setPreviewQuality = useStudioStore(s => s.setPreviewQuality);
  const logicalW = useStudioStore(s => s.logicalW);
  const logicalH = useStudioStore(s => s.logicalH);
  const obsMode = useStudioStore(s => s.obsMode);
  const duration = useStudioStore(s => s.duration);
  const setDuration = useStudioStore(s => s.setDuration);
  const loop = useStudioStore(s => s.loop);
  const toggleLoop = useStudioStore(s => s.toggleLoop);
  const playing = useStudioStore(s => s.playing);
  const scenes = useStudioStore(s => s.scenes);
  const activeId = useStudioStore(s => s.activeId);
  const isExporting = useStudioStore(s => s.isExporting);
  const exportFormat = useStudioStore(s => s.exportFormat);
  const exportProgress = useStudioStore(s => s.exportProgress);
  const cancelExport = useStudioStore(s => s.cancelExport);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sliderRef = useRef<HTMLInputElement | null>(null);
  const timeReadoutRef = useRef<HTMLSpanElement | null>(null);
  const shotReadoutRef = useRef<HTMLSpanElement | null>(null);
  const resumeAfterScrubRef = useRef(false);
  const isScrubbingRef = useRef(false);

  const t = I18N[lang];
  const activeSpec = scenes.find(s => s.spec.meta.id === activeId)?.spec ?? null;
  const activeTitle = activeSpec ? tLabel(activeSpec.meta.name, lang) || activeSpec.meta.id : '—';
  const sequenceShots = activeSpec?.sequence?.shots ?? [];

  // Mount canvas to engine once
  useEffect(() => {
    studioEngine.attachCanvas(canvasRef.current, wrapperRef.current);
    return () => {
      studioEngine.attachCanvas(null, null);
    };
  }, []);

  // Transient timeline subscription: updates slider, time & active shot readout at 60fps with ZERO React re-renders
  useEffect(() => {
    return studioEngine.subscribeTimeline(({ currentTime, duration: dur }) => {
      if (sliderRef.current) {
        sliderRef.current.max = dur.toFixed(2);
        sliderRef.current.value = currentTime.toFixed(2);
      }
      if (timeReadoutRef.current) {
        timeReadoutRef.current.textContent = `${currentTime.toFixed(2)}s / ${dur.toFixed(2)}s`;
      }
      if (shotReadoutRef.current) {
        if (sequenceShots.length > 0) {
          const hit =
            sequenceShots.find((sh, idx) =>
              idx === sequenceShots.length - 1
                ? currentTime >= sh.start && currentTime <= sh.end + 0.01
                : currentTime >= sh.start && currentTime < sh.end
            ) ?? sequenceShots[0];
          const label = tLabel(hit.name, lang) || hit.id;
          shotReadoutRef.current.textContent = `[${hit.index + 1}/${sequenceShots.length}] ${label}`;
        } else {
          shotReadoutRef.current.textContent = '';
        }
      }
    });
  }, [sequenceShots, lang]);

  // Keep canvas wrapper aspect-fitted inside stage viewport
  useEffect(() => {
    const fit = () => {
      if (obsMode) return;
      const vp = viewportRef.current;
      const wrap = wrapperRef.current;
      if (!vp || !wrap) return;
      const vw = vp.clientWidth;
      const vh = vp.clientHeight;
      if (!vw || !vh) return;
      const scale = Math.min(vw / logicalW, vh / logicalH);
      wrap.style.width = `${Math.floor(logicalW * scale)}px`;
      wrap.style.height = `${Math.floor(logicalH * scale)}px`;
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
  }, [logicalW, logicalH, obsMode, previewQuality]);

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

  return (
    <section className="stage-area">
      <div className="stage-toolbar">
        <div className="bg-switcher">
          {BG_CHIPS.map(c => (
            <button
              key={c.id}
              type="button"
              className={`chip${bgMode === c.id ? ' active' : ''}`}
              onClick={() => setBgMode(c.id)}
            >
              {t[c.key]}
            </button>
          ))}
          <BackdropPopover />
        </div>

        <div className="stage-toolbar-right">
          <div className="quality-switcher" role="group" aria-label="Preview Quality">
            <span className="quality-label">{t.previewLabel}</span>
            {QUALITY_CHIPS.map(q => (
              <button
                key={q.id}
                type="button"
                className={`chip${previewQuality === q.id ? ' active' : ''}`}
                onClick={() => setPreviewQuality(q.id)}
              >
                {q.key ? t[q.key] : q.label}
              </button>
            ))}
          </div>
          <div className="stage-shortcut">{t.shortcutHint}</div>
        </div>
      </div>

      <div className="stage-viewport" ref={viewportRef}>
        <div
          ref={wrapperRef}
          className={`canvas-wrapper bg-${bgMode}`}
          style={{ aspectRatio: `${logicalW} / ${logicalH}` }}
        >
          <canvas ref={canvasRef} id="renderCanvas" width={1920} height={1080} />
          {isExporting && (
            <div className="rec-badge active">
              <span className="rec-dot" />
              <span>{exportBannerText}</span>
              <button type="button" className="rec-cancel-btn" onClick={cancelExport}>
                {t.cancelExport}
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="playback-bar">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={isExporting}
          onClick={() => studioEngine.replay(true)}
        >
          {t.replay}
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={isExporting}
          onClick={() => studioEngine.togglePlayPause()}
        >
          {playing ? t.pause : t.resume}
        </button>
        <button
          type="button"
          className={`btn btn-sm${loop ? ' btn-active' : ''}`}
          disabled={isExporting}
          onClick={toggleLoop}
        >
          {loop ? t.loopOn : t.loopOff}
        </button>

        <div className="timeline-wrap">
          <div className="timeline-labels">
            <span ref={timeReadoutRef}>0.00s / {duration.toFixed(2)}s</span>
            <span className="timeline-title-right">
              {sequenceShots.length > 0 && <span ref={shotReadoutRef} className="timeline-shot-readout" />}
              <span>{activeTitle}</span>
            </span>
          </div>
          {sequenceShots.length > 0 && duration > 0 && (
            <div className="shot-timeline-track" role="group" aria-label="Sequence Shots">
              {sequenceShots.map(sh => {
                const leftPct = Math.min(100, Math.max(0, (sh.start / duration) * 100));
                const widthPct = Math.min(100 - leftPct, Math.max(1.2, (sh.duration / duration) * 100));
                const label = tLabel(sh.name, lang) || sh.id;
                return (
                  <button
                    key={sh.id}
                    type="button"
                    disabled={isExporting}
                    className={`shot-seg${sh.index % 2 === 1 ? ' alt' : ''}`}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                    title={`#${sh.index + 1} ${label} (${sh.start.toFixed(2)}s – ${sh.end.toFixed(2)}s)`}
                    onClick={() => {
                      studioEngine.pause();
                      studioEngine.seekTo(sh.start);
                    }}
                  >
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          )}
          <input
            ref={sliderRef}
            type="range"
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

        <div className="duration-inline">
          <label htmlFor="durationInput">{t.duration}</label>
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
          />
          <span>s</span>
        </div>
      </div>
    </section>
  );
};
