import React, { useMemo } from 'react';
import type {
  ExportFps,
  ExportQualityPreset,
  ExportScale,
  ExportVideoContainer,
  Mp4Codec,
  WebmCodec
} from '@snoakari/core';
import { I18N, formatBytes } from '../i18n/index.js';
import { studioEngine } from '../engine/controller.js';
import { useStudioStore } from '../store/useStudioStore.js';
import { StudioSelect } from './StudioSelect.js';

export const ExportSection: React.FC = () => {
  const lang = useStudioStore(s => s.lang);
  const scenes = useStudioStore(s => s.scenes);
  const activeId = useStudioStore(s => s.activeId);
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
  const exportHistory = useStudioStore(s => s.exportHistory);
  const exportMoreOpen = useStudioStore(s => s.exportMoreOpen);
  const toggleExportMore = useStudioStore(s => s.toggleExportMore);
  const isExporting = useStudioStore(s => s.isExporting);
  const exportProgress = useStudioStore(s => s.exportProgress);
  const lastExport = useStudioStore(s => s.lastExport);
  const startExport = useStudioStore(s => s.startExport);
  const cancelExport = useStudioStore(s => s.cancelExport);
  const revealLastExport = useStudioStore(s => s.revealLastExport);
  const revealExportPath = useStudioStore(s => s.revealExportPath);
  const deleteExportItem = useStudioStore(s => s.deleteExportItem);

  const t = I18N[lang];
  const activeSpec = scenes.find(s => s.spec.meta.id === activeId)?.spec ?? null;
  const hasSceneAudio =
    typeof activeSpec?.scheduleAudio === 'function' || typeof activeSpec?.scheduleAudioWindow === 'function';
  const hasBackdropBaked = Boolean(backdrop.enabled && backdrop.source && backdrop.includeInExport);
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
    return list;
  }, [bgMode, capabilities.proresSupported]);

  const fpsOptions = useMemo(
    () => [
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
    [t.qualMedium, t.qualHigh, t.qualVeryHigh]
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
    [exportContainer, t.codecAvc, t.codecHevc, t.codecVp8, t.codecVp9]
  );

  const primaryFormatLabel = (() => {
    if (exportContainer === 'mp4') return `MP4 (${mp4Codec === 'hevc' ? 'H.265' : 'H.264'})`;
    if (exportContainer === 'prores-mov') return 'ProRes 4444 (.mov)';
    return bgMode === 'checker' ? `WebM ${t.bgModeLabels.checker}` : `WebM (${t.bgModeLabels[bgMode]})`;
  })();

  const primarySpecText = `${outW}×${outH} · ${exportFps}fps`;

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

      {/* Quick Format Segmented Switch */}
      <div className="export-format-bar" role="group" aria-label={t.formatLabel}>
        {formatOptions.map(opt => (
          <button
            key={opt.value}
            type="button"
            disabled={isExporting}
            className={`export-fmt-btn${exportContainer === opt.value ? ' active' : ''}`}
            onClick={() => setExportContainer(opt.value)}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {exportContainer === 'mp4' && bgMode === 'checker' && (
        <div className="export-hint">{t.mp4AlphaHint}</div>
      )}

      {hasBackdropBaked && (
        <div className="export-hint-info">{t.exportBackdropBakedHint}</div>
      )}

      {!isExporting ? (
        <button
          type="button"
          className="btn btn-primary"
          disabled={!activeSpec}
          onClick={() => void startExport(exportContainer)}
        >
          {t.exportVideoPrimary(primaryFormatLabel, primarySpecText)}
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
        {/* FPS / Quality / Scale 3-column controls */}
        <div className="export-grid-3">
          <div className="export-mini-field">
            <span className="export-mini-label">{t.fpsLabel}</span>
            <StudioSelect
              value={String(exportFps)}
              options={fpsOptions}
              disabled={isExporting}
              compact
              onChange={v => setExportFps(Number(v) as ExportFps)}
            />
          </div>
          <div className="export-mini-field">
            <span className="export-mini-label">{t.qualityLabel}</span>
            <StudioSelect
              value={exportQuality}
              options={qualityOptions}
              disabled={isExporting || exportContainer === 'prores-mov'}
              compact
              onChange={v => setExportQuality(v as ExportQualityPreset)}
            />
          </div>
          <div className="export-mini-field">
            <span className="export-mini-label">{t.scaleLabel}</span>
            <StudioSelect
              value={String(exportScale)}
              options={scaleOptions}
              disabled={isExporting}
              compact
              onChange={v => setExportScale(Number(v) as ExportScale)}
            />
          </div>
        </div>

        {/* Codec row (MP4 or WebM) */}
        {exportContainer !== 'prores-mov' && (
          <div className="export-codec-row">
            <span>{t.codecLabel}</span>
            <div className="codec-select-wrap">
              <StudioSelect
                value={exportContainer === 'mp4' ? mp4Codec : codec}
                options={codecOptions}
                disabled={isExporting}
                compact
                ariaLabel={t.codecLabel}
                onChange={val => {
                  if (exportContainer === 'mp4') setMp4Codec(val as Mp4Codec);
                  else setCodec(val as WebmCodec);
                }}
              />
            </div>
          </div>
        )}

        {/* Partial Clip Range Controls */}
        <div className="range-box">
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={exportRangeEnabled}
              disabled={isExporting}
              onChange={e => setExportRangeEnabled(e.target.checked)}
            />
            <span>{t.rangeToggle}</span>
          </label>
          {exportRangeEnabled && (
            <div className="range-inputs-row">
              <div className="range-end-col">
                <span className="export-mini-label">{t.rangeIn}</span>
                <div className="range-input-pair">
                  <input
                    type="number"
                    min={0}
                    max={Math.max(0, duration - 0.1)}
                    step={0.1}
                    value={exportRangeStart}
                    disabled={isExporting}
                    onChange={e => setExportRange(parseFloat(e.target.value), exportRangeEnd)}
                  />
                  <button
                    type="button"
                    className="btn-link"
                    disabled={isExporting}
                    onClick={() => setExportRange(studioEngine.getCurrentTime(), exportRangeEnd)}
                  >
                    {t.setCurrent}
                  </button>
                </div>
              </div>
              <div className="range-end-col">
                <span className="export-mini-label">{t.rangeOut}</span>
                <div className="range-input-pair">
                  <input
                    type="number"
                    min={0.1}
                    max={duration}
                    step={0.1}
                    value={exportRangeEnd}
                    disabled={isExporting}
                    onChange={e => setExportRange(exportRangeStart, parseFloat(e.target.value))}
                  />
                  <button
                    type="button"
                    className="btn-link"
                    disabled={isExporting}
                    onClick={() => setExportRange(exportRangeStart, studioEngine.getCurrentTime())}
                  >
                    {t.setCurrent}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Audio Controls */}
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

        {/* Secondary Export Actions */}
        <div className="export-row">
          <button
            type="button"
            className="btn btn-sm"
            disabled={!activeSpec || isExporting}
            onClick={() => void startExport('png-sequence')}
          >
            {t.exportPngSeq(exportFps)}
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

        {!capabilities.ffmpegAvailable && (
          <div className="export-hint-muted">{t.ffmpegHintUnavailable}</div>
        )}

        {exportHistory.length > 0 && (
          <details className="export-history">
            <summary>{t.recentExports(exportHistory.length)}</summary>
            <div className="export-history-list">
              {exportHistory.slice(0, 8).map(item => (
                <div key={item.name} className="export-history-item">
                  <div className="export-history-meta" title={item.outputPath}>
                    <span className="export-history-name">{item.name}</span>
                    <span className="export-history-size">
                      {formatBytes(item.bytes)}
                      {typeof item.frameCount === 'number' ? ` · ${item.frameCount}f` : ''}
                    </span>
                  </div>
                  <div className="export-history-actions">
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() => void revealExportPath(item.outputPath)}
                    >
                      {t.revealShort}
                    </button>
                    <button
                      type="button"
                      className="btn-link btn-link-danger"
                      onClick={() => void deleteExportItem(item.name)}
                    >
                      ✕
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </details>
        )}

        <details className="ffmpeg-tip">
          <summary>{t.ffmpegSummary}</summary>
          <code>
            ffmpeg -c:v libvpx-vp9 -i scene.webm -c:v prores_ks -profile:v 4444 -pix_fmt yuva444p10le -c:a pcm_s16le
            scene.mov
          </code>
          <code>
            ffmpeg -framerate {exportFps} -i frame_%05d.png -c:v prores_ks -profile:v 4444 -pix_fmt yuva444p10le scene.mov
          </code>
        </details>
      </div>
    </div>
  );
};
