import React, { useState } from 'react';
import { Layers, Plus } from 'lucide-react';
import { I18N } from '../../i18n/index.js';
import { useStudioStore } from '../../store/useStudioStore.js';
import { StageArea } from '../StageArea.js';
import { ComposeMediaPool } from './ComposeMediaPool.js';
import { ComposeInspector } from './ComposeInspector.js';
import { ComposeTimeline } from './ComposeTimeline.js';

export const ComposeWorkspace: React.FC = () => {
  const lang = useStudioStore(s => s.lang);
  const compositions = useStudioStore(s => s.compositions);
  const activeCompositionKey = useStudioStore(s => s.activeCompositionKey);
  const createComposition = useStudioStore(s => s.createComposition);
  const leftCollapsed = useStudioStore(s => s.leftCollapsed);
  const rightCollapsed = useStudioStore(s => s.rightCollapsed);
  const setLeftWidth = useStudioStore(s => s.setLeftWidth);
  const setRightWidth = useStudioStore(s => s.setRightWidth);
  const obsMode = useStudioStore(s => s.obsMode);

  const [timelineHeight, setTimelineHeight] = useState(276);
  const t = I18N[lang];
  const activeComp = compositions.find(c => c.scopeKey === activeCompositionKey) ?? null;

  const startResizeLeft = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const st = useStudioStore.getState();
    const startW = st.leftWidth;
    const scale = st.uiScale || 1;
    const onMove = (ev: MouseEvent) => setLeftWidth(startW + (ev.clientX - startX) / scale);
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startResizeRight = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const st = useStudioStore.getState();
    const startW = st.rightWidth;
    const scale = st.uiScale || 1;
    const onMove = (ev: MouseEvent) => setRightWidth(startW - (ev.clientX - startX) / scale);
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startResizeTimeline = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = timelineHeight;
    const onMove = (ev: MouseEvent) => {
      const next = Math.max(176, Math.min(540, startH - (ev.clientY - startY)));
      setTimelineHeight(next);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  if (!activeComp) {
    return (
      <main className="flex min-h-0 flex-1 overflow-hidden">
        <ComposeMediaPool />
        <div className="flex flex-1 flex-col items-center justify-center gap-4 bg-[radial-gradient(circle_at_50%_40%,#151722_0%,#0b0c0f_100%)] p-8 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#6366f1]/40 bg-[#6366f1]/15 text-[#a5b4fc] shadow-lg">
            <Layers className="h-7 w-7" />
          </div>
          <div className="max-w-md space-y-1.5">
            <h2 className="text-base font-semibold text-white">{t.composeEmptyTitle}</h2>
            <p className="text-xs leading-relaxed text-[#8b90a0]">{t.composeEmptyDesc}</p>
          </div>
          <button
            type="button"
            onClick={() => void createComposition()}
            className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#6366f1] px-4 text-xs font-semibold text-white shadow transition hover:bg-[#5254e8]"
          >
            <Plus className="h-4 w-4" />
            <span>{t.composeCreateFirst}</span>
          </button>
        </div>
      </main>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Top Half: Dual-Source Media Pool | Clean Monitor | Item & Clip-Instance Inspector */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <ComposeMediaPool />
        {!leftCollapsed && !obsMode && (
          <div
            data-obs-hide="true"
            onMouseDown={startResizeLeft}
            className="w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-[#6366f1]/45"
          />
        )}

        <StageArea mode="compose" />

        {!rightCollapsed && !obsMode && (
          <div
            data-obs-hide="true"
            onMouseDown={startResizeRight}
            className="w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-[#6366f1]/45"
          />
        )}
        <ComposeInspector />
      </div>

      {/* Resizable Horizontal Splitter */}
      {!obsMode && (
        <div
          data-obs-hide="true"
          onMouseDown={startResizeTimeline}
          className="h-1.5 shrink-0 cursor-row-resize border-t border-[#252832] bg-[#101218] transition-colors hover:bg-[#6366f1]/45"
        />
      )}

      {/* Full-Width Multi-Track Timeline */}
      {!obsMode && <ComposeTimeline height={timelineHeight} />}
    </div>
  );
};
