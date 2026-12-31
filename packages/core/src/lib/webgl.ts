import type { ShaderLayer, ShaderLayerOptions, ShaderRenderFrame, WebGLLayer, WebGLLayerOptions } from '../types.js';
import { hexToRgb01 } from './math.js';

/**
 * Scene-scoped WebGL resource tracker with shared WebGL2 context pooling:
 * - `createShaderLayer` pools all fullscreen fragment shaders onto 1 shared WebGL2 context per attribute
 *   profile, eliminating the browser's ~16 WebGL context ceiling on multi-shader long-form videos.
 * - `createWebGLLayer` continues to allocate a dedicated native WebGL2 context whenever a scene wants
 *   unrestricted custom 3D / state-full WebGL rendering.
 * - Automatically disposes every program, texture, buffer, and context on scene unmount or HMR.
 */
export class WebGLResourceScope {
  private layers = new Set<{ dispose(): void }>();
  private sharedHosts = new Map<string, WebGLLayer>();
  private shaderCache = new Map<string, ShaderLayer>();

  private getOrCreateSharedHost(opts: WebGLLayerOptions): WebGLLayer {
    const key = [
      opts.alpha !== false ? 'a1' : 'a0',
      opts.premultipliedAlpha !== false ? 'p1' : 'p0',
      opts.antialias !== false ? 'aa1' : 'aa0',
      opts.depth === true ? 'd1' : 'd0',
      opts.preferWebGL1 === true ? 'g1' : 'g2'
    ].join(':');

    const existing = this.sharedHosts.get(key);
    if (existing && existing.ok) {
      return existing;
    }

    const host = this.createWebGLLayer(opts);
    this.sharedHosts.set(key, host);
    return host;
  }

  createWebGLLayer(opts?: WebGLLayerOptions): WebGLLayer {
    const o = opts || {};
    const canvas = document.createElement('canvas');
    canvas.width = o.width || 1920;
    canvas.height = o.height || 1080;
    const ctxOpts: WebGLContextAttributes = {
      alpha: o.alpha !== false,
      premultipliedAlpha: o.premultipliedAlpha !== false,
      antialias: o.antialias !== false,
      depth: o.depth === true,
      preserveDrawingBuffer: true
    };
    let gl: WebGL2RenderingContext | WebGLRenderingContext | null = null;
    let isWebGL2 = false;
    if (o.preferWebGL1 !== true) {
      gl = canvas.getContext('webgl2', ctxOpts);
      if (gl) isWebGL2 = true;
    }
    if (!gl) {
      gl =
        canvas.getContext('webgl', ctxOpts) ||
        (canvas.getContext('experimental-webgl', ctxOpts) as WebGLRenderingContext | null);
    }

    let disposed = false;

    const resize = (w: number, h: number) => {
      if (disposed) return;
      const nw = Math.max(1, Math.round(w || 1));
      const nh = Math.max(1, Math.round(h || 1));
      if (canvas.width !== nw || canvas.height !== nh) {
        canvas.width = nw;
        canvas.height = nh;
      }
      if (gl) gl.viewport(0, 0, nw, nh);
    };

    const drawTo = (
      ctx: CanvasRenderingContext2D,
      dx = 0,
      dy = 0,
      dw: number | null = null,
      dh: number | null = null
    ) => {
      if (disposed || !ctx || !gl || canvas.width <= 0 || canvas.height <= 0) return;
      if (typeof dw === 'number' && typeof dh === 'number') {
        ctx.drawImage(canvas, dx, dy, dw, dh);
      } else {
        ctx.drawImage(canvas, dx, dy);
      }
    };

    const layer: WebGLLayer = {
      canvas,
      gl,
      isWebGL2,
      ok: Boolean(gl),
      resize,
      drawTo,
      dispose: () => {
        if (disposed) return;
        disposed = true;
        this.layers.delete(layer);
        if (gl) {
          const ext = gl.getExtension('WEBGL_lose_context');
          if (ext) ext.loseContext();
        }
        canvas.width = 1;
        canvas.height = 1;
      }
    };

    this.layers.add(layer);
    return layer;
  }

  createShaderLayer(fragmentSrc: string, opts?: ShaderLayerOptions): ShaderLayer {
    const o = opts || {};
    const useCache = o.cache !== false;
    const cacheKey = useCache ? o.key || String(fragmentSrc || '') : null;
    if (cacheKey && this.shaderCache.has(cacheKey)) {
      return this.shaderCache.get(cacheKey)!;
    }

    const src = String(fragmentSrc || '').trim();
    const isGLSL3 = src.startsWith('#version 300 es');
    const host = this.getOrCreateSharedHost({
      ...o,
      preferWebGL1: !isGLSL3 && o.preferWebGL1 === true
    });

    const gl = host.gl;
    let program: WebGLProgram | null = null;
    let vao: WebGLVertexArrayObject | null = null;
    let vbo: WebGLBuffer | null = null;
    let ok = false;
    let disposed = false;
    let snapshotCanvas: HTMLCanvasElement | null = null;
    let snapshotCtx: CanvasRenderingContext2D | null = null;
    const uniformLocs = new Map<string, WebGLUniformLocation | null>();
    const textureCache = new Map<string, WebGLTexture>();

    if (gl && src) {
      const vertSrc = isGLSL3
        ? `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`
        : `attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

      const compile = (type: number, code: string): WebGLShader | null => {
        const sh = gl.createShader(type);
        if (!sh) return null;
        gl.shaderSource(sh, code);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
          console.error('[SnoAkari] Shader compile error:', gl.getShaderInfoLog(sh));
          gl.deleteShader(sh);
          return null;
        }
        return sh;
      };

      const vs = compile(gl.VERTEX_SHADER, vertSrc);
      const fs = compile(gl.FRAGMENT_SHADER, src);
      if (vs && fs) {
        program = gl.createProgram();
        if (program) {
          gl.attachShader(program, vs);
          gl.attachShader(program, fs);
          gl.linkProgram(program);
          gl.deleteShader(vs);
          gl.deleteShader(fs);
          if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            console.error('[SnoAkari] Shader link error:', gl.getProgramInfoLog(program));
            gl.deleteProgram(program);
            program = null;
          } else {
            vbo = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
            const posLoc = gl.getAttribLocation(program, 'a_pos');
            if (host.isWebGL2) {
              const gl2 = gl as WebGL2RenderingContext;
              vao = gl2.createVertexArray();
              gl2.bindVertexArray(vao);
              if (posLoc >= 0) {
                gl2.enableVertexAttribArray(posLoc);
                gl2.vertexAttribPointer(posLoc, 2, gl2.FLOAT, false, 0, 0);
              }
              gl2.bindVertexArray(null);
            } else if (posLoc >= 0) {
              gl.enableVertexAttribArray(posLoc);
              gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
            }
            ok = true;
          }
        }
      }
    }

    const getUniformLoc = (name: string): WebGLUniformLocation | null => {
      if (!gl || !program) return null;
      if (!uniformLocs.has(name)) {
        uniformLocs.set(name, gl.getUniformLocation(program, name));
      }
      return uniformLocs.get(name) ?? null;
    };

    const isTextureSource = (val: unknown): val is TexImageSource => {
      if (!val || typeof val !== 'object') return false;
      if (typeof HTMLImageElement !== 'undefined' && val instanceof HTMLImageElement) {
        return val.complete && val.naturalWidth > 0;
      }
      if (typeof HTMLVideoElement !== 'undefined' && val instanceof HTMLVideoElement) {
        return val.readyState >= 2 && val.videoWidth > 0 && val.videoHeight > 0;
      }
      if (typeof VideoFrame !== 'undefined' && val instanceof VideoFrame) {
        return val.displayWidth > 0 && val.displayHeight > 0;
      }
      if (typeof HTMLCanvasElement !== 'undefined' && val instanceof HTMLCanvasElement) {
        return val.width > 0 && val.height > 0;
      }
      if (typeof OffscreenCanvas !== 'undefined' && val instanceof OffscreenCanvas) {
        return val.width > 0 && val.height > 0;
      }
      if (typeof ImageBitmap !== 'undefined' && val instanceof ImageBitmap) {
        return val.width > 0 && val.height > 0;
      }
      return false;
    };

    let nextTexUnit = 0;

    const applyUniform = (name: string, val: unknown): void => {
      if (!gl) return;
      const loc = getUniformLoc(name);
      if (!loc) return;
      if (typeof val === 'number') {
        gl.uniform1f(loc, val);
      } else if (typeof val === 'boolean') {
        gl.uniform1f(loc, val ? 1 : 0);
      } else if (typeof val === 'string' && val.trim().startsWith('#')) {
        const rgb = hexToRgb01(val);
        gl.uniform3f(loc, rgb[0], rgb[1], rgb[2]);
      } else if (Array.isArray(val) || ArrayBuffer.isView(val)) {
        const arr = val as ArrayLike<number>;
        if (arr.length === 2) gl.uniform2f(loc, arr[0], arr[1]);
        else if (arr.length === 3) gl.uniform3f(loc, arr[0], arr[1], arr[2]);
        else if (arr.length === 4) gl.uniform4f(loc, arr[0], arr[1], arr[2], arr[3]);
      } else if (isTextureSource(val)) {
        const unit = nextTexUnit++;
        let tex = textureCache.get(name);
        if (!tex) {
          const created = gl.createTexture();
          if (!created) return;
          tex = created;
          textureCache.set(name, tex);
        }
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, val);
        gl.uniform1i(loc, unit);
      }
    };

    const copyToSnapshot = (physW: number, physH: number): void => {
      if (!snapshotCanvas) {
        snapshotCanvas = document.createElement('canvas');
        snapshotCtx = snapshotCanvas.getContext('2d', { alpha: o.alpha !== false });
      }
      if (!snapshotCtx) return;
      if (snapshotCanvas.width !== physW || snapshotCanvas.height !== physH) {
        snapshotCanvas.width = physW;
        snapshotCanvas.height = physH;
      }
      snapshotCtx.setTransform(1, 0, 0, 1, 0, 0);
      snapshotCtx.clearRect(0, 0, physW, physH);
      snapshotCtx.drawImage(host.canvas, 0, 0, physW, physH);
    };

    const renderTo = (ctx: CanvasRenderingContext2D | null, frame?: ShaderRenderFrame): boolean => {
      if (disposed || !ok || !gl || !program) return false;
      nextTexUnit = 0;
      const f = frame || {};
      const logicalW = f.width || (ctx?.canvas ? ctx.canvas.width : host.canvas.width);
      const logicalH = f.height || (ctx?.canvas ? ctx.canvas.height : host.canvas.height);

      let scale = 1;
      if (ctx && typeof ctx.getTransform === 'function') {
        const m = ctx.getTransform();
        const s = Math.hypot(m.a, m.b);
        if (s > 0.15 && s < 0.999) scale = s;
      }
      const physW = Math.max(2, Math.round(logicalW * scale));
      const physH = Math.max(2, Math.round(logicalH * scale));
      host.resize(physW, physH);

      // Isolate shared WebGL2 state cleanly across different shader passes
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.SCISSOR_TEST);
      gl.colorMask(true, true, true, true);

      const cc = f.clearColor || [0, 0, 0, 0];
      gl.clearColor(cc[0], cc[1], cc[2], cc[3]);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program);

      applyUniform('u_time', typeof f.t === 'number' ? f.t : 0);
      applyUniform('u_duration', typeof f.duration === 'number' ? f.duration : 1);
      applyUniform('u_resolution', [physW, physH]);

      if (f.uniforms) {
        for (const [k, v] of Object.entries(f.uniforms)) {
          applyUniform(k, v);
        }
      }

      if (vao && host.isWebGL2) {
        (gl as WebGL2RenderingContext).bindVertexArray(vao);
      } else {
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        const posLoc = gl.getAttribLocation(program, 'a_pos');
        if (posLoc >= 0) {
          gl.enableVertexAttribArray(posLoc);
          gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
        }
      }

      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (vao && host.isWebGL2) {
        (gl as WebGL2RenderingContext).bindVertexArray(null);
      }

      if (ctx) {
        const dw = typeof f.dw === 'number' ? f.dw : logicalW;
        const dh = typeof f.dh === 'number' ? f.dh : logicalH;
        host.drawTo(ctx, f.dx || 0, f.dy || 0, dw, dh);
      } else {
        // Offscreen chaining mode: snapshot into a dedicated 2D canvas so subsequent shaders never overwrite it
        copyToSnapshot(physW, physH);
      }
      return true;
    };

    const drawTo = (
      ctx: CanvasRenderingContext2D,
      dx = 0,
      dy = 0,
      dw: number | null = null,
      dh: number | null = null
    ) => {
      if (disposed || !ctx) return;
      const srcCanvas = snapshotCanvas ?? host.canvas;
      if (srcCanvas.width <= 0 || srcCanvas.height <= 0) return;
      if (typeof dw === 'number' && typeof dh === 'number') {
        ctx.drawImage(srcCanvas, dx, dy, dw, dh);
      } else {
        ctx.drawImage(srcCanvas, dx, dy);
      }
    };

    const layer: ShaderLayer = {
      get canvas() {
        return snapshotCanvas ?? host.canvas;
      },
      gl,
      ok,
      renderTo,
      resize: (w: number, h: number) => {
        if (disposed) return;
        host.resize(w, h);
      },
      drawTo,
      dispose: () => {
        if (disposed) return;
        disposed = true;
        this.layers.delete(layer);
        if (gl) {
          for (const tex of textureCache.values()) {
            try {
              gl.deleteTexture(tex);
            } catch {
              // ignore
            }
          }
          textureCache.clear();
          if (vao && host.isWebGL2) {
            try {
              (gl as WebGL2RenderingContext).deleteVertexArray(vao);
            } catch {
              // ignore
            }
            vao = null;
          }
          if (vbo) {
            try {
              gl.deleteBuffer(vbo);
            } catch {
              // ignore
            }
            vbo = null;
          }
          if (program) {
            try {
              gl.deleteProgram(program);
            } catch {
              // ignore
            }
            program = null;
          }
        }
        if (snapshotCanvas) {
          snapshotCanvas.width = 1;
          snapshotCanvas.height = 1;
          snapshotCanvas = null;
          snapshotCtx = null;
        }
        if (cacheKey) this.shaderCache.delete(cacheKey);
      }
    };

    this.layers.add(layer);
    if (cacheKey) {
      this.shaderCache.set(cacheKey, layer);
    }

    return layer;
  }

  disposeAll(): void {
    // Dispose shader programs/textures first, then release shared WebGL contexts last
    const hostSet = new Set<{ dispose(): void }>(this.sharedHosts.values());
    const items = Array.from(this.layers);
    for (const item of items) {
      if (hostSet.has(item)) continue;
      try {
        item.dispose();
      } catch {
        // ignore
      }
    }
    for (const host of hostSet) {
      try {
        host.dispose();
      } catch {
        // ignore
      }
    }
    this.layers.clear();
    this.sharedHosts.clear();
    this.shaderCache.clear();
  }
}
