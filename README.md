# dafeiyu

抖音自动化工作区，两个相互独立的 Node.js 项目。

| 目录 | 说明 | 依赖 |
|---|---|---|
| [`douyin/`](douyin/) | 抖音网页端只读采集：推荐流拦截、登录态自检、QQ 发图 | `playwright-core`（驱动系统 Edge，不下载 Chromium） |
| [`douyin-live/`](douyin-live/) | 抖音自动直播：读弹幕 + AI 生成回复 + TTS 语音播报 + 直播画面页（不发文字弹幕） | `msedge-tts` |

两个项目各自 `npm install`，各自 `node` 启动，互不依赖。分别见子目录 README。

## 不纳入版本控制的内容

- `state/`：Chromium 持久化 profile（**含抖音登录 cookie**）、截图、TTS 音频、日志、会话报告
- `config.json`：含直播间 ID 与本机绝对路径（`douyin-live/config.example.json` 是模板）
- `.onebot-token`：OneBot access token（用环境变量 `ONEBOT_TOKEN` 或本地文件提供）
- `node_modules/`

## 凭据约定

任何 key / token 都不写进代码：优先读环境变量，其次读被忽略的本地文件。已处理的一处历史遗留：`douyin/qq-image.mjs` 原本硬编码 OneBot token，现改为读 `ONEBOT_TOKEN` 或 `.onebot-token`。
