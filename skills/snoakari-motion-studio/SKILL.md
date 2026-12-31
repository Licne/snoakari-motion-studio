---
name: snoakari-motion-studio
description: >-
  Create, iterate, inspect, and export HTML5 Canvas 2D, WebGL2/GLSL, Web Audio,
  and WebCodecs motion graphics or long-form multi-shot videos inside the local
  SnoAkari Motion Studio (v1.2+). Supports Scene Contract v2 (`defineScene`),
  10~60 min Sequence/Shot orchestration (`defineSequence`), local video/subtitle/audio
  Asset Vault uploads (`asset://<id>`), stage reference backdrops, deterministic
  offline FFT audio reactivity (`lib.audio`), in-place Vite HMR, and static linting.
license: AGPL-3.0
metadata:
  author: Licne
  repository: https://github.com/Licne/snoakari-motion-studio
  version: "1.2.0"
---

# SnoAkari Motion Studio Skill

> **Core Rule**: Never rebuild players, timelines, parameter forms, or video exporters—the local Studio host handles all of them with in-place Vite HMR and WebCodecs streaming export. Focus 100% on creative scenes and choreography with zero aesthetic bias.
> **Optional Craft Pairing**: 100% standalone. If `canvas-motion-director` is also installed, you may borrow its high-ceiling visual craft references (SDF/NPR shaders, cinema camera math, kinetic typography, physics) on demand while strictly using this skill's v1.2+ host APIs and workflows.

---

## Step 1: Discovery Interview (Clarify Only What Is Missing)

Do **not** invent a visual style or pacing when key specs are missing. Ask 1 concise round (3–5 bullets) covering only unspecified items:

1. **Form & Editable Params**:
   - **Reusable Overlay / Template** (`defineScene`): which fields should appear in the Inspector (`schema`)?
   - **Short Film / Explainer / MV / Long-Form** (`defineSequence` or `defineScene`): default to **`schema: []`** (or 1–3 high-level toggles / media slots) so effort goes into visuals and timing.
2. **Aesthetic Direction & Exclusions**: Visual style, mood, references, and clichés to avoid.
3. **Framing & Transparency**: Aspect ratio (`16:9` default, `9:16`, `1:1`, `21:9`, custom) and transparent alpha vs. opaque background (or aligning over a Stage Reference Backdrop).
4. **Duration & Rhythm**: Total duration, loop behavior (`defaultLoop`), or shot structure.
5. **External Media**: Local images, videos, BGM/voiceover audio, custom fonts, or `.srt`/`.vtt` subtitles to ingest into the Asset Vault.

**Fast-Track Rule**: If the user already specified everything clearly or says "直接做 / 先出一版看看 / just build a draft", skip the interview, pick clean neutral defaults, and iterate live with HMR.

---

## Step 2: Connect to Local Studio & Inspect Workspace

Run the bundled zero-dependency CLI to discover the workspace path, active scenes, uploaded assets, and the user's current UI state:

```bash
node "<skill-dir>/scripts/studio-cli.mjs" health
node "<skill-dir>/scripts/studio-cli.mjs" scenes
node "<skill-dir>/scripts/studio-cli.mjs" assets
```

- If `health` returns `needs_studio_start: true`, ask the user to launch SnoAkari Motion Studio (`start.bat`, `./start.sh`, or `npm start`) or provide their local `snoakari-motion-studio` path.
- Before editing an existing scene, inspect the user's manually tweaked parameters, duration, and reference backdrop:
  ```bash
  node "<skill-dir>/scripts/studio-cli.mjs" state --scene <scene-id>
  ```
- **Host Boundary**: Write scenes exclusively inside `<workspace>/scenes/<scene-id>/`. Do **not** modify `packages/*` unless the user explicitly asks to develop the Studio itself.

---

## Step 3: Ingest Local Media Into the Asset Vault (`asset://<id>`)

**Never** embed huge Base64 data URLs in scene code, and **never** load relative file paths with `img.src = '...'` or `document.createElement('video')`.

Upload local files directly into the SHA-256 deduplicated disk vault:

```bash
node "<skill-dir>/scripts/studio-cli.mjs" upload "<local-file-path>" --kind video
```

Supported `--kind` values (auto-detected from extension if omitted): `image`, `audio`, `video`, `font`, `subtitle`.
Use the returned `ref` (`asset://<id>`) as a `schema` field default, in `meta.videoAssets` / `meta.audioAssets`, or in `defineSequence({ audioTracks, subtitles, shots[].assets })`.

---

## Step 4: Author the Scene or Sequence Module

Load reference docs **on demand** before coding:
- **Always check when writing scenes/sequences**: [scene-and-sequence-api.md](./references/scene-and-sequence-api.md)
- **Only when using GLSL / WebGL2 / video textures**: [webgl-video-shaders.md](./references/webgl-video-shaders.md)
- **Only for 30s–60min multi-shot films, SRT sync, or beat-reactive MVs**: [long-form-production.md](./references/long-form-production.md)

Choose the right entry pattern in `<workspace>/scenes/<scene-id>/index.ts`:

1. **`defineScene(...)`** — Atomic overlays, titles, lower-thirds, transitions, loops, data widgets, or single-act animations (`1–60s`). Split helpers into sibling `.ts` or `.glsl?raw` files whenever helpful; Vite updates the active scene **in place** while preserving `t` and user `params`.
2. **`defineSequence(...)`** — Multi-shot shorts, explainers, MVs, and 10–60 min long-form videos. Splits work into `ShotModule`s (each with an isolated `WebGLResourceScope` lazily mounted when `t` enters the shot and disposed when leaving), native `cut` / `crossfade` / `fade-black` transitions, global `audioTracks` (30s chunked streaming export), deterministic `lib.audio.sample(t)` FFT/envelope analysis, and `lib.subtitles` SRT anchors.

### Mandatory Engineering Invariants

- **Pure Time Determinism**: Derive every visual value from `t` (or shot `localTime`) and `lib.prng(seed)`. Never use `Math.random()`, `Date.now()`, or `performance.now()`. Always consume all `rng()` calls per particle/entity before any early `continue`.
- **Verified Host APIs Only**:
  - `lib.ease` has exactly 8 functions: `linear`, `outCubic`, `inCubic`, `inOutCubic`, `outQuart`, `outExpo`, `outBack`, `inOutSine`.
  - Video frames MUST come from `lib.getVideoFrame(ref, t, opts)` (plus `await lib.prepareVideoFrame(ref, customT, opts)` in `prepareFrame` when using custom time remapping). Never instantiate raw `<video>` elements or seek `.currentTime` manually.
  - Audio MUST use the `audioCtx` and `dest` passed to `scheduleAudio` / `scheduleAudioWindow` (never `new AudioContext()`). Do not synthesize realistic foley (glass, footsteps, voices) with raw oscillators; use real audio assets via `sfx.playAudioData` or `audioTracks`.
- **Zero Framework / Node Imports**: Scenes run in the browser—never import `react`, `vue`, or `node:*` modules.
- **Responsive Text & Clean Alpha**: Use `lib.scaleRef`, `lib.fitFontSize(...)`, and `lib.wrapText(...)`. Transparent scenes must leave empty background pixels genuinely transparent (`rgba(0,0,0,0)`).

---

## Step 5: Pre-Delivery Gate (Mandatory)

Before presenting the scene to the user, run the static linter on the scene folder:

```bash
node "<skill-dir>/scripts/lint-scene.mjs" "<workspace>/scenes/<scene-id>"
```

If working inside the Studio repository root, also run:

```bash
npm run scene:check
```

Confirm before replying:
- [ ] `lint-scene.mjs` reports **0 errors** (fix every reported warning unless intentionally justified).
- [ ] Transparent scenes exit cleanly (or loop seamlessly at `t = 0` and `t = duration`).
- [ ] All uploaded assets use `asset://<id>` and appear in the right `schema` / `assets` slots.
- [ ] Tell the user the exact scene ID / live URL (`http://127.0.0.1:5173/?scene=<scene-id>`) so they can review immediately via HMR.
