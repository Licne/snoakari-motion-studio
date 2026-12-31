# Scene Contract v2 (AI Authoring Guide)

SnoAkari Motion Studio 不对创意渲染设限：你可以自由使用原生 **Canvas 2D**、**WebGL2 / GLSL**、**Web Audio** 或任意第三方图形数学库，但**不要**在场景里编写播放器、时间轴、表单 UI 或导出逻辑。

---

## 1. 唯一创作契约：`defineScene`（模块化 TS/JS，支持原地 HMR）

在 `workspace/projects/<project-id>/clips/<clip-id>/`（或公共区 `workspace/common/clips/<clip-id>/`）下创建 `index.ts`（可自由拆分为任意普通 `.ts`、`shaders/*.glsl?raw`、`utils/*.ts` 模块）：

> **设计原则**：只有中间参数层（`meta` + `schema`）由 Studio 规范；渲染与音频核心直接暴露浏览器最原本的 **Canvas 2D**、**WebGL2 / GLSL**（`createShaderLayer` 底层自动共享单一 WebGL2 上下文池，写几十个 Shader 也不会触及 16 上下文上限）与 **Web Audio**，不规定任何分镜或转场框架。

```ts
import { defineScene } from '@snoakari/core';

export default defineScene({
  meta: {
    id: 'my-clip',
    name: { en: 'My Clip', zh: '我的片段' },
    category: { en: 'Title', zh: '标题' },
    description: { en: 'Short note', zh: '简短说明' },
    width: 1920,
    height: 1080,
    defaultDuration: 5.0,
    minDuration: 0.5,
    maxDuration: 3600,
    defaultLoop: false,
    // 可选：纯展示用的时间轴书签，仅方便审片跳转，不影响渲染逻辑
    markers: [
      { time: 0, label: { en: 'Intro', zh: '开场' } }
    ]
  },

  // 声明式参数面板（短片/PV 可留空 [] 或仅暴露核心调参项）
  // 支持: text | textarea | number | range | select | color | checkbox | image | audio | font | video | subtitle
  schema: [
    { key: 'title', label: { en: 'Title', zh: '主标题' }, type: 'text', default: 'HELLO' },
    { key: 'accent', label: { en: 'Accent', zh: '强调色' }, type: 'color', default: '#a5b4fc' },
    { key: 'clip', label: { en: 'Video Clip', zh: '视频素材' }, type: 'video', default: '' },
    { key: 'subs', label: { en: 'Subtitles', zh: '字幕 (.srt)' }, type: 'subtitle', default: '' }
  ],

  // 可选：声明式长音频轨（BGM / 配音），自动支持 30 秒分块流式离线导出、任意 Seek 与 lib.audio 离线分析
  audioTracks: [
    // { id: 'bgm', source: 'asset://common/aud_xxx', gain: 0.85, fadeIn: 1.0, fadeOut: 2.0, analyze: true }
  ],

  // 可选：片段挂载时初始化一次自定义 WebGL2 / FBO / 缓存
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

  // 可选：原生 Web Audio 排程（始终相对 startTime 排程并接入 dest；长片亦可提供 scheduleAudioWindow）
  scheduleAudio(audioCtx, dest, startTime, duration, params, sfx) {},

  // 可选：切片段或 HMR 热更新时释放自定义资源（lib 创建的 WebGL 层会自动回收）
  dispose() {}
});
```

---

## 2. 长片与复杂多 Shader 创作说明

- **自由模块化与无限制导演**：无论 5 秒标题还是多分钟长片，均使用唯一的 `defineScene`。AI 完全掌控连续时间轴 `t`，可自由实现一镜到底、共享虚拟相机、粒子/几何 Morph、双缓冲自定义 GLSL 转场或干脆利落的节拍硬切，代码可按普通 `.ts` / `.glsl` 模块自由组织并享原地 HMR。
- **共享 WebGL2 上下文池**：`lib.createShaderLayer(fragSrc, { key })` 底层自动将所有片段着色器池化至单一共享 WebGL2 上下文（调用 `renderTo(null)` 时自动快照到独立 2D 画布以支持多 Pass 纹理串联），彻底消除浏览器 ~16 个 WebGL 上下文上限。
- **长音频与精细节拍对齐**：使用 `audioTracks` 或 `scheduleAudioWindow` 自动启用 30 秒分块流式离线渲染与任意时间点 Seek；配合 `studio-cli.mjs audio analyze <asset://...>` 可在创作前提取 ±16ms 精度的 `bpm / beats / onsets / sections / silences` 时间锚点。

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
