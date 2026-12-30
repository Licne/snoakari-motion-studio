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
  // 支持: text | textarea | number | range | select | color | checkbox | image | audio | font
  schema: [
    { key: 'title', label: { en: 'Title', zh: '主标题' }, type: 'text', default: 'HELLO' },
    { key: 'accent', label: { en: 'Accent', zh: '强调色' }, type: 'color', default: '#a5b4fc' }
  ],

  // 可选：场景挂载时初始化一次自定义 WebGL2 / FBO / 缓存
  async init(env) {},

  // 可选：离线导出或异步资源就绪钩子（确保首帧无空白/闪烁）
  async prepareFrame(t, duration, params, lib) {
    // 例如: await lib.ensureImage(String(params.logo || ''));
  },

  // 必填：确定性按 t 渲染（使用 lib.prng(seed) 替代 Math.random()）
  render(ctx, t, duration, params, lib) {
    // 使用 ctx、lib.width、lib.height、lib.scaleRef、lib.createShaderLayer(...) 等
  },

  // 可选：程序化音效或导入音频排程（始终相对 startTime 排程并接入 dest）
  scheduleAudio(audioCtx, dest, startTime, duration, params, sfx) {},

  // 可选：切场景或 HMR 热更新时释放自定义资源（lib 创建的 WebGL 层会自动回收）
  dispose() {}
});
```

---

## 2. 向后兼容：旧版单文件 `scene.js`

直接将旧版 `canvas-motion-studio` 的 `<scene-id>/scene.js`（以及可选 `assets/*.js`）放入 `workspace/scenes/<scene-id>/`，宿主会自动通过兼容层载入 `window.CanvasMotionStudio.register(...)`，无需修改旧代码。

---

## 3. 本地工作区 API（供 Agent 查询）

- `GET /api/scenes`：查询当前已发现的场景列表
- `GET /api/assets?kind=image|audio|font`：查询已上传到磁盘素材库的资产与 `asset://<id>` 引用
- `GET /api/state` & `GET /api/presets`：读取当前工作台参数与命名预设
- `GET /api/capabilities` & `GET /api/exports`：查询本机 FFmpeg/ProRes 能力与最近导出列表
- 语法校验：`npm run scene:check`
