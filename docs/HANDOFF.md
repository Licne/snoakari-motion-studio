# Multi-Device Handoff Notes

> 每次跨设备切换或阶段收工前，更新本文件底部状态并推送，新设备 `git pull` 后直接从这里接力。

## Current Status

- **Active Branch**: `main`
- **Latest Version**: `v1.3.0`（AGPL-3.0，Public）
- **Working State**: Clean，全量通过 `npm run check` 及 v1.3 端到端自动化校验

## Recently Completed

- 完成 **`v1.3.0`（模块化项目/双层资源存储 + 前端工作台全面重构 + 自由打包导入导出 + AI CLI 升级）**：
  - **北极星原则与统一用语**：确立「最大化释放 AI 创意、绘制代码与审美能力，不分散注意力」为核心准则，统一 `项目 (Project)` / `公共区 (Common)` / `片段 (Clip)` / `资源 (Resource)` 用语；所有结构复杂度由 Server + `studio-cli` + UI 吸收。
  - **对称模块化本地存储**：升级为 `workspace/projects/<id>/`（含 `project.json`、`clips/<id>/.studio/` 预设与记忆、本项目专属 `resources/`）+ 对称的 `workspace/common/`（公共片段与公共资源），启动时自动一次性迁移旧版 `workspace/scenes/`、`assets/`、`presets/`；内置示例 `demo-snoakari` 迁入 `workspace/common/clips/demo-snoakari/`。
  - **双层资源协议 & 防断链**：新增 `asset://project/<projectId>/<id>` 与 `asset://common/<id>`（兼容旧 `asset://<id>`）；上传升级为流式落盘 + 视频自动 WebP 封面；支持「设为公共资源（自动重写引用）」与「跨项目移动片段（自动携带专属资源与 `.studio/` 预设）」。
  - **单片段 / 整项目自由打包导入导出**：基于 `fflate` 实现 `.zip` 归档，自由组合「单片段 / 整项目 × 含/不含预设 × 含/不含关联资源」，导入时自动还原项目专属资源并哈希去重合并公共资源。
  - **现代前端工作台重构**：引入 Tailwind CSS v4 + Radix UI + Lucide，重构模块化 Store（含参数 Undo/Redo），实现可拖拽调宽/折叠的左侧「项目切换 / 片段 / 双层资源库（支持拖拽绑定参数与底片）」、支持缩放/平移/安全框与 `Space` 播放暂停 + `←/→` 逐帧的舞台、独立 Export 弹窗、`Ctrl+K` 快捷切换与底部持久化 AI 报错诊断条（一键复制上下文给 AI）。
  - **AI Skill & CLI 同步**：`studio-cli.mjs` 升级完整项目/片段/资源/打包原子命令；`SKILL.md` 保持精简聚焦创作，项目管理命令拆入按需加载的 `references/project-ops.md`。

## Next Suggested Starting Point

- 按 [docs/ROADMAP.md](./docs/ROADMAP.md) 推进 V2.3（Shot 分段哈希缓存 + FFmpeg `concat -c copy` 增量重渲 & 代理）或 V2.4（Agent 视觉快照自检闭环 & 桌面端封装），或更换新的内置示例片段。

## Open Decisions / Notes

- 如需使用 ProRes 4444 (`.mov`) 直出，在本机安装 FFmpeg 并加入 PATH（或设置环境变量 `FFMPEG_PATH`）即可自动解锁
