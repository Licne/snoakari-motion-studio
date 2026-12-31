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

### V2.2.5 · 模块化本地工作台与前端全面重构（已于 `v1.3.0` 完成）
- [x] **统一领域模型与对称模块化存储**：确立 `项目 (Project)` / `公共区 (Common)` / `片段 (Clip)` / `资源 (Resource)` 架构，物理收拢为 `workspace/projects/<id>/`（内含 `project.json`、`clips/<id>/.studio/` 预设记忆、专属 `resources/`）与完全对称的 `workspace/common/`，并内置一次性旧目录自动平滑迁移。
- [x] **双层资源协议与零断链迁移**：`asset://project/<projectId>/<id>` + `asset://common/<id>`（兼容旧 `asset://<id>`），支持流式大文件上传、视频自动封面、一键提升为公共资源（自动重写引用）、跨项目移动片段自动携带专属资源。
- [x] **单片段 / 整项目自由打包导入导出**：基于 `fflate` 实现自包含 `.zip` 归档（独立勾选含/不含预设 × 含/不含关联资源，自动收集并去重还原项目与公共资源）。
- [x] **现代前端工作台重构**：引入 Tailwind CSS v4 + Radix UI + Lucide，拆分 Zustand Store，实现可拖拽改宽/折叠的左侧「项目 / 片段 / 双层资源库」面板（支持资源拖拽绑定参数与底片）、画布缩放/平移/参考线、独立导出弹窗、参数分组与撤销重做、`Ctrl+K` 快速切换、底部持久化 AI 报错诊断栏（一键复制上下文给 AI），并同步升级 `studio-cli` 与分层 Skill。

### V2.3 · 可选本机 FFmpeg 后端与分段缓存拼接
- [x] 探测本机（或一键下载工作区便携版）FFmpeg，免重启即时解锁 **ProRes 4444 (.mov 透明 BT.709)** 与调色板优化透明 **GIF** 导出；
- [ ] 超长片按 Shot 分段编码 + 哈希缓存 + `ffmpeg -f concat -c copy` 增量重渲无损秒合；
- [ ] 非常规编码视频自动生成轻代理（Proxy）供流畅预览。

### V2.4 · Agent 协作闭环与桌面应用形态
- [x] 扩展 Agent 专用 CLI / 实时遥测与视觉自检通道（`studio-cli.mjs snapshot` 关键帧拼图/单帧快照 + 像素覆盖率、`live` 实时读取播放头与运行时报错、`render` 命令行触发导出、单帧 PNG 与多预设/多片段批量导出、A-B 区间循环与倍速、片段克隆）。
- [ ] 协议稳定后，在 `StudioBridge` 抽象层之上按跨平台渲染一致性需求封装桌面应用（Electron 保障 Win/Mac Chromium WebCodecs 一致性，或 Tauri v2 搭配 FFmpeg 后端）。
