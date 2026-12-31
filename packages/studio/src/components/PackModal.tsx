import React, { useEffect, useState } from 'react';
import { Archive } from 'lucide-react';
import { I18N } from '../i18n/index.js';
import { useStudioStore } from '../store/useStudioStore.js';
import { ModalShell } from './ui/ModalShell.js';

export const PackModal: React.FC = () => {
  const lang = useStudioStore(s => s.lang);
  const packModal = useStudioStore(s => s.packModal);
  const closePackModal = useStudioStore(s => s.closePackModal);
  const exportPack = useStudioStore(s => s.exportPack);

  const [includePresets, setIncludePresets] = useState(true);
  const [includeResources, setIncludeResources] = useState(true);
  const [busy, setBusy] = useState(false);

  const t = I18N[lang];

  useEffect(() => {
    if (packModal.open) {
      setIncludePresets(true);
      setIncludeResources(true);
      setBusy(false);
    }
  }, [packModal.open]);

  const handleExport = async () => {
    setBusy(true);
    try {
      await exportPack({
        targetType: packModal.targetType,
        projectId: packModal.projectId,
        clipId: packModal.clipId,
        includePresets,
        includeResources
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell
      open={packModal.open}
      onOpenChange={v => {
        if (!v && !busy) closePackModal();
      }}
      title={t.packModalExportTitle}
      description={packModal.title}
      maxWidthClass="max-w-sm"
    >
      <div className="flex flex-col gap-3">
        <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[#252832] bg-[#17191f] p-2.5 text-xs text-[#eceef4]">
          <input
            type="checkbox"
            checked={includePresets}
            onChange={e => setIncludePresets(e.target.checked)}
            className="accent-[#6366f1]"
          />
          <span>{t.packIncludePresets}</span>
        </label>

        <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[#252832] bg-[#17191f] p-2.5 text-xs text-[#eceef4]">
          <input
            type="checkbox"
            checked={includeResources}
            onChange={e => setIncludeResources(e.target.checked)}
            className="accent-[#6366f1]"
          />
          <span>{t.packIncludeResources}</span>
        </label>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={closePackModal}
            className="h-8 rounded-md border border-[#252832] bg-[#17191f] px-3 text-xs text-[#c7cbd8] hover:text-white disabled:opacity-40"
          >
            {t.cancel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleExport()}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#6366f1] px-3.5 text-xs font-medium text-white hover:bg-[#5254e8] disabled:opacity-40"
          >
            <Archive className="h-3.5 w-3.5" />
            <span>{t.packExportAction}</span>
          </button>
        </div>
      </div>
    </ModalShell>
  );
};
