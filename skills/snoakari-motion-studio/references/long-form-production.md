# Long-Form Production Guide (10–60 Min Sequences, SRT & Audio Reactivity)

Use `defineSequence(...)` whenever a project exceeds ~30 seconds, has 3+ distinct visual chapters/shots, or pairs long voiceover/BGM/SRT tracks with modular WebGL2/Canvas shots.

---

## 1. Recommended Modular Folder Layout

```text
workspace/projects/<project-id>/clips/<clip-id>/
├── index.ts              # defineSequence({ meta, schema, audioTracks, subtitles, shots, renderOverlay })
├── shots/
│   ├── 01-intro.ts       # Export ShotModule
│   ├── 02-chapter.ts     # Export ShotModule (isolated WebGLResourceScope!)
│   └── 03-outro.ts
├── shaders/
│   └── bg-flow.glsl      # Imported via '?raw'
└── shared/
    ├── palette.ts        # Shared visual tokens & helpers
    └── subtitles-hud.ts  # Reusable overlay renderer for renderOverlay
```

Editing any `shots/*.ts` or `shaders/*.glsl` triggers **in-place Vite HMR**—your playhead `t` and Inspector parameters stay right where you left them!

---

## 2. Why Lazy Shot Isolation Matters for 60-Minute Videos

Browsers cap simultaneous active WebGL contexts (~16). Inside `defineSequence`:
- **Preview mode**: Only shots intersecting `[t - 1.5s, t + 1.5s]` stay mounted (typically 1–2 shots).
- **Offline export mode**: Eviction tightens to `[t - 0.05s, t + 0.1s]` so finished shots call `dispose()` and `shotScope.disposeAll()` immediately as frames advance.
- **Rule**: Inside a `ShotModule`, always create shaders via the `lib` passed to that shot (`lib.createShaderLayer` / `lib.createWebGLLayer`), never store WebGL layers in top-level file globals that outlive `shot.dispose()`.

---

## 3. Aligning Shots to Voiceover & SRT Subtitles

1. Upload the voiceover `.wav`/`.mp3` and `.srt` into the Asset Vault via `studio-cli.mjs upload`.
2. Bind them in `audioTracks` and `subtitles` (either fixed `asset://<id>` or `param:vo` / `param:srt`).
3. Render synchronized subtitles cleanly in `renderOverlay` so subtitles persist smoothly across shot cuts and transitions:

```ts
renderOverlay(ctx, t, _duration, params, lib) {
  const active = lib.subtitles.getActiveCue(String(params.srt || ''), t);
  if (!active) return;

  const { cue, localTime, progress } = active;
  const alpha = lib.clamp(lib.invLerp(0, 0.12, localTime) * lib.invLerp(1, 0.92, progress), 0, 1);
  ctx.save();
  ctx.globalAlpha = alpha;
  const fontSize = lib.fitFontSize(ctx, cue.text, lib.width * 0.78, 44 * lib.scaleRef, 22 * lib.scaleRef, sz => `600 ${sz}px "PingFang SC", sans-serif`);
  const lines = lib.wrapText(ctx, cue.text, lib.width * 0.78);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  lines.forEach((line, idx) => {
    ctx.fillText(line, lib.width * 0.5, lib.height * 0.86 + idx * fontSize * 1.3);
  });
  ctx.restore();
}
```

If you have inline SRT text at authoring time, you can also derive exact shot boundaries from `parseSrt(raw)` + `findSubtitleAnchor(cues, 'Chapter 2')`!

---

## 4. Deterministic Beat & Audio-Reactive Visuals (`lib.audio`)

Never use live `AnalyserNode` (it is non-deterministic and breaks offline frame-by-frame export).
Instead, mark your BGM/voiceover track with `analyze: true` (or add its `asset://<id>` to `meta.audioAnalysisSources`):

```ts
const a = lib.audio.sample(shot.globalTime, 'bgm');
// a.rms, a.peak, a.bass, a.mid, a.treble, a.flux (all normalized 0..1)
// a.bands: 32 log-spaced frequency bands (0..1)
const pulse = 1 + a.bass * 0.15 + a.flux * 0.08;
```

- Every value is computed offline on a 60Hz grid and linearly interpolated at `t`, guaranteeing **bit-identical** motion across preview scrubbing, 24/30/60fps MP4/WebM/ProRes export, and PNG sequences.
- For **frame-accurate beat cuts or voiceover chapter transitions**, run `studio-cli.mjs audio analyze <asset://...>` before authoring `shots` so you have exact ±16ms `onsets`, `beats`, `sections`, and `speechSegments`/`silences` timestamps (if your model supports direct audio listening, listen for lyrics/mood and use `audio analyze` as the precision ruler).

---

## 5. Audio Chunking & Live Seek Behavior

- Sequences automatically expose `scheduleAudioWindow`:
  - **Live playback (>120s)**: Seeking to minute 27:30 immediately plays only the intersecting tracks/shots at 27:30 without allocating a giant full-length PCM buffer.
  - **Offline export (>60s)**: Audio renders in **30-second chunks** (~11 MB peak RAM) and streams straight to disk via `mediabunny` `StreamTarget`.
- When implementing per-shot `scheduleAudio(audioCtx, dest, shotStartInCtx, shotDuration, params, sfx, winStart, winEnd)`, schedule events relative to `shotStartInCtx` and guard against negative start times (`const when = shotStartInCtx + localOffset; if (when >= 0) ...`).

---

## 6. Stage Reference Backdrop vs. `type: 'video'` Parameter

- **Stage Reference Backdrop** (toolbar `参考底片` / `Backdrop`): Use when creating transparent overlays/lower-thirds/HUDs aligned over a user's footage—excluded from export by default so exported WebM Alpha / ProRes 4444 stays transparent; user can check「合并导出 / Composite into Export」when they want a baked single-file render.
- **`type: 'video'` Schema Field**: Use when the scene itself transforms, masks, grades, splits, or shades the video via Canvas 2D or WebGL2 shaders.
