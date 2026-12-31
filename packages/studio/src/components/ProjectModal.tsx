import React, { useEffect, useState } from 'react';
import { I18N, RES_PRESETS, tLabel } from '../i18n/index.js';
import { useStudioStore } from '../store/useStudioStore.js';
import { StudioSelect } from './StudioSelect.js';
import { ModalShell } from './ui/ModalShell.js';

export const ProjectModal: React.FC = () => {
  const lang = useStudioStore(s => s.lang);
  const modal = useStudioStore(s => s.projectModal);
  const projects = useStudioStore(s => s.projects);
  const closeProjectModal = useStudioStore(s => s.closeProjectModal);
  const createProject = useStudioStore(s => s.createProject);
  const updateProject = useStudioStore(s => s.updateProject);
  const deleteProject = useStudioStore(s => s.deleteProject);

  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [resId, setResId] = useState('1920x1080');
  const [deleteMode, setDeleteMode] = useState<'move-to-common' | 'delete-all'>('move-to-common');

  const t = I18N[lang];
  const targetProj = modal.projectId ? projects.find(p => p.id === modal.projectId) ?? null : null;

  useEffect(() => {
    if (!modal.open) return;
    if (modal.mode === 'edit' && targetProj) {
      setName(targetProj.name);
      setDesc(targetProj.description || '');
      const matched = RES_PRESETS.find(
        p => p.w === targetProj.defaultWidth && p.h === targetProj.defaultHeight
      );
      setResId(matched ? matched.id : 'default');
    } else if (modal.mode === 'create') {
      setName('');
      setDesc('');
      setResId('1920x1080');
    } else if (modal.mode === 'delete') {
      setDeleteMode('move-to-common');
    }
  }, [modal.open, modal.mode, targetProj]);

  const resOptions = RES_PRESETS.filter(p => p.id !== 'custom').map(p => ({
    value: p.id,
    label: p.labelKey ? t[p.labelKey] : tLabel(p.label, lang)
  }));

  const title =
    modal.mode === 'create'
      ? t.newProject
      : modal.mode === 'edit'
        ? t.editProject
        : `${t.deleteProject}: ${targetProj?.name || ''}`;

  const submitForm = () => {
    if (!name.trim()) return;
    const preset = RES_PRESETS.find(p => p.id === resId);
    const defaultWidth = preset && preset.w ? preset.w : undefined;
    const defaultHeight = preset && preset.h ? preset.h : undefined;
    if (modal.mode === 'create') {
      void createProject({ name: name.trim(), description: desc.trim() || undefined, defaultWidth, defaultHeight });
    } else if (modal.mode === 'edit' && targetProj) {
      void updateProject(targetProj.id, {
        name: name.trim(),
        description: desc.trim(),
        defaultWidth,
        defaultHeight
      });
    }
  };

  return (
    <ModalShell
      open={modal.open}
      onOpenChange={v => {
        if (!v) closeProjectModal();
      }}
      title={title}
      maxWidthClass="max-w-sm"
    >
      {modal.mode === 'delete' && targetProj ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-2">
            <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-[#252832] bg-[#17191f] p-2.5 text-xs">
              <input
                type="radio"
                name="delMode"
                checked={deleteMode === 'move-to-common'}
                onChange={() => setDeleteMode('move-to-common')}
                className="mt-0.5 accent-[#6366f1]"
              />
              <span className="text-[#eceef4]">{t.deleteProjectKeepClips}</span>
            </label>
            <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-red-500/30 bg-red-950/20 p-2.5 text-xs">
              <input
                type="radio"
                name="delMode"
                checked={deleteMode === 'delete-all'}
                onChange={() => setDeleteMode('delete-all')}
                className="mt-0.5 accent-red-500"
              />
              <span className="text-red-200">{t.deleteProjectDeleteAll}</span>
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={closeProjectModal}
              className="h-8 rounded-md border border-[#252832] bg-[#17191f] px-3 text-xs text-[#c7cbd8] hover:text-white"
            >
              {t.cancel}
            </button>
            <button
              type="button"
              onClick={() => void deleteProject(targetProj.id, deleteMode)}
              className="h-8 rounded-md bg-red-600 px-3.5 text-xs font-medium text-white hover:bg-red-500"
            >
              {t.confirmDelete}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <label className="text-[11px] text-[#8b90a0]">{t.projectNameLabel}</label>
            <input
              type="text"
              autoFocus
              value={name}
              onChange={e => setName(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') submitForm();
              }}
              placeholder="e.g. Cyber Review Ep.12"
              className="h-8 w-full rounded-md border border-[#252832] bg-[#0c0d10] px-2.5 text-xs text-white outline-none focus:border-[#6366f1]"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-[11px] text-[#8b90a0]">{t.projectDescLabel}</label>
            <input
              type="text"
              value={desc}
              onChange={e => setDesc(e.target.value)}
              className="h-8 w-full rounded-md border border-[#252832] bg-[#0c0d10] px-2.5 text-xs text-white outline-none focus:border-[#6366f1]"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-[11px] text-[#8b90a0]">{t.projectDefaultResLabel}</label>
            <StudioSelect value={resId} options={resOptions} onChange={setResId} compact />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={closeProjectModal}
              className="h-8 rounded-md border border-[#252832] bg-[#17191f] px-3 text-xs text-[#c7cbd8] hover:text-white"
            >
              {t.cancel}
            </button>
            <button
              type="button"
              disabled={!name.trim()}
              onClick={submitForm}
              className="h-8 rounded-md bg-[#6366f1] px-3.5 text-xs font-medium text-white hover:bg-[#5254e8] disabled:opacity-40"
            >
              {modal.mode === 'create' ? t.confirmCreate : t.confirmSave}
            </button>
          </div>
        </div>
      )}
    </ModalShell>
  );
};
