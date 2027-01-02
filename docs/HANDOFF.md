# Multi-Device Handoff Notes

> 每次跨设备切换或阶段收工前，更新本文件底部状态并推送，新设备 `git pull` 后直接从这里接力。

## Current Status

- **Active Branch**: `main`
- **Latest Version**: `v1.4.0`（AGPL-3.0，Public；配套 Skill `v1.8.0`）
- **Working State**: Clean，全量通过 `npm run check`

## Recently Completed

- 完成 **`v1.4.0`（独立「合成站 Compose Station」多轨叠层合片台）**：
  - **顶栏双工作区切换（「壳分离，内核共享」）**：顶栏新增 `片段工坊` \| `合成站` 双模式切换；片段工坊保持极简专注单片段开发，合成站提供独立上三栏（合成列表 + 片段/资源双源拖放池 | 纯净监视器 | 选中项时间/变换/音量 + 复用 `FieldRow` 的单实例独立参数与预设套用）+ 下方 100% 通栏可调高多轨时间轴。
  - **纯宿主 `Track → Item` 编译内核（`@snoakari/core`）**：新增 [compositionHost.ts](../packages/core/src/runtime/compositionHost.ts) `createCompositionScene()`，将 `workspace/projects/<id>/compositions/*.json` 动态编译为标准 `SceneSpec`，通过子 `SceneHost` LRU 懒激活、离屏画布池隔离（`destination-out` 主框镂空完美穿透露出底层实机画面）、传统 `scheduleAudio` 片段预渲切片与 30s 窗口混音 + 多实例视频预览同步，零重复复用现有全部 7 种导出格式（直接出成片 MP4，或隐藏底层轨道一键合并导出单条 ProRes 4444 / WebM Alpha 透明总轨）。
  - **高效率时间轴与全链路闭环**：支持拖拽磁吸（吸附 `0s`/播放头/相邻边）、同类型跨轨拖拽、左右手柄裁剪（自动补偿音视频 `mediaOffset`）、`S` 快捷键在播放头切分、轨道显隐/静音/独奏/锁定/上下层级调整、60fps 零 React 重渲染瞬态播放头、Undo/Redo 与防抖落盘；服务端 [compositions.ts](../packages/server/src/compositions.ts) 支持跨项目移动片段/提升资源时自动重写合成引用、`.zip` 项目包自动携带合成；`studio-cli.mjs` 与配套 Skill（`v1.8.0`）新增 `compose` 完整原子命令及 `snapshot`/`render compose:<scopeKey>`。

- 完成 **`v1.3.0`（模块化项目/双层资源存储 + 前端工作台全面重构 + 自由打包导入导出 + AI CLI 升级）**：
  - **北极星原则与统一用语**：确立「最大化释放 AI 创意、绘制代码与审美能力，不分散注意力」为核心准则，统一 `项目 (Project)` / `公共区 (Common)` / `片段 (Clip)` / `资源 (Resource)` 用语；所有结构复杂度由 Server + `studio-cli` + UI 吸收。
  - **对称模块化本地存储**：升级为 `workspace/projects/<id>/`（含 `project.json`、`clips/<id>/.studio/` 预设与记忆、本项目专属 `resources/`）+ 对称的 `workspace/common/`（公共片段与公共资源），启动时自动一次性迁移旧版 `workspace/scenes/`、`assets/`、`presets/`；内置示例 `demo-snoakari` 迁入 `workspace/common/clips/demo-snoakari/`。
  - **双层资源协议 & 防断链**：新增 `asset://project/<projectId>/<id>` 与 `asset://common/<id>`（兼容旧 `asset://<id>`）；上传升级为流式落盘 + 视频自动 WebP 封面；支持「设为公共资源（自动重写引用）」与「跨项目移动片段（自动携带专属资源与 `.studio/` 预设）」。
  - **单片段 / 整项目自由打包导入导出**：基于 `fflate` 实现 `.zip` 归档，自由组合「单片段 / 整项目 × 含/不含预设 × 含/不含关联资源」，导入时自动还原项目专属资源并哈希去重合并公共资源。
  - **现代前端工作台重构**：引入 Tailwind CSS v4 + Radix UI + Lucide，重构模块化 Store（含参数 Undo/Redo），实现可拖拽调宽/折叠的左侧「项目切换 / 片段 / 双层资源库（支持拖拽绑定参数与底片）」、支持缩放/平移/安全框与 `Space` 播放暂停 + `←/→` 逐帧的舞台、独立 Export 弹窗、`Ctrl+K` 快捷切换与底部持久化 AI 报错诊断条（一键复制上下文给 AI）。
  - **AI Skill & CLI 同步**：`studio-cli.mjs` 升级完整项目/片段/资源/打包原子命令；`SKILL.md` 保持精简聚焦创作，项目管理命令拆入按需加载的 `references/project-ops.md`。
- 完成 **界面字号缩放、偏好设置面板与 FFmpeg 一键安装 / ProRes 4444 优化**：
  - **可缩放排版体系**：修复 `studio.css` 根字号缩水问题并将全站组件迁移至 `rem`（`--ui-scale` 支持 `85% ~ 140%` 自由调节与快捷档位，侧栏宽度等比联动且持久化至 `workspace/state.json`）。
  - **偏好设置面板（`Ctrl+,`）**：整合字号缩放实时预览、语言、默认预览画质/舞台背景、侧栏重置、快捷键速查与 FFmpeg 工具管理。
  - **FFmpeg 一键安装与热探测**：服务端新增 `FfmpegManager`，支持一键下载官方便携版至 `workspace/.tools/ffmpeg/`（仅提取单个可执行文件、自动适配 Windows 系统代理、免管理员权限、免重启即时解锁），同时兼容系统 `PATH` / `FFMPEG_PATH` / WinGet 兜底与手动指定路径；导出弹窗未解锁时支持一键直达配置。
  - **ProRes 4444 色彩准确度与引导**：补齐 BT.709 色彩矩阵/色域标签与 16-bit Alpha 声明，导出弹窗选中 ProRes 4444 时提示使用剪辑软件或 VLC/PotPlayer 播放。
- 完成 **AI 视觉自检闭环 + 高频工作台体验包（`v1.4` 能力集）**：
  - **AI 视觉快照拼图与实时遥测闭环**：新增 `packages/server/src/agent.ts` 实时遥测与 SSE `agent-command` RPC 通道（含 2.5s Vite 重连宽限窗与多标签防重复认领），前端实现无感离屏渲染的 6 帧 Contact Sheet / 单帧快照生成器（含 `renderMs`、`nonEmptyPct` 像素覆盖率与运行时错误采集，自动落盘至已 gitignore 的 `workspace/.snapshots/`）；`studio-cli.mjs` 与配套 Skill 新增 `snapshot`、`live`/`diagnostics` 与 `render` 命令行导出。
  - **单帧 PNG / 透明 GIF / 批量导出**：扩展 `@snoakari/core` 与 `@snoakari/server` 导出管线，支持舞台工具栏一键保存全尺寸当前帧 PNG（`png-still`）、基于 FFmpeg 双阶段调色板优化的高质量透明 GIF（`gif`），以及 Export 弹窗「批量导出」标签页（支持当前片段多预设或当前项目多片段排队连续渲染）。
  - **时间轴与片段高频打磨**：新增播放倍速切换（`0.25x`~`2x`，快捷键 `[`/`]`）、舞台 `I`/`O`/`A-B` 区间高亮循环预览与导出联动，以及「克隆片段副本」（`POST /api/clips/duplicate` + UI 菜单 + CLI，自动重写 `meta.id` 与预设缩略图）。
- 完成 **音频体验升级 + AI 离线节拍/结构分析（`v1.5` 能力集）**，并在 `AGENTS.md` 固化「全局开发思维（Holistic Engineering）」：
  - **审片音频体验**：舞台底部播放栏新增快捷静音/音量弹出条（`M` 快捷键、4 档预设、拖拽解静音，兼容窄屏自动换行）；资源面板与属性栏 `audio` 字段支持点击直接试听与进度条点击定位，并与主舞台播放/导出/删除全局互斥；进度条轨道内嵌零空闲开销的 DPR 高清音频波形背景（复用 `LiveAudioPlayer` 预渲染缓存与离线 `AudioAnalysisTrack`）。
  - **AI 离线音频节拍与结构分析**：新增服务端 `ServerAudioAnalyzer`（`POST /api/audio/analyze`，FFmpeg 统一解码任意音视频音轨 + 纯 JS WAV 零依赖兜底 + LRU 缓存 + 1200s 内存护栏）与 `studio-cli.mjs audio analyze <asset://...|file>`，输出 ±16ms 瞬态重音/鼓点（`onsets`）、自相关 `bpm` + 置信度与相位对齐拍点（`beats`）、能量分段（`sections`）及口播/静音区间（`speechSegments` / `silences`）；保持 100% 比特原声直出（不加有延迟/染色的全局压缩器，不加限制 AI 创造力的程序化音效预设原语），并同步升级捆绑与全局 Skill 至 `v1.5.0`。
- 完成 **创作渲染核心彻底净化（移除 `defineSequence` 分镜框架，升级共享 WebGL2 上下文池）**：
  - **回归纯引擎哲学**：确立「只由我们规范中间参数层（`meta` + `schema`），非创作走外部接口，创作层只暴露最原本的原生引擎」；彻底移除 `defineSequence` / `ShotModule` / `transitionIn` 与 `sequence` 脚手架模板，创作契约回归唯一极简入口 `defineScene`。
  - **底层透明兜底长片瓶颈**：[webgl.ts](../packages/core/src/lib/webgl.ts) 升级为共享 WebGL2 上下文池（`createShaderLayer` 无论写多少个 Shader 只占 1 个 WebGL2 上下文，且支持 `renderTo(null)` 离屏 2D 快照多 Pass 串联）；[defineScene.ts](../packages/core/src/runtime/defineScene.ts) 原生吸收可选 `audioTracks`（保留 30s 分块流式长音频、任意 Seek 与 `lib.audio` 自动分析）；工作台时间轴由分镜条切换为纯展示、零渲染约束的可选书签 `meta.markers`。
  - **Skill & 文档瘦身同步**：升级 `SKILL.md` 至 `v1.7.0`（去掉 Step 1–4 访谈与流程指挥，转型为极简环境契约与 CLI 工具手册；`references/webgl-video-shaders.md` 中将原生多 Pass `lib.createWebGLLayer` 与快捷池化 `lib.createShaderLayer` 平权并列），用 `references/scene-api.md` 替换旧 `scene-and-sequence-api.md`，重写 `long-form-production.md` 与 `docs/SCENE_CONTRACT.md` 并同步至本机全局 Skill 目录。

## Next Suggested Starting Point

- 新设备 `git pull` 后，若使用全局 Skill，将仓库内 `skills/snoakari-motion-studio/` 同步覆盖至 `~/.gemini/config/skills/snoakari-motion-studio/`（并删除旧遗留 `references/scene-and-sequence-api.md` 如存在），随后运行 `start.bat`（或 `npm install && npm run dev`）即可冷启动。
- 实测 `v1.7.0` 去流程化 Skill 下的自由创作效果（验证 `createWebGLLayer` 原生多 Pass HDR WebGL2 发挥是否已解除锚定）。
- 后续迭代方向：按 [docs/ROADMAP.md](./docs/ROADMAP.md) 推进 V2.3（长视频时间分段哈希缓存 + FFmpeg `concat -c copy` 增量重渲 & 非常规视频 Proxy 代理）、更新公开 [README.md](../README.md) 反映 v1.3–v1.7 新能力，或重新设计内置示例 `demo-snoakari`。

## Open Decisions / Notes

- ProRes 4444 (`.mov`) 可直接在 Studio 右上角「偏好设置」（`Ctrl+,`）或导出弹窗提示条一键安装内置便携版 FFmpeg 立即解锁，无需手动配置环境变量或重启服务。
