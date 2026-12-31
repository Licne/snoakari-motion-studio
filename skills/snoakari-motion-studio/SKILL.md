---
name: snoakari-motion-studio
description: >-
  Create, iterate, inspect, and export HTML5 Canvas 2D, WebGL2/GLSL, Web Audio,
  and WebCodecs motion graphics clips or films inside the local SnoAkari Motion
  Studio. Only the parameter layer (`meta` + `schema`) is structured; the
  rendering core exposes the pure native engine via `defineScene`, while
  project/clip/resource organization, audio analysis, snapshots, and export
  stay on `studio-cli`.
license: AGPL-3.0
metadata:
  author: Licne
  repository: https://github.com/Licne/snoakari-motion-studio
  version: "1.6.0"
---

# SnoAkari Motion Studio Skill

> **North Star**: Only the **parameter layer** (`meta` + `schema`) is structured for the Studio UI; the **creative core** exposes the pure native browser engine (**Canvas 2D**, **WebGL2 / GLSL**, **Web Audio**) through a single minimalist `defineScene` entry—never prescribing how you structure scenes, camera moves, morphs, or transitions. Keep 100% of your creative attention on **visual craft, motion aesthetics, shaders, typography, and direction**, and let `studio-cli.mjs` handle all workspace plumbing atomically.
>
> **Terminology**:
> - **Project（项目）**: Groups related clips + project-specific resources (character sprites, screenshots, voiceovers).
> - **Common Area（公共区）**: Default home for unassigned/reusable clips & shared resources (fonts, logos, common audio).
> - **Clip（片段）**: AI-generated, parameterizable, renderable motion unit (`defineScene`).
> - **Resource（资源）**: Static media file (`image`, `video`, `audio`, `subtitle`, `font`) referenced via `asset://...`.

---

## Step 1: Discovery Interview (Clarify Only What Is Missing)

Ask at most 1 concise round (3–5 bullets) for unspecified items:
1. **Editable Params**: Reusable overlay/template (which Inspector fields?) vs. film/explainer/PV (`schema: []` or minimal slots).
2. **Aesthetic Direction & Exclusions**: Visual mood, references, clichés to avoid.
3. **Framing & Alpha**: Aspect ratio (`16:9` default) and transparent alpha vs. opaque background / Stage Reference Backdrop.
4. **Duration & Rhythm**: Total duration, loop (`defaultLoop`), or music/voiceover pacing.
5. **Resources**: Local images, videos, audio, fonts, or `.srt`/`.vtt` files to ingest.

**Fast-Track**: If the user says "直接做 / 先出一版 / just build a draft", skip the interview and iterate live via HMR.

---

## Step 2: Claim Your File Path & Inspect Resources

Check Studio connectivity, create your clip in the right Project (or omit `--project` for Common Area), and list available resources:

```bash
node "<skill-dir>/scripts/studio-cli.mjs" health
node "<skill-dir>/scripts/studio-cli.mjs" clip create <clip-id> --name "<Title>" [--project <proj-id>] [--template basic|shader]
node "<skill-dir>/scripts/studio-cli.mjs" resources [--project <proj-id>]
```

- `clip create` returns `entryFile` (`index.ts` inside the clip folder) and a live preview `studioUrl`.
- Upload a local image/video/audio/font/subtitle first when needed:
  ```bash
  node "<skill-dir>/scripts/studio-cli.mjs" upload "<local-file>" [--project <proj-id>|common]
  ```
  Use the returned `ref` (`asset://project/...` or `asset://common/...`) directly as a parameter default or media asset.
- Choreographing to real BGM, voiceover, or a video's audio track? Extract exact ±16ms onsets/kicks, BPM, energy sections, and speech/silence intervals (pair this timing sheet with direct audio listening when available):
  ```bash
  node "<skill-dir>/scripts/studio-cli.mjs" audio analyze <asset://...|local-file> [--start 0] [--end 60]
  ```
- Editing an existing clip or debugging a frame the user paused on? Inspect live playhead, params & runtime/WebGL errors in one shot:
  ```bash
  node "<skill-dir>/scripts/studio-cli.mjs" live
  node "<skill-dir>/scripts/studio-cli.mjs" state --clip <scopeKey>
  ```
- **Only when organizing projects, moving/duplicating clips, promoting resources, or exporting/importing `.zip` packs**: read [project-ops.md](./references/project-ops.md).

---

## Step 3: Write Pure Creative Code

Load craft references **on demand**:
- **Engine & Parameter API (`defineScene`)**: [scene-api.md](./references/scene-api.md)
- **WebGL2 / GLSL / Video Textures**: [webgl-video-shaders.md](./references/webgl-video-shaders.md)
- **Long-Form Films, Multi-Track Audio, Beats & SRT**: [long-form-production.md](./references/long-form-production.md)

Write freely inside the clip directory (`index.ts` + any helper `.ts` / `.glsl?raw` modules you want). You own the entire timeline `t`: design continuous camera moves, one-take morphs, custom GLSL transitions, or clean cuts directly in code—the engine pools `createShaderLayer` onto a shared WebGL2 context so even dozens of shaders use only 1 GPU context. Optional `field.group` / `field.description` on `schema` fields and optional `meta.markers` for timeline navigation are available when helpful, never required.

### Mandatory Invariants
- **Pure Time Determinism**: Derive every frame strictly from `t` + `lib.prng(seed)`. Never use `Math.random()`, `Date.now()`, or `performance.now()`.
- **Export-Parity Bridges**:
  - `lib.ease`: `linear`, `outCubic`, `inCubic`, `inOutCubic`, `outQuart`, `outExpo`, `outBack`, `inOutSine` (or write any custom easing function yourself).
  - Video: always via `lib.getVideoFrame(ref, t, opts)` (+ `await lib.prepareVideoFrame(...)` for remapped time). Never create raw `<video>` or seek `.currentTime`.
  - Audio: always via `audioTracks` or the provided `audioCtx` & `dest` (never `new AudioContext()`).
- **Zero UI / Node Imports**: Never import `react`, `vue`, or `node:*` inside clips.
- **Responsive & Clean Alpha**: Scale with `lib.scaleRef`, fit text with `lib.fitFontSize` / `lib.wrapText`, and keep transparent backgrounds clean (`rgba(0,0,0,0)`).

---

## Step 4: Pre-Delivery Gate (Lint + Visual Self-Check)

1. Run the static linter on the clip folder:
   ```bash
   node "<skill-dir>/scripts/lint-scene.mjs" "<clip-dir-path>"
   ```
2. **Visual Self-Check (Recommended whenever a Studio browser tab is connected)**: Render a non-destructive 6-frame contact sheet PNG (or single frame via `--single playhead`) and inspect `imagePath` to verify layout balance, typography clipping, alpha edges, and non-blank `nonEmptyPct`:
   ```bash
   node "<skill-dir>/scripts/studio-cli.mjs" snapshot <scopeKey>
   # Or inspect specific seconds / single frame:
   node "<skill-dir>/scripts/studio-cli.mjs" snapshot <scopeKey> --times 0.4,1.5,3.0,4.5
   node "<skill-dir>/scripts/studio-cli.mjs" snapshot <scopeKey> --single playhead
   ```
   *(If `no_studio_client: true`, simply skip visual capture and share the preview URL.)*
3. **Optional CLI Export**: When the user asks you to render the final file directly (`mp4`, `webm`, `prores-mov`, `gif`, `png-still`, `png-sequence`, `wav`):
   ```bash
   node "<skill-dir>/scripts/studio-cli.mjs" render <scopeKey> --format mp4
   ```

Confirm before replying:
- [ ] `lint-scene.mjs` reports **0 errors**.
- [ ] Visual contact sheet (when Studio is open) shows **0 runtime diagnostics**, non-blank frames, clean alpha edges, and crisp framing.
- [ ] All static resources use `asset://...` refs (no giant Base64 blobs or raw relative paths).
- [ ] Share the live preview link (`http://127.0.0.1:5173/?scene=<scopeKey>`) so the user can review immediately via HMR.
