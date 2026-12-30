import React, { useEffect, useState } from 'react';
import { I18N } from './i18n/index.js';
import { studioEngine } from './engine/controller.js';
import { useStudioStore } from './store/useStudioStore.js';
import { Header } from './components/Header.js';
import { LibraryPanel } from './components/LibraryPanel.js';
import { StageArea } from './components/StageArea.js';
import { InspectorPanel } from './components/InspectorPanel.js';
import { PresetModal } from './components/PresetModal.js';
import { SplashOverlay } from './components/SplashOverlay.js';

declare global {
  interface Window {
    __SNOAKARI_ENGINE__?: typeof studioEngine;
  }
}

export const App: React.FC = () => {
  const boot = useStudioStore(s => s.boot);
  const refreshSceneList = useStudioStore(s => s.refreshSceneList);
  const hotReloadScene = useStudioStore(s => s.hotReloadScene);
  const lang = useStudioStore(s => s.lang);
  const obsMode = useStudioStore(s => s.obsMode);
  const setObsMode = useStudioStore(s => s.setObsMode);
  const toast = useStudioStore(s => s.toast);

  const [showObsToast, setShowObsToast] = useState(false);
  const t = I18N[lang];

  // Boot studio + expose diagnostic handle
  useEffect(() => {
    window.__SNOAKARI_ENGINE__ = studioEngine;
    void boot();
  }, [boot]);

  // Keep <html lang> & body.obs-mode synced
  useEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  }, [lang]);

  useEffect(() => {
    document.body.classList.toggle('obs-mode', obsMode);
    if (obsMode) {
      setShowObsToast(true);
      const timer = setTimeout(() => setShowObsToast(false), 2400);
      return () => clearTimeout(timer);
    }
    setShowObsToast(false);
  }, [obsMode]);

  // Global keyboard shortcuts (Space: Replay, Escape: Exit Clean View)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        studioEngine.replay(true);
      } else if (e.code === 'Escape' && useStudioStore.getState().obsMode) {
        setObsMode(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setObsMode]);

  // In-place Vite HMR + Server SSE scene discovery listeners
  useEffect(() => {
    if (import.meta.hot) {
      const onSceneUpdate = (data: { sceneId: string; ts: number }) => {
        if (data?.sceneId) void hotReloadScene(data.sceneId, data.ts || Date.now());
      };
      const onScenesChanged = () => {
        void refreshSceneList();
      };
      import.meta.hot.on('snoakari:scene-update', onSceneUpdate);
      import.meta.hot.on('snoakari:scenes-changed', onScenesChanged);
      return () => {
        import.meta.hot?.off('snoakari:scene-update', onSceneUpdate);
        import.meta.hot?.off('snoakari:scenes-changed', onScenesChanged);
      };
    }

    // Production fallback: listen to server chokidar SSE
    const es = new EventSource('/api/events');
    es.addEventListener('scenes-changed', () => {
      void refreshSceneList();
    });
    return () => es.close();
  }, [hotReloadScene, refreshSceneList]);

  return (
    <>
      <SplashOverlay />
      <Header />
      <main className="studio-layout">
        <LibraryPanel />
        <StageArea />
        <InspectorPanel />
      </main>

      <div className={`obs-toast${showObsToast ? ' show' : ''}`}>{t.obsToast}</div>
      <div
        className={`studio-toast${toast ? ' show' : ''}${toast?.isError ? ' is-error' : ''}`}
        role="status"
        aria-live="polite"
      >
        {toast?.message ?? ''}
      </div>

      <PresetModal />
    </>
  );
};
