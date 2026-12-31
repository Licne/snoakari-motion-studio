# Scene & Sequence API Reference (SnoAkari Motion Studio v1.2+)

Import directly from `@snoakari/core` inside `<workspace>/scenes/<scene-id>/index.ts` (Vite resolves `@snoakari/core` automatically with full TypeScript types and in-place HMR).

---

## 1. `defineScene(spec)` — Single-Timeline Scenes

```ts
import { defineScene } from '@snoakari/core';

export default defineScene({
  meta: {
    id: 'my-scene',                                // Unique ID matching folder name
    name: { en: 'My Scene', zh: '我的场景' },       // String or { en, zh }
    category: { en: 'Title', zh: '标题' },
    description: { en: 'One-line summary', zh: '简短说明' },
    width: 1920,
    height: 1080,
    lockAspect: false,                             // Optional: lock resolution selector
    defaultDuration: 5.0,
    minDuration: 0.5,
    maxDuration: 3600,
    defaultLoop: false,
    audioAssets: [],                               // Optional pre-decoded audio refs
    videoAssets: [],                               // Optional offline-prepared video refs
    subtitleAssets: [],                            // Optional preloaded SRT/VTT refs
    audioAnalysisSources: []                       // Optional tracks analyzed into lib.audio
  },
  schema: [ /* SchemaField[] */ ],
  async init(env) {},                              // Optional: { width, height }
  async prepareFrame(t, duration, params, lib) {}, // Optional: async prep before render
  render(ctx, t, duration, params, lib) {},        // Required: pure deterministic draw
  scheduleAudio(audioCtx, dest, startTime, duration, params, sfx) {}, // Optional
  dispose() {}                                     // Optional: custom cleanup
});
```

---

## 2. `defineSequence(spec)` — Multi-Shot & Long-Form Videos (30s–60min)

`defineSequence` returns a standard `SceneSpec` with lazy shot mounting/disposal, per-shot isolated `WebGLResourceScope`, built-in transitions, timeline shot strip UI, and 30s chunked streaming audio export.

```ts
import { defineSequence } from '@snoakari/core';

export default defineSequence({
  meta: {
    id: 'my-film',
    name: { en: 'My Film', zh: '我的长片' },
    width: 1920,
    height: 1080
  },
  schema: [],
  audioTracks: [
    {
      id: 'bgm',
      source: 'asset://aud_xxx', // Or 'param:bgmKey'
      start: 0,
      offset: 0,
      duration: undefined,       // Defaults to remainder of sequence
      gain: 0.75,
      loop: true,
      fadeIn: 0.5,
      fadeOut: 2.0,
      analyze: true,             // Feeds deterministic lib.audio.sample(t, 'bgm')
      analysisKey: 'bgm'
    }
  ],
  subtitles: 'param:srt',        // asset://id, URL, inline SRT text, or param:<key>
  shots: [
    {
      id: 'shot-1',
      name: { en: 'Opening', zh: '开场' },
      duration: 8.0,             // Auto-chains unless explicit start/end given
      transitionIn: { type: 'fade-black', duration: 0.6 }, // 'cut' | 'crossfade' | 'fade-black'
      assets: {
        images: [],
        videos: ['param:clipA'], // Auto-prepared at shot localTime during offline export
        audio: [],
        subtitles: []
      },
      async init(env, lib) {},
      async prepareFrame(localTime, shotDuration, params, lib, shot) {},
      render(ctx, localTime, shotDuration, params, lib, shot) {},
      scheduleAudio(audioCtx, dest, shotStartInCtx, shotDuration, params, sfx, winStart, winEnd) {},
      dispose() {}
    }
  ],
  renderOverlay(ctx, t, duration, params, lib) {} // Drawn over every shot (subtitles/HUD)
});
```

### `ShotRenderContext` (`shot` argument & `lib.shot`)

`{ id, name, index, start, end, duration, localTime, progress, globalTime, totalDuration }`

---

## 3. Inspector `schema` Field Types

| `type` | Extra Properties | Value Type |
|---|---|---|
| `text` | `maxLength`, `placeholder`, `presets: string[]` | `string` |
| `textarea` | `rows` | `string` |
| `number` | `min`, `max`, `step` | `number` |
| `range` | `min`, `max`, `step`, `unit` | `number` |
| `select` | `options: Array<string \| { value, label }>` | `string` |
| `color` | — | `#rrggbb` |
| `checkbox` | — | `boolean` |
| `image` | — | `asset://<id>` or URL |
| `audio` | — | `asset://<id>` or URL |
| `video` | — | `asset://<id>` or URL |
| `subtitle` | — | `asset://<id>` (`.srt`/`.vtt`) |
| `font` | `options?` (falls back to built-in CJK/Latin fonts) | CSS `font-family` string |

---

## 4. `StudioLib` (`lib`) Complete Surface

- **Canvas Metrics**: `width`, `height`, `aspect`, `isPortrait`, `scaleRef` (`Math.min(width, height) / 1080`)
- **Math & Determinism**:
  - `clamp(v, min, max)`, `lerp(a, b, t)`, `invLerp(a, b, v)`, `remap(v, inMin, inMax, outMin, outMax)`
  - `prng(seed)` → deterministic `() => number` in `[0, 1)`
  - `hexToRgb01(hex)` → `[r, g, b]` in `[0, 1]`
  - `ease` (**strictly these 8 functions only**): `linear`, `outCubic`, `inCubic`, `inOutCubic`, `outQuart`, `outExpo`, `outBack`, `inOutSine`
- **Typography**:
  - `fitFontSize(ctx, text, maxWidth, maxSize, minSize, sz => fontSpec)` (cached)
  - `wrapText(ctx, text, maxWidth)` → `string[]` (CJK & Latin safe, cached)
- **Images**:
  - `getImage(ref)` → `HTMLImageElement | null`
  - `ensureImage(ref)` → `Promise<HTMLImageElement | null>`
- **Videos (V2.1 — Preview `<video>` + Offline WebCodecs `CanvasSink`)**:
  - `getVideoFrame(ref, t?, opts?)` → `CanvasImageSource | null` (`opts`: `{ loop?, playbackRate?, offsetSec?, clampToEnd? }`)
  - `prepareVideoFrame(ref, t, opts?)` → `Promise<CanvasImageSource | null>` (call in `prepareFrame` whenever your video timestamp differs from global `t`, e.g., speed ramps, trims, or shot-local offsets)
  - `ensureVideo(ref)` → `Promise<VideoAssetMeta | null>`
  - `getVideoMeta(ref)` → `{ width, height, duration, hasAudio, ready } | null`
- **Deterministic Offline Audio Analysis (V2.2)**:
  - `lib.audio.sample(t, sourceKey?)` → `{ rms, peak, bass, mid, treble, flux, bands }` (`bands` = 32 log-spaced floats in `[0, 1]`, 60Hz linearly interpolated)
  - `lib.audio.getEnvelope(t, sourceKey?)` → `number` (`rms` shortcut)
  - `lib.audio.getBand(t, bandIndex, sourceKey?)` → `number` (`0..31`)
  - `lib.audio.ensureAnalyzed(ref, aliasKey?)` → `Promise<boolean>`
  - `lib.audio.hasData(sourceKey?)` → `boolean`
- **Subtitles / SRT Anchors (V2.2)**:
  - `lib.subtitles.parseSrt(raw)` → `SubtitleCue[]`
  - `lib.subtitles.getCues(refOrRaw)` → `SubtitleCue[]`
  - `lib.subtitles.ensureSubtitles(refOrRaw)` → `Promise<SubtitleCue[]>`
  - `lib.subtitles.getActiveCue(refOrCues, t)` → `{ cue, localTime, progress } | null`
  - Standalone helper exported from `@snoakari/core`: `findSubtitleAnchor(cues, indexOrQueryOrRegex)`
- **WebGL2**:
  - `createWebGLLayer(opts?)` → `{ canvas, gl, isWebGL2, ok, resize, drawTo, dispose }`
  - `createShaderLayer(fragmentSrc, opts?)` → `{ canvas, gl, ok, renderTo, resize, drawTo, dispose }`

---

## 5. `SfxLib` (`sfx`) Inside `scheduleAudio` / `scheduleAudioWindow`

Always schedule relative to `startTime` (or `shotStartInCtx`) and connect to `dest`:
- `sfx.tone(ctx, dest, { freq, endFreq, start, dur, type, gain, attack, lpFreq })`
- `sfx.whoosh(ctx, dest, { start, dur, fromFreq, toFreq, gain, q, color })`
- `sfx.tick(ctx, dest, { start, freq, gain, dur })`
- `sfx.chord(ctx, dest, freqs, start, dur, { gain, stagger, type, lpFreq })`
- `sfx.createNoise(ctx, dur, 'white' | 'pink')`
- `sfx.playAudioData(ctx, dest, ref, { start, offset, dur, gain })`
