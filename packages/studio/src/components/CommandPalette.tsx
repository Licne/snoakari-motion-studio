import React, { useEffect, useMemo, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Camera, CopyPlus, Download, Film, Folder, FolderPlus, Globe, Layers, Plus, Search, Settings, Volume2, VolumeX } from 'lucide-react';
import { I18N, tLabel } from '../i18n/index.js';
import { useStudioStore } from '../store/useStudioStore.js';

export const CommandPalette: React.FC = () => {
  const open = useStudioStore(s => s.commandPaletteOpen);
  const setOpen = useStudioStore(s => s.setCommandPaletteOpen);
  const lang = useStudioStore(s => s.lang);
  const workspaceMode = useStudioStore(s => s.workspaceMode);
  const setWorkspaceMode = useStudioStore(s => s.setWorkspaceMode);
  const projects = useStudioStore(s => s.projects);
  const scenes = useStudioStore(s => s.scenes);
  const compositions = useStudioStore(s => s.compositions);
  const selectScene = useStudioStore(s => s.selectScene);
  const selectComposition = useStudioStore(s => s.selectComposition);
  const createComposition = useStudioStore(s => s.createComposition);
  const setActiveProjectFilter = useStudioStore(s => s.setActiveProjectFilter);
  const openProjectModal = useStudioStore(s => s.openProjectModal);
  const openClipCreateModal = useStudioStore(s => s.openClipCreateModal);
  const activeKey = useStudioStore(s => s.activeKey);
  const duplicateClip = useStudioStore(s => s.duplicateClip);
  const exportStillPng = useStudioStore(s => s.exportStillPng);
  const sfxEnabled = useStudioStore(s => s.sfxEnabled);
  const sfxVolume = useStudioStore(s => s.sfxVolume);
  const setSfxEnabled = useStudioStore(s => s.setSfxEnabled);
  const setExportModalOpen = useStudioStore(s => s.setExportModalOpen);
  const setSettingsModalOpen = useStudioStore(s => s.setSettingsModalOpen);

  const [q, setQ] = useState('');
  const t = I18N[lang];
  const projectMap = useMemo(() => new Map(projects.map(p => [p.id, p])), [projects]);

  useEffect(() => {
    if (open) setQ('');
  }, [open]);

  const query = q.trim().toLowerCase();

  const matchedProjects = useMemo(
    () => projects.filter(p => !query || p.name.toLowerCase().includes(query) || p.id.toLowerCase().includes(query)),
    [projects, query]
  );

  const matchedCompositions = useMemo(
    () =>
      compositions.filter(c => {
        if (!query) return true;
        return (
          c.name.toLowerCase().includes(query) ||
          c.id.toLowerCase().includes(query) ||
          c.scopeKey.toLowerCase().includes(query)
        );
      }),
    [compositions, query]
  );

  const matchedClips = useMemo(
    () =>
      scenes.filter(({ info, spec }) => {
        if (!query) return true;
        return (
          tLabel(spec.meta.name, lang).toLowerCase().includes(query) ||
          info.id.toLowerCase().includes(query) ||
          info.scopeKey.toLowerCase().includes(query)
        );
      }),
    [scenes, query, lang]
  );

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[10040] bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Content className="fixed left-1/2 top-[16%] z-[10041] w-[calc(100vw-24px)] max-w-lg -translate-x-1/2 overflow-hidden rounded-xl border border-[#343846] bg-[#14161c] text-[#eceef4] shadow-2xl focus:outline-none">
          <Dialog.Title className="sr-only">Command Palette</Dialog.Title>
          <div className="flex items-center gap-2 border-b border-[#252832] px-3 py-2.5">
            <Search className="h-4 w-4 text-[#7a8094]" />
            <input
              type="text"
              autoFocus
              value={q}
              placeholder={t.commandPlaceholder}
              onChange={e => setQ(e.target.value)}
              className="flex-1 bg-transparent text-sm text-white placeholder-[#6b7184] outline-none"
            />
            <kbd className="rounded border border-[#2c303e] bg-[#0e1014] px-1.5 py-0.5 font-mono text-[0.6875rem] text-[#7a8094]">
              ESC
            </kbd>
          </div>

          <div className="max-h-80 overflow-y-auto p-1.5">
            {/* Quick Actions */}
            {(!query ||
              'settings preferences font scale ui ffmpeg prores gif png still snapshot duplicate clone mute audio volume sound 设置 偏好 字号 缩放 截图 克隆 静音 音频 音量'.includes(
                query
              )) && (
              <div className="mb-2">
                <div className="px-2 py-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-[#6d7386]">
                  Actions
                </div>
                {!query && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        void setWorkspaceMode(workspaceMode === 'compose' ? 'clips' : 'compose');
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs text-[#d6d9e4] hover:bg-[#6366f1]/20 hover:text-white"
                    >
                      <Layers className="h-3.5 w-3.5 text-[#a5b4fc]" />
                      <span>{workspaceMode === 'compose' ? t.workspaceClips : t.workspaceCompose}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        void createComposition();
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs text-[#d6d9e4] hover:bg-[#6366f1]/20 hover:text-white"
                    >
                      <Plus className="h-3.5 w-3.5 text-[#a5b4fc]" />
                      <span>{t.composeNewBtn}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        openProjectModal('create');
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs text-[#d6d9e4] hover:bg-[#6366f1]/20 hover:text-white"
                    >
                      <FolderPlus className="h-3.5 w-3.5 text-[#818cf8]" />
                      <span>{t.newProject}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        openClipCreateModal(null);
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs text-[#d6d9e4] hover:bg-[#6366f1]/20 hover:text-white"
                    >
                      <Plus className="h-3.5 w-3.5 text-[#818cf8]" />
                      <span>{t.newClip}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        setExportModalOpen(true);
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs text-[#d6d9e4] hover:bg-[#6366f1]/20 hover:text-white"
                    >
                      <Download className="h-3.5 w-3.5 text-emerald-400" />
                      <span>{t.exportTitle}</span>
                    </button>
                  </>
                )}
                {activeKey &&
                  (!query || 'png still frame snapshot 截图 单帧'.includes(query)) && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        void exportStillPng();
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs text-[#d6d9e4] hover:bg-[#6366f1]/20 hover:text-white"
                    >
                      <Camera className="h-3.5 w-3.5 text-emerald-400" />
                      <span>{t.exportStillPng}</span>
                    </button>
                  )}
                {activeKey &&
                  (!query || 'duplicate clone copy 克隆 复制 副本'.includes(query)) && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        void duplicateClip(activeKey);
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs text-[#d6d9e4] hover:bg-[#6366f1]/20 hover:text-white"
                    >
                      <CopyPlus className="h-3.5 w-3.5 text-[#818cf8]" />
                      <span>{t.duplicateClip}</span>
                    </button>
                  )}
                {(!query || 'mute audio volume sound 静音 音频 音量'.includes(query)) && (
                  <button
                    type="button"
                    onClick={() => {
                      const isMuted = !sfxEnabled || sfxVolume <= 0.001;
                      setSfxEnabled(isMuted);
                      setOpen(false);
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs text-[#d6d9e4] hover:bg-[#6366f1]/20 hover:text-white"
                  >
                    <span className="flex items-center gap-2">
                      {!sfxEnabled || sfxVolume <= 0.001 ? (
                        <VolumeX className="h-3.5 w-3.5 text-red-400" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5 text-emerald-400" />
                      )}
                      <span>{t.toggleMuteCmd}</span>
                    </span>
                    <kbd className="rounded border border-[#2c303e] bg-[#0e1014] px-1.5 py-0.5 font-mono text-[0.6875rem] text-[#7a8094]">
                      M
                    </kbd>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    setSettingsModalOpen(true);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs text-[#d6d9e4] hover:bg-[#6366f1]/20 hover:text-white"
                >
                  <span className="flex items-center gap-2">
                    <Settings className="h-3.5 w-3.5 text-[#818cf8]" />
                    <span>{t.settingsTitle}</span>
                  </span>
                  <kbd className="rounded border border-[#2c303e] bg-[#0e1014] px-1.5 py-0.5 font-mono text-[0.6875rem] text-[#7a8094]">
                    Ctrl ,
                  </kbd>
                </button>
              </div>
            )}

            {/* Projects */}
            {matchedProjects.length > 0 && (
              <div className="mb-2">
                <div className="px-2 py-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-[#6d7386]">
                  {t.projectsHeading}
                </div>
                {matchedProjects.map(p => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setActiveProjectFilter(p.id);
                      setOpen(false);
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs text-[#d6d9e4] hover:bg-[#6366f1]/20 hover:text-white"
                  >
                    <span className="flex items-center gap-2 truncate">
                      <Folder className="h-3.5 w-3.5 text-[#818cf8]" />
                      <span className="truncate">{p.name}</span>
                    </span>
                    <span className="font-mono text-[0.6875rem] text-[#7a8094]">{p.id}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Compositions */}
            {matchedCompositions.length > 0 && (
              <div className="mb-2">
                <div className="px-2 py-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-[#6d7386]">
                  {t.workspaceCompose}
                </div>
                {matchedCompositions.map(comp => {
                  const proj = comp.projectId ? projectMap.get(comp.projectId) : null;
                  return (
                    <button
                      key={comp.scopeKey}
                      type="button"
                      onClick={() => {
                        void selectComposition(comp.scopeKey, false);
                        setOpen(false);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs text-[#d6d9e4] hover:bg-[#6366f1]/20 hover:text-white"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <Layers className="h-3.5 w-3.5 shrink-0 text-[#818cf8]" />
                        <span className="truncate">{comp.name}</span>
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[0.6875rem] text-[#7a8094]">
                        {proj ? <Folder className="h-2.5 w-2.5" /> : <Globe className="h-2.5 w-2.5" />}
                        <span>{proj ? proj.name : t.commonArea}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Clips */}
            <div>
              <div className="px-2 py-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-[#6d7386]">
                {t.tabClips}
              </div>
              {matchedClips.length === 0 ? (
                <div className="px-2.5 py-4 text-center text-xs text-[#6f7588]">{t.emptyScenes}</div>
              ) : (
                matchedClips.map(({ info, spec }) => {
                  const proj = info.projectId ? projectMap.get(info.projectId) : null;
                  return (
                    <button
                      key={info.scopeKey}
                      type="button"
                      onClick={() => {
                        void selectScene(info.scopeKey, false);
                        setOpen(false);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs text-[#d6d9e4] hover:bg-[#6366f1]/20 hover:text-white"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <Film className="h-3.5 w-3.5 shrink-0 text-[#8b90a0]" />
                        <span className="truncate">{tLabel(spec.meta.name, lang) || info.id}</span>
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[0.6875rem] text-[#7a8094]">
                        {proj ? <Folder className="h-2.5 w-2.5" /> : <Globe className="h-2.5 w-2.5" />}
                        <span>{proj ? proj.name : t.commonArea}</span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
