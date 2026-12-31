# `defineScene` Engine & Parameter API Reference (SnoAkari Motion Studio)

Import `defineScene` directly from `@snoakari/core` inside your clip's `index.ts` (Vite resolves `@snoakari/core` with full TypeScript types and in-place HMR).

Only **`meta` + `schema`** (the parameter layer) is structured by Studio. Inside `render()` and `scheduleAudio()`, you work directly with the native browser **Canvas 2D**, **WebGL2 / GLSL**, and **Web Audio** engines—organize your timeline, camera, transitions, and helper modules however best serves the work.

---

## 1. `defineScene(spec)` — Universal Entry (5s Overlays to 60min Films)

```ts
import { defineScene } from '@snoakari/core';

export default defineScene({
  meta: {
    id: 'my-clip',                                 // Unique ID matching folder name
    name: { en: 'My Clip', zh: '我的片段' },        // String or { en, zh }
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
    audioAnalysisSources: [],                      // Optional tracks analyzed into lib.audio
    markers: [                                     // Optional display-only timeline jump markers
      { time: 0, label: { en: 'Intro', zh: '开场' } },
      { time: 12.5, label: { en: 'Drop', zh: '高潮' } }
    ]
  },

  // Parameter layer for Studio Inspector (use [] for non-template films/PVs)
  schema: [ /* SchemaField[] */ ],

  // Optional declarative audio tracks (BGM / voiceover / stems):
  // Automatically enables 30s chunked streaming offline export, arbitrary-offset seek & lib.audio analysis
  // without imposing any visual structure on render().
  audioTracks: [
    {
      id: 'bgm',
      source: 'asset://project/my-proj/aud_xxx',   // Or 'param:bgmKey'
      start: 0,
      offset: 0,
      duration: undefined,                         // Defaults to remainder of clip
      gain: 0.85,
      loop: false,
      fadeIn: 0.5,
      fadeOut: 2.0,
      analyze: true,                               // Feeds deterministic lib.audio.sample(t, 'bgm')
      analysisKey: 'bgm'
    }
  ],

  async init(env) {},                              // Optional: { width, height }
  async prepareFrame(t, duration, params, lib) {}, // Optional: async prep before render (e.g. remapped video frames)
  render(ctx, t, duration, params, lib) {},        // Required: pure deterministic draw on native Canvas 2D / WebGL2
  scheduleAudio(audioCtx, dest, startTime, duration, params, sfx) {}, // Optional native Web Audio
  scheduleAudioWindow(audioCtx, dest, winStart, winEnd, totalDur, params, sfx, ctxOffset) {}, // Optional chunked native Web Audio
  collectMediaRefs(params) { return {}; },         // Optional dynamic { audio, videos, subtitles } refs for export warmup
  dispose() {}                                     // Optional: custom cleanup
});
```

---

## 2. Inspector `schema` Field Types

| `type` | Extra Properties | Value Type |
|---|---|---|
| `text` | `maxLength`, `placeholder`, `presets: string[]` | `string` |
| `textarea` | `rows` | `string` |
| `number` | `min`, `max`, `step` | `number` |
| `range` | `min`, `max`, `step`, `unit` | `number` |
| `select` | `options: Array<string \| { value, label }>` | `string` |
| `color` | — | `#rrggbb` |
| `checkbox` | — | `boolean` |
| `image` | — | `asset://...` or URL |
| `audio` | — | `asset://...` or URL |
| `video` | — | `asset://...` or URL |
| `subtitle` | — | `asset://...` (`.srt`/`.vtt`) |
| `font` | `options?` (falls back to built-in CJK/Latin fonts) | CSS `font-family` string |

Optional layout metadata on any field: `group?: string | { en, zh }`, `description?: string | { en, zh }`.

---

## 3. `StudioLib` (`lib`) Export-Parity Bridges & Optional Helpers

- **Canvas Metrics**: `width`, `height`, `aspect`, `isPortrait`, `scaleRef` (`Math.min(width, height) / 1080`)
- **Images**:
  - `getImage(ref)` → `HTMLImageElement | null`
  - `ensureImage(ref)` → `Promise<HTMLImageElement | null>`
- **Videos (Preview `<video>` + Offline WebCodecs `CanvasSink`)**:
  - `getVideoFrame(ref, t?, opts?)` → `CanvasImageSource | null` (`opts`: `{ loop?, playbackRate?, offsetSec?, clampToEnd? }`)
  - `prepareVideoFrame(ref, t, opts?)` → `Promise<CanvasImageSource | null>` (call in `prepareFrame` when video time differs from global `t`)
  - `ensureVideo(ref)` → `Promise<VideoAssetMeta | null>`
  - `getVideoMeta(ref)` → `{ width, height, duration, hasAudio, ready } | null`
- **Deterministic Offline Audio Analysis (`lib.audio`)**:
  - `lib.audio.sample(t, sourceKey?)` → `{ rms, peak, bass, mid, treble, flux, bands }` (32 log-spaced bands in `[0, 1]`, 60Hz interpolated)
  - `lib.audio.getEnvelope(t, sourceKey?)` → `number`
  - `lib.audio.getBand(t, bandIndex, sourceKey?)` → `number` (`0..31`)
  - `lib.audio.ensureAnalyzed(ref, aliasKey?)` → `Promise<boolean>`
  - `lib.audio.hasData(sourceKey?)` → `boolean`
- **Subtitles / SRT Anchors (`lib.subtitles`)**:
  - `lib.subtitles.parseSrt(raw)` → `SubtitleCue[]`
  - `lib.subtitles.getCues(refOrRaw)` → `SubtitleCue[]`
  - `lib.subtitles.ensureSubtitles(refOrRaw)` → `Promise<SubtitleCue[]>`
  - `lib.subtitles.getActiveCue(refOrCues, t)` → `{ cue, localTime, progress } | null`
  - Standalone helper exported from `@snoakari/core`: `findSubtitleAnchor(cues, indexOrQueryOrRegex)`
- **WebGL2 (Native & Shared-Context Shader Pool)**:
  - `createShaderLayer(fragmentSrc, opts?)` → `{ canvas, gl, ok, renderTo, resize, drawTo, dispose }`
    - All `createShaderLayer` calls automatically share a **single pooled WebGL2 context** (per attribute profile), so even 50+ shaders across a long film use only 1 GPU context. Calling `renderTo(null, frame)` snapshots cleanly to an isolated 2D canvas for multi-pass / custom transition texture piping.
  - `createWebGLLayer(opts?)` → `{ canvas, gl, isWebGL2, ok, resize, drawTo, dispose }` (dedicated raw WebGL2 context for custom 3D meshes / depth pipelines).
- **Optional Math & Typography Helpers** (all optional—write your own freely):
  - `clamp(v, min, max)`, `lerp(a, b, t)`, `invLerp(a, b, v)`, `remap(v, inMin, inMax, outMin, outMax)`, `prng(seed)`, `hexToRgb01(hex)`
  - `ease` (strictly these 8 built-in keys): `linear`, `outCubic`, `inCubic`, `inOutCubic`, `outQuart`, `outExpo`, `outBack`, `inOutSine`
  - `fitFontSize(ctx, text, maxWidth, maxSize, minSize, sz => fontSpec)`, `wrapText(ctx, text, maxWidth)`

---

## 4. `SfxLib` (`sfx`) Inside `scheduleAudio` / `scheduleAudioWindow`

Always schedule relative to `startTime` (or `audioCtxTimeOffset`) and connect to `dest`:
- `sfx.playAudioData(ctx, dest, ref, { start, offset, dur, gain })` (plays any decoded `asset://...` audio file)
- Optional synth primitives: `sfx.tone`, `sfx.whoosh`, `sfx.tick`, `sfx.chord`, `sfx.createNoise`
- Full native Web Audio API (`audioCtx.createOscillator`, `createBiquadFilter`, `createGain`, `createConvolver`, etc.) is always available directly on `audioCtx`.
