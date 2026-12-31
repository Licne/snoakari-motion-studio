import React, { useEffect, useRef, useState } from 'react';
import { I18N } from '../i18n/index.js';
import { useStudioStore } from '../store/useStudioStore.js';
import { ModalShell } from './ui/ModalShell.js';

export const PresetModal: React.FC = () => {
  const lang = useStudioStore(s => s.lang);
  const open = useStudioStore(s => s.presetModalOpen);
  const initialName = useStudioStore(s => s.presetModalInitialName);
  const closePresetModal = useStudioStore(s => s.closePresetModal);
  const saveNamedPreset = useStudioStore(s => s.saveNamedPreset);

  const [name, setName] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const t = I18N[lang];

  useEffect(() => {
    if (!open) return;
    setName(initialName);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  }, [open, initialName]);

  const submit = () => {
    if (!name.trim()) {
      inputRef.current?.focus();
      return;
    }
    void saveNamedPreset(name);
  };

  return (
    <ModalShell
      open={open}
      onOpenChange={v => {
        if (!v) closePresetModal();
      }}
      title={t.savePresetTitle}
      description={t.savePresetDesc}
      maxWidthClass="max-w-sm"
    >
      <div className="flex flex-col gap-3">
        <input
          ref={inputRef}
          type="text"
          maxLength={40}
          autoComplete="off"
          value={name}
          placeholder={t.presetNamePlaceholder}
          onChange={e => setName(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submit();
            }
          }}
          className="h-9 w-full rounded-md border border-[#252832] bg-[#0c0d10] px-3 text-xs text-white outline-none focus:border-[#6366f1]"
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={closePresetModal}
            className="h-8 rounded-md border border-[#252832] bg-[#17191f] px-3 text-xs text-[#c7cbd8] hover:text-white"
          >
            {t.cancel}
          </button>
          <button
            type="button"
            onClick={submit}
            className="h-8 rounded-md bg-[#6366f1] px-3.5 text-xs font-medium text-white hover:bg-[#5254e8]"
          >
            {t.confirmSave}
          </button>
        </div>
      </div>
    </ModalShell>
  );
};
