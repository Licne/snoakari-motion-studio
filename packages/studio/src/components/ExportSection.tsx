import React, { useMemo } from 'react';
import type { WebmCodec } from '@snoakari/core';
import { I18N, formatBytes } from '../i18n/index.js';
import { useStudioStore } from '../store/useStudioStore.js';
import { StudioSelect } from './StudioSelect.js';

export const ExportSection: React.FC = () => {
  const lang = useStudioStore(s => s.lang);
  const scenes = useStudioStore(s => s.scenes);
  const activeId = useStudioStore(s => s.activeId);
  const bgMode = useStudioStore(s => s.bgMode);
  const sfxEnabled = useStudioStore(s => s.sfxEnabled);
  const setSfxEnabled = useStudioStore(s => s.setSfxEnabled);
  const sfxVolume = useStudioStore(s => s.sfxVolume);
  const setSfxVolume = useStudioStore(s => s.setSfxVolume);
  const codec = useStudioStore(s => s.codec);
  const setCodec = useStudioStore(s => s.setCodec);
  const exportMoreOpen = useStudioStore(s => s.exportMoreOpen);
  const toggleExportMore = useStudioStore(s => s.toggleExportMore);
  const isExporting = useStudioStore(s => s.isExporting);
  const exportProgress = useStudioStore(s => s.exportProgress);
  const lastExport = useStudioStore(s => s.lastExport);
  const startExport = useStudioStore(s => s.startExport);
  const cancelExport = useStudioStore(s => s.cancelExport);
  const revealLastExport = useStudioStore(s => s.revealLastExport);

  const t = I18N[lang];
  const activeSpec = scenes.find(s => s.spec.meta.id === activeId)?.spec ?? null;
  const hasAudio = typeof activeSpec?.scheduleAudio === 'function';

  const codecOptions = useMemo(
    () => [
      { value: 'vp8', label: t.codecVp8 },
      { value: 'vp9', label: t.codecVp9 }
    ],
    [t.codecVp8, t.codecVp9]
  );

  const pct =
    exportProgress && exportProgress.totalFrames > 0
      ? Math.min(100, Math.round((exportProgress.currentFrame / exportProgress.totalFrames) * 100))
      : 0;

  return (
    <div className="export-section">
      <div className="export-header">
        <span className="section-subtitle">{t.exportTitle}</span>
        <button
          type="button"
          className="btn-link export-toggle"
          aria-expanded={exportMoreOpen}
          onClick={toggleExportMore}
        >
          <span>{exportMoreOpen ? t.exportLess : t.exportMore}</span>
          <span className="toggle-caret">▾</span>
        </button>
      </div>

      {!isExporting ? (
        <button
          type="button"
          className="btn btn-primary"
          disabled={!activeSpec}
          onClick={() => void startExport('webm')}
        >
          {t.exportVideo(t.bgModeLabels[bgMode])}
        </button>
      ) : (
        <div className="export-progress-card">
          <div className="export-progress-top">
            <span className="export-progress-pct">{pct}%</span>
            <span className="export-progress-meta">
              {exportProgress && exportProgress.fps > 0
                ? `${exportProgress.fps.toFixed(1)} fps · ${exportProgress.etaSec.toFixed(1)}s`
                : exportProgress?.phase ?? ''}
            </span>
            <button type="button" className="btn btn-sm btn-danger-ghost" onClick={cancelExport}>
              {t.cancelExport}
            </button>
          </div>
          <div className="export-progress-bar">
            <div className="export-progress-fill" style={{ width: `${pct}%` }} />
          </div>
        </div>
      )}

      {lastExport && !isExporting && (
        <div className="export-result-card">
          <div className="export-result-info" title={lastExport.outputPath}>
            <span className="export-result-path">{lastExport.relativePath}</span>
            <span className="export-result-size">
              {formatBytes(lastExport.bytes)}
              {typeof lastExport.frameCount === 'number' ? ` · ${lastExport.frameCount}f` : ''}
            </span>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => void revealLastExport()}>
            {t.revealInExplorer}
          </button>
        </div>
      )}

      <div className={`export-more${exportMoreOpen ? '' : ' collapsed'}`}>
        {hasAudio && (
          <div className="audio-controls">
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={sfxEnabled}
                onChange={e => setSfxEnabled(e.target.checked)}
              />
              <span>{t.enableAudio}</span>
            </label>
            <div className="vol-row">
              <span>{t.volume}</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={sfxVolume}
                onChange={e => setSfxVolume(parseFloat(e.target.value))}
              />
              <span>{Math.round(sfxVolume * 100)}%</span>
            </div>
          </div>
        )}

        <div className="export-codec-row">
          <span>{t.codecLabel}</span>
          <div className="codec-select-wrap">
            <StudioSelect
              value={codec}
              options={codecOptions}
              onChange={val => setCodec(val as WebmCodec)}
              compact
              ariaLabel={t.codecLabel}
            />
          </div>
        </div>

        <div className="export-row">
          <button
            type="button"
            className="btn btn-sm"
            disabled={!activeSpec || isExporting}
            onClick={() => void startExport('png-sequence')}
          >
            {t.exportPngSeq}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={!activeSpec || !hasAudio || isExporting}
            onClick={() => void startExport('wav')}
          >
            {t.exportWav}
          </button>
        </div>

        <details className="ffmpeg-tip">
          <summary>{t.ffmpegSummary}</summary>
          <code>
            ffmpeg -c:v libvpx-vp9 -i scene.webm -c:v prores_ks -profile:v 4444 -pix_fmt yuva444p10le -c:a pcm_s16le
            scene.mov
          </code>
          <code>
            ffmpeg -framerate 60 -i frame_%05d.png -c:v prores_ks -profile:v 4444 -pix_fmt yuva444p10le scene_60fps.mov
          </code>
        </details>
      </div>
    </div>
  );
};
