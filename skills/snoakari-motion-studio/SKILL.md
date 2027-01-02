---
name: snoakari-motion-studio
description: >-
  Create, edit, inspect, and export HTML5 Canvas 2D, WebGL2/GLSL, Web Audio,
  and WebCodecs motion graphics clips or films inside the local SnoAkari Motion
  Studio. Studio handles preview, HMR, Inspector UI, and offline export; clips
  implement `defineScene` directly on native browser engines while `studio-cli`
  handles project/clip/resource management, audio analysis, snapshots, and export.
license: AGPL-3.0
metadata:
  author: Licne
  repository: https://github.com/Licne/snoakari-motion-studio
  version: "1.8.0"
---

# SnoAkari Motion Studio Skill

> **Division of Labor**: Studio already handles the stage player, timeline, Vite HMR, Inspector UI, project/resource storage, and deterministic offline export (MP4, WebM Alpha, ProRes 4444 `.mov`, GIF, PNG still/sequence, WAV). **Never build custom HTML players, MP4 muxers, headless render scripts, or export UI.** Focus purely on the clip itself via `defineScene`, using the full native browser engines—**Canvas 2D**, **raw multi-pass WebGL2 / GLSL** (`lib.createWebGLLayer`), **pooled single-pass fragment shaders** (`lib.createShaderLayer`), and **Web Audio**.

---

## 1. Workspace Structure & Conventions

- **Project（项目）**: `workspace/projects/<project-id>/` — groups related clips and project-local resources (`asset://project/<projectId>/<id>`).
- **Common Area（公共区）**: `workspace/common/` — default home for unassigned/reusable clips and shared resources (`asset://common/<id>`).
- **Clip（片段）**: Modular folder with `index.ts` (`export default defineScene(...)`) plus any `.ts` / `.glsl` helper files you want. Editing any file triggers in-place Vite HMR.
- **Resource（资源）**: Static media (`image`, `video`, `audio`, `subtitle`, `font`) referenced via `asset://...`.
- Always scaffold new clips via `studio-cli clip create` (returns `entryFile` and live preview `studioUrl`) and ingest local files via `studio-cli upload` (returns `asset://...`—never hardcode local disk paths or embed giant Base64 blobs).

---

## 2. Parameter Layer (`meta` + `schema`) & Reference Docs

Only **`meta` + `schema`** is structured by Studio (driving the Inspector panel, presets, and persistence). Expose whichever controls genuinely help the user adjust the piece, or pass `schema: []` when no UI controls are needed.

Load detailed API references on demand:
- **Core `defineScene` & `schema` API**: [scene-api.md](./references/scene-api.md)
- **WebGL2 (`createWebGLLayer` & `createShaderLayer`) & Video Shaders**: [webgl-video-shaders.md](./references/webgl-video-shaders.md)
- **Long-Form Films, Multi-Track Audio, Beats & SRT**: [long-form-production.md](./references/long-form-production.md)
- **Projects, Multi-Track Compose Station, Moving/Duplicating Clips, Resources & `.zip` Packs**: [project-ops.md](./references/project-ops.md)

---

## 3. Export-Parity Invariants (Hard Technical Contract)

Studio's offline renderer relies on four strict boundaries so preview and export stay bit-identical:
- **Pure Time Determinism**: Derive every frame strictly from `t` + `lib.prng(seed)`. Never use `Math.random()`, `Date.now()`, `performance.now()`, or frame-accumulated state.
- **Video Bridge**: Read video via `lib.getVideoFrame(ref, t, opts)` (+ `await lib.prepareVideoFrame(...)` in `prepareFrame` when remapping time). Never create raw `<video>` elements or seek `.currentTime`.
- **Audio Bridge**: Route audio via `audioTracks` or the `audioCtx` & `dest` passed to `scheduleAudio` / `scheduleAudioWindow`. Never call `new AudioContext()`.
- **Pure Browser Hygiene**: Never import UI or Node modules (`react`, `vue`, `node:*`, `fs`, etc.), and never allocate canvases, shaders, or WebGL contexts per frame inside `render()`. Clean up custom GPU/offscreen buffers in `dispose()`.

---

## 4. CLI Toolbox & Verification

Run commands via `node "<skill-dir>/scripts/studio-cli.mjs" <cmd>`:

```bash
# Connectivity & workspace inspection
health
resources [--project <proj-id>]
live                                                              # Active clip, playhead, params & runtime errors
state --clip <scopeKey>                                           # Saved state & diagnostics for a clip

# Clip creation & asset ingestion
clip create <clip-id> --name "<Title>" [--project <proj-id>] [--template basic|shader]
upload "<local-file>" [--project <proj-id>|common]                # Returns asset://... ref

# Visual inspection & audio structure analysis
snapshot <scopeKey> [--times 0.5,2.0,5.0] [--single playhead]     # Offscreen Contact Sheet / frame PNG + runtime diagnostics
audio analyze <asset://...|local-file> [--start 0] [--end 60]     # ±16ms onsets/kicks, BPM, beats, sections & speech/silences

# Optional direct export (when the user asks you to render a file)
render <scopeKey> --format mp4|webm|prores-mov|gif|png-still|png-sequence|wav
```

Static contract linter:
```bash
node "<skill-dir>/scripts/lint-scene.mjs" "<clip-dir-path>"
```

**Verification baseline**: After writing or modifying a clip, run `lint-scene.mjs` to ensure zero export-contract errors. Whenever a Studio browser tab is connected, use `studio-cli snapshot <scopeKey>` to inspect both runtime diagnostics and visual polish before sharing the live preview link (`http://127.0.0.1:5173/?scene=<scopeKey>`).
