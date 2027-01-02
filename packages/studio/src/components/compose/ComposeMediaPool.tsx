import React, { useMemo, useRef, useState } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  Bookmark,
  Copy,
  Film,
  Folder,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Layers,
  Music,
  Plus,
  Search,
  Trash2,
  Upload,
  Video
} from 'lucide-react';
import type { AssetRecord } from '@snoakari/core';
import { I18N, tLabel } from '../../i18n/index.js';
import { useStudioStore } from '../../store/useStudioStore.js';
import { RESOURCE_DRAG_MIME } from '../ResourcesPanel.js';

export const CLIP_DRAG_MIME = 'application/x-snoakari-clip';

export const ComposeMediaPool: React.FC = () => {
  const lang = useStudioStore(s => s.lang);
  const projects = useStudioStore(s => s.projects);
  const activeProjectFilter = useStudioStore(s => s.activeProjectFilter);
  const setActiveProjectFilter = useStudioStore(s => s.setActiveProjectFilter);
  const scenes = useStudioStore(s => s.scenes);
  const assets = useStudioStore(s => s.assets);
  const presetsByScene = useStudioStore(s => s.presetsByScene);
  const compositions = useStudioStore(s => s.compositions);
  const activeCompositionKey = useStudioStore(s => s.activeCompositionKey);
  const selectComposition = useStudioStore(s => s.selectComposition);
  const createComposition = useStudioStore(s => s.createComposition);
  const duplicateComposition = useStudioStore(s => s.duplicateComposition);
  const deleteComposition = useStudioStore(s => s.deleteComposition);
  const addClipToComposition = useStudioStore(s => s.addClipToComposition);
  const addAssetToComposition = useStudioStore(s => s.addAssetToComposition);
  const uploadStandaloneResource = useStudioStore(s => s.uploadStandaloneResource);
  const leftWidth = useStudioStore(s => s.leftWidth);
  const leftCollapsed = useStudioStore(s => s.leftCollapsed);

  const [poolTab, setPoolTab] = useState<'clips' | 'resources'>('clips');
  const [query, setQuery] = useState('');
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const t = I18N[lang];
  const projectMap = useMemo(() => new Map(projects.map(p => [p.id, p])), [projects]);

  const activeComp = useMemo(
    () => compositions.find(c => c.scopeKey === activeCompositionKey) ?? null,
    [compositions, activeCompositionKey]
  );

  const visibleComps = useMemo(() => {
    if (activeProjectFilter === '__all__') return compositions;
    if (activeProjectFilter === '__common__') return compositions.filter(c => c.projectId === null);
    return compositions.filter(c => c.projectId === activeProjectFilter);
  }, [compositions, activeProjectFilter]);

  const visibleClips = useMemo(() => {
    const q = query.trim().toLowerCase();
    const scoped =
      activeProjectFilter === '__all__'
        ? scenes
        : activeProjectFilter === '__common__'
          ? scenes.filter(s => s.info.projectId === null)
          : scenes.filter(s => s.info.projectId === activeProjectFilter || s.info.projectId === null);

    return scoped.filter(({ info, spec }) => {
      if (!q) return true;
      return (
        tLabel(spec.meta.name, lang).toLowerCase().includes(q) ||
        tLabel(spec.meta.category, lang).toLowerCase().includes(q) ||
        info.id.toLowerCase().includes(q)
      );
    });
  }, [scenes, activeProjectFilter, query, lang]);

  const visibleResources = useMemo(() => {
    const q = query.trim().toLowerCase();
    const mediaOnly = assets.filter(a => a.kind === 'video' || a.kind === 'image' || a.kind === 'audio');
    const scoped =
      activeProjectFilter === '__all__'
        ? mediaOnly
        : activeProjectFilter === '__common__'
          ? mediaOnly.filter(a => a.scope === 'common')
          : mediaOnly.filter(a => a.scope === 'common' || a.projectId === activeProjectFilter);
    return scoped.filter(a => !q || a.name.toLowerCase().includes(q));
  }, [assets, activeProjectFilter, query]);

  if (leftCollapsed) return null;

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const scope =
      activeComp?.projectId || (activeProjectFilter !== '__all__' && activeProjectFilter !== '__common__')
        ? 'project'
        : 'common';
    for (const file of Array.from(files)) {
      await uploadStandaloneResource(file, scope);
    }
  };

  const renderAssetIcon = (asset: AssetRecord) => {
    if (asset.kind === 'video') return <Video className="h-3.5 w-3.5 shrink-0 text-sky-400" />;
    if (asset.kind === 'audio') return <Music className="h-3.5 w-3.5 shrink-0 text-emerald-400" />;
    return <ImageIcon className="h-3.5 w-3.5 shrink-0 text-amber-400" />;
  };

  return (
    <aside
      data-obs-hide="true"
      style={{ width: `calc(${leftWidth}px * var(--ui-scale, 1))`, maxWidth: '38vw' }}
      className="flex h-full min-h-0 shrink-0 flex-col border-r border-[#252832] bg-[#111216] select-none"
    >
      {/* Top: Project Scope Filter + Compositions Switcher */}
      <div className="flex shrink-0 flex-col gap-2 border-b border-[#252832] p-2.5">
        <div className="flex items-center justify-between gap-1.5">
          <span className="flex items-center gap-1.5 text-[0.6875rem] font-semibold uppercase tracking-wider text-[#72788c]">
            <Layers className="h-3 w-3 text-[#818cf8]" />
            <span>{t.composeHeading}</span>
          </span>
          <button
            type="button"
            onClick={() => void createComposition()}
            className="inline-flex h-6 items-center gap-1 rounded border border-[#6366f1]/45 bg-[#6366f1]/18 px-2 text-xs font-medium text-[#c7d2fe] transition hover:bg-[#6366f1]/30 hover:text-white"
          >
            <Plus className="h-3 w-3" />
            <span>{t.composeNewBtn}</span>
          </button>
        </div>

        {/* Project Filter */}
        <select
          value={activeProjectFilter}
          onChange={e => setActiveProjectFilter(e.target.value)}
          aria-label={t.projectsHeading}
          className="h-7 w-full rounded-md border border-[#252832] bg-[#0e0f13] px-2 text-xs text-[#d6d9e4] outline-none focus:border-[#6366f1]"
        >
          <option value="__all__">{t.allClips}</option>
          <option value="__common__">{t.commonArea}</option>
          {projects.map(p => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        {/* Compositions List */}
        <div className="flex max-h-32 flex-col gap-1 overflow-y-auto pr-0.5">
          {visibleComps.length === 0 ? (
            <div className="rounded-md border border-dashed border-[#252832] px-2 py-2.5 text-center text-[0.6875rem] text-[#6d7386]">
              {t.composeEmptyTitle}
            </div>
          ) : (
            visibleComps.map(comp => {
              const isSelected = comp.scopeKey === activeCompositionKey;
              const vCount = comp.tracks.filter(tr => tr.kind === 'visual').length;
              const aCount = comp.tracks.filter(tr => tr.kind === 'audio').length;
              const proj = comp.projectId ? projectMap.get(comp.projectId) : null;
              return (
                <div
                  key={comp.scopeKey}
                  className={`group flex items-center justify-between gap-1 rounded-md border px-2 py-1.5 transition ${
                    isSelected
                      ? 'border-[#6366f1]/60 bg-[#6366f1]/18 text-white'
                      : 'border-transparent bg-[#15171d] text-[#a3a9bc] hover:border-[#2c303e] hover:text-white'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void selectComposition(comp.scopeKey, false)}
                    className="flex min-w-0 flex-1 flex-col text-left"
                  >
                    <span className="truncate text-xs font-medium">{comp.name}</span>
                    <span className="flex items-center gap-1.5 font-mono text-[0.625rem] text-[#7a8094]">
                      <span>{comp.duration.toFixed(1)}s</span>
                      <span>·</span>
                      <span>{t.composeTrackCount(vCount, aCount)}</span>
                      {proj && (
                        <>
                          <span>·</span>
                          <span className="truncate">{proj.name}</span>
                        </>
                      )}
                    </span>
                  </button>
                  <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
                    <button
                      type="button"
                      onClick={() => void duplicateComposition(comp.scopeKey)}
                      title={t.composeDuplicate}
                      className="inline-flex h-5 w-5 items-center justify-center rounded text-[#8b90a0] hover:bg-[#252832] hover:text-white"
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteComposition(comp.scopeKey)}
                      title={t.composeDelete}
                      className="inline-flex h-5 w-5 items-center justify-center rounded text-[#8b90a0] hover:bg-red-500/20 hover:text-red-300"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Bottom: Dual-Source Drag-and-Drop Media Pool (Clips | Resources) */}
      <Tabs.Root
        value={poolTab}
        onValueChange={v => setPoolTab(v as 'clips' | 'resources')}
        className="flex min-h-0 flex-1 flex-col"
      >
        <Tabs.List className="grid shrink-0 grid-cols-2 gap-1 border-b border-[#252832] bg-[#0e0f13] p-1">
          <Tabs.Trigger
            value="clips"
            className="flex h-6 items-center justify-center gap-1.5 rounded text-xs font-medium text-[#8b90a0] transition hover:text-white data-[state=active]:bg-[#1c1f29] data-[state=active]:text-white"
          >
            <Film className="h-3 w-3" />
            <span>{t.composePoolClips}</span>
            <span className="tabular-nums font-mono text-[0.625rem] opacity-70">{visibleClips.length}</span>
          </Tabs.Trigger>
          <Tabs.Trigger
            value="resources"
            className="flex h-6 items-center justify-center gap-1.5 rounded text-xs font-medium text-[#8b90a0] transition hover:text-white data-[state=active]:bg-[#1c1f29] data-[state=active]:text-white"
          >
            <FolderOpen className="h-3 w-3" />
            <span>{t.composePoolResources}</span>
            <span className="tabular-nums font-mono text-[0.625rem] opacity-70">{visibleResources.length}</span>
          </Tabs.Trigger>
        </Tabs.List>

        <div className="flex shrink-0 items-center gap-1.5 border-b border-[#252832] px-2.5 py-1.5">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-[#6b7184]" />
            <input
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder={poolTab === 'clips' ? t.searchPlaceholder : t.searchResourcesPlaceholder}
              className="h-6 w-full rounded border border-[#252832] bg-[#0c0d10] pl-6 pr-2 text-xs text-white placeholder-[#666c7e] outline-none focus:border-[#6366f1]"
            />
          </div>
          {poolTab === 'resources' && (
            <>
              <button
                type="button"
                onClick={() => uploadInputRef.current?.click()}
                title={t.uploadResource}
                className="inline-flex h-6 items-center gap-1 rounded border border-[#252832] bg-[#17191f] px-2 text-xs text-[#d6d9e4] hover:border-[#3c4152] hover:text-white"
              >
                <Upload className="h-3 w-3" />
              </button>
              <input
                ref={uploadInputRef}
                type="file"
                multiple
                accept="video/*,image/*,audio/*"
                className="hidden"
                onChange={e => {
                  void handleUploadFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </>
          )}
        </div>

        <Tabs.Content value="clips" className="min-h-0 flex-1 overflow-y-auto p-2 outline-none">
          <div className="flex flex-col gap-1">
            {visibleClips.map(({ info, spec }) => {
              const title = tLabel(spec.meta.name, lang) || info.id;
              const category = tLabel(spec.meta.category, lang);
              const presets = presetsByScene[info.scopeKey] || [];
              const proj = info.projectId ? projectMap.get(info.projectId) : null;
              return (
                <div
                  key={info.scopeKey}
                  draggable
                  onDragStart={e => {
                    e.dataTransfer.setData(CLIP_DRAG_MIME, JSON.stringify({ scopeKey: info.scopeKey }));
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  className="group flex items-center justify-between gap-1.5 rounded-md border border-[#252832]/80 bg-[#15171d] px-2 py-1.5 transition hover:border-[#6366f1]/55 hover:bg-[#1a1d26] cursor-grab active:cursor-grabbing"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-[#e4e7f2]">{title}</div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[0.625rem] text-[#7a8094]">
                      <span className="inline-flex items-center gap-0.5 truncate">
                        {proj ? <Folder className="h-2.5 w-2.5 text-[#818cf8]" /> : <Globe className="h-2.5 w-2.5" />}
                        <span>{category || (proj ? proj.name : t.commonArea)}</span>
                      </span>
                      <span className="tabular-nums font-mono">{(spec.meta.defaultDuration ?? 5).toFixed(1)}s</span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-0.5">
                    {presets.length > 0 && (
                      <DropdownMenu.Root>
                        <DropdownMenu.Trigger asChild>
                          <button
                            type="button"
                            disabled={!activeComp}
                            title={t.composeLoadPreset}
                            className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#252832] bg-[#111216] text-[#8b90a0] transition hover:border-[#6366f1]/55 hover:text-[#c7d2fe] disabled:opacity-35"
                          >
                            <Bookmark className="h-3 w-3" />
                          </button>
                        </DropdownMenu.Trigger>
                        <DropdownMenu.Portal>
                          <DropdownMenu.Content
                            align="end"
                            sideOffset={4}
                            className="z-[10050] min-w-[10rem] rounded-lg border border-[#343846] bg-[#161820] p-1 text-xs text-[#d6d9e4] shadow-xl"
                          >
                            {presets.map(pr => (
                              <DropdownMenu.Item
                                key={pr.name}
                                onSelect={() => addClipToComposition(info.scopeKey, { presetName: pr.name })}
                                className="cursor-pointer rounded px-2 py-1.5 outline-none hover:bg-[#6366f1]/25 hover:text-white"
                              >
                                {pr.name}
                              </DropdownMenu.Item>
                            ))}
                          </DropdownMenu.Content>
                        </DropdownMenu.Portal>
                      </DropdownMenu.Root>
                    )}

                    <button
                      type="button"
                      disabled={!activeComp}
                      onClick={() => addClipToComposition(info.scopeKey)}
                      title={t.composeAddAtPlayhead}
                      className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#6366f1]/45 bg-[#6366f1]/18 text-[#c7d2fe] transition hover:bg-[#6366f1] hover:text-white disabled:opacity-35"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
            {visibleClips.length === 0 && (
              <div className="py-8 text-center text-xs text-[#6b7184]">{t.emptyScenes}</div>
            )}
          </div>
        </Tabs.Content>

        <Tabs.Content value="resources" className="min-h-0 flex-1 overflow-y-auto p-2 outline-none">
          <div className="flex flex-col gap-1">
            {visibleResources.map(asset => (
              <div
                key={asset.ref}
                draggable
                onDragStart={e => {
                  e.dataTransfer.setData(
                    RESOURCE_DRAG_MIME,
                    JSON.stringify({ ref: asset.ref, kind: asset.kind, name: asset.name })
                  );
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                className="group flex items-center justify-between gap-2 rounded-md border border-[#252832]/80 bg-[#15171d] px-2 py-1.5 transition hover:border-[#6366f1]/55 hover:bg-[#1a1d26] cursor-grab active:cursor-grabbing"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  {renderAssetIcon(asset)}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs text-[#e4e7f2]">{asset.name}</div>
                    <div className="flex items-center gap-1.5 font-mono text-[0.625rem] text-[#7a8094]">
                      <span className="uppercase">{asset.kind}</span>
                      {asset.duration ? <span>· {asset.duration.toFixed(1)}s</span> : null}
                      {asset.width && asset.height ? (
                        <span>
                          · {asset.width}×{asset.height}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!activeComp}
                  onClick={() => addAssetToComposition(asset)}
                  title={t.composeAddAtPlayhead}
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border border-[#6366f1]/45 bg-[#6366f1]/18 text-[#c7d2fe] transition hover:bg-[#6366f1] hover:text-white disabled:opacity-35"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
            {visibleResources.length === 0 && (
              <div className="py-8 text-center text-xs text-[#6b7184]">{t.emptyResources}</div>
            )}
          </div>
        </Tabs.Content>
      </Tabs.Root>
    </aside>
  );
};
