import React, { useEffect, useState } from 'react';
import type { AgentCommandEvent, PlaybackRate } from '@snoakari/core';
import { I18N } from './i18n/index.js';
import { studioEngine } from './engine/controller.js';
import { useStudioStore } from './store/useStudioStore.js';
import { ErrorBoundary } from './components/ErrorBoundary.js';
import { Header } from './components/Header.js';
import { LeftDock } from './components/LeftDock.js';
import { StageArea } from './components/StageArea.js';
import { InspectorPanel } from './components/InspectorPanel.js';
import { ComposeWorkspace } from './components/compose/ComposeWorkspace.js';
import { DiagnosticsBar } from './components/DiagnosticsBar.js';
import { ExportModal } from './components/ExportModal.js';
import { PresetModal } from './components/PresetModal.js';
import { ProjectModal } from './components/ProjectModal.js';
import { ClipCreateModal } from './components/ClipCreateModal.js';
import { PackModal } from './components/PackModal.js';
import { CommandPalette } from './components/CommandPalette.js';
import { SettingsModal } from './components/SettingsModal.js';
import { SplashOverlay } from './components/SplashOverlay.js';

declare global {
  interface Window {
    __SNOAKARI_ENGINE__?: typeof studioEngine;
  }
}

export const App: React.FC = () => {
  const boot = useStudioStore(s => s.boot);
  const syncWorkspaceFromServer = useStudioStore(s => s.syncWorkspaceFromServer);
  const hotReloadScene = useStudioStore(s => s.hotReloadScene);
  const handleAgentCommand = useStudioStore(s => s.handleAgentCommand);
  const reportTelemetryNow = useStudioStore(s => s.reportTelemetryNow);
  const lang = useStudioStore(s => s.lang);
  const uiScale = useStudioStore(s => s.uiScale);
  const obsMode = useStudioStore(s => s.obsMode);
  const setObsMode = useStudioStore(s => s.setObsMode);
  const setLeftWidth = useStudioStore(s => s.setLeftWidth);
  const setRightWidth = useStudioStore(s => s.setRightWidth);
  const leftCollapsed = useStudioStore(s => s.leftCollapsed);
  const rightCollapsed = useStudioStore(s => s.rightCollapsed);
  const workspaceMode = useStudioStore(s => s.workspaceMode);
  const toast = useStudioStore(s => s.toast);

  const [showObsToast, setShowObsToast] = useState(false);
  const t = I18N[lang];

  // Boot studio + expose diagnostic handle
  useEffect(() => {
    window.__SNOAKARI_ENGINE__ = studioEngine;
    void boot();
  }, [boot]);

  useEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  }, [lang]);

  useEffect(() => {
    document.documentElement.style.setProperty('--ui-scale', String(uiScale));
  }, [uiScale]);

  useEffect(() => {
    document.body.classList.toggle('obs-mode', obsMode);
    if (obsMode) {
      setShowObsToast(true);
      const timer = setTimeout(() => setShowObsToast(false), 2400);
      return () => clearTimeout(timer);
    }
    setShowObsToast(false);
  }, [obsMode]);

  // Global keyboard shortcuts:
  // Space: Play/Pause | Shift+Space: Replay | Left/Right: Step Frame | 0: Jump 0s
  // Ctrl+K: Command Palette | Ctrl+Z / Ctrl+Shift+Z: Undo/Redo Params | Esc: Exit Clean View
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const st = useStudioStore.getState();
        st.setCommandPaletteOpen(!st.commandPaletteOpen);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        const st = useStudioStore.getState();
        st.setSettingsModalOpen(!st.settingsModalOpen);
        return;
      }

      const tag = (document.activeElement?.tagName || '').toUpperCase();
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !inInput) {
        e.preventDefault();
        const st = useStudioStore.getState();
        if (e.shiftKey) st.redoParam();
        else st.undoParam();
        return;
      }

      if (inInput) return;
      const st = useStudioStore.getState();

      if (e.code === 'Space') {
        e.preventDefault();
        if (e.shiftKey) studioEngine.replay(true);
        else studioEngine.togglePlayPause();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        studioEngine.stepFrames(e.shiftKey ? -10 : -1, st.exportFps);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        studioEngine.stepFrames(e.shiftKey ? 10 : 1, st.exportFps);
      } else if (e.key === '0') {
        studioEngine.pause();
        studioEngine.seekTo(0);
      } else if (e.key.toLowerCase() === 'i' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const tNow = studioEngine.getCurrentTime();
        const end = st.exportRangeEnd > tNow + 0.1 ? st.exportRangeEnd : st.duration;
        st.setExportRange(tNow, end);
        st.setExportRangeEnabled(true);
      } else if (e.key.toLowerCase() === 'o' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const tNow = studioEngine.getCurrentTime();
        const start = st.exportRangeStart < tNow - 0.1 ? st.exportRangeStart : 0;
        st.setExportRange(start, tNow);
        st.setExportRangeEnabled(true);
      } else if (e.key === '[' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const rates: PlaybackRate[] = [0.25, 0.5, 1, 1.5, 2];
        const idx = rates.indexOf(st.playbackRate);
        if (idx > 0) st.setPlaybackRate(rates[idx - 1]);
      } else if (e.key === ']' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const rates: PlaybackRate[] = [0.25, 0.5, 1, 1.5, 2];
        const idx = rates.indexOf(st.playbackRate);
        if (idx >= 0 && idx < rates.length - 1) st.setPlaybackRate(rates[idx + 1]);
      } else if (e.key.toLowerCase() === 'm' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const isMutedNow = !st.sfxEnabled || st.sfxVolume <= 0.001;
        st.setSfxEnabled(isMutedNow);
      } else if (
        st.workspaceMode === 'compose' &&
        e.key.toLowerCase() === 's' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        st.selectedItemId
      ) {
        e.preventDefault();
        st.splitCompositionItemAtPlayhead(st.selectedItemId);
      } else if (
        st.workspaceMode === 'compose' &&
        (e.key === 'Delete' || e.key === 'Backspace') &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        st.selectedItemId
      ) {
        e.preventDefault();
        st.deleteCompositionItem(st.selectedItemId);
      } else if (e.code === 'Escape' && st.obsMode) {
        setObsMode(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setObsMode]);

  // Live Vite HMR (instant code reload) + Server SSE (live sync for AI CLI / external project & resource ops)
  useEffect(() => {
    const cleanups: Array<() => void> = [];

    if (import.meta.hot) {
      const onSceneUpdate = (data: { scopeKey?: string; sceneId?: string; ts?: number }) => {
        const key = data?.scopeKey || data?.sceneId;
        if (key) void hotReloadScene(key, data.ts || Date.now());
      };
      const onScenesChanged = () => {
        void syncWorkspaceFromServer();
      };
      import.meta.hot.on('snoakari:scene-update', onSceneUpdate);
      import.meta.hot.on('snoakari:scenes-changed', onScenesChanged);
      cleanups.push(() => {
        import.meta.hot?.off('snoakari:scene-update', onSceneUpdate);
        import.meta.hot?.off('snoakari:scenes-changed', onScenesChanged);
      });
    }

    const es = new EventSource('/api/events');
    const onReady = () => {
      reportTelemetryNow();
    };
    const onWorkspaceChanged = () => {
      void syncWorkspaceFromServer();
    };
    const onAgentCommand = (ev: Event) => {
      try {
        const cmd = JSON.parse((ev as MessageEvent).data) as AgentCommandEvent;
        if (cmd?.reqId && cmd?.action) {
          void handleAgentCommand(cmd);
        }
      } catch {
        // ignore malformed SSE payload
      }
    };
    es.addEventListener('ready', onReady);
    es.addEventListener('workspace-changed', onWorkspaceChanged);
    es.addEventListener('agent-command', onAgentCommand);
    cleanups.push(() => {
      es.removeEventListener('ready', onReady);
      es.removeEventListener('workspace-changed', onWorkspaceChanged);
      es.removeEventListener('agent-command', onAgentCommand);
      es.close();
    });

    return () => {
      for (const fn of cleanups) fn();
    };
  }, [hotReloadScene, syncWorkspaceFromServer, handleAgentCommand, reportTelemetryNow]);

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

  return (
    <ErrorBoundary>
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0b0c0f] text-[#eceef4]">
        <SplashOverlay />
        <Header />

        {workspaceMode === 'compose' ? (
          <ComposeWorkspace />
        ) : (
          <main className="flex min-h-0 flex-1 overflow-hidden">
            <LeftDock />
            {!leftCollapsed && (
              <div
                data-obs-hide="true"
                onMouseDown={startResizeLeft}
                className="w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-[#6366f1]/45"
              />
            )}

            <StageArea mode="clips" />

            {!rightCollapsed && (
              <div
                data-obs-hide="true"
                onMouseDown={startResizeRight}
                className="w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-[#6366f1]/45"
              />
            )}
            <InspectorPanel />
          </main>
        )}

        <DiagnosticsBar />

        {/* OBS Toast */}
        <div
          className={`pointer-events-none fixed right-4 top-4 z-[9999] rounded-lg border border-[#2f3340] bg-[#121318]/90 px-3 py-1.5 text-xs text-white transition ${
            obsMode && showObsToast ? 'opacity-100' : 'opacity-0'
          }`}
        >
          {t.obsToast}
        </div>

        {/* Studio Toast */}
        <div
          role="status"
          aria-live="polite"
          className={`pointer-events-none fixed bottom-10 right-4 z-[9998] max-w-md rounded-lg border px-3.5 py-2 text-xs shadow-2xl transition-all duration-200 ${
            toast ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0'
          } ${
            toast?.isError
              ? 'border-red-500/60 bg-[#1f1215]/95 text-red-200'
              : 'border-[#6366f1]/45 bg-[#15171e]/95 text-[#eceef4]'
          }`}
        >
          {toast?.message ?? ''}
        </div>

        <ExportModal />
        <PresetModal />
        <ProjectModal />
        <ClipCreateModal />
        <PackModal />
        <CommandPalette />
        <SettingsModal />
      </div>
    </ErrorBoundary>
  );
};
