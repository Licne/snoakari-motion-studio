# SnoAkari Motion Studio · Agent Development Guidelines

本项目是面向 AI Agent 与创作者的本地动效 / 代码视频工作站（AGPL-3.0）。接手开发前请先阅读本文件、[docs/HANDOFF.md](./docs/HANDOFF.md) 及（若本机存在）[`.local/MEMORY.md`](./.local/MEMORY.md)。

## 1. 架构红线（不可违背）

- **`packages/core` (`@snoakari/core`)**：纯浏览器渲染内核、Scene Contract v2、场景级隔离 WebGL2 资源管理、GPU Alpha 拆分与 `mediabunny` 流式导出管线。
  - **严禁**引入 React/Vue 或 Node.js 内置模块，保持 0 UI / 0 Node 依赖（确保 Web 与未来桌面壳 100% 复用）。
- **`packages/server` (`@snoakari/server`)**：Node + Hono 本地工作区服务（场景发现、去重素材库、预设持久化、流式导出与 FFmpeg ProRes 管道）。
  - 所有磁盘访问必须经 `assertInsideDir()` 严格限制在 `workspace/` 内。
- **`packages/studio` (`@snoakari/studio`)**：React 19 + TypeScript + Vite + Zustand + Tailwind CSS v4 + Radix UI + Lucide 工作台外壳。
  - 所有持久化/资源/项目/导出交互必须经 `StudioBridge` 抽象层；**严禁**退回 `localStorage` 存资源/预设。
  - **严禁**将 60fps `currentTime` 塞入 React state；保持 `controller.ts` 的 **Dirty-Flag 按需渲染**（暂停态 0 帧空转）与时间轴瞬态订阅。
- **核心北极星原则（不可动摇）**：最大化释放 AI 自身的绘制代码与审美能力——**只由我们规范中间参数层（`meta` + `schema`）**，非创作能力通过独立外部接口（Server + `studio-cli` + Studio UI）承载，**创作渲染核心只暴露最原本的原生引擎（Canvas 2D / WebGL2 / Web Audio）与唯一极简入口 `defineScene`**，绝不在底层规定分镜或转场套路。
- **全局开发思维（Holistic Engineering）**：开发或改造任何新功能前，必须站在项目全局审视——统筹 `@snoakari/core` / `@snoakari/server` / `@snoakari/studio` / `studio-cli` / Skill 与冷启动流程（如新设备 `start.bat` 无需预编译 `dist`），评估对长视频分块、音质透明性、Dirty-Flag 性能、安全边界及 AI 创造力的联动影响，避免局部补丁引发副作用或体验割裂。
- **`workspace/projects/` & `workspace/common/`**：对称模块化存储（项目内含 `clips/<id>/.studio/` 与专属 `resources/`；公共区放未归属片段与全局复用资源）；AI 创作片段保持原生 Canvas 2D / WebGL2 / Web Audio 零框架束缚。
- **导出底线**：坚持 GPU Alpha 拆分、WebCodecs 硬件优先、流式写盘、`MessageChannel`/Worker 防后台降频与 `t = 0` 音画精确对齐；严禁退回 CPU `getImageData` 像素循环或浏览器 Blob 全量下载。

## 2. 工程、安全与版本约定

- **包管理器**：统一使用原生 **`npm`**（`npm workspaces`），禁止引入 `pnpm-lock.yaml` / `yarn.lock`；升级版本后记得运行 `npm install --package-lock-only` 同步锁文件。
- **隐私与用户数据隔离**：`.local/`、`workspace/projects/*`、`workspace/common/clips/*`（内置 `demo-snoakari/` 源码除外，其 `.studio/` 仍被忽略）、`workspace/common/resources/*`、`workspace/exports/*`、`workspace/state.json` 均被 `.gitignore` 忽略，**绝不要** `git add -f` 将用户的私人项目、片段、资源、导出文件或本机记忆提交进仓库。
- **SemVer**：`docs:` / `chore:` / `ci:` 不升版本；修 Bug 升 Patch；兼容新功能升 Minor；破坏契约升 Major。

## 3. 交付前必跑校验

```bash
npm run check
```

（依次验证 `typecheck` + 三包 `build` + `scene:check`。）如有契约或 API 改动，同步更新 [docs/SCENE_CONTRACT.md](./docs/SCENE_CONTRACT.md) 与 [README.md](./README.md)。

## 4. 文档与记忆维护分工

- **[docs/ROADMAP.md](./docs/ROADMAP.md)**：长期演进计划与已锁定的技术选型（进 Git）。
- **[docs/HANDOFF.md](./docs/HANDOFF.md)**：跨设备公开交接便签，收工前用 5~10 行更新（进 Git，不含私人路径或隐私）。
- **`.local/MEMORY.md`**（仅本机，被 Git 忽略）：记录本机环境、作者个人偏好、已踩坑备忘与最近 ≤ 8 次会话精简日志；本机开工前读取，重要节点结束时精简维护（保持 ≤ 150 行）。
