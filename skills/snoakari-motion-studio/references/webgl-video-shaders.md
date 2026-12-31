# WebGL2 & Video Shader Guide (SnoAkari Motion Studio)

Studio exposes **two first-class WebGL2 paths** inside `render(ctx, t, duration, params, lib)`:
- **`lib.createWebGLLayer(opts)`** — A dedicated native `WebGL2RenderingContext` (`layer.gl`, `layer.canvas`, `layer.resize`, `layer.drawTo`) for multi-pass pipelines, `EXT_color_buffer_float` (`RGBA16F`) HDR framebuffers, Kawase bloom pyramids, instanced meshes/particles (`drawArraysInstanced`), 3D depth pipelines, and custom vertex shaders.
- **`lib.createShaderLayer(fragSrc, opts)`** — A quick pooled fullscreen fragment shader wrapper (`#version 300 es`) with automatic uniform binding (numbers, colors, images, videos, canvases). All `createShaderLayer` calls share **1 pooled WebGL2 context** per attribute profile, so dozens of fragment passes consume only 1 GPU context.

---

## 1. Full Native WebGL2 Pipeline (`lib.createWebGLLayer`)

Use `lib.createWebGLLayer()` whenever you want unrestricted control over WebGL2 state, custom vertex/instance buffers, multiple FBO render passes, float16 HDR textures, or 3D depth rendering.

Cache the layer and your custom GPU pipeline lazily (never recreate per frame), guard against context loss, and clean up custom buffers/FBOs in `dispose()` (Studio automatically calls `dispose()` on clip switch, temp snapshot teardown, and Vite HMR):

```ts
import { defineScene, type WebGLLayer } from '@snoakari/core';

let glLayer: WebGLLayer | null = null;
let pipeline: MyRenderer | null = null;

function getPhysicalSize(ctx: CanvasRenderingContext2D, w: number, h: number): [number, number] {
  let scale = 1;
  if (typeof ctx.getTransform === 'function') {
    const m = ctx.getTransform();
    const s = Math.hypot(m.a, m.b);
    if (s > 0.15) scale = s;
  }
  return [Math.max(2, Math.round(w * scale)), Math.max(2, Math.round(h * scale))];
}

export default defineScene({
  meta: { id: 'native-webgl2', name: 'Native WebGL2', width: 1920, height: 1080, defaultDuration: 15 },
  schema: [],

  render(ctx, t, duration, params, lib) {
    if (!glLayer || !glLayer.ok || glLayer.gl?.isContextLost()) {
      pipeline?.dispose?.();
      pipeline = null;
      glLayer = lib.createWebGLLayer({ alpha: false, depth: false, antialias: false });
      if (glLayer.isWebGL2 && glLayer.gl) {
        pipeline = new MyRenderer(glLayer.gl as WebGL2RenderingContext);
      }
    }
    if (!glLayer.ok || !pipeline) return;

    const [physW, physH] = getPhysicalSize(ctx, lib.width, lib.height);
    glLayer.resize(physW, physH);
    pipeline.render(t, duration, physW, physH, params);
    glLayer.drawTo(ctx, 0, 0, lib.width, lib.height);
  },

  dispose() {
    pipeline?.dispose?.();
    pipeline = null;
    glLayer = null;
  }
});
```

- `glLayer.canvas` is backed by a `preserveDrawingBuffer: true` WebGL2 context, so `glLayer.drawTo(ctx, 0, 0, lib.width, lib.height)` composites cleanly onto both live preview and offline export canvases at any scale (50% preview, 100%, or 2x/4K export).
- You can freely composite Canvas 2D overlays on `ctx` before or after `glLayer.drawTo(ctx, ...)`.

---

## 2. Quick Pooled Fragment Shader (`lib.createShaderLayer`)

Prefer `#version 300 es` (WebGL2). The built-in vertex shader provides `in vec2 v_uv;` (`0..1`, bottom-left origin) and auto-binds `u_time`, `u_duration`, `u_resolution`.

```ts
import { defineScene } from '@snoakari/core';
import fragShader from './shaders/effect.glsl?raw'; // Vite ?raw import with HMR

export default defineScene({
  meta: { id: 'shader-video', name: 'Shader Video', defaultDuration: 8 },
  schema: [
    { key: 'clip', label: { en: 'Video', zh: '视频' }, type: 'video', default: '' },
    { key: 'accent', label: { en: 'Tint', zh: '色调' }, type: 'color', default: '#a5b4fc' }
  ],
  render(ctx, t, duration, params, lib) {
    const vf = lib.getVideoFrame(String(params.clip || ''), t, { loop: true });
    const layer = lib.createShaderLayer(fragShader, { key: 'main-fx', alpha: true });
    layer.renderTo(ctx, {
      width: lib.width,
      height: lib.height,
      t,
      duration,
      uniforms: {
        u_video: vf,                       // Auto-uploads HTMLVideoElement / Canvas / VideoFrame
        u_hasVideo: vf ? 1 : 0,
        u_accent: String(params.accent)    // Auto-converts #rrggbb -> vec3(0..1)
      }
    });
  }
});
```

Corresponding `shaders/effect.glsl`:

```glsl
#version 300 es
precision highp float;

in vec2 v_uv;
uniform float u_time;
uniform vec2 u_resolution;
uniform sampler2D u_video;
uniform float u_hasVideo;
uniform vec3 u_accent;
out vec4 fragColor;

void main() {
  if (u_hasVideo < 0.5) {
    fragColor = vec4(0.0);
    return;
  }
  vec4 col = texture(u_video, v_uv);
  vec3 graded = mix(col.rgb, col.rgb * u_accent * 1.25, 0.35);
  fragColor = vec4(graded, col.a);
}
```

### Uniform Auto-Binding Rules (`createShaderLayer`)

`layer.renderTo(ctx, { uniforms })` automatically maps JS values:
- `number` → `uniform1f`
- `boolean` → `uniform1f` (`1` or `0`)
- `'#rrggbb'` / `'#rgb'` → `uniform3f` in `[0, 1]`
- `[x, y]` / `[x, y, z]` / `[x, y, z, w]` (or `Float32Array`) → `uniform2f` / `3f` / `4f`
- `HTMLImageElement` / `HTMLVideoElement` / `HTMLCanvasElement` / `OffscreenCanvas` / `ImageBitmap` / `VideoFrame` → auto-allocated texture unit + `gl.texImage2D` (`UNPACK_FLIP_Y_WEBGL = true`, `CLAMP_TO_EDGE`, `LINEAR`). Pass `null` safely when not yet loaded; guard in GLSL with a `u_hasTex` float flag.

Calling `layer.renderTo(null, frame)` snapshots the shader output to an isolated 2D canvas accessible via `layer.canvas` for piping into a subsequent pass.

---

## 3. Custom Video Time-Remapping (Speed Ramps / Loops / Cuts)

For standard `lib.getVideoFrame(params.clip, t)` where video time matches timeline `t`, `SceneHost` automatically pre-decodes the WebCodecs frame before `render()` during offline export.

If your scene remaps time (e.g., `playbackRate: 0.5`, `offsetSec: 3.0`, or looping a short clip), prepare that exact timestamp inside `prepareFrame`:

```ts
async prepareFrame(t, _duration, params, lib) {
  const ref = String(params.clip || '');
  if (ref) {
    await lib.prepareVideoFrame(ref, t, { playbackRate: 0.5, offsetSec: 3.0, loop: true });
  }
},
render(ctx, t, _duration, params, lib) {
  const vf = lib.getVideoFrame(String(params.clip || ''), t, { playbackRate: 0.5, offsetSec: 3.0, loop: true });
  if (vf) ctx.drawImage(vf, 0, 0, lib.width, lib.height);
}
```

Pass the **exact same `(ref, t, opts)`** to both `prepareVideoFrame` and `getVideoFrame` so offline export hits the exact decoded frame cache.

---

## 4. Transparent Alpha & GPU Hygiene

- **Automatic cleanup**: Both `createWebGLLayer` and `createShaderLayer` are tracked by the active scene's `WebGLResourceScope` and disposed on clip switch or HMR.
- **Avoid per-frame allocations**: Never call `document.createElement('canvas')`, `lib.createWebGLLayer()`, or compile GLSL inside `render()` without caching.
- **Clean transparent exports (WebM Alpha / ProRes 4444 / PNG)**: Output straight alpha in `fragColor` when `premultipliedAlpha: false`, or premultiplied RGB (`vec4(rgb * a, a)`) with default `premultipliedAlpha: true`, and keep empty pixels at `vec4(0.0)`.
- **WebGL1 pitfalls**: Always put `#version 300 es` at line 1 of fragment shaders if using `fwidth()`, `texelFetch()`, `uint`, or `in`/`out`.
