import React, { useMemo, useRef } from 'react';
import type { AssetRecord, SchemaField } from '@snoakari/core';
import { DEFAULT_FONT_OPTIONS, I18N, tLabel } from '../i18n/index.js';
import { studioEngine } from '../engine/controller.js';
import { useStudioStore } from '../store/useStudioStore.js';
import { StudioSelect, type StudioSelectOption } from './StudioSelect.js';
import { ExportSection } from './ExportSection.js';

interface FieldRowProps {
  field: SchemaField;
  value: unknown;
  assets: AssetRecord[];
}

const FieldRow: React.FC<FieldRowProps> = ({ field, value, assets }) => {
  const lang = useStudioStore(s => s.lang);
  const setParam = useStudioStore(s => s.setParam);
  const uploadAssetAndBind = useStudioStore(s => s.uploadAssetAndBind);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const t = I18N[lang];
  const labelText = tLabel(field.label, lang) || field.key;
  const type = field.type || 'text';

  if (type === 'checkbox') {
    return (
      <div className="field">
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={Boolean(value)}
            onChange={e => setParam(field.key, e.target.checked)}
          />
          <span>{labelText}</span>
        </label>
      </div>
    );
  }

  return (
    <div className="field">
      <div className="field-head">
        <span>{labelText}</span>
        {(type === 'range' || type === 'color') && (
          <span className="field-value">
            {String(value ?? '')}
            {field.unit || ''}
          </span>
        )}
      </div>

      {type === 'text' && (
        <>
          <input
            type="text"
            value={String(value ?? '')}
            maxLength={field.maxLength}
            placeholder={field.placeholder ? tLabel(field.placeholder, lang) : undefined}
            onChange={e => setParam(field.key, e.target.value)}
          />
          {Array.isArray(field.presets) && field.presets.length > 0 && (
            <div className="chip-group">
              {field.presets.map(p => (
                <button
                  key={p}
                  type="button"
                  className="chip"
                  onClick={() => setParam(field.key, p)}
                >
                  {p}
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {type === 'textarea' && (
        <textarea
          rows={field.rows || 3}
          value={String(value ?? '')}
          onChange={e => setParam(field.key, e.target.value)}
        />
      )}

      {type === 'number' && (
        <input
          type="number"
          value={typeof value === 'number' ? value : Number(value ?? 0)}
          min={field.min}
          max={field.max}
          step={field.step}
          onChange={e => {
            const n = parseFloat(e.target.value);
            setParam(field.key, Number.isNaN(n) ? 0 : n);
          }}
        />
      )}

      {type === 'range' && (
        <input
          type="range"
          min={field.min ?? 0}
          max={field.max ?? 100}
          step={field.step ?? 1}
          value={typeof value === 'number' ? value : Number(value ?? field.min ?? 0)}
          onChange={e => setParam(field.key, parseFloat(e.target.value))}
        />
      )}

      {type === 'select' && (
        <StudioSelect
          value={String(value ?? '')}
          options={(field.options || []).map(opt =>
            typeof opt === 'string' ? { value: opt, label: opt } : { value: opt.value, label: tLabel(opt.label, lang) }
          )}
          onChange={v => setParam(field.key, v)}
        />
      )}

      {type === 'color' && (
        <div className="color-row">
          <input
            type="color"
            value={typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : '#ffffff'}
            onChange={e => setParam(field.key, e.target.value)}
          />
          <input
            type="text"
            value={String(value ?? '#ffffff')}
            onChange={e => setParam(field.key, e.target.value)}
          />
        </div>
      )}

      {(type === 'image' || type === 'audio' || type === 'video' || type === 'subtitle') && (() => {
        const strVal = typeof value === 'string' ? value : '';
        const resolvedUrl = studioEngine.media.resolveSrc(strVal);
        const matchingAssets = assets.filter(a => a.kind === type);
        const currentAsset = strVal.startsWith('asset://')
          ? matchingAssets.find(a => a.id === strVal.slice('asset://'.length))
          : undefined;
        const reuseOptions: StudioSelectOption[] = [
          { value: '', label: t.reuseAsset },
          ...matchingAssets.map(a => ({
            value: `asset://${a.id}`,
            label:
              type === 'video' && a.width && a.height
                ? `${a.name} (${a.width}×${a.height}${a.duration ? ` · ${a.duration.toFixed(1)}s` : ''})`
                : a.name,
            thumbUrl: type === 'image' ? a.url : undefined
          }))
        ];

        const emptyIcon =
          type === 'image'
            ? '🖼'
            : type === 'video'
              ? resolvedUrl
                ? '🎬'
                : '🎞'
              : type === 'subtitle'
                ? '📝'
                : resolvedUrl
                  ? '🎵'
                  : '🔇';

        const uploadLabel =
          type === 'image'
            ? t.chooseImage
            : type === 'video'
              ? t.chooseVideo
              : type === 'subtitle'
                ? t.chooseSubtitle
                : t.chooseAudio;

        const acceptAttr =
          type === 'image'
            ? 'image/*'
            : type === 'video'
              ? 'video/mp4,video/webm,video/quicktime,video/*'
              : type === 'subtitle'
                ? '.srt,.vtt,text/plain'
                : 'audio/*';

        const fallbackStatusText = resolvedUrl
          ? type === 'image'
            ? t.imageLoaded
            : type === 'video'
              ? t.videoLoaded
              : type === 'subtitle'
                ? t.subtitleLoaded
                : t.audioLoaded
          : type === 'image'
            ? t.noImage
            : type === 'video'
              ? t.noVideo
              : type === 'subtitle'
                ? t.noSubtitle
                : t.noAudio;

        const assetSubInfo =
          currentAsset && type === 'video' && currentAsset.width && currentAsset.height
            ? `${currentAsset.name} (${currentAsset.width}×${currentAsset.height}${currentAsset.duration ? ` · ${currentAsset.duration.toFixed(1)}s` : ''})`
            : currentAsset?.name;

        return (
          <div className="media-field-stack">
            <div className="media-control">
              {type === 'image' && resolvedUrl ? (
                <img className="media-thumb" src={resolvedUrl} alt="" />
              ) : (
                <div className="media-thumb empty">{emptyIcon}</div>
              )}

              <div className="media-info" title={assetSubInfo || undefined}>
                {assetSubInfo || fallbackStatusText}
              </div>

              <div className="media-actions">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => fileInputRef.current?.click()}
                >
                  {uploadLabel}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  title={t.clearMedia}
                  disabled={!strVal}
                  onClick={() => setParam(field.key, '')}
                >
                  ✕
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={acceptAttr}
                  style={{ display: 'none' }}
                  onChange={e => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) void uploadAssetAndBind(field.key, file, type);
                  }}
                />
              </div>
            </div>

            {matchingAssets.length > 0 && (
              <StudioSelect
                value={strVal.startsWith('asset://') ? strVal : ''}
                options={reuseOptions}
                compact
                onChange={ref => {
                  if (!ref) return;
                  setParam(field.key, ref);
                  if (type === 'image') {
                    void studioEngine.media.ensureImage(ref).then(() => studioEngine.markDirty());
                  } else if (type === 'video') {
                    void studioEngine.video.ensureVideo(ref).then(() => studioEngine.markDirty());
                  } else if (type === 'subtitle') {
                    void studioEngine.subtitles.ensureSubtitles(ref).then(() => studioEngine.markDirty());
                  } else {
                    void studioEngine.audioAnalysis.ensureAnalyzed(ref, field.key);
                    studioEngine.replay(true);
                  }
                }}
              />
            )}
          </div>
        );
      })()}

      {type === 'font' && (() => {
        const strVal = String(value ?? '');
        const baseOpts = Array.isArray(field.options) && field.options.length ? field.options : DEFAULT_FONT_OPTIONS;
        const uploadedFonts = assets.filter(a => a.kind === 'font' && a.fontFamily);
        const options: StudioSelectOption[] = [
          ...baseOpts.map(opt =>
            typeof opt === 'string' ? { value: opt, label: opt } : { value: opt.value, label: tLabel(opt.label, lang) }
          ),
          ...uploadedFonts.map(a => ({
            value: `"${a.fontFamily}", sans-serif`,
            label: `★ ${a.name}`
          }))
        ];
        if (strVal && !options.some(o => o.value === strVal)) {
          options.push({ value: strVal, label: strVal.replace(/['"]/g, '') });
        }

        return (
          <div className="font-control">
            <StudioSelect value={strVal} options={options} onChange={v => setParam(field.key, v)} />
            <button type="button" className="btn btn-sm" onClick={() => fileInputRef.current?.click()}>
              {t.loadFontFile}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".ttf,.otf,.woff,.woff2"
              style={{ display: 'none' }}
              onChange={e => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void uploadAssetAndBind(field.key, file, 'font');
              }}
            />
          </div>
        );
      })()}
    </div>
  );
};

export const InspectorPanel: React.FC = () => {
  const lang = useStudioStore(s => s.lang);
  const scenes = useStudioStore(s => s.scenes);
  const activeId = useStudioStore(s => s.activeId);
  const params = useStudioStore(s => s.params);
  const assets = useStudioStore(s => s.assets);
  const presetsByScene = useStudioStore(s => s.presetsByScene);
  const selectedPresetName = useStudioStore(s => s.selectedPresetName);
  const openPresetModal = useStudioStore(s => s.openPresetModal);
  const applyNamedPreset = useStudioStore(s => s.applyNamedPreset);
  const deleteNamedPreset = useStudioStore(s => s.deleteNamedPreset);
  const importPresetsFromFile = useStudioStore(s => s.importPresetsFromFile);
  const exportPresetsJson = useStudioStore(s => s.exportPresetsJson);
  const resetActiveParams = useStudioStore(s => s.resetActiveParams);

  const importInputRef = useRef<HTMLInputElement | null>(null);
  const t = I18N[lang];
  const activeSpec = scenes.find(s => s.spec.meta.id === activeId)?.spec ?? null;
  const scenePresets = activeId ? presetsByScene[activeId] || [] : [];

  const presetOptions = useMemo<StudioSelectOption[]>(
    () => [
      { value: '', label: t.presetPlaceholder(scenePresets.length) },
      ...scenePresets.map(p => ({
        value: p.name,
        label: p.name,
        thumbUrl: p.thumbUrl
      }))
    ],
    [scenePresets, t]
  );

  return (
    <aside className="inspector-panel">
      <div className="panel-header">
        <span>{t.inspectorTitle}</span>
        <div className="inspector-header-actions">
          <button type="button" className="btn-link" title="Export presets as JSON" onClick={exportPresetsJson}>
            {t.exportPresets}
          </button>
          <button
            type="button"
            className="btn-link"
            title="Import presets from JSON"
            onClick={() => importInputRef.current?.click()}
          >
            {t.importPresets}
          </button>
          <button type="button" className="btn-link" onClick={() => void resetActiveParams()}>
            {t.resetDefaults}
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={e => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void importPresetsFromFile(file);
            }}
          />
        </div>
      </div>

      <div className="preset-bar">
        <div className="preset-select-wrap">
          <StudioSelect
            value={selectedPresetName}
            options={presetOptions}
            compact
            onChange={applyNamedPreset}
            ariaLabel="Presets"
          />
        </div>
        <button
          type="button"
          className="btn btn-sm"
          disabled={!activeSpec}
          onClick={() => openPresetModal(selectedPresetName)}
        >
          {t.savePreset}
        </button>
        <button
          type="button"
          className="btn btn-sm btn-icon"
          disabled={!selectedPresetName}
          title="Delete selected preset"
          onClick={() => void deleteNamedPreset(selectedPresetName)}
        >
          ✕
        </button>
      </div>

      <div className="inspector-body">
        {!activeSpec || !(activeSpec.schema && activeSpec.schema.length > 0) ? (
          <div className="inspector-empty">{t.noParams}</div>
        ) : (
          activeSpec.schema.map(field => (
            <FieldRow key={field.key} field={field} value={params[field.key]} assets={assets} />
          ))
        )}
      </div>

      <ExportSection />
    </aside>
  );
};
