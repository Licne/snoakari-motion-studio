import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Film, Image as ImageIcon, Music, Pause, Play, RotateCcw, Upload, X } from 'lucide-react';
import type { AssetKind, AssetRecord, SchemaField } from '@snoakari/core';
import { DEFAULT_FONT_OPTIONS, I18N, tLabel } from '../../i18n/index.js';
import { studioEngine } from '../../engine/controller.js';
import { audioAudition, type AudioAuditionState } from '../../engine/audioAudition.js';
import { useStudioStore } from '../../store/useStudioStore.js';
import { StudioSelect, type StudioSelectOption } from '../StudioSelect.js';
import { RESOURCE_DRAG_MIME } from '../ResourcesPanel.js';

interface FieldRowProps {
  field: SchemaField;
  value: unknown;
  assets: AssetRecord[];
  activeProjectId: string | null;
  onChangeValue?: (key: string, value: unknown) => void;
  onResetValue?: (key: string) => void;
  onUploadBind?: (key: string, file: File, kind: AssetKind) => Promise<void>;
}

export const FieldRow: React.FC<FieldRowProps> = ({
  field,
  value,
  assets,
  activeProjectId,
  onChangeValue,
  onResetValue,
  onUploadBind
}) => {
  const lang = useStudioStore(s => s.lang);
  const storeSetParam = useStudioStore(s => s.setParam);
  const storeResetSingleParam = useStudioStore(s => s.resetSingleParam);
  const storeUploadAssetAndBind = useStudioStore(s => s.uploadAssetAndBind);
  const setParam = onChangeValue ?? storeSetParam;
  const resetSingleParam = onResetValue ?? storeResetSingleParam;
  const uploadAssetAndBind = onUploadBind ?? storeUploadAssetAndBind;
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [audition, setAudition] = useState<AudioAuditionState | null>(null);

  const t = I18N[lang];
  const labelText = tLabel(field.label, lang) || field.key;
  const descText = field.description ? tLabel(field.description, lang) : '';
  const type = field.type || 'text';
  const isModified = value !== field.default && !(value === undefined && field.default === undefined);

  useEffect(() => {
    if (type !== 'audio') return;
    return audioAudition.subscribe(setAudition);
  }, [type]);

  const bindResourceRef = (ref: string, mediaType: 'image' | 'audio' | 'video' | 'subtitle' | 'font', fontFamily?: string) => {
    if (mediaType === 'font' && fontFamily) {
      setParam(field.key, `"${fontFamily}", sans-serif`);
      return;
    }
    setParam(field.key, ref);
    if (mediaType === 'image') void studioEngine.media.ensureImage(ref).then(() => studioEngine.markDirty());
    else if (mediaType === 'video') void studioEngine.video.ensureVideo(ref).then(() => studioEngine.markDirty());
    else if (mediaType === 'subtitle') void studioEngine.subtitles.ensureSubtitles(ref).then(() => studioEngine.markDirty());
    else if (mediaType === 'audio') {
      void studioEngine.audioAnalysis.ensureAnalyzed(ref, field.key);
      studioEngine.replay(true);
    }
  };

  const isMediaField =
    type === 'image' || type === 'audio' || type === 'video' || type === 'subtitle' || type === 'font';

  const handleDragOver = (e: React.DragEvent) => {
    if (!isMediaField) return;
    if (e.dataTransfer.types.includes(RESOURCE_DRAG_MIME) || e.dataTransfer.types.includes('Files')) {
      e.preventDefault();
      setDropActive(true);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    if (!isMediaField) return;
    setDropActive(false);
    const rawRes = e.dataTransfer.getData(RESOURCE_DRAG_MIME);
    if (rawRes) {
      e.preventDefault();
      try {
        const parsed = JSON.parse(rawRes) as { ref: string; kind: string; fontFamily?: string };
        if (parsed.kind === type) {
          bindResourceRef(parsed.ref, type, parsed.fontFamily);
        }
      } catch {
        // ignore
      }
      return;
    }
    const file = e.dataTransfer.files?.[0];
    if (file) {
      e.preventDefault();
      void uploadAssetAndBind(field.key, file, type);
    }
  };

  const groupedMediaOptions = useMemo<StudioSelectOption[]>(() => {
    if (type !== 'image' && type !== 'audio' && type !== 'video' && type !== 'subtitle') return [];
    const matching = assets.filter(a => a.kind === type);
    const projList = activeProjectId ? matching.filter(a => a.scope === 'project' && a.projectId === activeProjectId) : [];
    const commonList = matching.filter(a => a.scope === 'common');
    const formatLabel = (a: AssetRecord) =>
      type === 'video' && a.width && a.height
        ? `${a.name} (${a.width}×${a.height}${a.duration ? ` · ${a.duration.toFixed(1)}s` : ''})`
        : a.name;

    const opts: StudioSelectOption[] = [{ value: '', label: t.reuseAsset }];
    for (const a of projList) {
      opts.push({
        value: a.ref,
        label: formatLabel(a),
        thumbUrl: type === 'image' ? a.url : a.thumbUrl,
        group: t.projectResourceGroup
      });
    }
    for (const a of commonList) {
      opts.push({
        value: a.ref,
        label: formatLabel(a),
        thumbUrl: type === 'image' ? a.url : a.thumbUrl,
        group: t.commonResourceGroup
      });
    }
    return opts;
  }, [assets, activeProjectId, type, t]);

  if (type === 'checkbox') {
    return (
      <div className="group flex items-center justify-between gap-2 py-0.5">
        <label className="flex cursor-pointer items-center gap-2 text-xs text-[#d6d9e4] select-none">
          <input
            type="checkbox"
            checked={Boolean(value)}
            onChange={e => setParam(field.key, e.target.checked)}
            className="accent-[#6366f1]"
          />
          <span>{labelText}</span>
        </label>
        {isModified && (
          <button
            type="button"
            title={t.resetFieldTip}
            onClick={() => resetSingleParam(field.key)}
            className="inline-flex h-5 w-5 items-center justify-center rounded text-[#818cf8] opacity-70 hover:bg-[#232631] hover:opacity-100"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={() => setDropActive(false)}
      onDrop={handleDrop}
      className={`group flex flex-col gap-1.5 rounded-lg transition ${
        dropActive ? 'bg-[#6366f1]/15 p-1.5 -m-1.5 ring-1 ring-[#6366f1]' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs text-[#cfd3e0]">
          <span>{labelText}</span>
          {isModified && (
            <button
              type="button"
              title={t.resetFieldTip}
              onClick={() => resetSingleParam(field.key)}
              className="inline-flex h-4 w-4 items-center justify-center rounded text-[#818cf8] opacity-75 transition hover:bg-[#232631] hover:opacity-100"
            >
              <RotateCcw className="h-2.5 w-2.5" />
            </button>
          )}
        </span>
        {(type === 'range' || type === 'color') && (
          <span className="tabular-nums font-mono text-xs text-[#8b90a0]">
            {String(value ?? '')}
            {field.unit || ''}
          </span>
        )}
      </div>

      {descText && <p className="-mt-1 text-[0.6875rem] leading-snug text-[#72788c]">{descText}</p>}

      {type === 'text' && (
        <>
          <input
            type="text"
            value={String(value ?? '')}
            maxLength={field.maxLength}
            placeholder={field.placeholder ? tLabel(field.placeholder, lang) : undefined}
            onChange={e => setParam(field.key, e.target.value)}
            className="h-8 w-full rounded-md border border-[#252832] bg-[#0c0d10] px-2.5 text-xs text-white outline-none transition focus:border-[#6366f1]"
          />
          {Array.isArray(field.presets) && field.presets.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {field.presets.map(p => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setParam(field.key, p)}
                  className="rounded border border-[#252832] bg-[#17191f] px-2 py-0.5 text-[0.6875rem] text-[#9ea3b4] hover:border-[#3c4152] hover:text-white"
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
          className="w-full resize-y rounded-md border border-[#252832] bg-[#0c0d10] px-2.5 py-2 text-xs text-white outline-none transition focus:border-[#6366f1]"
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
          className="tabular-nums h-8 w-full rounded-md border border-[#252832] bg-[#0c0d10] px-2.5 font-mono text-xs text-white outline-none transition focus:border-[#6366f1]"
        />
      )}

      {type === 'range' && (
        <input
          type="range"
          className="studio-range"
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
            typeof opt === 'string'
              ? { value: opt, label: opt }
              : { value: opt.value, label: tLabel(opt.label, lang) }
          )}
          onChange={v => setParam(field.key, v)}
        />
      )}

      {type === 'color' && (
        <div className="flex items-center gap-2">
          <input
            type="color"
            value={typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : '#ffffff'}
            onChange={e => setParam(field.key, e.target.value)}
            className="h-8 w-9 shrink-0 cursor-pointer rounded-md border border-[#252832] bg-[#0c0d10] p-0.5"
          />
          <input
            type="text"
            value={String(value ?? '#ffffff')}
            onChange={e => setParam(field.key, e.target.value)}
            className="h-8 flex-1 rounded-md border border-[#252832] bg-[#0c0d10] px-2.5 font-mono text-xs text-white outline-none focus:border-[#6366f1]"
          />
        </div>
      )}

      {(type === 'image' || type === 'audio' || type === 'video' || type === 'subtitle') && (() => {
        const strVal = typeof value === 'string' ? value : '';
        const resolvedUrl = studioEngine.media.resolveSrc(strVal);
        const currentAsset = assets.find(a => a.ref === strVal || `asset://${a.id}` === strVal);
        const previewThumb =
          type === 'image' ? resolvedUrl : type === 'video' ? currentAsset?.thumbUrl : undefined;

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

        const statusText = currentAsset
          ? type === 'video' && currentAsset.width && currentAsset.height
            ? `${currentAsset.name} (${currentAsset.width}×${currentAsset.height})`
            : currentAsset.name
          : resolvedUrl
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

        const auditionKey = currentAsset?.ref || strVal || resolvedUrl;
        const isAudioActive = type === 'audio' && Boolean(resolvedUrl) && audition?.activeRef === auditionKey;
        const isAudioPlaying = isAudioActive && Boolean(audition?.playing);
        const audioDur = isAudioActive && (audition?.duration ?? 0) > 0 ? audition!.duration : currentAsset?.duration ?? 0;
        const audioPct = isAudioActive && audioDur > 0 ? Math.min(100, ((audition?.currentTime ?? 0) / audioDur) * 100) : 0;

        return (
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-col gap-1.5 rounded-md border border-[#252832] bg-[#0c0d10] p-1.5">
              <div className="flex items-center gap-2">
                {previewThumb ? (
                  <img
                    src={previewThumb}
                    alt=""
                    className="h-8 w-8 shrink-0 rounded border border-[#252832] bg-[#16181f] object-cover"
                  />
                ) : type === 'audio' && resolvedUrl ? (
                  <button
                    type="button"
                    onClick={() => audioAudition.toggle(auditionKey, resolvedUrl)}
                    title={isAudioPlaying ? t.auditionPauseTip : t.auditionPlayTip}
                    aria-label={isAudioPlaying ? t.auditionPauseTip : t.auditionPlayTip}
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded border transition ${
                      isAudioPlaying
                        ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
                        : 'border-emerald-500/35 bg-[#16181f] text-emerald-300 hover:border-emerald-400/65 hover:bg-emerald-500/15'
                    }`}
                  >
                    {isAudioPlaying ? (
                      <Pause className="h-3.5 w-3.5 fill-current" />
                    ) : (
                      <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
                    )}
                  </button>
                ) : (
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-[#252832] bg-[#16181f] text-[#7a8094]">
                    {type === 'image' ? (
                      <ImageIcon className="h-3.5 w-3.5" />
                    ) : type === 'video' ? (
                      <Film className="h-3.5 w-3.5" />
                    ) : type === 'subtitle' ? (
                      <FileText className="h-3.5 w-3.5" />
                    ) : (
                      <Music className="h-3.5 w-3.5" />
                    )}
                  </div>
                )}

                <div className="min-w-0 flex-1 truncate text-xs text-[#9ea3b4]" title={statusText}>
                  {statusText}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex h-6 items-center gap-1 rounded border border-[#2a2e3a] bg-[#17191f] px-2 text-xs text-[#d6d9e4] hover:border-[#3c4152] hover:text-white"
                  >
                    <Upload className="h-3 w-3" />
                    <span>{uploadLabel}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!strVal}
                    title={t.clearMedia}
                    onClick={() => {
                      if (isAudioActive) audioAudition.stop();
                      setParam(field.key, '');
                    }}
                    className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#2a2e3a] bg-[#17191f] text-[#8b90a0] hover:border-red-500/40 hover:text-red-300 disabled:opacity-35"
                  >
                    <X className="h-3 w-3" />
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={acceptAttr}
                    className="hidden"
                    onChange={e => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) void uploadAssetAndBind(field.key, file, type);
                    }}
                  />
                </div>
              </div>

              {isAudioActive && (
                <div className="flex items-center gap-2 px-0.5">
                  <div
                    onClick={e => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      if (rect.width > 0) {
                        audioAudition.seek(auditionKey, (e.clientX - rect.left) / rect.width);
                      }
                    }}
                    className="h-1.5 flex-1 cursor-pointer overflow-hidden rounded-full bg-[#1f232e]"
                  >
                    <div
                      className="h-full bg-emerald-400 transition-[width] duration-75"
                      style={{ width: `${audioPct}%` }}
                    />
                  </div>
                  <span className="tabular-nums shrink-0 font-mono text-[0.6875rem] text-emerald-300/90">
                    {(audition?.currentTime ?? 0).toFixed(1)}s{audioDur > 0 ? ` / ${audioDur.toFixed(1)}s` : ''}
                  </span>
                </div>
              )}
            </div>

            {groupedMediaOptions.length > 1 && (
              <StudioSelect
                value={currentAsset?.ref ?? (strVal.startsWith('asset://') ? strVal : '')}
                options={groupedMediaOptions}
                compact
                onChange={ref => {
                  if (ref) bindResourceRef(ref, type);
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
            typeof opt === 'string'
              ? { value: opt, label: opt }
              : { value: opt.value, label: tLabel(opt.label, lang) }
          ),
          ...uploadedFonts.map(a => ({
            value: `"${a.fontFamily}", sans-serif`,
            label: a.name,
            group: a.scope === 'project' ? t.projectResourceGroup : t.commonResourceGroup
          }))
        ];
        if (strVal && !options.some(o => o.value === strVal)) {
          options.push({ value: strVal, label: strVal.replace(/['"]/g, '') });
        }

        return (
          <div className="flex flex-col gap-1.5">
            <StudioSelect value={strVal} options={options} onChange={v => setParam(field.key, v)} />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-7 items-center justify-center gap-1.5 rounded-md border border-[#252832] bg-[#17191f] text-xs text-[#c7cbd8] hover:border-[#3c4152] hover:text-white"
            >
              <Upload className="h-3 w-3" />
              <span>{t.loadFontFile}</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".ttf,.otf,.woff,.woff2"
              className="hidden"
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
