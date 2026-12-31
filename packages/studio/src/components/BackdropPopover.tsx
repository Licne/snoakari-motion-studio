import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { StageBackdropFit } from '@snoakari/core';
import { I18N } from '../i18n/index.js';
import { useStudioStore } from '../store/useStudioStore.js';
import { StudioSelect, type StudioSelectOption } from './StudioSelect.js';

export const BackdropPopover: React.FC = () => {
  const lang = useStudioStore(s => s.lang);
  const backdrop = useStudioStore(s => s.backdrop);
  const assets = useStudioStore(s => s.assets);
  const isExporting = useStudioStore(s => s.isExporting);
  const updateBackdrop = useStudioStore(s => s.updateBackdrop);
  const uploadBackdropAsset = useStudioStore(s => s.uploadBackdropAsset);
  const clearBackdrop = useStudioStore(s => s.clearBackdrop);

  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ left: 16, top: 88 });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const t = I18N[lang];
  const isActive = Boolean(backdrop.enabled && backdrop.source);

  const backdropAssets = useMemo(
    () => assets.filter(a => a.kind === 'video' || a.kind === 'image'),
    [assets]
  );

  const currentAsset = useMemo(() => {
    if (!backdrop.source.startsWith('asset://')) return undefined;
    const id = backdrop.source.slice('asset://'.length);
    return backdropAssets.find(a => a.id === id);
  }, [backdrop.source, backdropAssets]);

  const reuseOptions = useMemo<StudioSelectOption[]>(
    () => [
      { value: '', label: t.backdropReuse },
      ...backdropAssets.map(a => ({
        value: `asset://${a.id}`,
        label: `${a.kind === 'video' ? '🎬 ' : '🖼 '}${a.name}`,
        thumbUrl: a.kind === 'image' ? a.url : undefined
      }))
    ],
    [backdropAssets, t.backdropReuse]
  );

  const fitOptions: Array<{ id: StageBackdropFit; label: string }> = [
    { id: 'contain', label: t.backdropFitContain },
    { id: 'cover', label: t.backdropFitCover },
    { id: 'fill', label: t.backdropFitFill }
  ];

  useEffect(() => {
    if (!open) return;
    const place = () => {
      const btn = triggerRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const width = 304;
      const left = Math.min(window.innerWidth - width - 12, Math.max(12, rect.left));
      const top = Math.min(window.innerHeight - 360, rect.bottom + 6);
      setPos({ left, top: Math.max(54, top) });
    };
    place();
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      // Do not close when clicking a StudioSelect dropdown menu portal opened inside the popover
      if (target instanceof Element && target.closest('.ui-select-menu')) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('resize', place);
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('resize', place);
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={isExporting}
        className={`chip backdrop-trigger${isActive ? ' active' : ''}`}
        aria-expanded={open}
        onClick={() => setOpen(v => !v)}
      >
        <span className={`backdrop-dot${isActive ? ' on' : ''}`} />
        <span>{t.backdropBtn}</span>
        {isActive && backdrop.includeInExport && <span className="backdrop-exp-pill">REC</span>}
      </button>

      {open &&
        createPortal(
          <div
            ref={panelRef}
            className="backdrop-popover"
            role="dialog"
            aria-label={t.backdropTitle}
            style={{ left: pos.left, top: pos.top }}
          >
            <div className="backdrop-popover-head">
              <span>{t.backdropTitle}</span>
              <button
                type="button"
                className="btn-link"
                disabled={!backdrop.source}
                onClick={clearBackdrop}
              >
                {t.clearMedia}
              </button>
            </div>

            <div className="backdrop-file-row">
              <div className="media-info" title={currentAsset?.name || backdrop.source || undefined}>
                {currentAsset?.name || (backdrop.source ? (backdrop.kind === 'image' ? t.imageLoaded : t.videoLoaded) : t.backdropNone)}
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => fileInputRef.current?.click()}
              >
                {t.backdropUpload}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="video/mp4,video/webm,video/quicktime,video/*,image/*"
                style={{ display: 'none' }}
                onChange={e => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void uploadBackdropAsset(file);
                }}
              />
            </div>

            {backdropAssets.length > 0 && (
              <StudioSelect
                value={backdrop.source.startsWith('asset://') ? backdrop.source : ''}
                options={reuseOptions}
                compact
                onChange={ref => {
                  if (!ref) return;
                  const id = ref.slice('asset://'.length);
                  const found = backdropAssets.find(a => a.id === id);
                  updateBackdrop({
                    enabled: true,
                    source: ref,
                    kind: found?.kind === 'image' ? 'image' : 'video'
                  });
                }}
              />
            )}

            {backdrop.source && (
              <>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={backdrop.enabled}
                    onChange={e => updateBackdrop({ enabled: e.target.checked })}
                  />
                  <span>{t.backdropEnable}</span>
                </label>

                <div className="field">
                  <div className="field-head">
                    <span>{t.backdropOpacity}</span>
                    <span className="field-value">{Math.round(backdrop.opacity * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={backdrop.opacity}
                    onChange={e => updateBackdrop({ opacity: parseFloat(e.target.value) })}
                  />
                </div>

                <div className="field">
                  <div className="field-head">
                    <span>{t.backdropFit}</span>
                  </div>
                  <div className="chip-group">
                    {fitOptions.map(opt => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`chip${backdrop.fit === opt.id ? ' active' : ''}`}
                        onClick={() => updateBackdrop({ fit: opt.id })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {backdrop.kind === 'video' && (
                  <>
                    <div className="backdrop-inline-row">
                      <span>{t.backdropOffset}</span>
                      <input
                        type="number"
                        step={0.1}
                        value={backdrop.offsetSec}
                        onChange={e => {
                          const v = parseFloat(e.target.value);
                          updateBackdrop({ offsetSec: Number.isFinite(v) ? v : 0 });
                        }}
                      />
                    </div>

                    <div className="backdrop-checks-row">
                      <label className="checkbox-row">
                        <input
                          type="checkbox"
                          checked={backdrop.loop}
                          onChange={e => updateBackdrop({ loop: e.target.checked })}
                        />
                        <span>{t.backdropLoop}</span>
                      </label>
                      <label className="checkbox-row">
                        <input
                          type="checkbox"
                          checked={backdrop.muted}
                          onChange={e => updateBackdrop({ muted: e.target.checked })}
                        />
                        <span>{t.backdropMuted}</span>
                      </label>
                    </div>

                    {!backdrop.muted && (
                      <div className="vol-row">
                        <span>{t.backdropVolume}</span>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={backdrop.volume}
                          onChange={e => updateBackdrop({ volume: parseFloat(e.target.value) })}
                        />
                        <span>{Math.round(backdrop.volume * 100)}%</span>
                      </div>
                    )}
                  </>
                )}

                <div className="backdrop-export-box">
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={backdrop.includeInExport}
                      onChange={e => updateBackdrop({ includeInExport: e.target.checked })}
                    />
                    <span>{t.backdropIncludeExport}</span>
                  </label>
                  <div className="export-hint-muted">
                    {backdrop.includeInExport ? t.backdropIncludeExportHint : t.backdropPreviewOnlyHint}
                  </div>
                </div>
              </>
            )}
          </div>,
          document.body
        )}
    </>
  );
};
