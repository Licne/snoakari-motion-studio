import React, { useEffect, useState } from 'react';
import { I18N } from '../i18n/index.js';
import { useStudioStore } from '../store/useStudioStore.js';
import { StudioSelect } from './StudioSelect.js';
import { ModalShell } from './ui/ModalShell.js';

export const ClipCreateModal: React.FC = () => {
  const lang = useStudioStore(s => s.lang);
  const modal = useStudioStore(s => s.clipCreateModal);
  const projects = useStudioStore(s => s.projects);
  const closeClipCreateModal = useStudioStore(s => s.closeClipCreateModal);
  const createClip = useStudioStore(s => s.createClip);

  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [projectId, setProjectId] = useState<string>('__common__');
  const [template, setTemplate] = useState<'basic' | 'shader' | 'sequence'>('basic');

  const t = I18N[lang];

  useEffect(() => {
    if (!modal.open) return;
    setId('');
    setName('');
    setProjectId(modal.projectId || '__common__');
    setTemplate('basic');
  }, [modal.open, modal.projectId]);

  const projectOptions = [
    { value: '__common__', label: t.commonArea },
    ...projects.map(p => ({ value: p.id, label: p.name }))
  ];

  const templateOptions = [
    { value: 'basic', label: lang === 'zh' ? 'Canvas 2D 基础动效' : 'Canvas 2D Motion' },
    { value: 'shader', label: lang === 'zh' ? 'WebGL2 着色器动效' : 'WebGL2 GLSL Shader' },
    { value: 'sequence', label: lang === 'zh' ? '多镜长片 Sequence' : 'Multi-Shot Sequence' }
  ];

  const submit = () => {
    const cleanId = (id.trim() || name.trim()).replace(/\s+/g, '-');
    if (!cleanId) return;
    void createClip({
      id: cleanId,
      name: name.trim() || cleanId,
      projectId: projectId === '__common__' ? null : projectId,
      template
    });
  };

  return (
    <ModalShell
      open={modal.open}
      onOpenChange={v => {
        if (!v) closeClipCreateModal();
      }}
      title={t.newClip}
      maxWidthClass="max-w-sm"
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <label className="text-[11px] text-[#8b90a0]">{t.clipIdLabel}</label>
          <input
            type="text"
            autoFocus
            value={id}
            onChange={e => setId(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') submit();
            }}
            placeholder="e.g. cyber-intro"
            className="h-8 w-full rounded-md border border-[#252832] bg-[#0c0d10] px-2.5 font-mono text-xs text-white outline-none focus:border-[#6366f1]"
          />
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-[11px] text-[#8b90a0]">{lang === 'zh' ? '显示名称（可选）' : 'Display Name (optional)'}</label>
          <input
            type="text"
            value={name}
            onChange={e => setName(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') submit();
            }}
            className="h-8 w-full rounded-md border border-[#252832] bg-[#0c0d10] px-2.5 text-xs text-white outline-none focus:border-[#6366f1]"
          />
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-[11px] text-[#8b90a0]">{t.projectsHeading}</label>
          <StudioSelect value={projectId} options={projectOptions} onChange={setProjectId} compact />
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-[11px] text-[#8b90a0]">{t.clipTemplateLabel}</label>
          <StudioSelect
            value={template}
            options={templateOptions}
            onChange={v => setTemplate(v as 'basic' | 'shader' | 'sequence')}
            compact
          />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={closeClipCreateModal}
            className="h-8 rounded-md border border-[#252832] bg-[#17191f] px-3 text-xs text-[#c7cbd8] hover:text-white"
          >
            {t.cancel}
          </button>
          <button
            type="button"
            disabled={!id.trim() && !name.trim()}
            onClick={submit}
            className="h-8 rounded-md bg-[#6366f1] px-3.5 text-xs font-medium text-white hover:bg-[#5254e8] disabled:opacity-40"
          >
            {t.confirmCreate}
          </button>
        </div>
      </div>
    </ModalShell>
  );
};
