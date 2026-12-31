import React from 'react';
import * as Select from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';

export interface StudioSelectOption {
  value: string;
  label: string;
  thumbUrl?: string;
  group?: string;
}

interface StudioSelectProps {
  value: string;
  options: StudioSelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  compact?: boolean;
  inline?: boolean;
  ariaLabel?: string;
  placeholder?: string;
}

const EMPTY_SENTINEL = '__SNOAKARI_EMPTY__';

export const StudioSelect: React.FC<StudioSelectProps> = ({
  value,
  options,
  onChange,
  disabled = false,
  compact = false,
  inline = false,
  ariaLabel,
  placeholder
}) => {
  const mappedValue = value === '' ? EMPTY_SENTINEL : value;
  const selected = options.find(o => o.value === value) ?? options[0];

  const grouped: Array<{ group: string | null; items: StudioSelectOption[] }> = [];
  for (const opt of options) {
    const g = opt.group ?? null;
    const last = grouped[grouped.length - 1];
    if (last && last.group === g) {
      last.items.push(opt);
    } else {
      grouped.push({ group: g, items: [opt] });
    }
  }

  return (
    <Select.Root
      value={mappedValue}
      disabled={disabled}
      onValueChange={v => onChange(v === EMPTY_SENTINEL ? '' : v)}
    >
      <Select.Trigger
        aria-label={ariaLabel}
        className={`flex items-center justify-between gap-2 rounded-md border border-[#252832] bg-[#0f1014] text-left text-[#eceef4] transition hover:border-[#3c4152] focus:border-[#6366f1] focus:outline-none disabled:cursor-not-allowed disabled:opacity-45 ${
          compact ? 'h-7 px-2 text-[11.5px] bg-[#17191f]' : 'h-8 px-2.5 text-xs'
        } ${inline ? 'w-auto min-w-[144px]' : 'w-full min-w-0'}`}
      >
        <span className="truncate">{selected?.label || placeholder || ''}</span>
        <Select.Icon asChild>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#8b90a0]" />
        </Select.Icon>
      </Select.Trigger>

      <Select.Portal>
        <Select.Content
          position="popper"
          sideOffset={4}
          className="z-[10020] max-h-64 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-lg border border-[#343846] bg-[#161820] p-1 text-[#eceef4] shadow-2xl"
        >
          <Select.Viewport className="max-h-60 overflow-y-auto">
            {grouped.map((section, idx) => (
              <Select.Group key={`${section.group ?? 'default'}-${idx}`}>
                {section.group && (
                  <Select.Label className="px-2 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#6f7588]">
                    {section.group}
                  </Select.Label>
                )}
                {section.items.map(opt => {
                  const itemVal = opt.value === '' ? EMPTY_SENTINEL : opt.value;
                  return (
                    <Select.Item
                      key={itemVal}
                      value={itemVal}
                      className="relative flex cursor-pointer select-none items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs text-[#d6d9e4] outline-none data-[highlighted]:bg-[#6366f1]/18 data-[highlighted]:text-white data-[state=checked]:bg-[#6366f1]/15 data-[state=checked]:font-medium data-[state=checked]:text-[#a5b4fc]"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {opt.thumbUrl && (
                          <img
                            src={opt.thumbUrl}
                            alt=""
                            className="h-5 w-8 shrink-0 rounded border border-[#282b34] bg-[#0b0c0f] object-cover"
                          />
                        )}
                        <Select.ItemText>{opt.label}</Select.ItemText>
                      </span>
                      <Select.ItemIndicator>
                        <Check className="h-3.5 w-3.5 shrink-0 text-[#818cf8]" />
                      </Select.ItemIndicator>
                    </Select.Item>
                  );
                })}
              </Select.Group>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
};
