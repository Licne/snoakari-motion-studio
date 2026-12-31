import React from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import { Film, FolderOpen } from 'lucide-react';
import { I18N } from '../i18n/index.js';
import { useStudioStore } from '../store/useStudioStore.js';
import { LibraryPanel } from './LibraryPanel.js';
import { ResourcesPanel } from './ResourcesPanel.js';

export const LeftDock: React.FC = () => {
  const lang = useStudioStore(s => s.lang);
  const leftTab = useStudioStore(s => s.leftTab);
  const setLeftTab = useStudioStore(s => s.setLeftTab);
  const leftWidth = useStudioStore(s => s.leftWidth);
  const leftCollapsed = useStudioStore(s => s.leftCollapsed);
  const scenesCount = useStudioStore(s => s.scenes.length);
  const assetsCount = useStudioStore(s => s.assets.length);

  if (leftCollapsed) return null;

  const t = I18N[lang];

  return (
    <aside
      data-obs-hide="true"
      style={{ width: `calc(${leftWidth}px * var(--ui-scale, 1))`, maxWidth: '42vw' }}
      className="flex h-full shrink-0 flex-col border-r border-[#252832] bg-[#111216] min-h-0"
    >
      <Tabs.Root
        value={leftTab}
        onValueChange={v => setLeftTab(v as 'clips' | 'resources')}
        className="flex h-full min-h-0 flex-col"
      >
        <Tabs.List className="grid shrink-0 grid-cols-2 border-b border-[#252832] bg-[#0e0f13] p-1 gap-1">
          <Tabs.Trigger
            value="clips"
            className="flex h-7 items-center justify-center gap-1.5 rounded-md text-xs font-medium text-[#8b90a0] transition hover:text-white data-[state=active]:bg-[#1c1f29] data-[state=active]:text-white"
          >
            <Film className="h-3.5 w-3.5" />
            <span>{t.tabClips}</span>
            <span className="tabular-nums rounded bg-[#111216] px-1.5 py-0.2 font-mono text-[0.6875rem] text-[#7a8094]">
              {scenesCount}
            </span>
          </Tabs.Trigger>
          <Tabs.Trigger
            value="resources"
            className="flex h-7 items-center justify-center gap-1.5 rounded-md text-xs font-medium text-[#8b90a0] transition hover:text-white data-[state=active]:bg-[#1c1f29] data-[state=active]:text-white"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>{t.tabResources}</span>
            <span className="tabular-nums rounded bg-[#111216] px-1.5 py-0.2 font-mono text-[0.6875rem] text-[#7a8094]">
              {assetsCount}
            </span>
          </Tabs.Trigger>
        </Tabs.List>

        <Tabs.Content value="clips" className="flex min-h-0 flex-1 flex-col outline-none">
          <LibraryPanel />
        </Tabs.Content>
        <Tabs.Content value="resources" className="flex min-h-0 flex-1 flex-col outline-none">
          <ResourcesPanel />
        </Tabs.Content>
      </Tabs.Root>
    </aside>
  );
};
