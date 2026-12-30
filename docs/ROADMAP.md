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

## V2 规划与锁定技术方向（按优先级推进）

### V2.1 · 视频组件与舞台底片（Video Input & Reference Backdrop）
- **双使用场景**：
  1. 舞台参考底片（预览对位用，默认不导出，支持勾选合并导出）；
  2. `schema` 新增 `type: 'video'` 字段 + `lib.getVideoFrame(ref, t)`（可画进 Canvas 2D 或上传为 WebGL `sampler2D` 纹理）。
- **锁定技术选型**：
  - 实时预览走同源 `<video>`（配合 `requestVideoFrameCallback`）；
  - 离线导出**严禁**依赖 `<video>.currentTime` seek，必须使用 **`mediabunny` + WebCodecs `VideoDecoder`** 帧精确抽帧并提取音轨混音。

### V2.2 · 超长视频直出（Shot + 轻量 Sequence 编排）
- 顶层引入轻量 `Sequence` 清单，将 10~60 分钟长片拆分为独立 `Shot` 模块（每个 5~30s）：
  - 实时预览**懒激活**当前时间 `t` 命中的 1~2 个 Shot，确保长片预览零卡顿；
  - 音频支持分块离线渲染与全局配音/BGM/SRT 时间锚点对齐；
  - 支持离线确定性音频包络/FFT 频谱数据注入 `lib.audio`。

### V2.3 · 可选本机 FFmpeg 后端与分段缓存拼接
- 探测本机（或后续桌面 Sidecar）FFmpeg：
  - 一键直出 **ProRes 4444 (.mov 透明)** 与高规格 MP4 (H.264/HEVC)；
  - 超长片按 Shot 分段编码 + 哈希缓存 + `ffmpeg -f concat -c copy` 增量重渲无损秒合；
  - 非常规编码视频自动生成轻代理（Proxy）供流畅预览。

### V2.4 · Agent 协作闭环与桌面应用形态
- 基于 `packages/server` 扩展 Agent 专用 CLI / MCP 接口（`validate`、`snapshot` 关键帧拼图自检、读取人类在 UI 中调好的现场参数与播放头）。
- 协议稳定后，在 `StudioBridge` 抽象层之上按跨平台渲染一致性需求封装桌面应用（Electron 保障 Win/Mac Chromium WebCodecs 一致性，或 Tauri v2 搭配 FFmpeg 后端）。
