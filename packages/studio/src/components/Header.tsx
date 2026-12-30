import React, { useMemo } from 'react';
import { I18N, RES_PRESETS, tLabel } from '../i18n/index.js';
import { useStudioStore } from '../store/useStudioStore.js';
import { StudioSelect } from './StudioSelect.js';

export const Header: React.FC = () => {
  const lang = useStudioStore(s => s.lang);
  const setLang = useStudioStore(s => s.setLang);
  const scenes = useStudioStore(s => s.scenes);
  const activeId = useStudioStore(s => s.activeId);
  const resPresetId = useStudioStore(s => s.resPresetId);
  const customW = useStudioStore(s => s.customW);
  const customH = useStudioStore(s => s.customH);
  const logicalW = useStudioStore(s => s.logicalW);
  const logicalH = useStudioStore(s => s.logicalH);
  const setResPresetId = useStudioStore(s => s.setResPresetId);
  const setCustomResolution = useStudioStore(s => s.setCustomResolution);
  const obsMode = useStudioStore(s => s.obsMode);
  const setObsMode = useStudioStore(s => s.setObsMode);

  const t = I18N[lang];
  const activeSpec = scenes.find(s => s.spec.meta.id === activeId)?.spec ?? null;
  const locked = Boolean(activeSpec?.meta.lockAspect);

  const resOptions = useMemo(
    () =>
      RES_PRESETS.map(p => ({
        value: p.id,
        label: p.labelKey ? t[p.labelKey] : tLabel(p.label, lang)
      })),
    [lang, t]
  );

  return (
    <header className="app-header">
      <div className="brand">
        <svg className="brand-mark" width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id="snoakariGrad" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#f8fafc" />
              <stop offset="100%" stopColor="#a5b4fc" />
            </linearGradient>
          </defs>
          <rect
            x="4.5"
            y="4.5"
            width="15"
            height="15"
            rx="2.5"
            transform="rotate(45 12 12)"
            stroke="url(#snoakariGrad)"
            strokeWidth="1.6"
          />
          <rect
            x="9.5"
            y="9.5"
            width="5"
            height="5"
            rx="1"
            transform="rotate(45 12 12)"
            fill="url(#snoakariGrad)"
          />
        </svg>
        <span className="brand-title">SnoAkari</span>
        <span className="brand-sep">/</span>
        <span className="brand-sub">Motion Studio</span>

        <div className="res-control">
          <StudioSelect
            value={resPresetId}
            options={resOptions}
            onChange={setResPresetId}
            disabled={locked}
            compact
            inline
            ariaLabel="Resolution"
          />

          {!locked && resPresetId === 'custom' && (
            <div className="res-custom">
              <input
                type="number"
                min={240}
                max={7680}
                step={2}
                value={customW}
                aria-label="Width"
                onChange={e => setCustomResolution(parseInt(e.target.value, 10) || 1920, customH)}
              />
              <span>×</span>
              <input
                type="number"
                min={240}
                max={7680}
                step={2}
                value={customH}
                aria-label="Height"
                onChange={e => setCustomResolution(customW, parseInt(e.target.value, 10) || 1080)}
              />
            </div>
          )}

          <span className="brand-meta">
            {locked ? `${logicalW} × ${logicalH} · ${t.resLocked}` : `${logicalW} × ${logicalH} · 60fps`}
          </span>
        </div>
      </div>

      <div className="header-actions">
        <div className="lang-switch" role="group" aria-label="Language">
          <button
            type="button"
            className={`lang-btn${lang === 'en' ? ' active' : ''}`}
            onClick={() => setLang('en')}
          >
            EN
          </button>
          <button
            type="button"
            className={`lang-btn${lang === 'zh' ? ' active' : ''}`}
            onClick={() => setLang('zh')}
          >
            中文
          </button>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => setObsMode(!obsMode)}>
          {t.obsMode}
        </button>
      </div>
    </header>
  );
};
