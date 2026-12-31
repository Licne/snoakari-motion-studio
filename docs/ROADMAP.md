# SnoAkari Motion Studio · Roadmap & Locked Technical Decisions

本文件记录已达成的 V1 基线与后续 V2+ 演进方向，避免多设备、多 Agent 协作时重复讨论或推翻已验证的技术选型。

---

## V1.0.0（已完成基线）

- [x] `npm workspaces` 三包分层（`@snoakari/core` / `@snoakari/server` / `@snoakari/studio`）
- [x] Scene Contract v2（多文件 TS/GLSL、可选 `init` / `prepareFrame` / `dispose`、原地 HMR）+ 旧版 `scene.js` 100% 兼容
- [x] Dirty-Flag 按需渲染（暂停态 0 帧空转）+ 场景隔离 `WebGLResourceScope`
- [x] 磁盘化素材库（SHA-256 去重、`asset://<id>`、字体持久化）与磁盘化预设（含自动 WebP 缩略图）
- [x] GPU Shader Alpha 拆分 + 硬件优先 WebCodecs + `mediabunny` 流式直接落盘（WebM / WAV / PNG 序列目录）+ 资源管理器定位

---

## V1.1.0（视频导出引擎升级）

- [x] **MP4 直出（H.264 / H.265 + AAC/Opus）**：基于 `mediabunny` `Mp4OutputFormat` + 硬件加速 WebCodecs + `StreamTarget` 零内存堆积流式落盘
- [x] **完整导出参数控制**：帧率（24 / 25 / 30 / 60 fps）、画质档位（草稿 / 高画质 / 母带）、导出倍率（0.5x / 1x / 2x）与入/出点区间裁剪导出
- [x] **防后台降频**：采用 `MessageChannel` + Web Worker 定时让出替代 `setTimeout(0)`，切后台标签页导出依然满速
- [x] **可选本机 FFmpeg ProRes 4444 管道**：自动探测本机 `ffmpeg` / `FFMPEG_PATH`，解锁 10-bit 无损透明 `.mov` 流式导出
- [x] **导出历史与用户素材 Git 隔离**：新增最近导出列表（定位/删除），`.gitignore` 严格排除所有用户自定义场景、素材、预设与导出产物

---

## V2 规划与锁定技术方向（按优先级推进）

### V2.1 · 视频组件与舞台底片（Video Input & Reference Backdrop）（已于 `v1.2.0` 完成）
- [x] **双使用场景**：
  1. 舞台参考底片（支持视频/图片、不透明度/适配/偏移/循环/静音，默认仅预览对位不导出，支持勾选「合并导出」并混入底片原声）；
  2. `schema` 新增 `type: 'video'` 字段 + `lib.getVideoFrame(ref, t)` / `lib.prepareVideoFrame(...)`（原生支持 Canvas 2D 绘制与 WebGL2 `sampler2D` 纹理上传）。
- [x] **锁定技术选型落地**：
  - 实时预览走同源 `<video>`（配合服务端流式 HTTP `Range 206` 与 `requestVideoFrameCallback`）；
  - 离线导出严格不依赖 `<video>.currentTime` seek，采用 **`mediabunny` (`CanvasSink` + `AudioBufferSink`) + WebCodecs `VideoDecoder`** 帧精确抽帧并提取视频音轨混音。

### V2.2 · 超长视频直出（Shot + 轻量 Sequence 编排）（已于 `v1.2.0` 完成）
- [x] 顶层引入轻量 `defineSequence(...)` 清单，将 10~60 分钟长片拆分为独立 `ShotModule`（内置 `cut` / `crossfade` / `fade-black` 转场与工作台分镜时间轴条）：
  - 实时预览与导出**懒激活 / 自动回收**当前时间 `t` 命中的 1~2 个 Shot 及其独立 `WebGLResourceScope`；
  - 音频支持 **30s 分块流式离线渲染**、超长片任意时间点实时 seek 播放（`scheduleAudioWindow`），以及全局配音/BGM/SRT（`type: 'subtitle'` + `lib.subtitles`）时间锚点对齐；
  - 支持离线确定性 60Hz 音频包络与 32 段对数 FFT 频谱分析注入 `lib.audio`。

### V2.3 · 可选本机 FFmpeg 后端与分段缓存拼接
- 探测本机（或后续桌面 Sidecar）FFmpeg：
  - 一键直出 **ProRes 4444 (.mov 透明)** 与高规格 MP4 (H.264/HEVC)；
  - 超长片按 Shot 分段编码 + 哈希缓存 + `ffmpeg -f concat -c copy` 增量重渲无损秒合；
  - 非常规编码视频自动生成轻代理（Proxy）供流畅预览。

### V2.4 · Agent 协作闭环与桌面应用形态
- 基于 `packages/server` 扩展 Agent 专用 CLI / MCP 接口（`validate`、`snapshot` 关键帧拼图自检、读取人类在 UI 中调好的现场参数与播放头）。
- 协议稳定后，在 `StudioBridge` 抽象层之上按跨平台渲染一致性需求封装桌面应用（Electron 保障 Win/Mac Chromium WebCodecs 一致性，或 Tauri v2 搭配 FFmpeg 后端）。
