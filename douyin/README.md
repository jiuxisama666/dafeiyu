# dafeiyu-douyin

抖音网页端的只读采集与辅助工具集，基于 `playwright-core` 驱动**系统已装的 Microsoft Edge**（不下载 Chromium），用持久化 profile 保留登录态。

## 环境

- Node.js 18+（本项目在 `v26.13.1` 下验证）
- Microsoft Edge 已安装（脚本会去 `Program Files` / `Program Files (x86)` 找 `msedge.exe`）
- 首次使用前 `npm install`

## 脚本一览

| 脚本 | 作用 | 用法 |
|---|---|---|
| `launch.mjs` | 共享启动器：定位 Edge、创建持久化 context、统一日志 | 被其他脚本 import |
| `login.mjs` | 打开有头浏览器扫码登录，确认 cookie 落进 `state/profile` | `node login.mjs` |
| `browse.mjs` | 刷推荐流，拦截 `/aweme/v1/web/tab/feed/` 收集视频元数据 | `node browse.mjs [滚动轮数=8]` |
| `probe.mjs` | 接口探测 | `node probe.mjs` |
| `smoke.mjs` | 登录态自检：cookie 数量、是否含 `sessionid` | `node smoke.mjs` |
| `whoami.mjs` | 只读探针：当前 profile 登录的是哪个账号 | `node whoami.mjs` |
| `qq-image.mjs` | 直接调本机 OneBot HTTP 服务发图到 QQ | `node qq-image.mjs private:<QQ号> <本地路径或URL>` |

## 输出位置

所有运行期产物都落在 `state/`（已 gitignore）：`profile/`（登录态）、`shots/`（截图）、`feed.jsonl`（采集结果）、`douyin.log`（日志）。

## 凭据

`qq-image.mjs` 的 OneBot access token 不写进代码：优先读环境变量 `ONEBOT_TOKEN`，其次读同目录的 `.onebot-token` 文件（该文件已 gitignore）。

```powershell
$env:ONEBOT_TOKEN = "..."
# 或
"..." | Out-File -Encoding utf8 .onebot-token
```

## 说明

`launch.mjs` 里带了 `--disable-blink-features=AutomationControlled` 和抹 `navigator.webdriver` 的处理，用于降低自动化特征；被验证码拦住时需要手动打开有头窗口过一次。此项目仅用于个人账号的只读浏览与自有群聊发送，请遵守平台规则。
