import React, { useEffect, useState } from 'react';
import { studioEngine } from '../engine/controller.js';

export const SplashOverlay: React.FC = () => {
  const skip =
    new URLSearchParams(window.location.search).get('obs') === '1' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const [phase, setPhase] = useState<'visible' | 'leaving' | 'gone'>(skip ? 'gone' : 'visible');

  useEffect(() => {
    if (phase !== 'visible') return;
    let dismissed = false;
    const dismiss = () => {
      if (dismissed) return;
      dismissed = true;
      setPhase('leaving');
      studioEngine.replay(false);
      setTimeout(() => setPhase('gone'), 420);
    };

    const timer = setTimeout(dismiss, 950);
    const onKey = () => dismiss();
    window.addEventListener('keydown', onKey, { once: true });
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
    };
  }, [phase]);

  if (phase === 'gone') return null;

  return (
    <div
      className={`studio-splash${phase === 'leaving' ? ' is-leaving' : ''}`}
      aria-hidden="true"
      onClick={() => {
        setPhase('leaving');
        studioEngine.replay(false);
        setTimeout(() => setPhase('gone'), 420);
      }}
    >
      <div className="splash-inner">
        <svg className="splash-mark" width="54" height="54" viewBox="0 0 24 24" fill="none">
          <defs>
            <linearGradient id="splashGrad" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#ffffff" />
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
            stroke="url(#splashGrad)"
            strokeWidth="1.4"
          />
          <rect
            x="9.5"
            y="9.5"
            width="5"
            height="5"
            rx="1"
            transform="rotate(45 12 12)"
            fill="url(#splashGrad)"
          />
        </svg>
        <div className="splash-title">SnoAkari</div>
        <div className="splash-rule" />
        <div className="splash-sub">Motion Studio</div>
      </div>
    </div>
  );
};
