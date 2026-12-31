# SnoAkari Motion Studio

面向 AI Agent 与创作者的本地动效与代码视频工作站，基于原生 **HTML5 Canvas 2D / WebGL2 / Web Audio / WebCodecs**，将播放、调参、素材、预设与流式导出收口至固定宿主，让 AI 只需专注编写极薄、无框架约束的场景模块。

## 核心特性

- **零门槛三包架构（`npm workspaces`）**：`@snoakari/core`（零 UI 依赖渲染与导出内核）、`@snoakari/server`（Hono 本地工作区服务与流式落盘）、`@snoakari/studio`（React + Vite + Zustand 暗色工作台外壳，经 `StudioBridge` 解耦）。
- **Scene Contract v2 + 超长片 Sequence 编排 + 旧版兼容**：支持 `workspace/scenes/<id>/` 多文件 TS / GLSL 模块（`defineScene` / `defineSequence`）与**原地 HMR 热更新**（保留当前 `t` 与参数重绘）；支持 10~60 分钟长片按 `Shot` 懒激活/自动回收 WebGL2 资源、转场与分镜时间轴条；100% 兼容旧版单文件 `scene.js`（`window.CanvasMotionStudio.register(...)`）。
- **视频输入、参考底片与离线音画分析**：支持 `type: 'video'` / `type: 'subtitle'` 场景字段与舞台参考底片（预览对位用，可选合并导出）；实时预览走 `<video>` + `requestVideoFrameCallback`，离线导出走 `mediabunny` + WebCodecs `VideoDecoder` 帧精确抽帧与视频原声混音；内置确定性 60Hz 音频包络 / 32 段 FFT（`lib.audio`）与 SRT/VTT 字幕锚点（`lib.subtitles`）。
- **高性能播放与 GPU 隔离**：Dirty-Flag 按需渲染（暂停态 0 帧空转）、时间轴瞬态订阅（播放期 React 0 重渲染）、场景级与镜头级隔离 WebGL2 资源自动回收。
- **全格式流式直接落盘**：
  - **MP4（H.264 / H.265 + AAC/Opus）** 与 **WebM（VP8 / VP9 + Opus，透明模式走 GPU Shader Alpha 拆分）**，通过 `mediabunny` + 硬件优先 WebCodecs 边编边写盘，长片音频自动走 30s 分块流式离线渲染；
  - 检测到本机 **FFmpeg**（或配置 `FFMPEG_PATH`）时自动解锁 **ProRes 4444 (`.mov` 无损透明)** 流式管道；
  - 同时支持无损 **PNG 序列目录**、**独立 WAV 音频**、24/25/30/60 FPS、画质档位、0.5x/1x/2x 导出倍率、入出点区间裁剪、`MessageChannel`/Worker 防后台标签页降频、一键取消与最近导出定位/清理。
- **磁盘化素材与预设**：图片、音频、视频、本地字体与 SRT/VTT 字幕按 SHA-256 去重落盘 `workspace/assets/`（大视频流式 `Range` 读取，刷新不丢）；命名预设与自动 WebP 缩略图落盘 `workspace/presets/`；所有用户私人场景、素材与导出文件均被 `.gitignore` 严格隔离不入库。

## 快速启动（一键运行）

- **环境依赖**：Node.js >= 20（自带 npm）+ Chrome / Edge（支持 WebGL2 与 WebCodecs）
- **Windows 一键启动**：直接双击根目录的 **`start.bat`**（首次自动安装依赖，就绪后自动打开浏览器）
- **macOS / Linux 一键启动**：执行 `./start.sh`
- **命令行启动**：
  ```bash
  npm install
  npm start        # 启动本地服务与 Studio，并自动打开浏览器
  ```

默认地址：
- Studio 前端：`http://127.0.0.1:5173`（支持 OBS 纯净模式：`http://127.0.0.1:5173/?scene=demo-snoakari&obs=1`）
- 本地工作区 API：`http://127.0.0.1:43120`（支持环境变量 `SNOAKARI_API_PORT` / `SNOAKARI_STUDIO_PORT` / `SNOAKARI_WORKSPACE` / `FFMPEG_PATH`）

## 常用开发脚本

```bash
npm start            # 一键启动并自动打开浏览器
npm run dev          # 仅启动服务（不自动弹浏览器）
npm run check        # 一键执行 typecheck + build + scene:check
npm run scene:check  # 校验 workspace/scenes/ 下的场景语法与入口
```

## 配套 AI Skill

仓库内置符合 `agentskills.io` 规范的配套 Skill：[skills/snoakari-motion-studio/SKILL.md](./skills/snoakari-motion-studio/SKILL.md)（并通过 [.agents/skills.json](./.agents/skills.json) 在本工作区自动发现）：

- 零依赖 CLI（`skills/snoakari-motion-studio/scripts/studio-cli.mjs`）：供 AI 查询本地工作站状态、上传素材获取 `asset://<id>`、读取人类在 UI 中调好的现场参数与底片；
- 静态预检脚本（`skills/snoakari-motion-studio/scripts/lint-scene.mjs`）：校验 TS/JS/GLSL 场景契约、确定性、WebGL2 与视频规范；
- 支持一键安装到任意 Agent：
  ```bash
  npx skills add Licne/snoakari-motion-studio
  ```

## 文档导航

- 场景编写契约与工作区 API：[docs/SCENE_CONTRACT.md](./docs/SCENE_CONTRACT.md)
- 演进路线与技术决策：[docs/ROADMAP.md](./docs/ROADMAP.md)
- 多设备交接状态：[docs/HANDOFF.md](./docs/HANDOFF.md)
- Agent 开发红线与规范：[AGENTS.md](./AGENTS.md)

## 开源协议

本项目基于 [GNU Affero General Public License v3.0 (AGPL-3.0)](./LICENSE) 开源。

- **导出成品归属**：使用本工作站渲染导出的视频（`.mp4` / `.webm` / `.mov`）、音频（`.wav`）与 PNG 图像序列属于工具输出数据，版权完全归创作者所有，不受 AGPL-3.0 限制。
- **本地创作场景**：用户在本地编写并自用的场景脚本（`workspace/scenes/`）无需开源；仅当修改并分发本工作站本体或将其部署为对外网络服务时适用 AGPL-3.0 条款。
- **第三方依赖**：核心媒体封装使用 [Mediabunny](https://github.com/Vanilagy/mediabunny)（MPL-2.0），其余依赖为 MIT / Apache-2.0，均与 AGPL-3.0 兼容。
