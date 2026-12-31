# Multi-Device Handoff Notes

> 每次跨设备切换或阶段收工前，更新本文件底部状态并推送，新设备 `git pull` 后直接从这里接力。

## Current Status

- **Active Branch**: `main`
- **Latest Version**: `v1.2.0`（AGPL-3.0，Public）
- **Working State**: Clean，全量通过 `npm run check` 及 V2.1/V2.2 自动化校验

## Recently Completed

- 完成 **`v1.2.0`（V2.1 + V2.2 联合升级）**：
  - **V2.1 视频组件与舞台参考底片**：服务端大文件流式 `Range`/`HEAD` 传输；`schema` 支持 `type: 'video'` 与 `lib.getVideoFrame()`（支持 Canvas 2D 与 WebGL2 `sampler2D` 纹理）；实时预览走 `<video>` + `requestVideoFrameCallback`，离线导出走 `mediabunny` (`CanvasSink` + `AudioBufferSink`) + WebCodecs `VideoDecoder` 帧精确抽帧与视频原声混音；舞台新增参考底片浮层（默认预览对位，可选合并导出并持久化）。
  - **V2.2 超长片编排与音频/字幕工具链**：新增 `defineSequence(...)` + 独立 `WebGLResourceScope` 懒激活/自动回收 `ShotModule`、原生 `cut`/`crossfade`/`fade-black` 转场、30s 分块流式离线音频渲染与超长片任意点实时 seek、确定性 60Hz 包络/32 段 FFT `lib.audio`、SRT/VTT 字幕资产（`type: 'subtitle'` + `lib.subtitles`）及工作台分镜时间轴条。
  - **配套 AI Skill**：内置 `skills/snoakari-motion-studio/`（`SKILL.md` + 零依赖 `studio-cli.mjs` + TS/GLSL 静态预检 `lint-scene.mjs` + 3 份按需参考手册）与 `.agents/skills.json` 自动发现配置。

## Next Suggested Starting Point

- 按 [docs/ROADMAP.md](./docs/ROADMAP.md) 推进 V2.3（Shot 分段哈希缓存 + FFmpeg `concat -c copy` 增量重渲 & 非常规编码代理）或 V2.4（Agent CLI/MCP 自检闭环）

## Open Decisions / Notes

- 如需使用 ProRes 4444 (`.mov`) 直出，在本机安装 FFmpeg 并加入 PATH（或设置环境变量 `FFMPEG_PATH`）即可自动解锁
