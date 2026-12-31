import React, { useMemo, useRef } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  Archive,
  Copy,
  CopyPlus,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Globe,
  Layers,
  MoreHorizontal,
  PackageOpen,
  Pin,
  Plus,
  Repeat,
  Search,
  Settings2,
  Trash2,
  Volume2,
  X
} from 'lucide-react';
import type { SceneSpec } from '@snoakari/core';
import { I18N, tLabel } from '../i18n/index.js';
import { useStudioStore } from '../store/useStudioStore.js';

function getSceneCategoryKey(spec: SceneSpec): string {
  const raw = spec.meta.category;
  if (raw && typeof raw === 'object') return raw.en || raw.zh || 'Clip';
  return String(raw || 'Clip');
}

export const LibraryPanel: React.FC = () => {
  const lang = useStudioStore(s => s.lang);
  const projects = useStudioStore(s => s.projects);
  const activeProjectFilter = useStudioStore(s => s.activeProjectFilter);
  const setActiveProjectFilter = useStudioStore(s => s.setActiveProjectFilter);
  const scenes = useStudioStore(s => s.scenes);
  const activeKey = useStudioStore(s => s.activeKey);
  const activeCategory = useStudioStore(s => s.activeCategory);
  const searchQuery = useStudioStore(s => s.searchQuery);
  const pinnedIds = useStudioStore(s => s.pinnedIds);
  const setSearchQuery = useStudioStore(s => s.setSearchQuery);
  const setActiveCategory = useStudioStore(s => s.setActiveCategory);
  const togglePin = useStudioStore(s => s.togglePin);
  const selectScene = useStudioStore(s => s.selectScene);
  const openProjectModal = useStudioStore(s => s.openProjectModal);
  const openClipCreateModal = useStudioStore(s => s.openClipCreateModal);
  const moveClip = useStudioStore(s => s.moveClip);
  const duplicateClip = useStudioStore(s => s.duplicateClip);
  const deleteClip = useStudioStore(s => s.deleteClip);
  const revealClipFolder = useStudioStore(s => s.revealClipFolder);
  const openPackModal = useStudioStore(s => s.openPackModal);
  const importPackFile = useStudioStore(s => s.importPackFile);
  const showToast = useStudioStore(s => s.showToast);

  const packImportRef = useRef<HTMLInputElement | null>(null);
  const t = I18N[lang];
  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);
  const projectMap = useMemo(() => new Map(projects.map(p => [p.id, p])), [projects]);

  const activeProject =
    activeProjectFilter !== '__all__' && activeProjectFilter !== '__common__'
      ? projectMap.get(activeProjectFilter) ?? null
      : null;

  const projectScopedScenes = useMemo(() => {
    if (activeProjectFilter === '__all__') return scenes;
    if (activeProjectFilter === '__common__') return scenes.filter(s => s.info.projectId === null);
    return scenes.filter(s => s.info.projectId === activeProjectFilter);
  }, [scenes, activeProjectFilter]);

  const categoryPills = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of projectScopedScenes) {
      const key = getSceneCategoryKey(item.spec);
      if (!map.has(key)) map.set(key, tLabel(item.spec.meta.category, lang) || key);
    }
    const pills: Array<{ key: string; label: string }> = [{ key: '__all__', label: t.catAll }];
    const scopedPins = projectScopedScenes.filter(s => pinnedSet.has(s.info.scopeKey)).length;
    if (scopedPins > 0) {
      pills.push({ key: '__pinned__', label: `${t.catPinned} (${scopedPins})` });
    }
    for (const [key, label] of map.entries()) {
      pills.push({ key, label });
    }
    return pills;
  }, [projectScopedScenes, lang, pinnedSet, t.catAll, t.catPinned]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return projectScopedScenes
      .filter(({ info, spec }) => {
        if (activeCategory === '__pinned__' && !pinnedSet.has(info.scopeKey)) return false;
        if (
          activeCategory !== '__all__' &&
          activeCategory !== '__pinned__' &&
          getSceneCategoryKey(spec) !== activeCategory
        ) {
          return false;
        }
        if (!q) return true;
        return (
          tLabel(spec.meta.name, lang).toLowerCase().includes(q) ||
          tLabel(spec.meta.category, lang).toLowerCase().includes(q) ||
          tLabel(spec.meta.description, lang).toLowerCase().includes(q) ||
          info.id.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (pinnedSet.has(b.info.scopeKey) ? 1 : 0) - (pinnedSet.has(a.info.scopeKey) ? 1 : 0));
  }, [projectScopedScenes, activeCategory, pinnedSet, searchQuery, lang]);

  const commonCount = useMemo(() => scenes.filter(s => s.info.projectId === null).length, [scenes]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Project Navigation Strip */}
      <div className="flex flex-col gap-1.5 border-b border-[#252832] p-2.5">
        <div className="flex items-center justify-between gap-1">
          <span className="text-[0.6875rem] font-semibold uppercase tracking-wider text-[#72788c]">
            {t.projectsHeading}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => packImportRef.current?.click()}
              title={t.importPack}
              className="inline-flex h-6 items-center gap-1 rounded border border-[#252832] bg-[#17191f] px-1.5 text-xs text-[#a0a6ba] transition hover:border-[#3c4152] hover:text-white"
            >
              <PackageOpen className="h-3 w-3" />
            </button>
            <input
              ref={packImportRef}
              type="file"
              accept=".zip"
              className="hidden"
              onChange={e => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void importPackFile(f, activeProject?.id ?? null);
              }}
            />
            <button
              type="button"
              onClick={() => openProjectModal('create')}
              title={t.newProject}
              className="inline-flex h-6 items-center gap-1 rounded border border-[#252832] bg-[#17191f] px-2 text-xs text-[#d6d9e4] transition hover:border-[#3c4152] hover:text-white"
            >
              <FolderPlus className="h-3 w-3" />
              <span>{t.newProject}</span>
            </button>
          </div>
        </div>

        {/* Project pills list */}
        <div className="flex max-h-36 flex-col gap-0.5 overflow-y-auto pr-0.5">
          <button
            type="button"
            onClick={() => setActiveProjectFilter('__all__')}
            className={`flex h-7 items-center justify-between rounded-md px-2 text-xs transition ${
              activeProjectFilter === '__all__'
                ? 'bg-[#6366f1]/18 font-medium text-[#c7d2fe]'
                : 'text-[#a3a9bc] hover:bg-[#17191f] hover:text-white'
            }`}
          >
            <span className="flex items-center gap-2 truncate">
              <Layers className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{t.allClips}</span>
            </span>
            <span className="tabular-nums font-mono text-[0.6875rem] opacity-75">{scenes.length}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveProjectFilter('__common__')}
            className={`flex h-7 items-center justify-between rounded-md px-2 text-xs transition ${
              activeProjectFilter === '__common__'
                ? 'bg-[#6366f1]/18 font-medium text-[#c7d2fe]'
                : 'text-[#a3a9bc] hover:bg-[#17191f] hover:text-white'
            }`}
          >
            <span className="flex items-center gap-2 truncate">
              <Globe className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{t.commonArea}</span>
            </span>
            <span className="tabular-nums font-mono text-[0.6875rem] opacity-75">{commonCount}</span>
          </button>

          {projects.map(proj => {
            const cnt = scenes.filter(s => s.info.projectId === proj.id).length;
            const isSel = activeProjectFilter === proj.id;
            return (
              <div
                key={proj.id}
                className={`group flex h-7 items-center justify-between rounded-md px-2 text-xs transition ${
                  isSel
                    ? 'bg-[#6366f1]/18 font-medium text-[#c7d2fe]'
                    : 'text-[#a3a9bc] hover:bg-[#17191f] hover:text-white'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setActiveProjectFilter(proj.id)}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <Folder className={`h-3.5 w-3.5 shrink-0 ${isSel ? 'text-[#818cf8]' : 'text-[#767c90]'}`} />
                  <span className="truncate">{proj.name}</span>
                </button>
                <div className="flex items-center gap-1">
                  <span className="tabular-nums font-mono text-[0.6875rem] opacity-75 group-hover:hidden">{cnt}</span>
                  <DropdownMenu.Root>
                    <DropdownMenu.Trigger asChild>
                      <button
                        type="button"
                        onClick={e => e.stopPropagation()}
                        className="hidden h-5 w-5 items-center justify-center rounded text-[#8b90a0] hover:bg-[#252832] hover:text-white group-hover:inline-flex"
                      >
                        <MoreHorizontal className="h-3.5 w-3.5" />
                      </button>
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Portal>
                      <DropdownMenu.Content
                        align="end"
                        sideOffset={4}
                        className="z-[10030] min-w-[164px] rounded-lg border border-[#343846] bg-[#161820] p-1 text-xs text-[#d6d9e4] shadow-2xl"
                      >
                        <DropdownMenu.Item
                          onSelect={() => openClipCreateModal(proj.id)}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-[#6366f1]/20 data-[highlighted]:text-white"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>{t.newClip}</span>
                        </DropdownMenu.Item>
                        <DropdownMenu.Item
                          onSelect={() => openProjectModal('edit', proj.id)}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-[#6366f1]/20 data-[highlighted]:text-white"
                        >
                          <Settings2 className="h-3.5 w-3.5" />
                          <span>{t.editProject}</span>
                        </DropdownMenu.Item>
                        <DropdownMenu.Item
                          onSelect={() =>
                            openPackModal({
                              targetType: 'project',
                              projectId: proj.id,
                              title: proj.name
                            })
                          }
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-[#6366f1]/20 data-[highlighted]:text-white"
                        >
                          <Archive className="h-3.5 w-3.5" />
                          <span>{t.exportProjectPack}</span>
                        </DropdownMenu.Item>
                        <DropdownMenu.Separator className="my-1 h-px bg-[#252832]" />
                        <DropdownMenu.Item
                          onSelect={() => openProjectModal('delete', proj.id)}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-red-300 outline-none data-[highlighted]:bg-red-500/20 data-[highlighted]:text-red-200"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>{t.deleteProject}</span>
                        </DropdownMenu.Item>
                      </DropdownMenu.Content>
                    </DropdownMenu.Portal>
                  </DropdownMenu.Root>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Search + New Clip + Category Filter */}
      <div className="flex flex-col gap-2 border-b border-[#252832]/80 p-2.5">
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6e7487]" />
            <input
              type="text"
              value={searchQuery}
              placeholder={t.searchPlaceholder}
              onChange={e => setSearchQuery(e.target.value)}
              className="h-7 w-full rounded-md border border-[#252832] bg-[#0c0d10] pl-7 pr-6 text-xs text-white placeholder-[#63697a] outline-none focus:border-[#6366f1]"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear"
                onClick={() => setSearchQuery('')}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-[#8b90a0] hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => openClipCreateModal(activeProject?.id ?? null)}
            title={t.newClip}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#252832] bg-[#17191f] text-[#d6d9e4] transition hover:border-[#3c4152] hover:text-white"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        {categoryPills.length > 1 && (
          <div className="flex flex-wrap gap-1">
            {categoryPills.map(p => (
              <button
                key={p.key}
                type="button"
                onClick={() => setActiveCategory(p.key)}
                className={`rounded px-1.5 py-0.5 text-[0.6875rem] transition ${
                  activeCategory === p.key
                    ? 'bg-[#6366f1]/22 text-[#c7d2fe]'
                    : 'bg-[#17191f] text-[#8b90a0] hover:text-white'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Clips List */}
      <div className="flex flex-1 flex-col gap-1.5 overflow-y-auto p-2">
        {filtered.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-[#6f7588]">{t.emptyScenes}</div>
        ) : (
          filtered.map(({ info, spec }) => {
            const name = tLabel(spec.meta.name, lang) || info.id;
            const cat = tLabel(spec.meta.category, lang) || 'Clip';
            const desc = tLabel(spec.meta.description, lang);
            const isActive = info.scopeKey === activeKey;
            const isPinned = pinnedSet.has(info.scopeKey);
            const durText = `${(spec.meta.defaultDuration || 5).toFixed(1)}s`;
            const hasLoop = Boolean(spec.meta.defaultLoop);
            const hasAudio =
              typeof spec.scheduleAudio === 'function' || typeof spec.scheduleAudioWindow === 'function';
            const shotCount = spec.sequence?.shots?.length ?? 0;
            const proj = info.projectId ? projectMap.get(info.projectId) : null;

            return (
              <div
                key={info.scopeKey}
                role="button"
                tabIndex={0}
                title={desc || undefined}
                onClick={() => void selectScene(info.scopeKey, false)}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    void selectScene(info.scopeKey, false);
                  }
                }}
                className={`group flex flex-col gap-1 rounded-lg border px-2.5 py-2 text-left transition ${
                  isActive
                    ? 'border-[#6366f1]/55 bg-[#6366f1]/14'
                    : 'border-transparent bg-[#17191f] hover:border-[#2f3340] hover:bg-[#1b1e26]'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="truncate text-[0.8125rem] font-medium text-[#f0f2f7]">{name}</span>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      title={t.pinTip}
                      onClick={e => {
                        e.stopPropagation();
                        togglePin(info.scopeKey);
                      }}
                      className={`inline-flex h-5 w-5 items-center justify-center rounded transition ${
                        isPinned
                          ? 'text-amber-400 opacity-100'
                          : 'text-[#767c90] opacity-0 hover:text-white group-hover:opacity-100'
                      }`}
                    >
                      <Pin className="h-3 w-3" />
                    </button>

                    <DropdownMenu.Root>
                      <DropdownMenu.Trigger asChild>
                        <button
                          type="button"
                          onClick={e => e.stopPropagation()}
                          className="inline-flex h-5 w-5 items-center justify-center rounded text-[#767c90] opacity-0 transition hover:bg-[#252832] hover:text-white group-hover:opacity-100"
                        >
                          <MoreHorizontal className="h-3.5 w-3.5" />
                        </button>
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Portal>
                        <DropdownMenu.Content
                          align="end"
                          sideOffset={4}
                          className="z-[10030] min-w-[176px] rounded-lg border border-[#343846] bg-[#161820] p-1 text-xs text-[#d6d9e4] shadow-2xl"
                        >
                          {info.projectId !== null && (
                            <DropdownMenu.Item
                              onSelect={() => void moveClip(info.scopeKey, null)}
                              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-[#6366f1]/20 data-[highlighted]:text-white"
                            >
                              <Globe className="h-3.5 w-3.5" />
                              <span>{t.moveToCommon}</span>
                            </DropdownMenu.Item>
                          )}

                          {projects.filter(p => p.id !== info.projectId).length > 0 && (
                            <DropdownMenu.Sub>
                              <DropdownMenu.SubTrigger className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-[#6366f1]/20 data-[highlighted]:text-white">
                                <span className="flex items-center gap-2">
                                  <FolderInput className="h-3.5 w-3.5" />
                                  <span>{t.moveClipTo}</span>
                                </span>
                                <span className="text-[0.6875rem] text-[#7a8094]">▸</span>
                              </DropdownMenu.SubTrigger>
                              <DropdownMenu.Portal>
                                <DropdownMenu.SubContent
                                  sideOffset={4}
                                  className="z-[10035] min-w-[148px] rounded-lg border border-[#343846] bg-[#161820] p-1 text-xs text-[#d6d9e4] shadow-2xl"
                                >
                                  {projects
                                    .filter(p => p.id !== info.projectId)
                                    .map(p => (
                                      <DropdownMenu.Item
                                        key={p.id}
                                        onSelect={() => void moveClip(info.scopeKey, p.id)}
                                        className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-[#6366f1]/20 data-[highlighted]:text-white"
                                      >
                                        <Folder className="h-3.5 w-3.5 text-[#818cf8]" />
                                        <span className="truncate">{p.name}</span>
                                      </DropdownMenu.Item>
                                    ))}
                                </DropdownMenu.SubContent>
                              </DropdownMenu.Portal>
                            </DropdownMenu.Sub>
                          )}

                          <DropdownMenu.Item
                            onSelect={() => void duplicateClip(info.scopeKey)}
                            className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-[#6366f1]/20 data-[highlighted]:text-white"
                          >
                            <CopyPlus className="h-3.5 w-3.5" />
                            <span>{t.duplicateClip}</span>
                          </DropdownMenu.Item>

                          <DropdownMenu.Item
                            onSelect={() => void revealClipFolder(info.scopeKey)}
                            className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-[#6366f1]/20 data-[highlighted]:text-white"
                          >
                            <FolderOpen className="h-3.5 w-3.5" />
                            <span>{t.openSourceFolder}</span>
                          </DropdownMenu.Item>

                          <DropdownMenu.Item
                            onSelect={() => {
                              void navigator.clipboard.writeText(info.scopeKey);
                              showToast(t.copied);
                            }}
                            className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-[#6366f1]/20 data-[highlighted]:text-white"
                          >
                            <Copy className="h-3.5 w-3.5" />
                            <span>{t.copyClipId}</span>
                          </DropdownMenu.Item>

                          <DropdownMenu.Item
                            onSelect={() =>
                              openPackModal({
                                targetType: 'clip',
                                projectId: info.projectId,
                                clipId: info.id,
                                title: name
                              })
                            }
                            className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-[#6366f1]/20 data-[highlighted]:text-white"
                          >
                            <Archive className="h-3.5 w-3.5" />
                            <span>{t.exportClipPack}</span>
                          </DropdownMenu.Item>

                          <DropdownMenu.Separator className="my-1 h-px bg-[#252832]" />

                          <DropdownMenu.Item
                            onSelect={() => void deleteClip(info.scopeKey)}
                            className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-red-300 outline-none data-[highlighted]:bg-red-500/20 data-[highlighted]:text-red-200"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>{t.deleteClip}</span>
                          </DropdownMenu.Item>
                        </DropdownMenu.Content>
                      </DropdownMenu.Portal>
                    </DropdownMenu.Root>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[0.6875rem]">
                  {activeProjectFilter === '__all__' && (
                    <span
                      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 ${
                        proj
                          ? 'bg-[#6366f1]/15 text-[#a5b4fc]'
                          : 'bg-[#111216] text-[#848a9c]'
                      }`}
                    >
                      {proj ? proj.name : t.commonArea}
                    </span>
                  )}
                  <span className="rounded border border-[#252832] bg-[#111216] px-1.5 py-0.5 text-[#8b90a0]">
                    {cat}
                  </span>
                  <span className="tabular-nums font-mono text-[#7c8296]">{durText}</span>
                  {shotCount > 0 && (
                    <span className="rounded border border-[#6366f1]/35 bg-[#6366f1]/15 px-1 py-0.5 font-mono text-[#a5b4fc]">
                      {t.seqShotsBadge(shotCount)}
                    </span>
                  )}
                  {hasLoop && <Repeat className="h-3 w-3 text-[#6f7588]" />}
                  {hasAudio && <Volume2 className="h-3 w-3 text-[#6f7588]" />}
                </div>
                {desc && <p className="truncate text-xs text-[#7a8094]">{desc}</p>}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
