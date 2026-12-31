import { clamp, type SceneParams, type SceneSpec, type StageBackdropConfig } from '@snoakari/core';
import { RES_PRESETS } from '../i18n/index.js';
import type { LoadedSceneRecord } from '../engine/controller.js';

export function createDefaultBackdrop(): StageBackdropConfig {
  return {
    enabled: false,
    source: '',
    kind: 'video',
    opacity: 0.85,
    fit: 'contain',
    offsetSec: 0,
    loop: true,
    muted: true,
    volume: 0.8,
    includeInExport: false
  };
}

export function normalizeBackdrop(raw?: Partial<StageBackdropConfig> | null): StageBackdropConfig {
  const base = createDefaultBackdrop();
  if (!raw || typeof raw !== 'object') return base;
  return {
    enabled: Boolean(raw.enabled),
    source: typeof raw.source === 'string' ? raw.source : '',
    kind: raw.kind === 'image' ? 'image' : 'video',
    opacity: typeof raw.opacity === 'number' && Number.isFinite(raw.opacity) ? clamp(raw.opacity, 0, 1) : base.opacity,
    fit: raw.fit === 'cover' || raw.fit === 'fill' ? raw.fit : 'contain',
    offsetSec: typeof raw.offsetSec === 'number' && Number.isFinite(raw.offsetSec) ? raw.offsetSec : 0,
    loop: typeof raw.loop === 'boolean' ? raw.loop : true,
    muted: typeof raw.muted === 'boolean' ? raw.muted : true,
    volume: typeof raw.volume === 'number' && Number.isFinite(raw.volume) ? clamp(raw.volume, 0, 1) : base.volume,
    includeInExport: Boolean(raw.includeInExport)
  };
}

export function getDefaultsForScene(spec: SceneSpec): SceneParams {
  const defaults: SceneParams = {};
  for (const field of spec.schema || []) {
    defaults[field.key] = field.default;
  }
  return defaults;
}

export function computeResolution(
  spec: SceneSpec | null,
  resPresetId: string,
  customW: number,
  customH: number
): { logicalW: number; logicalH: number; effectivePresetId: string } {
  const defW = spec?.meta.width || 1920;
  const defH = spec?.meta.height || 1080;
  const locked = Boolean(spec?.meta.lockAspect);
  if (locked) {
    return { logicalW: defW, logicalH: defH, effectivePresetId: 'default' };
  }
  if (resPresetId === 'custom') {
    const w = clamp(Math.round((customW || defW) / 2) * 2, 240, 7680);
    const h = clamp(Math.round((customH || defH) / 2) * 2, 240, 7680);
    return { logicalW: w, logicalH: h, effectivePresetId: 'custom' };
  }
  if (resPresetId !== 'default') {
    const found = RES_PRESETS.find(p => p.id === resPresetId);
    if (found && found.w && found.h) {
      return { logicalW: found.w, logicalH: found.h, effectivePresetId: resPresetId };
    }
  }
  return { logicalW: defW, logicalH: defH, effectivePresetId: 'default' };
}

export function findLoadedClip(scenes: LoadedSceneRecord[], keyOrId: string | null | undefined): LoadedSceneRecord | null {
  if (!keyOrId) return null;
  return (
    scenes.find(s => s.info.scopeKey === keyOrId) ||
    scenes.find(s => s.spec.meta.id === keyOrId || s.info.id === keyOrId) ||
    null
  );
}
