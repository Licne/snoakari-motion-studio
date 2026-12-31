# Long-Form Production Guide (Pure `defineScene`, Audio Tracks, Beats & SRT)

SnoAkari Motion Studio never forces a rigid storyboard or transition framework onto long films. Use the exact same pure **`defineScene`** engine for 30-second PVs, 3-minute music videos, or 30-minute explainers—and organize your scenes, camera moves, morphs, and transitions freely in plain TypeScript modules.

---

## 1. Free Modular Code Organization (Zero Framework Lock-In)

Split complex films into ordinary `.ts` / `.glsl` modules however best fits the piece:

```text
workspace/projects/<project-id>/clips/<clip-id>/
├── index.ts              # defineScene({ meta, schema, audioTracks, prepareFrame, render })
├── shaders/
│   ├── opening.glsl      # Imported via '?raw'
│   └── finale.glsl
├── chapters/             # Plain TS functions you call however you like—shared cameras,
│   ├── act1.ts           # continuous morphs, custom GLSL/Canvas transitions, or hard cuts!
│   └── act2.ts
└── shared/
    ├── camera.ts         # Shared 2D/3D camera, palette, typography, or particle system
    └── timing.ts         # Beat/onset timestamps from `studio-cli audio analyze`
```

Editing any sub-file triggers **in-place Vite HMR**—your playhead `t` and Inspector parameters stay right where you left them.

---

## 2. Unlimited Shaders on One Shared WebGL2 Context

Browsers cap simultaneous active WebGL contexts (~16), not shader programs:
- `lib.createShaderLayer(fragSrc, { key })` automatically **pools all fragment shaders onto a single shared WebGL2 context** (per attribute profile) and resets GL state between passes.
- Writing 10, 30, or 60 shaders in a long film still consumes only **1 WebGL2 context**—zero context-loss black screens and zero boilerplate disposal logic.
- Need a custom two-scene transition (e.g. spatial tear, radial zoom blur, fluid dissolve)? Render pass A to an offscreen 2D canvas (or `shaderA.renderTo(null, ...)`) and pass B to another, then pass both canvases directly as `sampler2D` uniforms into your transition shader or composite them on Canvas 2D!
- For custom multi-pass HDR FBOs, instanced geometry/particles, or 3D depth rendering, use `lib.createWebGLLayer()` directly for a dedicated raw WebGL2 context (see [webgl-video-shaders.md](./webgl-video-shaders.md); reuse one dedicated context per pipeline rather than creating dozens of separate contexts).

---

## 3. Long Audio, 30s Chunked Export & Exact Beat Choreography

1. Import real BGM / voiceover via `studio-cli.mjs upload "<file>" --project <proj-id>`.
2. **Get exact ±16ms timing before writing choreography** (if your model can listen to audio directly, listen for emotion/lyrics/mood and pair it with `audio analyze` as your frame-accurate ruler):
   ```bash
   node "<skill-dir>/scripts/studio-cli.mjs" audio analyze asset://project/<proj-id>/<aud-id>
   ```
   Use the returned `bpm`, `beats`, `onsets` (`kick`/`accent`), `sections`, and `speechSegments`/`silences` to anchor camera hits, morphs, and chapter shifts to the exact frame.
3. Declare `audioTracks` directly on `defineScene(...)`:
   ```ts
   audioTracks: [
     { id: 'bgm', source: 'param:bgm', gain: 0.85, fadeIn: 1.0, fadeOut: 2.5, analyze: true, analysisKey: 'bgm' },
     { id: 'vo', source: 'asset://project/demo/aud_vo', start: 1.2, gain: 1.0 }
   ]
   ```
   - **Live preview (>120s)** automatically uses windowed scheduling so seeking to minute 27:30 plays immediately without allocating a huge full-length PCM buffer.
   - **Offline export (>60s)** renders audio in **30-second chunks** (~11 MB peak RAM) streamed directly to disk.
   - **Deterministic audio reactivity (`lib.audio`)**: call `lib.audio.sample(t, 'bgm')` inside `render()` for 60Hz offline-interpolated `rms`, `peak`, `bass`, `mid`, `treble`, `flux`, and 32-band `bands`—bit-identical across scrubbing and offline export. Never use live `AnalyserNode`.

---

## 4. SRT Subtitles & Optional Timeline Markers

- **SRT / VTT Subtitles**: Load in `prepareFrame` (`await lib.subtitles.ensureSubtitles(ref)`) and query in `render()` via `lib.subtitles.getActiveCue(ref, t)` (`{ cue, localTime, progress }`), or derive section anchors via `parseSrt(raw)` + `findSubtitleAnchor(cues, 'Chapter 2')`.
- **Optional Timeline Jump Markers**: Add `meta.markers` purely for human review convenience on the Studio scrubber (zero impact on rendering):
  ```ts
  meta: {
    id: 'my-film',
    name: { en: 'My Film', zh: '我的长片' },
    defaultDuration: 60,
    markers: [
      { time: 0, label: { en: 'Intro', zh: '开场' } },
      { time: 16.5, label: { en: 'Build', zh: '推进' } },
      { time: 38.0, label: { en: 'Climax', zh: '高潮' } }
    ]
  }
  ```

---

## 5. Stage Reference Backdrop vs. `type: 'video'` Parameter

- **Stage Reference Backdrop** (toolbar `参考底片` / `Backdrop`): Use for transparent overlays/lower-thirds/HUDs aligned over footage—excluded from export by default so WebM Alpha / ProRes 4444 stays transparent; check「合并导出 / Composite into Export」when baking a single file.
- **`type: 'video'` Schema Field**: Use when the clip itself transforms, masks, grades, splits, or shades video footage via Canvas 2D or WebGL2 shaders (call `await lib.prepareVideoFrame(ref, videoTime, opts)` inside `prepareFrame` whenever video time differs from global `t`).
