import React, { useMemo } from 'react';
import {
  Copy,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Layers,
  Maximize2,
  Music,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Trash2,
  Video,
  Volume2,
  VolumeX
} from 'lucide-react';
import {
  mergeItemClipParams,
  type AssetKind,
  type CompositionBlendMode,
  type CompositionItem,
  type CompositionTimingMode,
  type ExportFps,
  type SchemaField,
  type StageBackdropFit
} from '@snoakari/core';
import { I18N, tLabel } from '../../i18n/index.js';
import { studioEngine } from '../../engine/controller.js';
import { findLoadedClip, useStudioStore } from '../../store/useStudioStore.js';
import { inferAssetKindFromFile, probeMediaFile } from '../../utils/mediaProbe.js';
import { FieldRow } from '../inspector/FieldRow.js';
import { StudioSelect } from '../StudioSelect.js';

export const ComposeInspector: React.FC = () => {
  const lang = useStudioStore(s => s.lang);
  const rightWidth = useStudioStore(s => s.rightWidth);
  const rightCollapsed = useStudioStore(s => s.rightCollapsed);
  const compositions = useStudioStore(s => s.compositions);
  const activeCompositionKey = useStudioStore(s => s.activeCompositionKey);
  const selectedItemId = useStudioStore(s => s.selectedItemId);
  const scenes = useStudioStore(s => s.scenes);
  const assets = useStudioStore(s => s.assets);
  const presetsByScene = useStudioStore(s => s.presetsByScene);
  const updateCompositionMeta = useStudioStore(s => s.updateCompositionMeta);
  const fitCompositionDurationToTracks = useStudioStore(s => s.fitCompositionDurationToTracks);
  const updateCompositionItem = useStudioStore(s => s.updateCompositionItem);
  const updateCompositionItemParam = useStudioStore(s => s.updateCompositionItemParam);
  const resetCompositionItemParam = useStudioStore(s => s.resetCompositionItemParam);
  const applyPresetToCompositionItem = useStudioStore(s => s.applyPresetToCompositionItem);
  const duplicateCompositionItem = useStudioStore(s => s.duplicateCompositionItem);
  const splitCompositionItemAtPlayhead = useStudioStore(s => s.splitCompositionItemAtPlayhead);
  const deleteCompositionItem = useStudioStore(s => s.deleteCompositionItem);
  const openClipInWorkshop = useStudioStore(s => s.openClipInWorkshop);
  const showToast = useStudioStore(s => s.showToast);

  const t = I18N[lang];
  const activeComp = useMemo(
    () => compositions.find(c => c.scopeKey === activeCompositionKey) ?? null,
    [compositions, activeCompositionKey]
  );

  const selectedEntry = useMemo(() => {
    if (!activeComp || !selectedItemId) return null;
    for (const tr of activeComp.tracks) {
      const it = tr.items.find(x => x.id === selectedItemId);
      if (it) return { track: tr, item: it };
    }
    return null;
  }, [activeComp, selectedItemId]);

  const selectedItem: CompositionItem | null = selectedEntry?.item ?? null;
  const clipRec = selectedItem?.kind === 'clip' ? findLoadedClip(scenes, selectedItem.clipScopeKey) : null;
  const clipSpec = clipRec?.spec ?? null;
  const clipPresets = clipRec ? presetsByScene[clipRec.info.scopeKey] || [] : [];
  const mergedClipParams = useMemo(
    () => (clipSpec && selectedItem ? mergeItemClipParams(clipSpec, selectedItem.params) : {}),
    [clipSpec, selectedItem]
  );

  const groupedClipSchema = useMemo(() => {
    if (!clipSpec?.schema?.length) return [];
    const groups = new Map<string, SchemaField[]>();
    for (const f of clipSpec.schema) {
      const g = f.group ? tLabel(f.group, lang) : '';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g)!.push(f);
    }
    return Array.from(groups.entries());
  }, [clipSpec, lang]);

  const linkedAsset = useMemo(
    () => (selectedItem?.assetRef ? assets.find(a => a.ref === selectedItem.assetRef) ?? null : null),
    [assets, selectedItem?.assetRef]
  );

  if (rightCollapsed) return null;

  const handleItemMediaUpload = async (fieldKey: string, file: File, kind: AssetKind) => {
    if (!selectedItem || !activeComp) return;
    try {
      const effectiveKind = kind || inferAssetKindFromFile(file);
      const { meta } = await probeMediaFile(file, effectiveKind);
      const rec = await studioEngine.bridge.uploadAsset(file, effectiveKind, {
        ...meta,
        projectId: activeComp.projectId
      });
      await useStudioStore.getState().syncWorkspaceFromServer();
      if (effectiveKind === 'font' && rec.fontFamily) {
        updateCompositionItemParam(selectedItem.id, fieldKey, `"${rec.fontFamily}", sans-serif`);
      } else {
        updateCompositionItemParam(selectedItem.id, fieldKey, rec.ref);
      }
      showToast(rec.name);
    } catch (err) {
      showToast(`${t.uploadErr}${err instanceof Error ? err.message : String(err)}`, true);
    }
  };

  const timingOptions: Array<{ value: CompositionTimingMode; label: string }> = [
    { value: 'stretch', label: t.composeTimingStretch },
    { value: 'loop', label: t.composeTimingLoop },
    { value: 'hold', label: t.composeTimingHold }
  ];

  const blendOptions: Array<{ value: CompositionBlendMode; label: string }> = [
    { value: 'source-over', label: 'Normal' },
    { value: 'screen', label: 'Screen' },
    { value: 'lighter', label: 'Lighter (Add)' },
    { value: 'multiply', label: 'Multiply' },
    { value: 'overlay', label: 'Overlay' }
  ];

  const fitOptions: Array<{ value: StageBackdropFit; label: string }> = [
    { value: 'contain', label: t.backdropFitContain },
    { value: 'cover', label: t.backdropFitCover },
    { value: 'fill', label: t.backdropFitFill }
  ];

  const fpsOptions = [
    { value: '24', label: '24 fps' },
    { value: '25', label: '25 fps' },
    { value: '30', label: '30 fps' },
    { value: '60', label: '60 fps' }
  ];

  const naturalDur =
    selectedItem?.kind === 'clip'
      ? clipSpec?.meta.defaultDuration ?? 5
      : linkedAsset?.duration && linkedAsset.duration > 0.1
        ? Number(linkedAsset.duration.toFixed(2))
        : null;

  return (
    <aside
      data-obs-hide="true"
      style={{ width: `calc(${rightWidth}px * var(--ui-scale, 1))`, maxWidth: '42vw' }}
      className="flex h-full min-h-0 shrink-0 flex-col border-l border-[#252832] bg-[#111216]"
    >
      {!activeComp ? (
        <div className="flex flex-1 flex-col items-center justify-center p-6 text-center text-xs text-[#6d7386]">
          <Layers className="mb-2 h-6 w-6 opacity-45" />
          <p>{t.composeSelectItemHint}</p>
        </div>
      ) : !selectedItem ? (
        /* Composition Settings Panel (when no timeline item is selected) */
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3.5 gap-3">
          <div className="flex items-center gap-2 border-b border-[#252832] pb-2.5">
            <SlidersHorizontal className="h-4 w-4 text-[#818cf8]" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#d6d9e4]">{t.composeSettingsTitle}</h2>
          </div>

          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[#8b90a0]">{t.composeNameLabel}</span>
            <input
              type="text"
              value={activeComp.name}
              onChange={e => updateCompositionMeta({ name: e.target.value })}
              className="h-8 rounded-md border border-[#252832] bg-[#0c0d10] px-2.5 text-xs text-white outline-none focus:border-[#6366f1]"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[#8b90a0]">{t.composeDescLabel}</span>
            <textarea
              rows={2}
              value={activeComp.description || ''}
              onChange={e => updateCompositionMeta({ description: e.target.value })}
              className="rounded-md border border-[#252832] bg-[#0c0d10] p-2 text-xs text-white outline-none focus:border-[#6366f1]"
            />
          </label>

          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1 text-xs">
              <span className="text-[#8b90a0]">{t.composeFpsLabel}</span>
              <StudioSelect
                value={String(activeComp.fps)}
                options={fpsOptions}
                onChange={v => updateCompositionMeta({ fps: Number(v) as ExportFps })}
                compact
              />
            </div>

            <div className="flex flex-col gap-1 text-xs">
              <span className="text-[#8b90a0]">{t.composeDurationLabel}</span>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={0.5}
                  max={7200}
                  step={0.5}
                  value={activeComp.duration}
                  onChange={e => {
                    const n = parseFloat(e.target.value);
                    if (Number.isFinite(n)) updateCompositionMeta({ duration: n });
                  }}
                  className="tabular-nums h-7 w-full rounded-md border border-[#252832] bg-[#0c0d10] px-2 font-mono text-xs text-white outline-none focus:border-[#6366f1]"
                />
                <button
                  type="button"
                  onClick={fitCompositionDurationToTracks}
                  title={t.composeFitDuration}
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#252832] bg-[#17191f] text-[#9ea3b4] hover:text-white"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-[#252832] bg-[#15171d] p-3 text-xs text-[#8b90a0] leading-relaxed">
            <p className="mb-1.5 text-[#c7d2fe] font-medium">{t.composeSelectItemHint}</p>
            <p>{t.composeExportTransparentTip}</p>
          </div>
        </div>
      ) : (
        /* Selected Timeline Item Inspector */
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Item Header */}
          <div className="flex shrink-0 flex-col gap-2 border-b border-[#252832] bg-[#14161c] p-3">
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded ${
                  selectedItem.kind === 'clip'
                    ? 'bg-[#6366f1]/25 text-[#a5b4fc]'
                    : selectedItem.kind === 'video'
                      ? 'bg-sky-500/20 text-sky-300'
                      : selectedItem.kind === 'audio'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-amber-500/20 text-amber-300'
                }`}
              >
                {selectedItem.kind === 'clip' ? (
                  <Film className="h-3 w-3" />
                ) : selectedItem.kind === 'video' ? (
                  <Video className="h-3 w-3" />
                ) : selectedItem.kind === 'audio' ? (
                  <Music className="h-3 w-3" />
                ) : (
                  <ImageIcon className="h-3 w-3" />
                )}
              </span>
              <input
                type="text"
                value={selectedItem.name}
                onChange={e => updateCompositionItem(selectedItem.id, { name: e.target.value })}
                className="h-6 min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 text-xs font-semibold text-white outline-none hover:border-[#2c303e] focus:border-[#6366f1] focus:bg-[#0c0d10]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {selectedItem.kind === 'clip' && selectedItem.clipScopeKey && (
                <button
                  type="button"
                  onClick={() => void openClipInWorkshop(selectedItem.clipScopeKey!)}
                  className="inline-flex h-6 items-center gap-1 rounded border border-[#252832] bg-[#17191f] px-2 text-[0.6875rem] text-[#c7cbd8] hover:border-[#6366f1]/55 hover:text-white"
                >
                  <ExternalLink className="h-3 w-3" />
                  <span>{t.composeOpenInWorkshop}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => splitCompositionItemAtPlayhead(selectedItem.id)}
                title={t.composeSplitBtn}
                className="inline-flex h-6 items-center gap-1 rounded border border-[#252832] bg-[#17191f] px-2 text-[0.6875rem] text-[#c7cbd8] hover:border-[#3c4152] hover:text-white"
              >
                <Scissors className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => duplicateCompositionItem(selectedItem.id)}
                title={t.composeDuplicateItem}
                className="inline-flex h-6 items-center gap-1 rounded border border-[#252832] bg-[#17191f] px-2 text-[0.6875rem] text-[#c7cbd8] hover:border-[#3c4152] hover:text-white"
              >
                <Copy className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => deleteCompositionItem(selectedItem.id)}
                title={t.composeDeleteItem}
                className="inline-flex h-6 items-center gap-1 rounded border border-red-500/30 bg-red-500/10 px-2 text-[0.6875rem] text-red-300 hover:bg-red-500/25"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
            {/* Section 1: Timing & Playback */}
            <div className="flex flex-col gap-2 rounded-lg border border-[#252832] bg-[#15171d] p-2.5">
              <div className="text-[0.6875rem] font-semibold uppercase tracking-wider text-[#7a8094]">
                {t.composeLayerTiming}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[0.6875rem] text-[#8b90a0]">
                    <span>{t.composeStartSec}</span>
                    <button
                      type="button"
                      onClick={() =>
                        updateCompositionItem(selectedItem.id, {
                          start: Math.round(studioEngine.getCurrentTime() * 100) / 100
                        })
                      }
                      className="text-[#818cf8] hover:underline"
                    >
                      {t.composeAlignPlayhead}
                    </button>
                  </div>
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={selectedItem.start}
                    onChange={e => {
                      const n = parseFloat(e.target.value);
                      if (Number.isFinite(n)) updateCompositionItem(selectedItem.id, { start: Math.max(0, n) });
                    }}
                    className="tabular-nums h-7 rounded border border-[#252832] bg-[#0c0d10] px-2 font-mono text-xs text-white outline-none focus:border-[#6366f1]"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[0.6875rem] text-[#8b90a0]">
                    <span>{t.composeDurSec}</span>
                    <div className="flex items-center gap-1.5">
                      {naturalDur && (
                        <button
                          type="button"
                          onClick={() => updateCompositionItem(selectedItem.id, { duration: naturalDur })}
                          className="text-[#818cf8] hover:underline"
                        >
                          {t.composeMatchNatural}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          updateCompositionItem(selectedItem.id, {
                            start: 0,
                            duration: activeComp.duration
                          })
                        }
                        className="text-[#818cf8] hover:underline"
                      >
                        {t.composeFillFull}
                      </button>
                    </div>
                  </div>
                  <input
                    type="number"
                    min={0.05}
                    step={0.1}
                    value={selectedItem.duration}
                    onChange={e => {
                      const n = parseFloat(e.target.value);
                      if (Number.isFinite(n)) updateCompositionItem(selectedItem.id, { duration: Math.max(0.05, n) });
                    }}
                    className="tabular-nums h-7 rounded border border-[#252832] bg-[#0c0d10] px-2 font-mono text-xs text-white outline-none focus:border-[#6366f1]"
                  />
                </div>
              </div>

              {selectedItem.kind === 'clip' && (
                <div className="flex flex-col gap-1.5 pt-1">
                  <span className="text-[0.6875rem] text-[#8b90a0]">{t.composeTimingMode}</span>
                  <StudioSelect
                    value={selectedItem.timingMode || 'stretch'}
                    options={timingOptions}
                    onChange={v =>
                      updateCompositionItem(selectedItem.id, {
                        timingMode: v as CompositionTimingMode,
                        loopDuration: selectedItem.loopDuration || clipSpec?.meta.defaultDuration || 5
                      })
                    }
                    compact
                  />
                  {(selectedItem.timingMode === 'loop' || selectedItem.timingMode === 'hold') && (
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-[#8b90a0]">{t.composeLoopPeriod}</span>
                      <input
                        type="number"
                        min={0.2}
                        step={0.5}
                        value={selectedItem.loopDuration ?? clipSpec?.meta.defaultDuration ?? 5}
                        onChange={e => {
                          const n = parseFloat(e.target.value);
                          if (Number.isFinite(n) && n >= 0.2) {
                            updateCompositionItem(selectedItem.id, { loopDuration: n });
                          }
                        }}
                        className="tabular-nums h-7 w-24 rounded border border-[#252832] bg-[#0c0d10] px-2 font-mono text-xs text-white outline-none focus:border-[#6366f1]"
                      />
                    </div>
                  )}
                </div>
              )}

              {(selectedItem.kind === 'video' || selectedItem.kind === 'audio') && (
                <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[0.6875rem] text-[#8b90a0]">{t.composeMediaOffset}</span>
                    <input
                      type="number"
                      min={0}
                      step={0.1}
                      value={selectedItem.mediaOffset ?? 0}
                      onChange={e => {
                        const n = parseFloat(e.target.value);
                        if (Number.isFinite(n)) updateCompositionItem(selectedItem.id, { mediaOffset: Math.max(0, n) });
                      }}
                      className="tabular-nums h-7 w-20 rounded border border-[#252832] bg-[#0c0d10] px-2 font-mono text-xs text-white outline-none focus:border-[#6366f1]"
                    />
                  </div>
                  <label className="flex cursor-pointer items-center gap-1.5 text-xs text-[#c7cbd8]">
                    <input
                      type="checkbox"
                      checked={Boolean(selectedItem.loop)}
                      onChange={e => updateCompositionItem(selectedItem.id, { loop: e.target.checked })}
                      className="accent-[#6366f1]"
                    />
                    <span>{t.composeMediaLoop}</span>
                  </label>
                </div>
              )}
            </div>

            {/* Section 2: Visual Compositing & Transform */}
            {selectedItem.kind !== 'audio' && (
              <div className="flex flex-col gap-2 rounded-lg border border-[#252832] bg-[#15171d] p-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[0.6875rem] font-semibold uppercase tracking-wider text-[#7a8094]">
                    {t.composeTransform}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updateCompositionItem(
                        selectedItem.id,
                        { opacity: 1, scale: 1, x: 0, y: 0, blendMode: 'source-over' },
                        { audioDirty: false }
                      )
                    }
                    title={t.resetFieldTip}
                    className="inline-flex h-5 w-5 items-center justify-center rounded text-[#8b90a0] hover:bg-[#252832] hover:text-white"
                  >
                    <RotateCcw className="h-3 w-3" />
                  </button>
                </div>

                <div className="flex items-center gap-2 text-xs">
                  <span className="w-16 shrink-0 text-[#8b90a0]">{t.composeOpacity}</span>
                  <input
                    type="range"
                    className="studio-range flex-1"
                    min={0}
                    max={1}
                    step={0.01}
                    value={selectedItem.opacity ?? 1}
                    onChange={e =>
                      updateCompositionItem(
                        selectedItem.id,
                        { opacity: parseFloat(e.target.value) },
                        { undoKey: `opacity:${selectedItem.id}`, audioDirty: false }
                      )
                    }
                  />
                  <span className="tabular-nums w-9 text-right font-mono text-[0.6875rem] text-[#c7cbd8]">
                    {Math.round((selectedItem.opacity ?? 1) * 100)}%
                  </span>
                </div>

                <div className="flex items-center gap-2 text-xs">
                  <span className="w-16 shrink-0 text-[#8b90a0]">{t.composeScale}</span>
                  <input
                    type="range"
                    className="studio-range flex-1"
                    min={0.1}
                    max={3}
                    step={0.02}
                    value={selectedItem.scale ?? 1}
                    onChange={e =>
                      updateCompositionItem(
                        selectedItem.id,
                        { scale: parseFloat(e.target.value) },
                        { undoKey: `scale:${selectedItem.id}`, audioDirty: false }
                      )
                    }
                  />
                  <span className="tabular-nums w-9 text-right font-mono text-[0.6875rem] text-[#c7cbd8]">
                    {Math.round((selectedItem.scale ?? 1) * 100)}%
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="flex items-center gap-1.5 text-xs">
                    <span className="text-[0.6875rem] text-[#8b90a0]">X</span>
                    <input
                      type="number"
                      step={4}
                      value={selectedItem.x ?? 0}
                      onChange={e =>
                        updateCompositionItem(
                          selectedItem.id,
                          { x: parseFloat(e.target.value) || 0 },
                          { undoKey: `x:${selectedItem.id}`, audioDirty: false }
                        )
                      }
                      className="tabular-nums h-7 w-full rounded border border-[#252832] bg-[#0c0d10] px-2 font-mono text-xs text-white outline-none focus:border-[#6366f1]"
                    />
                  </label>
                  <label className="flex items-center gap-1.5 text-xs">
                    <span className="text-[0.6875rem] text-[#8b90a0]">Y</span>
                    <input
                      type="number"
                      step={4}
                      value={selectedItem.y ?? 0}
                      onChange={e =>
                        updateCompositionItem(
                          selectedItem.id,
                          { y: parseFloat(e.target.value) || 0 },
                          { undoKey: `y:${selectedItem.id}`, audioDirty: false }
                        )
                      }
                      className="tabular-nums h-7 w-full rounded border border-[#252832] bg-[#0c0d10] px-2 font-mono text-xs text-white outline-none focus:border-[#6366f1]"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="flex flex-col gap-1">
                    <span className="text-[0.6875rem] text-[#8b90a0]">{t.composeBlendMode}</span>
                    <StudioSelect
                      value={selectedItem.blendMode || 'source-over'}
                      options={blendOptions}
                      onChange={v =>
                        updateCompositionItem(
                          selectedItem.id,
                          { blendMode: v as CompositionBlendMode },
                          { audioDirty: false }
                        )
                      }
                      compact
                    />
                  </div>
                  {(selectedItem.kind === 'video' || selectedItem.kind === 'image') && (
                    <div className="flex flex-col gap-1">
                      <span className="text-[0.6875rem] text-[#8b90a0]">{t.composeFitMode}</span>
                      <StudioSelect
                        value={selectedItem.fit || 'contain'}
                        options={fitOptions}
                        onChange={v =>
                          updateCompositionItem(
                            selectedItem.id,
                            { fit: v as StageBackdropFit },
                            { audioDirty: false }
                          )
                        }
                        compact
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Section 3: Audio & Fades */}
            {selectedItem.kind !== 'image' && (
              <div className="flex flex-col gap-2 rounded-lg border border-[#252832] bg-[#15171d] p-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[0.6875rem] font-semibold uppercase tracking-wider text-[#7a8094]">
                    {t.composeAudioSection}
                  </span>
                  <button
                    type="button"
                    onClick={() => updateCompositionItem(selectedItem.id, { muted: !selectedItem.muted })}
                    className={`inline-flex h-6 items-center gap-1 rounded border px-1.5 text-[0.6875rem] transition ${
                      selectedItem.muted
                        ? 'border-red-500/45 bg-red-500/15 text-red-300'
                        : 'border-[#252832] bg-[#111216] text-[#c7cbd8]'
                    }`}
                  >
                    {selectedItem.muted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                    <span>{Math.round((selectedItem.muted ? 0 : selectedItem.volume ?? 1) * 100)}%</span>
                  </button>
                </div>

                <input
                  type="range"
                  className="studio-range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={selectedItem.muted ? 0 : selectedItem.volume ?? 1}
                  onChange={e =>
                    updateCompositionItem(
                      selectedItem.id,
                      { volume: parseFloat(e.target.value), muted: false },
                      { undoKey: `vol:${selectedItem.id}`, audioDirty: true }
                    )
                  }
                />

                <div className="grid grid-cols-2 gap-2">
                  <label className="flex flex-col gap-1 text-[0.6875rem] text-[#8b90a0]">
                    <span>{t.composeFadeIn}</span>
                    <input
                      type="number"
                      min={0}
                      max={30}
                      step={0.1}
                      value={selectedItem.fadeIn ?? 0}
                      onChange={e =>
                        updateCompositionItem(selectedItem.id, { fadeIn: Math.max(0, parseFloat(e.target.value) || 0) })
                      }
                      className="tabular-nums h-7 rounded border border-[#252832] bg-[#0c0d10] px-2 font-mono text-xs text-white outline-none focus:border-[#6366f1]"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[0.6875rem] text-[#8b90a0]">
                    <span>{t.composeFadeOut}</span>
                    <input
                      type="number"
                      min={0}
                      max={30}
                      step={0.1}
                      value={selectedItem.fadeOut ?? 0}
                      onChange={e =>
                        updateCompositionItem(selectedItem.id, { fadeOut: Math.max(0, parseFloat(e.target.value) || 0) })
                      }
                      className="tabular-nums h-7 rounded border border-[#252832] bg-[#0c0d10] px-2 font-mono text-xs text-white outline-none focus:border-[#6366f1]"
                    />
                  </label>
                </div>
              </div>
            )}

            {/* Section 4: Per-Instance Clip Parameters (Reusing shared FieldRow!) */}
            {selectedItem.kind === 'clip' && clipSpec && groupedClipSchema.length > 0 && (
              <div className="flex flex-col gap-2.5 rounded-lg border border-[#6366f1]/30 bg-[#15171d] p-2.5">
                <div className="flex flex-col gap-1">
                  <span className="text-[0.6875rem] font-semibold uppercase tracking-wider text-[#a5b4fc]">
                    {t.composeClipParams}
                  </span>
                  <p className="text-[0.6875rem] leading-snug text-[#7a8094]">{t.composeClipParamsHint}</p>
                </div>

                {clipPresets.length > 0 && (
                  <StudioSelect
                    value={selectedItem.presetName || ''}
                    placeholder={t.composeLoadPreset}
                    options={clipPresets.map(p => ({ value: p.name, label: p.name }))}
                    onChange={name => {
                      if (name) applyPresetToCompositionItem(selectedItem.id, name);
                    }}
                    compact
                  />
                )}

                <div className="flex flex-col gap-3">
                  {groupedClipSchema.map(([groupName, fields]) => (
                    <div key={groupName || '__default__'} className="flex flex-col gap-2.5">
                      {groupName && (
                        <div className="border-b border-[#252832] pb-1 text-[0.6875rem] font-semibold text-[#8b90a0]">
                          {groupName}
                        </div>
                      )}
                      {fields.map(field => (
                        <FieldRow
                          key={field.key}
                          field={field}
                          value={mergedClipParams[field.key]}
                          assets={assets}
                          activeProjectId={activeComp.projectId}
                          onChangeValue={(k, v) => updateCompositionItemParam(selectedItem.id, k, v)}
                          onResetValue={k => resetCompositionItemParam(selectedItem.id, k)}
                          onUploadBind={handleItemMediaUpload}
                        />
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );
};
