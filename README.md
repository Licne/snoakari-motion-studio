# SnoAkari Motion Studio

面向 AI Agent 与创作者的本地动效与代码视频工作站，基于原生 **HTML5 Canvas 2D / WebGL2 / Web Audio / WebCodecs**，将播放、调参、素材、预设与流式导出收口至固定宿主，让 AI 只需专注编写极薄、无框架约束的场景模块。

## V1 核心架构升级与优化

- **工程化分层（`npm workspaces`）**：
  - `packages/core`：零 UI 依赖的纯 Web 渲染内核、场景级隔离 WebGL2 资源管理、WebGL2 GPU Alpha 拆分器与基于 `mediabunny` 的流式导出管线。
  - `packages/server`：轻量 Node + Hono 本地工作区服务，负责场景自动发现、SHA-256 去重磁盘素材库、预设与缩略图持久化、流式导出写盘及系统资源管理器定位。
  - `packages/studio`：React + TypeScript + Vite + Zustand 工作台外壳，保留原 SnoAkari 暗色视觉规范，通过 `StudioBridge` 与后端解耦（为未来桌面壳预留边界）。
- **性能与渲染修复**：
  - **Dirty-Flag 按需渲染**：暂停态 0 帧空转，大幅降低闲置 CPU/GPU 占用；播放期间时间轴采用瞬态订阅，React 组件 0 重渲染。
  - **GPU Alpha 通道拆分 + 硬件编码优先**：彻底消除旧版透明导出每帧 `getImageData` CPU 像素循环瓶颈。
  - **首尾精确对齐与预热**：导出前自动等待图片/字体与 `prepareFrame(0)` 就绪；音频统一从 `t = 0` 精确对齐采样数并配合 `mediabunny` 规范封装。
  - **全格式流式直接落盘 + 切后台不降频**：支持 **MP4（H.264 / H.265 + AAC）**、**WebM（VP8 / VP9 含 GPU Alpha 透明）**、**PNG 序列目录**、**独立 WAV**，并在检测到本机 FFmpeg（或 `FFMPEG_PATH`）时自动解锁 **ProRes 4444 (`.mov` 无损透明)** 流式管道；支持 24/25/30/60 FPS、草稿/高画质/母带档位、0.5x/1x/2x 导出倍率、入出点区间裁剪、`MessageChannel`/Worker 防后台标签页降频、一键取消与最近导出列表管理。
- **场景工程化与向后兼容**：
  - 支持在 `workspace/scenes/<id>/` 编写多文件 TypeScript / `.glsl` 模块，享受**原地 HMR 热更新**（保留当前播放时间 `t` 与参数原地重绘）。
  - **100% 兼容旧版单文件 `scene.js`**（`window.CanvasMotionStudio.register(...)`）。

## 环境依赖

- Node.js >= 20（自带 npm，已验证 Node v22 / npm v10）
- Chrome / Edge（支持 WebGL2 与 WebCodecs）

## 快速启动

```bash
npm install
npm run dev
```

启动后：
- Studio 前端默认运行于 `http://127.0.0.1:5173`
- 本地工作区 API 运行于 `http://127.0.0.1:43120`（可通过 `SNOAKARI_API_PORT` / `SNOAKARI_STUDIO_PORT` / `SNOAKARI_WORKSPACE` 覆盖）
- OBS 纯净透明模式可直接通过 URL 参数挂载：`http://127.0.0.1:5173/?scene=demo-snoakari&obs=1`

## 常用脚本

```bash
npm run dev          # 同时启动本地服务与 Vite Studio
npm run typecheck    # 全仓 TypeScript 类型检查
npm run build        # 编译 core / server / studio
npm run scene:check  # 校验 workspace/scenes/ 下的场景语法与入口
```

更多场景编写规范请参见 [SCENE_CONTRACT.md](./SCENE_CONTRACT.md)。

## 开源协议

本项目基于 [GNU Affero General Public License v3.0 (AGPL-3.0)](./LICENSE) 开源。

- **导出成品归属**：使用本工作站渲染导出的视频（`.webm`）、音频（`.wav`）与 PNG 图像序列属于工具输出数据，版权完全归创作者所有，不受 AGPL-3.0 限制。
- **本地创作场景**：用户在本地编写并自用的场景脚本（`workspace/scenes/`）无需开源；仅当修改并分发本工作站本体或将其部署为对外网络服务时适用 AGPL-3.0 条款。
- **第三方依赖**：核心媒体封装使用 [Mediabunny](https://github.com/Vanilagy/mediabunny)（MPL-2.0），其余依赖为 MIT / Apache-2.0，均与 AGPL-3.0 兼容。

