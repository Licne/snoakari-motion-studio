# WebGL2 & Video Shader Guide (SnoAkari Motion Studio v1.2+)

## 1. Quick Fragment Shader Layer (`lib.createShaderLayer`)

Prefer `#version 300 es` (WebGL2). Built-in vertex shader provides `in vec2 v_uv;` (`0..1`, bottom-left origin) and auto-binds `u_time`, `u_duration`, `u_resolution`.

```ts
import { defineScene } from '@snoakari/core';
import fragShader from './shaders/effect.glsl?raw'; // Vite ?raw import with HMR!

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
        u_video: vf,                       // Automatically uploads HTMLVideoElement / Canvas / VideoFrame!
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
  vec2 uv = v_uv;
  vec4 col = texture(u_video, uv);
  vec3 graded = mix(col.rgb, col.rgb * u_accent * 1.25, 0.35);
  fragColor = vec4(graded, col.a);
}
```

## 2. Uniform Auto-Binding Rules

`layer.renderTo(ctx, { uniforms })` automatically maps JS values:
- `number` → `uniform1f`
- `boolean` → `uniform1f` (`1` or `0`)
- `'#rrggbb'` / `'#rgb'` → `uniform3f` in `[0, 1]`
- `[x, y]` / `[x, y, z]` / `[x, y, z, w]` (or `Float32Array`) → `uniform2f` / `3f` / `4f`
- `HTMLImageElement` / `HTMLVideoElement` / `HTMLCanvasElement` / `OffscreenCanvas` / `ImageBitmap` / `VideoFrame` → auto-allocated texture unit + `gl.texImage2D` (`UNPACK_FLIP_Y_WEBGL = true`, `CLAMP_TO_EDGE`, `LINEAR`). Pass `null` safely when not yet loaded; guard in GLSL with a `u_hasTex` float flag!

## 3. Custom Video Time-Remapping (Speed Ramps / Loops / Cuts)

For standard `lib.getVideoFrame(params.clip, t)` where video time matches timeline `t`, `SceneHost` automatically pre-decodes the WebCodecs frame before `render()` during offline export.

If your scene remaps time (e.g., `const vt = t * 0.5 + 3.0;` or looping a 4s clip over 20s), **always** prepare that exact timestamp inside `prepareFrame`:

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

## 4. Transparent Alpha & GPU Resource Hygiene

- **Shader caching**: `createShaderLayer(src, { key: 'my-pass' })` caches compiled programs within the active scene's (or Sequence shot's) `WebGLResourceScope` and disposes them automatically on scene switch, HMR, or shot exit.
- **Custom WebGL2 pipelines (FBO / multi-pass / instanced meshes)**: Use `lib.createWebGLLayer({ alpha: true, depth: false })` inside `init()` (or lazy-cached in module state) and clean up custom buffers/FBOs in `dispose()`.
- **Avoid per-frame allocations**: Never call `document.createElement('canvas')` or compile GLSL inside `render()`.
- **Clean transparent exports (WebM Alpha / ProRes 4444 / PNG)**: Output straight alpha in `fragColor` when `premultipliedAlpha: false`, or premultiplied RGB (`vec4(rgb * a, a)`) with default `premultipliedAlpha: true`, and keep empty pixels at `vec4(0.0)`.
- **WebGL1 pitfalls**: Always put `#version 300 es` at line 1 of fragment shaders if using `fwidth()`, `texelFetch()`, `uint`, or `in`/`out`.
