import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  Film,
  Image as ImageIcon,
  Lock,
  Magnet,
  Maximize2,
  Music,
  Plus,
  Redo2,
  Repeat,
  Scissors,
  Trash2,
  Undo2,
  Unlock,
  Video,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut
} from 'lucide-react';
import type { CompositionItem, CompositionTrack } from '@snoakari/core';
import { I18N } from '../../i18n/index.js';
import { studioEngine } from '../../engine/controller.js';
import { useStudioStore } from '../../store/useStudioStore.js';
import { RESOURCE_DRAG_MIME } from '../ResourcesPanel.js';
import { CLIP_DRAG_MIME } from './ComposeMediaPool.js';

interface DragInteraction {
  mode: 'move' | 'trim-left' | 'trim-right';
  itemId: string;
  trackId: string;
  trackKind: 'visual' | 'audio';
  itemKind: CompositionItem['kind'];
  startX: number;
  origStart: number;
  origDuration: number;
  origMediaOffset: number;
}

function chooseRulerStep(pxPerSec: number): number {
  const candidates = [0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  for (const step of candidates) {
    if (step * pxPerSec >= 68) return step;
  }
  return 300;
}

function formatRulerTick(sec: number): string {
  if (sec < 60) {
    return Number.isInteger(sec) ? `${sec}s` : `${sec.toFixed(1)}s`;
  }
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${String(Math.floor(s)).padStart(2, '0')}`;
}

export const ComposeTimeline: React.FC<{ height: number }> = ({ height }) => {
  const lang = useStudioStore(s => s.lang);
  const compositions = useStudioStore(s => s.compositions);
  const activeCompositionKey = useStudioStore(s => s.activeCompositionKey);
  const selectedTrackId = useStudioStore(s => s.selectedTrackId);
  const selectedItemId = useStudioStore(s => s.selectedItemId);
  const composeUndoStack = useStudioStore(s => s.composeUndoStack);
  const composeRedoStack = useStudioStore(s => s.composeRedoStack);
  const exportRangeEnabled = useStudioStore(s => s.exportRangeEnabled);
  const exportRangeStart = useStudioStore(s => s.exportRangeStart);
  const exportRangeEnd = useStudioStore(s => s.exportRangeEnd);
  const assets = useStudioStore(s => s.assets);
  const isExporting = useStudioStore(s => s.isExporting);

  const selectCompositionItem = useStudioStore(s => s.selectCompositionItem);
  const addCompositionTrack = useStudioStore(s => s.addCompositionTrack);
  const updateCompositionTrack = useStudioStore(s => s.updateCompositionTrack);
  const moveCompositionTrack = useStudioStore(s => s.moveCompositionTrack);
  const deleteCompositionTrack = useStudioStore(s => s.deleteCompositionTrack);
  const addClipToComposition = useStudioStore(s => s.addClipToComposition);
  const addAssetToComposition = useStudioStore(s => s.addAssetToComposition);
  const updateCompositionItem = useStudioStore(s => s.updateCompositionItem);
  const moveCompositionItemToTrack = useStudioStore(s => s.moveCompositionItemToTrack);
  const splitCompositionItemAtPlayhead = useStudioStore(s => s.splitCompositionItemAtPlayhead);
  const fitCompositionDurationToTracks = useStudioStore(s => s.fitCompositionDurationToTracks);
  const undoParam = useStudioStore(s => s.undoParam);
  const redoParam = useStudioStore(s => s.redoParam);

  const t = I18N[lang];
  const activeComp = useMemo(
    () => compositions.find(c => c.scopeKey === activeCompositionKey) ?? null,
    [compositions, activeCompositionKey]
  );

  const [pxPerSec, setPxPerSec] = useState(48);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [snapGuideSec, setSnapGuideSec] = useState<number | null>(null);
  const [dropTrackId, setDropTrackId] = useState<string | null>(null);
  const [editingTrackId, setEditingTrackId] = useState<string | null>(null);

  const lanesScrollRef = useRef<HTMLDivElement | null>(null);
  const headersScrollRef = useRef<HTMLDivElement | null>(null);
  const playheadLineRef = useRef<HTMLDivElement | null>(null);
  const playheadHeadRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragInteraction | null>(null);
  const laneRectMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const pxPerSecRef = useRef(pxPerSec);
  pxPerSecRef.current = pxPerSec;

  const duration = activeComp?.duration ?? 15;
  const visualTracksReversed = useMemo(() => {
    if (!activeComp) return [];
    // Visual index 0 is bottommost background; display top-to-bottom (frontmost at top!)
    return activeComp.tracks.filter(tr => tr.kind === 'visual').slice().reverse();
  }, [activeComp]);

  const audioTracks = useMemo(() => {
    if (!activeComp) return [];
    return activeComp.tracks.filter(tr => tr.kind === 'audio');
  }, [activeComp]);

  const orderedDisplayTracks = useMemo(
    () => [...visualTracksReversed, ...audioTracks],
    [visualTracksReversed, audioTracks]
  );

  // Sync 60fps transient playhead line with ZERO React re-renders during playback
  useEffect(() => {
    const applyPos = (sec: number) => {
      const x = Math.max(0, sec * pxPerSecRef.current);
      if (playheadLineRef.current) {
        playheadLineRef.current.style.transform = `translate3d(${x}px, 0, 0)`;
      }
      if (playheadHeadRef.current) {
        playheadHeadRef.current.style.transform = `translate3d(${x}px, 0, 0)`;
      }
    };
    applyPos(studioEngine.getCurrentTime());
    return studioEngine.subscribeTimeline(({ currentTime }) => applyPos(currentTime));
  }, [pxPerSec, activeCompositionKey]);

  // Fit timeline zoom nicely when switching composition
  const fitZoomToWidth = () => {
    const el = lanesScrollRef.current;
    if (!el || !activeComp) return;
    const avail = Math.max(240, el.clientWidth - 48);
    const next = Math.max(8, Math.min(180, avail / Math.max(2, activeComp.duration)));
    setPxPerSec(Math.round(next * 10) / 10);
  };

  useEffect(() => {
    const timer = setTimeout(() => fitZoomToWidth(), 40);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCompositionKey]);

  // Collect snap candidate edges (0s, playhead, and all other item start/end points)
  const computeSnappedTime = (rawSec: number, excludeItemId: string): { sec: number; snappedTo: number | null } => {
    const clamped = Math.max(0, rawSec);
    if (!snapEnabled || !activeComp) {
      return { sec: Math.round(clamped * 100) / 100, snappedTo: null };
    }
    const thresholdSec = 9 / Math.max(8, pxPerSecRef.current);
    const candidates: number[] = [0, activeComp.duration, studioEngine.getCurrentTime()];
    for (const tr of activeComp.tracks) {
      for (const it of tr.items) {
        if (it.id === excludeItemId) continue;
        candidates.push(it.start, it.start + it.duration);
      }
    }
    let bestSec = clamped;
    let bestDist = thresholdSec;
    let snapped: number | null = null;
    for (const c of candidates) {
      const dist = Math.abs(c - clamped);
      if (dist <= bestDist) {
        bestDist = dist;
        bestSec = c;
        snapped = c;
      }
    }
    return { sec: Math.round(bestSec * 1000) / 1000, snappedTo: snapped };
  };

  // Global mouse drag handler for smooth item move & trim
  useEffect(() => {
    const onMouseMove = (ev: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dxSec = (ev.clientX - d.startX) / Math.max(8, pxPerSecRef.current);

      if (d.mode === 'move') {
        const rawStart = Math.max(0, d.origStart + dxSec);
        const startSnap = computeSnappedTime(rawStart, d.itemId);
        const endSnap = computeSnappedTime(rawStart + d.origDuration, d.itemId);

        let finalStart = startSnap.sec;
        let guide = startSnap.snappedTo;
        if (startSnap.snappedTo === null && endSnap.snappedTo !== null) {
          finalStart = Math.max(0, Math.round((endSnap.sec - d.origDuration) * 1000) / 1000);
          guide = endSnap.snappedTo;
        }
        setSnapGuideSec(guide);

        // Check vertical track switch across lanes of same kind
        let hoveredTrackId = d.trackId;
        for (const [tid, el] of laneRectMapRef.current.entries()) {
          const rect = el.getBoundingClientRect();
          if (ev.clientY >= rect.top && ev.clientY <= rect.bottom) {
            hoveredTrackId = tid;
            break;
          }
        }
        if (hoveredTrackId !== d.trackId) {
          moveCompositionItemToTrack(d.itemId, hoveredTrackId, finalStart);
          d.trackId = hoveredTrackId;
        } else {
          updateCompositionItem(d.itemId, { start: finalStart }, { undoKey: `drag:${d.itemId}` });
        }
        return;
      }

      if (d.mode === 'trim-right') {
        const rawEnd = Math.max(d.origStart + 0.1, d.origStart + d.origDuration + dxSec);
        const snapped = computeSnappedTime(rawEnd, d.itemId);
        setSnapGuideSec(snapped.snappedTo);
        const nextDur = Math.max(0.1, Math.round((snapped.sec - d.origStart) * 1000) / 1000);
        updateCompositionItem(d.itemId, { duration: nextDur }, { undoKey: `trimR:${d.itemId}` });
        return;
      }

      if (d.mode === 'trim-left') {
        const origEnd = d.origStart + d.origDuration;
        const rawStart = Math.max(0, Math.min(origEnd - 0.1, d.origStart + dxSec));
        const snapped = computeSnappedTime(rawStart, d.itemId);
        const clampedStart = Math.max(0, Math.min(origEnd - 0.1, snapped.sec));
        setSnapGuideSec(snapped.snappedTo);
        const delta = clampedStart - d.origStart;
        const nextDur = Math.max(0.1, Math.round((origEnd - clampedStart) * 1000) / 1000);
        const patch: Partial<CompositionItem> = { start: clampedStart, duration: nextDur };
        if (d.itemKind === 'video' || d.itemKind === 'audio') {
          patch.mediaOffset = Math.max(0, Math.round((d.origMediaOffset + delta) * 1000) / 1000);
        }
        updateCompositionItem(d.itemId, patch, { undoKey: `trimL:${d.itemId}` });
      }
    };

    const onMouseUp = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      setSnapGuideSec(null);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  });

  if (!activeComp) return null;

  const totalContentSec = Math.max(duration + 4, 15);
  const timelineWidthPx = Math.max(640, Math.ceil(totalContentSec * pxPerSec));
  const rulerStep = chooseRulerStep(pxPerSec);
  const ticks: number[] = [];
  for (let s = 0; s <= totalContentSec + 0.001; s += rulerStep) {
    ticks.push(Math.round(s * 100) / 100);
  }

  const seekFromClientX = (clientX: number) => {
    const el = lanesScrollRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left + el.scrollLeft;
    const sec = Math.max(0, Math.min(duration, x / Math.max(8, pxPerSec)));
    studioEngine.pause();
    studioEngine.seekTo(sec);
  };

  const handleRulerPointerDown = (e: React.PointerEvent) => {
    if (isExporting) return;
    e.preventDefault();
    seekFromClientX(e.clientX);
    const onMove = (ev: PointerEvent) => seekFromClientX(ev.clientX);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleLaneDrop = (e: React.DragEvent, track: CompositionTrack) => {
    e.preventDefault();
    setDropTrackId(null);
    if (track.locked) return;

    const el = lanesScrollRef.current;
    const rect = el?.getBoundingClientRect();
    const dropX = rect ? e.clientX - rect.left + (el?.scrollLeft || 0) : 0;
    const rawSec = Math.max(0, dropX / Math.max(8, pxPerSec));
    const { sec: dropSec } = computeSnappedTime(rawSec, '');

    const rawClip = e.dataTransfer.getData(CLIP_DRAG_MIME);
    if (rawClip && track.kind === 'visual') {
      try {
        const parsed = JSON.parse(rawClip) as { scopeKey?: string };
        if (parsed.scopeKey) {
          addClipToComposition(parsed.scopeKey, { trackId: track.id, start: dropSec });
        }
      } catch {
        // ignore
      }
      return;
    }

    const rawRes = e.dataTransfer.getData(RESOURCE_DRAG_MIME);
    if (rawRes) {
      try {
        const parsed = JSON.parse(rawRes) as { ref?: string; kind?: string };
        const asset = assets.find(a => a.ref === parsed.ref);
        if (!asset) return;
        const okKind =
          (track.kind === 'audio' && asset.kind === 'audio') ||
          (track.kind === 'visual' && (asset.kind === 'video' || asset.kind === 'image'));
        if (okKind) {
          addAssetToComposition(asset, { trackId: track.id, start: dropSec });
        }
      } catch {
        // ignore
      }
    }
  };

  const getItemColorClass = (item: CompositionItem, isSelected: boolean): string => {
    const ring = isSelected ? 'ring-2 ring-white/85 shadow-lg z-20' : 'z-10 hover:brightness-115';
    if (item.kind === 'video') return `border-sky-400/65 bg-sky-600/35 text-sky-100 ${ring}`;
    if (item.kind === 'image') return `border-amber-400/65 bg-amber-600/35 text-amber-100 ${ring}`;
    if (item.kind === 'audio') return `border-emerald-400/65 bg-emerald-600/35 text-emerald-100 ${ring}`;
    return `border-[#818cf8]/70 bg-[#4f46e5]/40 text-[#eef2ff] ${ring}`;
  };

  const renderItemIcon = (kind: CompositionItem['kind']) => {
    if (kind === 'video') return <Video className="h-3 w-3 shrink-0 opacity-85" />;
    if (kind === 'image') return <ImageIcon className="h-3 w-3 shrink-0 opacity-85" />;
    if (kind === 'audio') return <Music className="h-3 w-3 shrink-0 opacity-85" />;
    return <Film className="h-3 w-3 shrink-0 opacity-85" />;
  };

  const handleLanesScroll = () => {
    if (lanesScrollRef.current && headersScrollRef.current) {
      headersScrollRef.current.scrollTop = lanesScrollRef.current.scrollTop;
    }
  };

  return (
    <section
      data-obs-hide="true"
      style={{ height: `${height}px` }}
      className="flex shrink-0 flex-col border-t border-[#252832] bg-[#0e1015] select-none"
    >
      {/* Timeline Toolbar */}
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-[#252832] bg-[#12141b] px-3">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => addCompositionTrack('visual')}
            className="inline-flex h-6 items-center gap-1 rounded border border-[#6366f1]/40 bg-[#6366f1]/15 px-2 text-xs text-[#c7d2fe] transition hover:bg-[#6366f1]/28 hover:text-white"
          >
            <Plus className="h-3 w-3" />
            <span>{t.composeAddTrackVisual.replace(/^\+\s*/, '')}</span>
          </button>
          <button
            type="button"
            onClick={() => addCompositionTrack('audio')}
            className="inline-flex h-6 items-center gap-1 rounded border border-emerald-500/35 bg-emerald-500/12 px-2 text-xs text-emerald-200 transition hover:bg-emerald-500/24 hover:text-white"
          >
            <Plus className="h-3 w-3" />
            <span>{t.composeAddTrackAudio.replace(/^\+\s*/, '')}</span>
          </button>

          <div className="mx-1 h-4 w-px bg-[#252832]" />

          <button
            type="button"
            onClick={() => setSnapEnabled(!snapEnabled)}
            className={`inline-flex h-6 items-center gap-1 rounded border px-2 text-xs transition ${
              snapEnabled
                ? 'border-cyan-400/50 bg-cyan-500/15 text-cyan-200'
                : 'border-[#252832] bg-[#17191f] text-[#8b90a0] hover:text-white'
            }`}
          >
            <Magnet className="h-3 w-3" />
            <span>{snapEnabled ? t.composeSnapOn : t.composeSnapOff}</span>
          </button>

          <button
            type="button"
            disabled={!selectedItemId || isExporting}
            onClick={() => selectedItemId && splitCompositionItemAtPlayhead(selectedItemId)}
            title={t.composeSplitBtn}
            className="inline-flex h-6 items-center gap-1 rounded border border-[#252832] bg-[#17191f] px-2 text-xs text-[#c7cbd8] transition hover:border-[#3c4152] hover:text-white disabled:opacity-35"
          >
            <Scissors className="h-3 w-3" />
            <span className="hidden md:inline">{t.composeSplitBtn}</span>
          </button>

          <button
            type="button"
            onClick={fitCompositionDurationToTracks}
            title={t.composeFitDuration}
            className="inline-flex h-6 items-center gap-1 rounded border border-[#252832] bg-[#17191f] px-2 text-xs text-[#c7cbd8] transition hover:border-[#3c4152] hover:text-white"
          >
            <Maximize2 className="h-3 w-3" />
            <span className="hidden lg:inline">{t.composeFitDuration}</span>
          </button>

          <div className="mx-1 h-4 w-px bg-[#252832]" />

          <button
            type="button"
            disabled={composeUndoStack.length === 0}
            onClick={undoParam}
            title={t.undoTip}
            className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#252832] bg-[#17191f] text-[#9ea3b4] hover:text-white disabled:opacity-30"
          >
            <Undo2 className="h-3 w-3" />
          </button>
          <button
            type="button"
            disabled={composeRedoStack.length === 0}
            onClick={redoParam}
            title={t.redoTip}
            className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#252832] bg-[#17191f] text-[#9ea3b4] hover:text-white disabled:opacity-30"
          >
            <Redo2 className="h-3 w-3" />
          </button>
        </div>

        {/* Right: Zoom controls */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={fitZoomToWidth}
            className="h-6 rounded border border-[#252832] bg-[#17191f] px-2 text-[0.6875rem] text-[#9ea3b4] hover:text-white"
          >
            {t.composeZoomFit}
          </button>
          <button
            type="button"
            onClick={() => setPxPerSec(p => Math.max(8, Math.round(p * 0.78)))}
            className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#252832] bg-[#17191f] text-[#9ea3b4] hover:text-white"
          >
            <ZoomOut className="h-3 w-3" />
          </button>
          <input
            type="range"
            min={8}
            max={180}
            step={2}
            value={pxPerSec}
            onChange={e => setPxPerSec(Number(e.target.value))}
            className="studio-range w-24"
          />
          <button
            type="button"
            onClick={() => setPxPerSec(p => Math.min(180, Math.round(p * 1.28)))}
            className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#252832] bg-[#17191f] text-[#9ea3b4] hover:text-white"
          >
            <ZoomIn className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Main Split: Left Fixed Track Headers + Right Scrollable Multi-Track Lanes */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Track Headers Column */}
        <div className="flex w-56 shrink-0 flex-col border-r border-[#252832] bg-[#111319]">
          {/* Spacer aligned with sticky time ruler */}
          <div className="flex h-7 shrink-0 items-center justify-between border-b border-[#252832] px-2.5 text-[0.6875rem] font-mono text-[#6f7588]">
            <span>{t.composeTrackCount(visualTracksReversed.length, audioTracks.length)}</span>
            <span>{duration.toFixed(1)}s</span>
          </div>

          <div ref={headersScrollRef} className="min-h-0 flex-1 overflow-hidden">
            {orderedDisplayTracks.map((track, dispIdx) => {
              const isAudio = track.kind === 'audio';
              const showAudioDivider = isAudio && dispIdx === visualTracksReversed.length && visualTracksReversed.length > 0;
              const isSelectedTrack = selectedTrackId === track.id;
              return (
                <React.Fragment key={track.id}>
                  {showAudioDivider && <div className="h-1 bg-[#1e212c] border-y border-[#2a2e3d]" />}
                  <div
                    onClick={() => selectCompositionItem(track.id, null)}
                    className={`flex h-11 items-center justify-between gap-1 border-b border-[#1e212a] px-2 transition ${
                      isSelectedTrack ? 'bg-[#1a1d28]' : 'hover:bg-[#161820]'
                    } ${!track.enabled ? 'opacity-50' : ''}`}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-1.5">
                      <span
                        className={`h-5 w-1 shrink-0 rounded-full ${
                          isAudio ? 'bg-emerald-400/80' : 'bg-[#818cf8]/85'
                        }`}
                      />
                      {editingTrackId === track.id ? (
                        <input
                          type="text"
                          autoFocus
                          defaultValue={track.name}
                          onBlur={e => {
                            const val = e.target.value.trim();
                            if (val && val !== track.name) updateCompositionTrack(track.id, { name: val });
                            setEditingTrackId(null);
                          }}
                          onKeyDown={e => {
                            if (e.key === 'Enter' || e.key === 'Escape') {
                              (e.target as HTMLInputElement).blur();
                            }
                          }}
                          className="h-6 min-w-0 flex-1 rounded border border-[#6366f1] bg-[#0c0d10] px-1 text-xs text-white outline-none"
                        />
                      ) : (
                        <span
                          onDoubleClick={() => setEditingTrackId(track.id)}
                          title={track.name}
                          className="truncate text-xs font-medium text-[#d6d9e4]"
                        >
                          {track.name}
                        </span>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          updateCompositionTrack(track.id, { enabled: !track.enabled });
                        }}
                        title={track.enabled ? t.composeTrackHide : t.composeTrackShow}
                        className={`inline-flex h-5 w-5 items-center justify-center rounded transition ${
                          track.enabled
                            ? 'text-[#9ea3b4] hover:bg-[#252832] hover:text-white'
                            : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {track.enabled ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                      </button>

                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          updateCompositionTrack(track.id, { muted: !track.muted });
                        }}
                        title={track.muted ? t.composeTrackUnmute : t.composeTrackMute}
                        className={`inline-flex h-5 w-5 items-center justify-center rounded transition ${
                          track.muted
                            ? 'bg-red-500/20 text-red-300'
                            : 'text-[#8b90a0] hover:bg-[#252832] hover:text-white'
                        }`}
                      >
                        {track.muted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                      </button>

                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          updateCompositionTrack(track.id, { solo: !track.solo });
                        }}
                        title={t.composeTrackSolo}
                        className={`inline-flex h-5 w-5 items-center justify-center rounded font-mono text-[0.625rem] font-bold transition ${
                          track.solo
                            ? 'bg-amber-400/25 text-amber-200'
                            : 'text-[#72788c] hover:bg-[#252832] hover:text-white'
                        }`}
                      >
                        S
                      </button>

                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          updateCompositionTrack(track.id, { locked: !track.locked });
                        }}
                        title={track.locked ? t.composeTrackUnlock : t.composeTrackLock}
                        className={`inline-flex h-5 w-5 items-center justify-center rounded transition ${
                          track.locked
                            ? 'bg-[#6366f1]/25 text-[#a5b4fc]'
                            : 'text-[#72788c] hover:bg-[#252832] hover:text-white'
                        }`}
                      >
                        {track.locked ? <Lock className="h-2.5 w-2.5" /> : <Unlock className="h-2.5 w-2.5" />}
                      </button>

                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          moveCompositionTrack(track.id, 'up');
                        }}
                        title={t.composeTrackMoveUp}
                        className="inline-flex h-5 w-4 items-center justify-center rounded text-[#72788c] hover:bg-[#252832] hover:text-white"
                      >
                        <ArrowUp className="h-2.5 w-2.5" />
                      </button>
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          moveCompositionTrack(track.id, 'down');
                        }}
                        title={t.composeTrackMoveDown}
                        className="inline-flex h-5 w-4 items-center justify-center rounded text-[#72788c] hover:bg-[#252832] hover:text-white"
                      >
                        <ArrowDown className="h-2.5 w-2.5" />
                      </button>

                      <button
                        type="button"
                        disabled={activeComp.tracks.length <= 1}
                        onClick={e => {
                          e.stopPropagation();
                          deleteCompositionTrack(track.id);
                        }}
                        title={t.composeTrackDelete}
                        className="inline-flex h-5 w-4 items-center justify-center rounded text-[#72788c] hover:bg-red-500/20 hover:text-red-300 disabled:opacity-25"
                      >
                        <Trash2 className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  </div>
                </React.Fragment>
              );
            })}
          </div>
        </div>

        {/* Right Scrollable Multi-Track Canvas */}
        <div
          ref={lanesScrollRef}
          onScroll={handleLanesScroll}
          className="relative min-h-0 flex-1 overflow-auto bg-[#0b0c10]"
        >
          <div style={{ width: `${timelineWidthPx}px` }} className="relative min-h-full">
            {/* Sticky Time Ruler */}
            <div
              onPointerDown={handleRulerPointerDown}
              className="sticky top-0 z-30 h-7 cursor-ew-resize border-b border-[#252832] bg-[#13151d]"
            >
              {/* Composition active end boundary marker */}
              <div
                style={{ left: `${duration * pxPerSec}px` }}
                className="pointer-events-none absolute inset-y-0 w-px bg-[#6366f1]/70"
              />
              {ticks.map(sec => (
                <div
                  key={sec}
                  style={{ left: `${sec * pxPerSec}px` }}
                  className="pointer-events-none absolute bottom-0 flex flex-col items-start"
                >
                  <span className="pl-1 font-mono text-[0.625rem] text-[#7a8094]">{formatRulerTick(sec)}</span>
                  <div className="h-2 w-px bg-[#343846]" />
                </div>
              ))}

              {/* Playhead Diamond Handle */}
              <div
                ref={playheadHeadRef}
                className="pointer-events-none absolute bottom-0 left-0 z-40 -ml-1.5 h-3 w-3 rounded-t-sm bg-[#818cf8] shadow"
                style={{ clipPath: 'polygon(0 0, 100% 0, 100% 55%, 50% 100%, 0 55%)' }}
              />
            </div>

            {/* A-B Range Overlay */}
            {exportRangeEnabled && (
              <div
                style={{
                  left: `${exportRangeStart * pxPerSec}px`,
                  width: `${Math.max(4, (exportRangeEnd - exportRangeStart) * pxPerSec)}px`
                }}
                className="pointer-events-none absolute bottom-0 top-7 z-10 border-x border-[#818cf8]/60 bg-[#6366f1]/10"
              />
            )}

            {/* Shaded zone past Composition duration */}
            <div
              style={{ left: `${duration * pxPerSec}px`, right: 0 }}
              className="pointer-events-none absolute bottom-0 top-7 z-10 bg-black/35"
            />

            {/* 60fps Transient Playhead Line */}
            <div
              ref={playheadLineRef}
              className="pointer-events-none absolute bottom-0 top-7 left-0 z-30 w-[1.5px] bg-[#818cf8] shadow-[0_0_8px_rgba(129,140,248,0.65)]"
            />

            {/* Magnetic Snap Guide Line */}
            {snapGuideSec !== null && (
              <div
                style={{ left: `${snapGuideSec * pxPerSec}px` }}
                className="pointer-events-none absolute bottom-0 top-7 z-30 w-px bg-cyan-300 shadow-[0_0_6px_rgba(103,232,249,0.9)]"
              />
            )}

            {/* Track Lanes */}
            {orderedDisplayTracks.map((track, dispIdx) => {
              const isAudio = track.kind === 'audio';
              const showAudioDivider = isAudio && dispIdx === visualTracksReversed.length && visualTracksReversed.length > 0;
              const isDropHere = dropTrackId === track.id;

              return (
                <React.Fragment key={track.id}>
                  {showAudioDivider && <div className="h-1 bg-[#1e212c] border-y border-[#2a2e3d]" />}
                  <div
                    ref={el => {
                      if (el) laneRectMapRef.current.set(track.id, el);
                      else laneRectMapRef.current.delete(track.id);
                    }}
                    onDragOver={e => {
                      if (track.locked) return;
                      if (e.dataTransfer.types.includes(CLIP_DRAG_MIME) || e.dataTransfer.types.includes(RESOURCE_DRAG_MIME)) {
                        e.preventDefault();
                        if (dropTrackId !== track.id) setDropTrackId(track.id);
                      }
                    }}
                    onDragLeave={() => {
                      if (dropTrackId === track.id) setDropTrackId(null);
                    }}
                    onDrop={e => handleLaneDrop(e, track)}
                    onMouseDown={e => {
                      if (e.target === e.currentTarget) {
                        selectCompositionItem(track.id, null);
                      }
                    }}
                    className={`relative h-11 border-b border-[#1b1d26] transition-colors ${
                      isDropHere
                        ? 'bg-[#6366f1]/18'
                        : selectedTrackId === track.id
                          ? 'bg-[#12141c]'
                          : 'bg-[#0c0e13]'
                    } ${!track.enabled ? 'opacity-45' : ''}`}
                  >
                    {track.items.length === 0 && dispIdx === 0 && (
                      <div className="pointer-events-none flex h-full items-center pl-4 text-[0.6875rem] text-[#4c5166]">
                        {t.composeTrackEmptyHint}
                      </div>
                    )}

                    {track.items.map(item => {
                      const leftPx = Math.max(0, item.start * pxPerSec);
                      const widthPx = Math.max(18, item.duration * pxPerSec);
                      const isSelected = selectedItemId === item.id;
                      return (
                        <div
                          key={item.id}
                          style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                          onMouseDown={e => {
                            e.stopPropagation();
                            selectCompositionItem(track.id, item.id);
                            if (track.locked || isExporting) return;
                            dragRef.current = {
                              mode: 'move',
                              itemId: item.id,
                              trackId: track.id,
                              trackKind: track.kind,
                              itemKind: item.kind,
                              startX: e.clientX,
                              origStart: item.start,
                              origDuration: item.duration,
                              origMediaOffset: item.mediaOffset ?? 0
                            };
                          }}
                          onDoubleClick={e => {
                            e.stopPropagation();
                            studioEngine.pause();
                            studioEngine.seekTo(item.start);
                          }}
                          className={`group absolute bottom-1 top-1 flex items-center overflow-hidden rounded-md border px-2 transition-shadow ${
                            track.locked ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'
                          } ${getItemColorClass(item, isSelected)} ${item.enabled === false ? 'opacity-40' : ''}`}
                        >
                          {/* Left Trim Handle */}
                          {!track.locked && (
                            <div
                              onMouseDown={e => {
                                e.stopPropagation();
                                selectCompositionItem(track.id, item.id);
                                if (isExporting) return;
                                dragRef.current = {
                                  mode: 'trim-left',
                                  itemId: item.id,
                                  trackId: track.id,
                                  trackKind: track.kind,
                                  itemKind: item.kind,
                                  startX: e.clientX,
                                  origStart: item.start,
                                  origDuration: item.duration,
                                  origMediaOffset: item.mediaOffset ?? 0
                                };
                              }}
                              className="absolute inset-y-0 left-0 w-2 cursor-ew-resize bg-white/0 transition hover:bg-white/30"
                            />
                          )}

                          <div className="pointer-events-none flex min-w-0 flex-1 items-center gap-1.5">
                            {renderItemIcon(item.kind)}
                            <span className="truncate text-[0.6875rem] font-medium">{item.name}</span>
                            {item.timingMode === 'loop' && <Repeat className="h-2.5 w-2.5 shrink-0 opacity-75" />}
                            {item.muted && <VolumeX className="h-2.5 w-2.5 shrink-0 text-red-300" />}
                          </div>

                          {widthPx > 66 && (
                            <span className="pointer-events-none ml-1 shrink-0 font-mono text-[0.625rem] opacity-75">
                              {item.duration.toFixed(1)}s
                            </span>
                          )}

                          {/* Right Trim Handle */}
                          {!track.locked && (
                            <div
                              onMouseDown={e => {
                                e.stopPropagation();
                                selectCompositionItem(track.id, item.id);
                                if (isExporting) return;
                                dragRef.current = {
                                  mode: 'trim-right',
                                  itemId: item.id,
                                  trackId: track.id,
                                  trackKind: track.kind,
                                  itemKind: item.kind,
                                  startX: e.clientX,
                                  origStart: item.start,
                                  origDuration: item.duration,
                                  origMediaOffset: item.mediaOffset ?? 0
                                };
                              }}
                              className="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-white/0 transition hover:bg-white/30"
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </React.Fragment>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
};
