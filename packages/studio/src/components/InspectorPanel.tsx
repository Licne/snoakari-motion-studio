import React, { useMemo, useRef, useState } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  ChevronDown,
  ChevronRight,
  Download,
  MoreHorizontal,
  Redo2,
  RotateCcw,
  Save,
  Trash2,
  Undo2,
  Upload
} from 'lucide-react';
import type { SchemaField } from '@snoakari/core';
import { I18N, tLabel } from '../i18n/index.js';
import { findLoadedClip, useStudioStore } from '../store/useStudioStore.js';
import { StudioSelect, type StudioSelectOption } from './StudioSelect.js';
import { FieldRow } from './inspector/FieldRow.js';

export const InspectorPanel: React.FC = () => {
  const lang = useStudioStore(s => s.lang);
  const scenes = useStudioStore(s => s.scenes);
  const activeKey = useStudioStore(s => s.activeKey);
  const params = useStudioStore(s => s.params);
  const assets = useStudioStore(s => s.assets);
  const undoCount = useStudioStore(s => s.undoStack.length);
  const redoCount = useStudioStore(s => s.redoStack.length);
  const undoParam = useStudioStore(s => s.undoParam);
  const redoParam = useStudioStore(s => s.redoParam);
  const presetsByScene = useStudioStore(s => s.presetsByScene);
  const selectedPresetName = useStudioStore(s => s.selectedPresetName);
  const openPresetModal = useStudioStore(s => s.openPresetModal);
  const applyNamedPreset = useStudioStore(s => s.applyNamedPreset);
  const deleteNamedPreset = useStudioStore(s => s.deleteNamedPreset);
  const importPresetsFromFile = useStudioStore(s => s.importPresetsFromFile);
  const exportPresetsJson = useStudioStore(s => s.exportPresetsJson);
  const resetActiveParams = useStudioStore(s => s.resetActiveParams);
  const rightWidth = useStudioStore(s => s.rightWidth);
  const rightCollapsed = useStudioStore(s => s.rightCollapsed);

  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  const t = I18N[lang];
  const activeRec = findLoadedClip(scenes, activeKey);
  const activeSpec = activeRec?.spec ?? null;
  const activeProjectId = activeRec?.info.projectId ?? null;
  const scenePresets = activeKey ? presetsByScene[activeKey] || [] : [];

  const presetOptions = useMemo<StudioSelectOption[]>(
    () => [
      { value: '', label: t.presetPlaceholder(scenePresets.length) },
      ...scenePresets.map(p => ({
        value: p.name,
        label: p.name,
        thumbUrl: p.thumbUrl
      }))
    ],
    [scenePresets, t]
  );

  const groupedFields = useMemo(() => {
    const fields = activeSpec?.schema || [];
    const hasAnyGroup = fields.some(f => Boolean(f.group));
    if (!hasAnyGroup) {
      return [{ id: '__flat__', label: null as string | null, fields }];
    }
    const groups: Array<{ id: string; label: string; fields: SchemaField[] }> = [];
    const map = new Map<string, { id: string; label: string; fields: SchemaField[] }>();
    for (const f of fields) {
      const gLabel = f.group ? tLabel(f.group, lang) : t.generalGroup;
      const gId = gLabel;
      let bucket = map.get(gId);
      if (!bucket) {
        bucket = { id: gId, label: gLabel, fields: [] };
        map.set(gId, bucket);
        groups.push(bucket);
      }
      bucket.fields.push(f);
    }
    return groups;
  }, [activeSpec, lang, t.generalGroup]);

  if (rightCollapsed) return null;

  return (
    <aside
      data-obs-hide="true"
      style={{ width: `calc(${rightWidth}px * var(--ui-scale, 1))`, maxWidth: '44vw' }}
      className="flex h-full min-h-0 shrink-0 flex-col border-l border-[#252832] bg-[#111216]"
    >
      {/* Inspector Header */}
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-[#252832] px-3">
        <span className="text-xs font-semibold text-[#d6d9e4]">{t.inspectorTitle}</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={undoCount === 0}
            onClick={undoParam}
            title={t.undoTip}
            className="inline-flex h-6 w-6 items-center justify-center rounded text-[#9ea3b4] hover:bg-[#1b1d24] hover:text-white disabled:opacity-30"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={redoCount === 0}
            onClick={redoParam}
            title={t.redoTip}
            className="inline-flex h-6 w-6 items-center justify-center rounded text-[#9ea3b4] hover:bg-[#1b1d24] hover:text-white disabled:opacity-30"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!activeSpec}
            onClick={() => void resetActiveParams()}
            title={t.resetDefaults}
            className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-xs text-[#8b90a0] hover:bg-[#1b1d24] hover:text-white disabled:opacity-30"
          >
            <RotateCcw className="h-3 w-3" />
          </button>

          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                className="inline-flex h-6 w-6 items-center justify-center rounded text-[#8b90a0] hover:bg-[#1b1d24] hover:text-white"
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={4}
                className="z-[10030] min-w-[148px] rounded-lg border border-[#343846] bg-[#161820] p-1 text-xs text-[#d6d9e4] shadow-2xl"
              >
                <DropdownMenu.Item
                  onSelect={exportPresetsJson}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-[#6366f1]/20 data-[highlighted]:text-white"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{t.exportPresets}</span>
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  onSelect={() => importInputRef.current?.click()}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-[#6366f1]/20 data-[highlighted]:text-white"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>{t.importPresets}</span>
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>

          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={e => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void importPresetsFromFile(file);
            }}
          />
        </div>
      </div>

      {/* Preset Bar */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-[#252832]/80 bg-[#0e0f13] px-3 py-2">
        <div className="min-w-0 flex-1">
          <StudioSelect
            value={selectedPresetName}
            options={presetOptions}
            compact
            onChange={applyNamedPreset}
            ariaLabel="Presets"
          />
        </div>
        <button
          type="button"
          disabled={!activeSpec}
          onClick={() => openPresetModal(selectedPresetName)}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-[#252832] bg-[#17191f] px-2 text-xs text-[#d6d9e4] transition hover:border-[#3c4152] hover:text-white disabled:opacity-40"
        >
          <Save className="h-3 w-3" />
          <span>{t.savePreset}</span>
        </button>
        <button
          type="button"
          disabled={!selectedPresetName}
          title="Delete selected preset"
          onClick={() => void deleteNamedPreset(selectedPresetName)}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#252832] bg-[#17191f] text-[#8b90a0] transition hover:border-red-500/40 hover:text-red-300 disabled:opacity-35"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Parameters Body */}
      <div className="flex-1 overflow-y-auto px-3 py-3">
        {!activeSpec || !(activeSpec.schema && activeSpec.schema.length > 0) ? (
          <div className="py-10 text-center text-xs text-[#6f7588]">{t.noParams}</div>
        ) : (
          <div className="flex flex-col gap-3.5">
            {groupedFields.map(group => {
              if (!group.label) {
                return (
                  <div key={group.id} className="flex flex-col gap-3">
                    {group.fields.map(field => (
                      <FieldRow
                        key={field.key}
                        field={field}
                        value={params[field.key]}
                        assets={assets}
                        activeProjectId={activeProjectId}
                      />
                    ))}
                  </div>
                );
              }
              const isCollapsed = Boolean(collapsedGroups[group.id]);
              return (
                <div key={group.id} className="rounded-lg border border-[#222530] bg-[#14161c]/70">
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedGroups(prev => ({ ...prev, [group.id]: !prev[group.id] }))
                    }
                    className="flex w-full items-center justify-between px-2.5 py-2 text-xs font-semibold uppercase tracking-wider text-[#9ea3b4] hover:text-white"
                  >
                    <span>{group.label}</span>
                    {isCollapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </button>
                  {!isCollapsed && (
                    <div className="flex flex-col gap-3 border-t border-[#222530] px-2.5 pb-3 pt-2.5">
                      {group.fields.map(field => (
                        <FieldRow
                          key={field.key}
                          field={field}
                          value={params[field.key]}
                          assets={assets}
                          activeProjectId={activeProjectId}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
};
