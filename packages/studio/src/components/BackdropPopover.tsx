import React, { useMemo, useRef } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { Film, Image as ImageIcon, Layers, Trash2, Upload } from 'lucide-react';
import type { StageBackdropFit } from '@snoakari/core';
import { I18N } from '../i18n/index.js';
import { findLoadedClip, useStudioStore } from '../store/useStudioStore.js';
import { StudioSelect, type StudioSelectOption } from './StudioSelect.js';

export const BackdropPopover: React.FC = () => {
  const lang = useStudioStore(s => s.lang);
  const scenes = useStudioStore(s => s.scenes);
  const activeKey = useStudioStore(s => s.activeKey);
  const backdrop = useStudioStore(s => s.backdrop);
  const assets = useStudioStore(s => s.assets);
  const isExporting = useStudioStore(s => s.isExporting);
  const updateBackdrop = useStudioStore(s => s.updateBackdrop);
  const uploadBackdropAsset = useStudioStore(s => s.uploadBackdropAsset);
  const clearBackdrop = useStudioStore(s => s.clearBackdrop);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const t = I18N[lang];
  const isActive = Boolean(backdrop.enabled && backdrop.source);
  const activeProjectId = findLoadedClip(scenes, activeKey)?.info.projectId ?? null;

  const backdropAssets = useMemo(() => {
    const valid = assets.filter(a => a.kind === 'video' || a.kind === 'image');
    const proj = activeProjectId ? valid.filter(a => a.scope === 'project' && a.projectId === activeProjectId) : [];
    const common = valid.filter(a => a.scope === 'common');
    return { proj, common, all: [...proj, ...common] };
  }, [assets, activeProjectId]);

  const currentAsset = useMemo(
    () => assets.find(a => a.ref === backdrop.source),
    [assets, backdrop.source]
  );

  const reuseOptions = useMemo<StudioSelectOption[]>(() => {
    const opts: StudioSelectOption[] = [{ value: '', label: t.backdropReuse }];
    for (const a of backdropAssets.proj) {
      opts.push({
        value: a.ref,
        label: a.name,
        thumbUrl: a.kind === 'image' ? a.url : a.thumbUrl,
        group: t.projectResourceGroup
      });
    }
    for (const a of backdropAssets.common) {
      opts.push({
        value: a.ref,
        label: a.name,
        thumbUrl: a.kind === 'image' ? a.url : a.thumbUrl,
        group: t.commonResourceGroup
      });
    }
    return opts;
  }, [backdropAssets, t]);

  const fitOptions: Array<{ id: StageBackdropFit; label: string }> = [
    { id: 'contain', label: t.backdropFitContain },
    { id: 'cover', label: t.backdropFitCover },
    { id: 'fill', label: t.backdropFitFill }
  ];

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          disabled={isExporting}
          className={`inline-flex h-6 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition disabled:opacity-45 ${
            isActive
              ? 'border-[#6366f1]/50 bg-[#6366f1]/18 text-[#c7d2fe]'
              : 'border-[#252832] bg-[#17191f] text-[#9ea3b4] hover:border-[#3c4152] hover:text-white'
          }`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${isActive ? 'bg-emerald-400 shadow-[0_0_6px_#34d399]' : 'bg-[#565c70]'}`} />
          <Layers className="h-3 w-3" />
          <span>{t.backdropBtn}</span>
          {isActive && backdrop.includeInExport && (
            <span className="rounded bg-red-500/25 px-1 text-[9px] font-bold text-red-300">REC</span>
          )}
        </button>
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          className="z-[10010] flex w-[310px] flex-col gap-3 rounded-xl border border-[#343846] bg-[#15171e] p-3.5 text-xs text-[#eceef4] shadow-2xl"
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold text-white">{t.backdropTitle}</span>
            <button
              type="button"
              disabled={!backdrop.source}
              onClick={clearBackdrop}
              className="inline-flex items-center gap-1 text-[11px] text-[#8b90a0] hover:text-red-300 disabled:opacity-35"
            >
              <Trash2 className="h-3 w-3" />
              <span>{t.clearMedia}</span>
            </button>
          </div>

          <div className="flex items-center gap-2 rounded-lg border border-[#252832] bg-[#0e1014] px-2.5 py-2">
            {backdrop.kind === 'image' ? (
              <ImageIcon className="h-4 w-4 shrink-0 text-[#8b90a0]" />
            ) : (
              <Film className="h-4 w-4 shrink-0 text-[#8b90a0]" />
            )}
            <div className="min-w-0 flex-1 truncate text-[11.5px] text-[#c4c8d6]" title={currentAsset?.name || backdrop.source}>
              {currentAsset?.name ||
                (backdrop.source ? (backdrop.kind === 'image' ? t.imageLoaded : t.videoLoaded) : t.backdropNone)}
            </div>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-6 items-center gap-1 rounded border border-[#2e3240] bg-[#1a1d26] px-2 text-[11px] text-[#eceef4] hover:border-[#4b5166]"
            >
              <Upload className="h-3 w-3" />
              <span>{t.uploadResource}</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="video/mp4,video/webm,video/quicktime,video/*,image/*"
              className="hidden"
              onChange={e => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void uploadBackdropAsset(file);
              }}
            />
          </div>

          {backdropAssets.all.length > 0 && (
            <StudioSelect
              value={backdrop.source.startsWith('asset://') ? backdrop.source : ''}
              options={reuseOptions}
              compact
              onChange={ref => {
                if (!ref) return;
                const found = backdropAssets.all.find(a => a.ref === ref);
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
              <label className="flex cursor-pointer items-center gap-2 text-xs text-[#d6d9e4]">
                <input
                  type="checkbox"
                  checked={backdrop.enabled}
                  onChange={e => updateBackdrop({ enabled: e.target.checked })}
                  className="accent-[#6366f1]"
                />
                <span>{t.backdropEnable}</span>
              </label>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[11.5px] text-[#a6abc0]">
                  <span>{t.backdropOpacity}</span>
                  <span className="tabular-nums font-mono">{Math.round(backdrop.opacity * 100)}%</span>
                </div>
                <input
                  type="range"
                  className="studio-range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={backdrop.opacity}
                  onChange={e => updateBackdrop({ opacity: parseFloat(e.target.value) })}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="text-[11.5px] text-[#a6abc0]">{t.backdropFit}</span>
                <div className="grid grid-cols-3 gap-1">
                  {fitOptions.map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateBackdrop({ fit: opt.id })}
                      className={`h-6 rounded border text-[11px] transition ${
                        backdrop.fit === opt.id
                          ? 'border-[#6366f1]/60 bg-[#6366f1]/20 text-[#c7d2fe]'
                          : 'border-[#252832] bg-[#17191f] text-[#8b90a0] hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {backdrop.kind === 'video' && (
                <>
                  <div className="flex items-center justify-between gap-2 text-[11.5px] text-[#c4c8d6]">
                    <span>{t.backdropOffset}</span>
                    <input
                      type="number"
                      step={0.1}
                      value={backdrop.offsetSec}
                      onChange={e => {
                        const v = parseFloat(e.target.value);
                        updateBackdrop({ offsetSec: Number.isFinite(v) ? v : 0 });
                      }}
                      className="h-7 w-20 rounded border border-[#252832] bg-[#0e1014] px-2 text-center font-mono text-xs text-white outline-none focus:border-[#6366f1]"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <label className="flex cursor-pointer items-center gap-1.5 text-[11.5px] text-[#d6d9e4]">
                      <input
                        type="checkbox"
                        checked={backdrop.loop}
                        onChange={e => updateBackdrop({ loop: e.target.checked })}
                        className="accent-[#6366f1]"
                      />
                      <span>{t.backdropLoop}</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5 text-[11.5px] text-[#d6d9e4]">
                      <input
                        type="checkbox"
                        checked={backdrop.muted}
                        onChange={e => updateBackdrop({ muted: e.target.checked })}
                        className="accent-[#6366f1]"
                      />
                      <span>{t.backdropMuted}</span>
                    </label>
                  </div>

                  {!backdrop.muted && (
                    <div className="flex items-center gap-2 text-[11px] text-[#8b90a0]">
                      <span className="shrink-0">{t.backdropVolume}</span>
                      <input
                        type="range"
                        className="studio-range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={backdrop.volume}
                        onChange={e => updateBackdrop({ volume: parseFloat(e.target.value) })}
                      />
                      <span className="tabular-nums w-8 text-right font-mono">{Math.round(backdrop.volume * 100)}%</span>
                    </div>
                  )}
                </>
              )}

              <div className="rounded-lg border border-[#252832] bg-[#1a1c24] p-2.5">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-[#eceef4]">
                  <input
                    type="checkbox"
                    checked={backdrop.includeInExport}
                    onChange={e => updateBackdrop({ includeInExport: e.target.checked })}
                    className="accent-[#6366f1]"
                  />
                  <span>{t.backdropIncludeExport}</span>
                </label>
                <p className="mt-1 text-[10.5px] leading-relaxed text-[#8b90a0]">
                  {backdrop.includeInExport ? t.backdropIncludeExportHint : t.backdropPreviewOnlyHint}
                </p>
              </div>
            </>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
};
