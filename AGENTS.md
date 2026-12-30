# SnoAkari Motion Studio · Agent Development Guidelines

本项目是面向 AI Agent 与创作者的本地动效 / 代码视频工作站（AGPL-3.0）。所有设备上的 Agent 接手开发前请先阅读本文件与 [docs/HANDOFF.md](./docs/HANDOFF.md)。

## 1. 包职责与架构红线（不可违背）

- **`packages/core` (`@snoakari/core`)**：纯浏览器渲染内核、Scene Contract v2、场景级隔离 WebGL2 资源管理、GPU Alpha 拆分与 `mediabunny` 流式导出管线。
  - **严禁**引入 React/Vue 或 Node.js 内置模块，保持 0 UI / 0 Node 依赖（确保 Web 与未来桌面壳 100% 复用）。
- **`packages/server` (`@snoakari/server`)**：Node + Hono 本地工作区服务（场景自动发现、SHA-256 去重磁盘素材库、预设/状态持久化、流式导出写盘与资源管理器定位）。
  - 所有磁盘访问必须通过 `assertInsideDir()` 严格限制在 `workspace/` 目录内。
- **`packages/studio` (`@snoakari/studio`)**：React + TypeScript + Vite + Zustand 工作台外壳。
  - 所有持久化/素材/导出交互必须经过 `StudioBridge` 抽象接口（为 V2 切换 Tauri/Electron 预留边界）。
  - **严禁**退回用 `localStorage` 存大素材/预设。
  - **严禁**将 60fps `currentTime` 放入 React state 触发组件重渲染；继续保持 `controller.ts` 的 **Dirty-Flag 按需渲染**（暂停态 0 帧空转）+ 时间轴瞬态订阅。
- **`workspace/scenes/`**：创作场景目录（主要面向 AI 生成）。
  - **核心理念**：不限制 AI 创意，保持极薄的原生 Canvas 2D / WebGL2 / Web Audio 契约，**严禁**让场景依赖 React 或重框架样板。
  - 必须保持对旧版单文件 `scene.js`（`window.CanvasMotionStudio.register(...)`）的 100% 向后兼容。
- **渲染与导出底线**：
  - 坚持 GPU 优先（`GpuAlphaSplitter` + WebCodecs `prefer-hardware`）与流式写盘，**严禁**回退到主线程 CPU `getImageData` 像素循环或浏览器 Blob 全量内存下载。
  - 音画导出必须以 `t = 0` 精确对齐，导出前执行 `warmupForExport` 确保首帧就绪。

## 2. 工程与工具约定

- **包管理器**：统一使用原生 **`npm`**（`npm workspaces`），**禁止**提交 `pnpm-lock.yaml` 或 `yarn.lock`。
- **行尾与格式**：遵循 `.editorconfig` 与 `.gitattributes`（UTF-8、2 空格缩进、LF 行尾）。
- **版本与提交（SemVer + Conventional Commits）**：
  - `docs:` / `chore:` / `ci:` 不升版本号；
  - 运行时 Bug 修复升 Patch（`1.0.x`）；向下兼容新功能升 Minor（`1.x.0`）；破坏 `SceneSpec` 契约升 Major（`x.0.0`）。
- **禁止提交用户私人素材与产物**：`workspace/scenes/*`（除内置示例 `demo-snoakari/` 外）、`workspace/assets/*`、`workspace/presets/*`、`workspace/exports/*` 与 `workspace/state.json` 均已由 `.gitignore` 严格隔离，**绝不要**使用 `git add -f` 将用户的私人场景、图片、音频或导出成品提交到 Git 仓库。

## 3. 交付前必跑校验

每次完成代码改动并准备提交前，必须运行并通过：

```bash
npm run check
```

等价于依次通过 `npm run typecheck`、`npm run build` 与 `npm run scene:check`。如新增或修改场景契约与工作区 API，请同步更新 [SCENE_CONTRACT.md](./SCENE_CONTRACT.md) 与 [README.md](./README.md)。

## 4. 多设备交接习惯

- 跨设备接力开发时：先读 [docs/HANDOFF.md](./docs/HANDOFF.md) 与 [docs/ROADMAP.md](./docs/ROADMAP.md) 了解当前进度与已锁定的技术选型。
- 阶段性收工前：用 5~10 行更新 `docs/HANDOFF.md`（当前分支、已完成内容、下一步起点、待决策项）并推送。
