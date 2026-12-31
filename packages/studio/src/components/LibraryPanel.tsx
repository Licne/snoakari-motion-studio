import React, { useMemo } from 'react';
import type { SceneSpec } from '@snoakari/core';
import { I18N, tLabel } from '../i18n/index.js';
import { useStudioStore } from '../store/useStudioStore.js';

function getSceneCategoryKey(spec: SceneSpec): string {
  const raw = spec.meta.category;
  if (raw && typeof raw === 'object') return raw.en || raw.zh || 'Scene';
  return String(raw || 'Scene');
}

export const LibraryPanel: React.FC = () => {
  const lang = useStudioStore(s => s.lang);
  const scenes = useStudioStore(s => s.scenes);
  const activeId = useStudioStore(s => s.activeId);
  const activeCategory = useStudioStore(s => s.activeCategory);
  const searchQuery = useStudioStore(s => s.searchQuery);
  const pinnedIds = useStudioStore(s => s.pinnedIds);
  const setSearchQuery = useStudioStore(s => s.setSearchQuery);
  const setActiveCategory = useStudioStore(s => s.setActiveCategory);
  const togglePin = useStudioStore(s => s.togglePin);
  const selectScene = useStudioStore(s => s.selectScene);

  const t = I18N[lang];
  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);

  const categoryPills = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of scenes) {
      const key = getSceneCategoryKey(item.spec);
      if (!map.has(key)) map.set(key, tLabel(item.spec.meta.category, lang) || key);
    }
    const pills: Array<{ key: string; label: string }> = [{ key: '__all__', label: t.catAll }];
    if (pinnedSet.size > 0) {
      pills.push({ key: '__pinned__', label: `${t.catPinned} (${pinnedSet.size})` });
    }
    for (const [key, label] of map.entries()) {
      pills.push({ key, label });
    }
    return pills;
  }, [scenes, lang, pinnedSet, t.catAll, t.catPinned]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scenes
      .filter(({ spec }) => {
        if (activeCategory === '__pinned__' && !pinnedSet.has(spec.meta.id)) return false;
        if (activeCategory !== '__all__' && activeCategory !== '__pinned__' && getSceneCategoryKey(spec) !== activeCategory) {
          return false;
        }
        if (!q) return true;
        return (
          tLabel(spec.meta.name, lang).toLowerCase().includes(q) ||
          tLabel(spec.meta.category, lang).toLowerCase().includes(q) ||
          tLabel(spec.meta.description, lang).toLowerCase().includes(q) ||
          spec.meta.id.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (pinnedSet.has(b.spec.meta.id) ? 1 : 0) - (pinnedSet.has(a.spec.meta.id) ? 1 : 0));
  }, [scenes, activeCategory, pinnedSet, searchQuery, lang]);

  return (
    <aside className="library-panel">
      <div className="panel-header">
        <span>{t.libraryTitle}</span>
        <span className="count-pill">
          {filtered.length === scenes.length ? String(scenes.length) : `${filtered.length}/${scenes.length}`}
        </span>
      </div>

      <div className="library-search">
        <div className="search-input-wrap">
          <input
            type="text"
            value={searchQuery}
            placeholder={t.searchPlaceholder}
            onChange={e => setSearchQuery(e.target.value)}
          />
          {searchQuery && (
            <button
              type="button"
              className="search-clear"
              aria-label="Clear"
              onClick={() => setSearchQuery('')}
            >
              ×
            </button>
          )}
        </div>

        <div className="category-bar">
          {categoryPills.map(p => (
            <button
              key={p.key}
              type="button"
              className={`cat-pill${activeCategory === p.key ? ' active' : ''}`}
              onClick={() => setActiveCategory(p.key)}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="scene-list">
        {filtered.length === 0 ? (
          <div className="scene-empty">{t.emptyScenes}</div>
        ) : (
          filtered.map(({ info, spec }) => {
            const name = tLabel(spec.meta.name, lang) || spec.meta.id;
            const cat = tLabel(spec.meta.category, lang) || 'Scene';
            const desc = tLabel(spec.meta.description, lang);
            const isPinned = pinnedSet.has(spec.meta.id);
            const durText = `${(spec.meta.defaultDuration || 5).toFixed(1)}s`;
            const hasLoop = Boolean(spec.meta.defaultLoop);
            const hasAudio =
              typeof spec.scheduleAudio === 'function' || typeof spec.scheduleAudioWindow === 'function';
            const shotCount = spec.sequence?.shots?.length ?? 0;

            return (
              <div
                key={spec.meta.id}
                role="button"
                tabIndex={0}
                title={desc || undefined}
                className={`scene-item${spec.meta.id === activeId ? ' active' : ''}`}
                onClick={() => void selectScene(spec.meta.id, false)}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    void selectScene(spec.meta.id, false);
                  }
                }}
              >
                <div className="scene-item-top">
                  <span className="scene-item-name">{name}</span>
                  <button
                    type="button"
                    className={`scene-pin-btn${isPinned ? ' pinned' : ''}`}
                    title={t.pinTip}
                    onClick={e => {
                      e.stopPropagation();
                      togglePin(spec.meta.id);
                    }}
                  >
                    {isPinned ? '★' : '☆'}
                  </button>
                </div>
                <div className="scene-item-meta">
                  <span className="scene-item-cat">{cat}</span>
                  <span className="scene-item-badge">{durText}</span>
                  {shotCount > 0 && <span className="scene-item-badge scene-seq-tag">{t.seqShotsBadge(shotCount)}</span>}
                  {info.kind === 'legacy' && <span className="scene-item-badge scene-legacy-tag">legacy</span>}
                  {hasLoop && (
                    <span className="scene-item-badge" title="Loop">
                      🔁
                    </span>
                  )}
                  {hasAudio && (
                    <span className="scene-item-badge" title="Audio">
                      🔊
                    </span>
                  )}
                </div>
                {desc && <div className="scene-item-desc">{desc}</div>}
              </div>
            );
          })
        )}
      </div>

      <div className="library-footer">
        {t.libraryFooterPrefix}
        <code>workspace/scenes/</code>
        {t.libraryFooterSuffix}
      </div>
    </aside>
  );
};
