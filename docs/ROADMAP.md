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

### V2.2 · 纯引擎长片底座（共享 WebGL2 上下文池 + 分块长音频 + 离线频谱与字幕）
- [x] **回归唯一纯粹入口 `defineScene`**（已移除强行规定分镜与转场的 `defineSequence` / `ShotModule` 框架，彻底解放 AI 自主导演一镜到底、Morph 与自定义转场）：
  - `WebGLResourceScope` 将 `createShaderLayer` 自动池化至单一共享 WebGL2 上下文（支持离屏多 Pass 快照），从底层根治浏览器 ~16 上下文上限；
  - `defineScene` 原生支持可选声明式 `audioTracks`（**30s 分块流式离线渲染**与超长片任意时间点实时 Seek）及纯展示用可选时间轴书签 `meta.markers`；
  - 支持离线确定性 60Hz 音频包络/32 段 FFT 频谱（`lib.audio`）、SRT 字幕锚点（`lib.subtitles`）及 `studio-cli audio analyze` 毫秒级节拍/停顿结构分析。

### V2.2.5 · 模块化本地工作台与前端全面重构（已于 `v1.3.0` 完成）
- [x] **统一领域模型与对称模块化存储**：确立 `项目 (Project)` / `公共区 (Common)` / `片段 (Clip)` / `资源 (Resource)` 架构，物理收拢为 `workspace/projects/<id>/`（内含 `project.json`、`clips/<id>/.studio/` 预设记忆、专属 `resources/`）与完全对称的 `workspace/common/`，并内置一次性旧目录自动平滑迁移。
- [x] **双层资源协议与零断链迁移**：`asset://project/<projectId>/<id>` + `asset://common/<id>`（兼容旧 `asset://<id>`），支持流式大文件上传、视频自动封面、一键提升为公共资源（自动重写引用）、跨项目移动片段自动携带专属资源。
- [x] **单片段 / 整项目自由打包导入导出**：基于 `fflate` 实现自包含 `.zip` 归档（独立勾选含/不含预设 × 含/不含关联资源，自动收集并去重还原项目与公共资源）。
- [x] **现代前端工作台重构**：引入 Tailwind CSS v4 + Radix UI + Lucide，拆分 Zustand Store，实现可拖拽改宽/折叠的左侧「项目 / 片段 / 双层资源库」面板（支持资源拖拽绑定参数与底片）、画布缩放/平移/参考线、独立导出弹窗、参数分组与撤销重做、`Ctrl+K` 快速切换、底部持久化 AI 报错诊断栏（一键复制上下文给 AI），并同步升级 `studio-cli` 与分层 Skill。

### V2.2.6 · 独立「合成站 (Compose Station)」多轨叠层合片台（已于 `v1.4.0` 完成）
- [x] **顶栏双工作区架构（「壳彻底分离，内核 100% 共享」）**：顶栏切换 `片段工坊 (Clip Workshop)` 与 `合成站 (Compose Station)`，零侵入纯 `defineScene` 创作契约；合成站采用上三栏（双源素材池 + 监视器 + 实例属性台）+ 下方 100% 通栏多轨时间轴格局。
- [x] **面向拓展的 `Track → Item` 轨道模型与宿主编译器**：`@snoakari/core` 新增 `createCompositionScene()`，将声明式合成 JSON 编译为标准 `SceneSpec`，实现懒激活子 `SceneHost` LRU（上限 8）、离屏 2D 画布池（严格隔离 `destination-out` 镂空不穿透下层画面）、30s 分块安全混音（含旧版短音效预渲切片 + 视频原声 + 独立音轨），原生零冗余复用全部 7 种导出格式（单条 MP4 成片或隐藏底层直出单条 ProRes 4444 / WebM Alpha 透明总轨）。
- [x] **高效率多轨交互与全链路集成**：同片段多实例复用独立改参/套预设、拖拽磁吸、跨轨移动、左右修剪、播放头切分（`S`）、60fps 零重渲染瞬态播放头、移动片段/提升资源自动重写合成引用、`.zip` 整项目打包自动携带合成，并扩展 `studio-cli compose` 与 `snapshot/render compose:...`。

### V2.3 · 可选本机 FFmpeg 后端与分段缓存拼接
- [x] 探测本机（或一键下载工作区便携版）FFmpeg，免重启即时解锁 **ProRes 4444 (.mov 透明 BT.709)** 与调色板优化透明 **GIF** 导出；
- [ ] 超长片按时间段编码 + 哈希缓存 + `ffmpeg -f concat -c copy` 增量重渲无损秒合；
- [ ] 非常规编码视频自动生成轻代理（Proxy）供流畅预览。

### V2.4 · Agent 协作闭环与桌面应用形态
- [x] 扩展 Agent 专用 CLI / 实时遥测与视觉自检通道（`studio-cli.mjs snapshot` 关键帧拼图/单帧快照 + 像素覆盖率、`live` 实时读取播放头与运行时报错、`render` 命令行触发导出、单帧 PNG 与多预设/多片段批量导出、A-B 区间循环与倍速、片段克隆）。
- [ ] 协议稳定后，在 `StudioBridge` 抽象层之上按跨平台渲染一致性需求封装桌面应用（Electron 保障 Win/Mac Chromium WebCodecs 一致性，或 Tauri v2 搭配 FFmpeg 后端）。
