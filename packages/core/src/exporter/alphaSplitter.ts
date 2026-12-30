/**
 * GPU-accelerated WebGL2 RGB / Alpha channel splitter.
 * Eliminates the legacy CPU `getImageData` + JS pixel loop + `putImageData` bottleneck
 * when exporting transparent 60fps WebM videos.
 */
export class GpuAlphaSplitter {
  private glCanvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | WebGLRenderingContext | null = null;
  private isWebGL2 = false;
  private program: WebGLProgram | null = null;
  private texture: WebGLTexture | null = null;
  private vbo: WebGLBuffer | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private uModeLoc: WebGLUniformLocation | null = null;
  private uTexLoc: WebGLUniformLocation | null = null;
  private width = 0;
  private height = 0;
  private ready = false;

  // CPU fallback canvases only created if WebGL is completely unavailable
  private fallbackSrcCanvas: HTMLCanvasElement | null = null;
  private fallbackSrcCtx: CanvasRenderingContext2D | null = null;
  private fallbackRgbCanvas: HTMLCanvasElement | null = null;
  private fallbackRgbCtx: CanvasRenderingContext2D | null = null;
  private fallbackAlphaCanvas: HTMLCanvasElement | null = null;
  private fallbackAlphaCtx: CanvasRenderingContext2D | null = null;
  private fallbackRgbImg: ImageData | null = null;
  private fallbackAlphaImg: ImageData | null = null;

  constructor(width: number, height: number) {
    this.width = Math.max(2, Math.round(width));
    this.height = Math.max(2, Math.round(height));
    this.glCanvas = document.createElement('canvas');
    this.glCanvas.width = this.width;
    this.glCanvas.height = this.height;
    this.initWebGL();
  }

  private initWebGL(): void {
    const attrs: WebGLContextAttributes = {
      alpha: false,
      premultipliedAlpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance'
    };

    const gl2 = this.glCanvas.getContext('webgl2', attrs);
    if (gl2) {
      this.gl = gl2;
      this.isWebGL2 = true;
    } else {
      this.gl = this.glCanvas.getContext('webgl', attrs);
    }

    const gl = this.gl;
    if (!gl) return;

    const vertSrc = this.isWebGL2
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

    // u_mode == 0: straight RGB with zeroed fully-transparent pixels (alpha = 1.0)
    // u_mode == 1: alpha channel broadcast to grayscale RGB (alpha = 1.0)
    const fragSrc = this.isWebGL2
      ? `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_tex;
uniform int u_mode;
out vec4 fragColor;
void main() {
  vec4 c = texture(u_tex, v_uv);
  if (u_mode == 0) {
    vec3 rgb = c.a > 0.001 ? c.rgb : vec3(0.0);
    fragColor = vec4(rgb, 1.0);
  } else {
    fragColor = vec4(c.a, c.a, c.a, 1.0);
  }
}`
      : `precision highp float;
varying vec2 v_uv;
uniform sampler2D u_tex;
uniform int u_mode;
void main() {
  vec4 c = texture2D(u_tex, v_uv);
  if (u_mode == 0) {
    vec3 rgb = c.a > 0.001 ? c.rgb : vec3(0.0);
    gl_FragColor = vec4(rgb, 1.0);
  } else {
    gl_FragColor = vec4(c.a, c.a, c.a, 1.0);
  }
}`;

    const compile = (type: number, code: string): WebGLShader | null => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, code);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.warn('[SnoAkari] AlphaSplitter shader compile error:', gl.getShaderInfoLog(sh));
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, vertSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fragSrc);
    if (!vs || !fs) return;

    const prog = gl.createProgram();
    if (!prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn('[SnoAkari] AlphaSplitter link error:', gl.getProgramInfoLog(prog));
      gl.deleteProgram(prog);
      return;
    }

    this.program = prog;
    this.uModeLoc = gl.getUniformLocation(prog, 'u_mode');
    this.uTexLoc = gl.getUniformLocation(prog, 'u_tex');

    this.vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);

    const posLoc = gl.getAttribLocation(prog, 'a_pos');
    if (this.isWebGL2) {
      const gl2 = gl as WebGL2RenderingContext;
      this.vao = gl2.createVertexArray();
      gl2.bindVertexArray(this.vao);
      if (posLoc >= 0) {
        gl2.enableVertexAttribArray(posLoc);
        gl2.vertexAttribPointer(posLoc, 2, gl2.FLOAT, false, 0, 0);
      }
      gl2.bindVertexArray(null);
    } else if (posLoc >= 0) {
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
    }

    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    gl.viewport(0, 0, this.width, this.height);
    this.ready = true;
  }

  get usingGpu(): boolean {
    return this.ready;
  }

  /**
   * Produces two GPU-backed VideoFrames (RGB + Alpha grayscale) from a single texture upload.
   * Caller is responsible for closing both VideoFrames after encoding.
   */
  splitToVideoFrames(
    sourceCanvas: HTMLCanvasElement,
    timestampUs: number,
    durationUs: number
  ): { rgbFrame: VideoFrame; alphaFrame: VideoFrame } {
    if (this.ready && this.gl && this.program && this.texture) {
      const gl = this.gl;
      gl.viewport(0, 0, this.width, this.height);
      gl.useProgram(this.program);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);
      if (this.uTexLoc) gl.uniform1i(this.uTexLoc, 0);

      if (this.vao && this.isWebGL2) {
        (gl as WebGL2RenderingContext).bindVertexArray(this.vao);
      } else {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
        const posLoc = gl.getAttribLocation(this.program, 'a_pos');
        if (posLoc >= 0) {
          gl.enableVertexAttribArray(posLoc);
          gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
        }
      }

      // Pass 1: RGB
      if (this.uModeLoc) gl.uniform1i(this.uModeLoc, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const rgbFrame = new VideoFrame(this.glCanvas, {
        timestamp: timestampUs,
        duration: durationUs
      });

      // Pass 2: Alpha (reuses already-uploaded GPU texture)
      if (this.uModeLoc) gl.uniform1i(this.uModeLoc, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const alphaFrame = new VideoFrame(this.glCanvas, {
        timestamp: timestampUs,
        duration: durationUs
      });

      if (this.vao && this.isWebGL2) {
        (gl as WebGL2RenderingContext).bindVertexArray(null);
      }
      return { rgbFrame, alphaFrame };
    }

    // Rare CPU fallback when WebGL is completely disabled
    return this.splitFallbackCpu(sourceCanvas, timestampUs, durationUs);
  }

  private splitFallbackCpu(
    sourceCanvas: HTMLCanvasElement,
    timestampUs: number,
    durationUs: number
  ): { rgbFrame: VideoFrame; alphaFrame: VideoFrame } {
    if (!this.fallbackSrcCanvas) {
      this.fallbackSrcCanvas = document.createElement('canvas');
      this.fallbackSrcCanvas.width = this.width;
      this.fallbackSrcCanvas.height = this.height;
      this.fallbackSrcCtx = this.fallbackSrcCanvas.getContext('2d', { alpha: true, willReadFrequently: true });

      this.fallbackRgbCanvas = document.createElement('canvas');
      this.fallbackRgbCanvas.width = this.width;
      this.fallbackRgbCanvas.height = this.height;
      this.fallbackRgbCtx = this.fallbackRgbCanvas.getContext('2d', { alpha: false });
      this.fallbackRgbImg = this.fallbackRgbCtx!.createImageData(this.width, this.height);

      this.fallbackAlphaCanvas = document.createElement('canvas');
      this.fallbackAlphaCanvas.width = this.width;
      this.fallbackAlphaCanvas.height = this.height;
      this.fallbackAlphaCtx = this.fallbackAlphaCanvas.getContext('2d', { alpha: false });
      this.fallbackAlphaImg = this.fallbackAlphaCtx!.createImageData(this.width, this.height);
    }

    const srcCtx = this.fallbackSrcCtx!;
    srcCtx.clearRect(0, 0, this.width, this.height);
    srcCtx.drawImage(sourceCanvas, 0, 0, this.width, this.height);
    const raw = srcCtx.getImageData(0, 0, this.width, this.height).data;
    const rOut = this.fallbackRgbImg!.data;
    const aOut = this.fallbackAlphaImg!.data;

    for (let p = 0; p < raw.length; p += 4) {
      const a = raw[p + 3];
      if (a > 0) {
        rOut[p] = raw[p];
        rOut[p + 1] = raw[p + 1];
        rOut[p + 2] = raw[p + 2];
      } else {
        rOut[p] = 0;
        rOut[p + 1] = 0;
        rOut[p + 2] = 0;
      }
      rOut[p + 3] = 255;
      aOut[p] = a;
      aOut[p + 1] = a;
      aOut[p + 2] = a;
      aOut[p + 3] = 255;
    }

    this.fallbackRgbCtx!.putImageData(this.fallbackRgbImg!, 0, 0);
    this.fallbackAlphaCtx!.putImageData(this.fallbackAlphaImg!, 0, 0);

    const rgbFrame = new VideoFrame(this.fallbackRgbCanvas!, { timestamp: timestampUs, duration: durationUs });
    const alphaFrame = new VideoFrame(this.fallbackAlphaCanvas!, { timestamp: timestampUs, duration: durationUs });
    return { rgbFrame, alphaFrame };
  }

  dispose(): void {
    if (this.gl) {
      if (this.texture) {
        try {
          this.gl.deleteTexture(this.texture);
        } catch {
          // ignore
        }
      }
      if (this.vbo) {
        try {
          this.gl.deleteBuffer(this.vbo);
        } catch {
          // ignore
        }
      }
      if (this.program) {
        try {
          this.gl.deleteProgram(this.program);
        } catch {
          // ignore
        }
      }
      const ext = this.gl.getExtension('WEBGL_lose_context');
      if (ext) ext.loseContext();
    }
    this.gl = null;
    this.ready = false;
    this.glCanvas.width = 1;
    this.glCanvas.height = 1;
  }
}
