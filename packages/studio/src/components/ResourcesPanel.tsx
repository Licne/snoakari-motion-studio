import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  ArrowUpRight,
  Copy,
  FileText,
  Film,
  Folder,
  Globe,
  Image as ImageIcon,
  Layers,
  MoreHorizontal,
  Music,
  Pause,
  Play,
  Search,
  Trash2,
  Type,
  Upload,
  X
} from 'lucide-react';
import type { AssetKind, AssetRecord } from '@snoakari/core';
import { I18N, formatBytes } from '../i18n/index.js';
import { audioAudition, type AudioAuditionState } from '../engine/audioAudition.js';
import { findLoadedClip, useStudioStore } from '../store/useStudioStore.js';

export const RESOURCE_DRAG_MIME = 'application/x-snoakari-resource';

const KIND_FILTERS: Array<{ id: 'all' | AssetKind; labelKey: 'kindAll' | 'kindVideo' | 'kindImage' | 'kindAudio' | 'kindSubtitle' | 'kindFont' }> = [
  { id: 'all', labelKey: 'kindAll' },
  { id: 'image', labelKey: 'kindImage' },
  { id: 'video', labelKey: 'kindVideo' },
  { id: 'audio', labelKey: 'kindAudio' },
  { id: 'subtitle', labelKey: 'kindSubtitle' },
  { id: 'font', labelKey: 'kindFont' }
];

function KindIcon({ kind }: { kind: AssetKind }) {
  if (kind === 'image') return <ImageIcon className="h-4 w-4 text-sky-400/80" />;
  if (kind === 'video') return <Film className="h-4 w-4 text-indigo-400/80" />;
  if (kind === 'audio') return <Music className="h-4 w-4 text-emerald-400/80" />;
  if (kind === 'subtitle') return <FileText className="h-4 w-4 text-amber-400/80" />;
  return <Type className="h-4 w-4 text-purple-400/80" />;
}

export const ResourcesPanel: React.FC = () => {
  const lang = useStudioStore(s => s.lang);
  const projects = useStudioStore(s => s.projects);
  const activeProjectFilter = useStudioStore(s => s.activeProjectFilter);
  const scenes = useStudioStore(s => s.scenes);
  const activeKey = useStudioStore(s => s.activeKey);
  const assets = useStudioStore(s => s.assets);
  const resourceScopeTab = useStudioStore(s => s.resourceScopeTab);
  const setResourceScopeTab = useStudioStore(s => s.setResourceScopeTab);
  const uploadStandaloneResource = useStudioStore(s => s.uploadStandaloneResource);
  const promoteResourceToCommon = useStudioStore(s => s.promoteResourceToCommon);
  const deleteResource = useStudioStore(s => s.deleteResource);
  const bindBackdropRef = useStudioStore(s => s.bindBackdropRef);
  const showToast = useStudioStore(s => s.showToast);

  const [kindFilter, setKindFilter] = useState<'all' | AssetKind>('all');
  const [query, setQuery] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const [audition, setAudition] = useState<AudioAuditionState>(() => audioAudition.getState());
  const uploadRef = useRef<HTMLInputElement | null>(null);
  const t = I18N[lang];

  useEffect(() => audioAudition.subscribe(setAudition), []);

  const activeClipProjId = findLoadedClip(scenes, activeKey)?.info.projectId ?? null;
  const currentProjectId =
    activeProjectFilter !== '__all__' && activeProjectFilter !== '__common__'
      ? activeProjectFilter
      : activeClipProjId;
  const currentProject = currentProjectId ? projects.find(p => p.id === currentProjectId) : null;

  // Effective scope: if no active project exists, default view to common
  const effectiveScope: 'project' | 'common' = currentProjectId ? resourceScopeTab : 'common';

  const scopedAssets = useMemo(() => {
    const q = query.trim().toLowerCase();
    return assets.filter(a => {
      if (effectiveScope === 'common') {
        if (a.scope !== 'common') return false;
      } else {
        if (a.scope !== 'project' || a.projectId !== currentProjectId) return false;
      }
      if (kindFilter !== 'all' && a.kind !== kindFilter) return false;
      if (q && !a.name.toLowerCase().includes(q) && !a.id.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [assets, effectiveScope, currentProjectId, kindFilter, query]);

  const totalBytes = useMemo(() => scopedAssets.reduce((sum, a) => sum + (a.size || 0), 0), [scopedAssets]);

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    for (const file of Array.from(files)) {
      void uploadStandaloneResource(file, effectiveScope);
    }
  };

  const handleCardDragStart = (e: React.DragEvent, asset: AssetRecord) => {
    e.dataTransfer.setData(
      RESOURCE_DRAG_MIME,
      JSON.stringify({
        ref: asset.ref,
        kind: asset.kind,
        name: asset.name,
        fontFamily: asset.fontFamily
      })
    );
    e.dataTransfer.effectAllowed = 'copy';
  };

  return (
    <div
      className={`flex min-h-0 flex-1 flex-col transition-colors ${isDragOver ? 'bg-[#6366f1]/10' : ''}`}
      onDragOver={e => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setIsDragOver(true);
        }
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={e => {
        setIsDragOver(false);
        if (e.dataTransfer.files?.length) {
          e.preventDefault();
          handleFiles(e.dataTransfer.files);
        }
      }}
    >
      {/* Dual-Layer Scope Switcher */}
      <div className="flex flex-col gap-2 border-b border-[#252832] p-2.5">
        <div className="grid grid-cols-2 gap-1 rounded-md border border-[#252832] bg-[#0c0d10] p-0.5">
          <button
            type="button"
            disabled={!currentProjectId}
            onClick={() => setResourceScopeTab('project')}
            title={currentProject?.name}
            className={`flex h-6 items-center justify-center gap-1 rounded text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-35 ${
              effectiveScope === 'project'
                ? 'bg-[#6366f1]/22 text-[#c7d2fe]'
                : 'text-[#8b90a0] hover:text-white'
            }`}
          >
            <Folder className="h-3 w-3 shrink-0" />
            <span className="truncate">{currentProject ? currentProject.name : t.scopeProjectResources}</span>
          </button>
          <button
            type="button"
            onClick={() => setResourceScopeTab('common')}
            className={`flex h-6 items-center justify-center gap-1 rounded text-xs font-medium transition ${
              effectiveScope === 'common'
                ? 'bg-[#6366f1]/22 text-[#c7d2fe]'
                : 'text-[#8b90a0] hover:text-white'
            }`}
          >
            <Globe className="h-3 w-3 shrink-0" />
            <span>{t.scopeCommonResources}</span>
          </button>
        </div>

        {/* Search + Upload */}
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6e7487]" />
            <input
              type="text"
              value={query}
              placeholder={t.searchResourcesPlaceholder}
              onChange={e => setQuery(e.target.value)}
              className="h-7 w-full rounded-md border border-[#252832] bg-[#0c0d10] pl-7 pr-6 text-xs text-white placeholder-[#63697a] outline-none focus:border-[#6366f1]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#8b90a0] hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => uploadRef.current?.click()}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-[#252832] bg-[#17191f] px-2 text-xs text-[#eceef4] transition hover:border-[#3c4152] hover:bg-[#1f222c]"
          >
            <Upload className="h-3 w-3" />
            <span>{t.uploadResource}</span>
          </button>
          <input
            ref={uploadRef}
            type="file"
            multiple
            accept="image/*,video/*,audio/*,.srt,.vtt,.ttf,.otf,.woff,.woff2"
            className="hidden"
            onChange={e => {
              handleFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </div>

        {/* Kind Filter Chips */}
        <div className="flex flex-wrap gap-1">
          {KIND_FILTERS.map(k => (
            <button
              key={k.id}
              type="button"
              onClick={() => setKindFilter(k.id)}
              className={`rounded px-1.5 py-0.5 text-[0.6875rem] transition ${
                kindFilter === k.id
                  ? 'bg-[#6366f1]/22 text-[#c7d2fe]'
                  : 'bg-[#17191f] text-[#8b90a0] hover:text-white'
              }`}
            >
              {t[k.labelKey]}
            </button>
          ))}
        </div>
      </div>

      {/* Resource Cards */}
      <div className="flex-1 overflow-y-auto p-2">
        {scopedAssets.length === 0 ? (
          <div className="flex h-full min-h-[140px] flex-col items-center justify-center rounded-lg border border-dashed border-[#252832] px-4 py-6 text-center text-xs text-[#6f7588]">
            <Upload className="mb-2 h-5 w-5 opacity-50" />
            <p>{t.emptyResources}</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-1.5">
            {scopedAssets.map(asset => {
              const previewSrc = asset.kind === 'image' ? asset.url : asset.thumbUrl;
              const isAudio = asset.kind === 'audio';
              const isAuditionActive = isAudio && audition.activeRef === asset.ref;
              const isAuditionPlaying = isAuditionActive && audition.playing;
              const audDur = isAuditionActive && audition.duration > 0 ? audition.duration : asset.duration ?? 0;
              const audPct = isAuditionActive && audDur > 0 ? Math.min(100, (audition.currentTime / audDur) * 100) : 0;
              return (
                <div
                  key={asset.ref}
                  draggable
                  onDragStart={e => handleCardDragStart(e, asset)}
                  title={`${asset.name}\n${asset.ref}\n${t.dragToBindHint}`}
                  className={`group relative flex cursor-grab flex-col overflow-hidden rounded-lg border bg-[#17191f] transition active:cursor-grabbing ${
                    isAuditionPlaying
                      ? 'border-emerald-500/60 shadow-[0_0_0_1px_rgba(16,185,129,0.2)]'
                      : 'border-[#252832] hover:border-[#3c4152]'
                  }`}
                >
                  {/* Visual Preview */}
                  <div className="relative flex h-16 items-center justify-center bg-[#0d0e12]">
                    {previewSrc ? (
                      <img src={previewSrc} alt="" className="h-full w-full object-cover" draggable={false} />
                    ) : isAudio ? (
                      <button
                        type="button"
                        draggable={false}
                        onMouseDown={e => e.stopPropagation()}
                        onClick={e => {
                          e.stopPropagation();
                          audioAudition.toggle(asset.ref, asset.url);
                        }}
                        title={isAuditionPlaying ? t.auditionPauseTip : t.auditionPlayTip}
                        aria-label={isAuditionPlaying ? t.auditionPauseTip : t.auditionPlayTip}
                        className={`inline-flex h-9 w-9 items-center justify-center rounded-full border transition ${
                          isAuditionPlaying
                            ? 'border-emerald-400/70 bg-emerald-500/25 text-emerald-200 shadow-[0_0_12px_rgba(16,185,129,0.35)]'
                            : 'border-emerald-500/35 bg-emerald-500/12 text-emerald-300 hover:border-emerald-400/70 hover:bg-emerald-500/22'
                        }`}
                      >
                        {isAuditionPlaying ? (
                          <Pause className="h-4 w-4 fill-current" />
                        ) : (
                          <Play className="ml-0.5 h-4 w-4 fill-current" />
                        )}
                      </button>
                    ) : (
                      <KindIcon kind={asset.kind} />
                    )}
                    <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1 py-0.5 font-mono text-[0.625rem] uppercase text-[#c7cbd8]">
                      {asset.kind}
                    </span>
                    {isAuditionActive && audDur > 0 ? (
                      <span className="tabular-nums absolute bottom-1 right-1 rounded bg-emerald-950/85 px-1 py-0.5 font-mono text-[0.625rem] text-emerald-200">
                        {audition.currentTime.toFixed(1)}/{audDur.toFixed(1)}s
                      </span>
                    ) : asset.duration !== undefined ? (
                      <span className="tabular-nums absolute bottom-1 right-1 rounded bg-black/70 px-1 py-0.5 font-mono text-[0.625rem] text-[#e2e8f0]">
                        {asset.duration.toFixed(1)}s
                      </span>
                    ) : null}

                    {isAuditionActive && (
                      <div
                        role="progressbar"
                        aria-valuenow={Math.round(audPct)}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        onMouseDown={e => e.stopPropagation()}
                        onClick={e => {
                          e.stopPropagation();
                          const rect = e.currentTarget.getBoundingClientRect();
                          if (rect.width > 0) {
                            audioAudition.seek(asset.ref, (e.clientX - rect.left) / rect.width);
                          }
                        }}
                        className="absolute inset-x-0 bottom-0 h-1.5 cursor-pointer bg-[#1a1d24]/90"
                      >
                        <div
                          className="h-full bg-emerald-400 transition-[width] duration-75"
                          style={{ width: `${audPct}%` }}
                        />
                      </div>
                    )}

                    {/* Context menu trigger */}
                    <DropdownMenu.Root>
                      <DropdownMenu.Trigger asChild>
                        <button
                          type="button"
                          onClick={e => e.stopPropagation()}
                          className="absolute right-1 top-1 inline-flex h-5 w-5 items-center justify-center rounded bg-black/70 text-[#d6d9e4] opacity-0 transition hover:bg-black hover:text-white group-hover:opacity-100"
                        >
                          <MoreHorizontal className="h-3.5 w-3.5" />
                        </button>
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Portal>
                        <DropdownMenu.Content
                          align="end"
                          sideOffset={4}
                          className="z-[10030] min-w-[170px] rounded-lg border border-[#343846] bg-[#161820] p-1 text-xs text-[#d6d9e4] shadow-2xl"
                        >
                          {(asset.kind === 'image' || asset.kind === 'video') && (
                            <DropdownMenu.Item
                              onSelect={() => bindBackdropRef(asset.ref, asset.kind === 'image' ? 'image' : 'video')}
                              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-[#6366f1]/20 data-[highlighted]:text-white"
                            >
                              <Layers className="h-3.5 w-3.5" />
                              <span>{t.backdropTitle}</span>
                            </DropdownMenu.Item>
                          )}

                          {asset.scope === 'project' && asset.projectId && (
                            <DropdownMenu.Item
                              onSelect={() => void promoteResourceToCommon(asset.projectId!, asset.id)}
                              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-[#6366f1]/20 data-[highlighted]:text-white"
                            >
                              <ArrowUpRight className="h-3.5 w-3.5 text-emerald-400" />
                              <span>{t.promoteToCommon}</span>
                            </DropdownMenu.Item>
                          )}

                          <DropdownMenu.Item
                            onSelect={() => {
                              void navigator.clipboard.writeText(asset.ref);
                              showToast(t.copied);
                            }}
                            className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-[#6366f1]/20 data-[highlighted]:text-white"
                          >
                            <Copy className="h-3.5 w-3.5" />
                            <span>{t.copyRef}</span>
                          </DropdownMenu.Item>

                          <DropdownMenu.Separator className="my-1 h-px bg-[#252832]" />

                          <DropdownMenu.Item
                            onSelect={() => void deleteResource(asset)}
                            className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-red-300 outline-none data-[highlighted]:bg-red-500/20 data-[highlighted]:text-red-200"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>{t.confirmDelete}</span>
                          </DropdownMenu.Item>
                        </DropdownMenu.Content>
                      </DropdownMenu.Portal>
                    </DropdownMenu.Root>
                  </div>

                  {/* Metadata Footer */}
                  <div className="flex flex-col gap-0.5 px-1.5 py-1">
                    <span className="truncate text-xs font-medium text-[#e4e7f0]">{asset.name}</span>
                    <span className="tabular-nums truncate font-mono text-[0.625rem] text-[#7a8094]">
                      {asset.width && asset.height ? `${asset.width}×${asset.height} · ` : ''}
                      {formatBytes(asset.size)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer stats */}
      <div className="flex items-center justify-between border-t border-[#252832] px-2.5 py-1.5 text-[0.6875rem] text-[#7a8094]">
        <span>{t.dragToBindHint}</span>
        <span className="tabular-nums font-mono">{formatBytes(totalBytes)}</span>
      </div>
    </div>
  );
};
