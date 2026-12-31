# Scene Contract v2 (AI Authoring Guide)

SnoAkari Motion Studio 不对创意渲染设限：你可以自由使用原生 **Canvas 2D**、**WebGL2 / GLSL**、**Web Audio** 或任意第三方图形数学库，但**不要**在场景里编写播放器、时间轴、表单 UI 或导出逻辑。

---

## 1. 推荐格式：模块化 TS/JS 场景（支持原地 HMR）

在 `workspace/scenes/<scene-id>/` 下创建 `index.ts`（可按需拆分为 `shots/*.ts`、`shaders/*.glsl?raw`、`utils/*.ts`）：

```ts
import { defineScene } from '@snoakari/core';

export default defineScene({
  meta: {
    id: 'my-scene',
    name: { en: 'My Scene', zh: '我的场景' },
    category: { en: 'Title', zh: '标题' },
    description: { en: 'Short note', zh: '简短说明' },
    width: 1920,
    height: 1080,
    defaultDuration: 5.0,
    minDuration: 0.5,
    maxDuration: 3600,
    defaultLoop: false
  },

  // 声明式参数面板（短片/MV 可留空 []）
  // 支持: text | textarea | number | range | select | color | checkbox | image | audio | font | video | subtitle
  schema: [
    { key: 'title', label: { en: 'Title', zh: '主标题' }, type: 'text', default: 'HELLO' },
    { key: 'accent', label: { en: 'Accent', zh: '强调色' }, type: 'color', default: '#a5b4fc' },
    { key: 'clip', label: { en: 'Video Clip', zh: '视频素材' }, type: 'video', default: '' },
    { key: 'subs', label: { en: 'Subtitles', zh: '字幕 (.srt)' }, type: 'subtitle', default: '' }
  ],

  // 可选：场景挂载时初始化一次自定义 WebGL2 / FBO / 缓存
  async init(env) {},

  // 可选：离线导出或异步资源就绪钩子（确保首帧无空白/闪烁）
  async prepareFrame(t, duration, params, lib) {
    // 图片: await lib.ensureImage(String(params.logo || ''));
    // 自定义时间映射的视频抽帧: await lib.prepareVideoFrame(String(params.clip || ''), t * 0.5, { loop: true });
    // 字幕与音频分析: await lib.subtitles.ensureSubtitles(String(params.subs || ''));
  },

  // 必填：确定性按 t 渲染（使用 lib.prng(seed) 替代 Math.random()）
  render(ctx, t, duration, params, lib) {
    // 视频帧可直接画入 Canvas 2D 或作为 WebGL2 sampler2D uniform 传入:
    // const vf = lib.getVideoFrame(String(params.clip || ''), t);
    // 确定性离线音频包络与 32 段 FFT 频谱:
    // const { rms, bass, mid, treble, flux, bands } = lib.audio.sample(t);
    // 字幕时间锚点查询:
    // const activeSub = lib.subtitles.getActiveCue(String(params.subs || ''), t);
  },

  // 可选：程序化音效或导入音频排程（始终相对 startTime 排程并接入 dest）
  scheduleAudio(audioCtx, dest, startTime, duration, params, sfx) {},

  // 可选：切场景或 HMR 热更新时释放自定义资源（lib 创建的 WebGL 层会自动回收）
  dispose() {}
});
```

---

## 2. 超长视频编排：`defineSequence` + `Shot` 模块（10~60 分钟）

对于多镜头短片、解说长片或 MV，可使用 `defineSequence(...)` 将整片拆分为独立 `ShotModule`（每个镜头拥有独立 `WebGLResourceScope`，离开时间窗自动 `dispose` 释放显存），并原生支持转场（`cut` / `crossfade` / `fade-black`）、全局音轨分块离线渲染与 SRT 字幕锚点：

```ts
import { defineSequence } from '@snoakari/core';

export default defineSequence({
  meta: {
    id: 'my-long-film',
    name: { en: 'Long Film', zh: '长片示例' },
    width: 1920,
    height: 1080
  },
  audioTracks: [
    { id: 'bgm', source: 'asset://aud_xxx', gain: 0.7, loop: true, fadeOut: 2.0, analyze: true },
    { id: 'vo', source: 'param:voiceover', start: 1.5, gain: 1.0 }
  ],
  subtitles: 'param:srt',
  shots: [
    {
      id: 'intro',
      name: { en: 'Intro', zh: '开场' },
      duration: 8,
      render(ctx, localT, shotDur, params, lib, shot) {
        const beat = lib.audio.sample(shot.globalTime, 'bgm').bass;
        // 仅在命中该镜头时挂载与渲染，离开时间窗自动回收 WebGL2 资源
      }
    },
    {
      id: 'main',
      name: { en: 'Main', zh: '主段落' },
      duration: 24,
      transitionIn: { type: 'crossfade', duration: 0.8 },
      assets: { videos: ['param:footage'] },
      render(ctx, localT, shotDur, params, lib) {
        const vf = lib.getVideoFrame(String(params.footage || ''), localT);
        if (vf) ctx.drawImage(vf, 0, 0, lib.width, lib.height);
      }
    }
  ],
  renderOverlay(ctx, t, duration, params, lib) {
    const cue = lib.subtitles.getActiveCue(String(params.srt || ''), t);
    if (cue) {
      // 在所有镜头上方叠加统一字幕 / 水印 / HUD
    }
  }
});
```

---

## 3. 向后兼容：旧版单文件 `scene.js`

直接将旧版 `canvas-motion-studio` 的 `<scene-id>/scene.js`（以及可选 `assets/*.js`）放入 `workspace/scenes/<scene-id>/`，宿主会自动通过兼容层载入 `window.CanvasMotionStudio.register(...)`，无需修改旧代码。

---

## 4. 本地工作区 API（供 Agent 查询）

- `GET /api/scenes`：查询当前已发现的场景列表
- `GET /api/assets?kind=image|audio|font|video|subtitle`：查询已上传到磁盘素材库的资产与 `asset://<id>` 引用（`/api/assets/:id/raw` 支持流式 `Range` 与 `HEAD`）
- `GET /api/state` & `GET /api/presets`：读取当前工作台参数、参考底片配置与命名预设
- `GET /api/capabilities` & `GET /api/exports`：查询本机 FFmpeg/ProRes 能力与最近导出列表
- 语法校验：`npm run scene:check`
