import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface StudioSelectOption {
  value: string;
  label: string;
  thumbUrl?: string;
}

interface StudioSelectProps {
  value: string;
  options: StudioSelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  compact?: boolean;
  inline?: boolean;
  ariaLabel?: string;
}

export const StudioSelect: React.FC<StudioSelectProps> = ({
  value,
  options,
  onChange,
  disabled = false,
  compact = false,
  inline = false,
  ariaLabel
}) => {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ left: 0, top: 0, minWidth: 160 });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const selected = options.find(o => o.value === value) ?? options[0];

  const updateMenuPosition = () => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const minW = Math.max(150, Math.round(rect.width));
    const left = Math.min(window.innerWidth - Math.max(160, rect.width) - 8, Math.max(8, rect.left));
    const estH = Math.min(240, options.length * 34 + 12);
    const spaceBelow = window.innerHeight - rect.bottom - 10;
    const top = spaceBelow < estH && rect.top > estH + 10 ? Math.max(8, rect.top - estH - 4) : rect.bottom + 4;
    setPos({ left, top, minWidth: minW });
  };

  useEffect(() => {
    if (!open) return;
    updateMenuPosition();
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onResize = () => setOpen(false);
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [open, options.length]);

  const cls =
    'ui-select' +
    (compact ? ' ui-select-compact' : '') +
    (inline ? ' ui-select-inline' : '') +
    (open ? ' is-open' : '');

  return (
    <div className={cls}>
      <button
        ref={triggerRef}
        type="button"
        className="ui-select-trigger"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={() => {
          if (disabled) return;
          setOpen(prev => !prev);
        }}
      >
        <span className="ui-select-label">{selected?.label ?? ''}</span>
        <span className="ui-select-caret">▾</span>
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            className="ui-select-menu open"
            role="listbox"
            style={{ left: pos.left, top: pos.top, minWidth: pos.minWidth }}
          >
            {options.map(opt => {
              const isSelected = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`ui-select-option${isSelected ? ' selected' : ''}`}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                >
                  <span className="ui-select-opt-main">
                    {opt.thumbUrl && <img className="ui-select-thumb" src={opt.thumbUrl} alt="" />}
                    <span>{opt.label}</span>
                  </span>
                  <span className="ui-select-check">✓</span>
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </div>
  );
};
