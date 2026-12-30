import React, { useEffect, useRef, useState } from 'react';
import { I18N } from '../i18n/index.js';
import { useStudioStore } from '../store/useStudioStore.js';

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

  if (!open) return null;

  const submit = () => {
    if (!name.trim()) {
      inputRef.current?.focus();
      return;
    }
    void saveNamedPreset(name);
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      onClick={e => {
        if (e.target === e.currentTarget) closePresetModal();
      }}
    >
      <div className="modal-card">
        <div className="modal-title">{t.savePresetTitle}</div>
        <div className="modal-desc">{t.savePresetDesc}</div>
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
            } else if (e.key === 'Escape') {
              e.preventDefault();
              closePresetModal();
            }
          }}
        />
        <div className="modal-actions">
          <button type="button" className="btn btn-sm" onClick={closePresetModal}>
            {t.cancel}
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={submit}>
            {t.confirmSave}
          </button>
        </div>
      </div>
    </div>
  );
};
