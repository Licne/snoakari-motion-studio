# Multi-Device Handoff Notes

> 每次跨设备切换或阶段收工前，更新本文件底部状态并推送，新设备 `git pull` 后直接从这里接力。

## Current Status

- **Active Branch**: `main`
- **Latest Version**: `v1.1.0`（AGPL-3.0，Public）
- **Working State**: Clean，全量通过 `npm run check`

## Recently Completed

- 完成 **`v1.1.0` 视频导出引擎全面升级**：新增 MP4（H.264/H.265 + AAC/Opus）流式直出、可选本机 FFmpeg ProRes 4444 (`.mov`) 流式管道、24/25/30/60 FPS、画质档位、0.5x/1x/2x 导出倍率、入/出点区间导出、`MessageChannel`/Worker 防后台降频与最近导出列表管理
- 收紧 `.gitignore` 严格隔离用户自有场景、素材、预设与导出文件（仅内置 `demo-snoakari` 随仓库分发），并将本地老项目场景安全移植至工作区

## Next Suggested Starting Point

- 按 [docs/ROADMAP.md](./ROADMAP.md) 开启 V2.1（导入视频组件 `type: 'video'` 与舞台参考底片）或 V2.2（超长片 Shot + 轻量 Sequence 编排）

## Open Decisions / Notes

- 如需使用 ProRes 4444 (`.mov`) 直出，在本机安装 FFmpeg 并加入 PATH（或设置环境变量 `FFMPEG_PATH`）即可自动解锁
