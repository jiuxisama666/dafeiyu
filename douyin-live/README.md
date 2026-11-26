# 抖音自动直播 · douyin-live

让一个虚拟形象（自建人设 + DeepSeek 模型）去抖音**自己直播**：自动等开播 → 抓弹幕 → AI 语音回复 →
字幕上屏 + 直播画面页。**不发任何文字弹幕**（回复只走语音和画面字幕）。

## 架构一图

```
人工：直播伴侣点一次「开始直播」（抖音规定，无法自动化）
      │  采集源选「窗口」→「直播画面」窗口；声音选「桌面声音」
      ▼
┌─ 本模块 run-live.mjs ────────────────────────────────┐
│ 直播画面页 scene/  ←─ 8791/state ──  主循环           │
│ （形象+字幕+弹幕）               │                   │
│ 弹幕监听（playwright 开自己直播间页，只读 DOM）        │
│      ↓                                              │
│ 大脑：fish-soul 人设 + SiliconFlow DeepSeek-V4.1-Flash│
│      ↓                                              │
│ 语音：breeze TTS → 失败自动切 Edge 小艺音色 → 再不行 Windows 本地语音 │
│ 弹幕：内容签名去重（虚拟列表安全），监听页失效自动重建       │
│ 画面：独立常驻宿主进程（scene-host），模块重启不影响采集窗口 │
│       桌宠镜像：直播画面实时跟随桌面桌宠的动作与碎碎念       │
└──────────────────────────────────────────────────────┘
下播后模块自动检测并退出。
```

## 一次性准备（只做一次）

1. **登录（重要）**：直播模块用**自己的独立 profile**（`douyin-live\state\profile`），
   与 douyin 目录那个 profile（登录着**主账号**）**完全隔离、互不影响**。
   运行 `node login.mjs`，弹出的窗口里用**直播专用小号**扫码登录一次；程序会检测昵称，
   若登成主账号会明确警告并要求重登。主账号 profile 全程不会被打开。
   ⚠️ 抖音对无头浏览器必弹验证码，所以本模块全部用 headed+offscreen 窗口跑（窗口在屏幕外，不碍事）。
2. **直播间号**：开播后直播间地址是 `live.douyin.com/<数字>`。把数字填进 `config.json` 的
   `"roomId"`；或者开播中运行 `node lib\find-room.mjs` 自动发现。
3. **直播伴侣设置**（每次开播时）：
   - 素材里加「窗口采集」→ 选标题为 **直播画面** 的 Edge 窗口；
   - 声音选 **桌面声音**（虚拟形象的语音就是从这儿进直播的；本机也会同时听到，属正常）。

## 日常使用

```
1. 打开直播伴侣 → 点「开始直播」（画面可以随便放个占位，采集窗口稍后选）
2. 双击 run-live.bat（或 node run-live.mjs）
   → 模块自动：等开播 → 打开画面窗口 → 抓弹幕 → 回复
3. 想停：直接关直播伴侣（下播），模块检测到后自动退出
```

常用参数：`--room <房间号>` 临时指定房间；`--no-voice` 只上字幕不发声；`--scene-off` 不弹画面窗口。

## 行为规则（config.json 可调）

| 项 | 默认 | 说明 |
| --- | --- | --- |
| `cadence.cooldownSec` | 8 | 两条回复最小间隔 |
| `cadence.maxPerHour` | 60 | 每小时回复上限（防刷屏防风控） |
| `cadence.ignorePatterns` | 进房/666/纯数字等 | 命中的弹幕不回 |
| `brain.maxReplyChars` | 20 | 回复长度上限（人设本身要求 1~15 字短句） |
| `live.pollIntervalSec` | 15 | 开播检测轮询间隔 |
| `live.downCountExit` | 3 | 连续 N 轮检测到未播才退出 |
| `voice.fallbackWindowsTts` | true | breeze 容量满（429）时回退本地语音 |

人设来自 `%USERPROFILE%\.dsh\fish-soul\persona.json`（头像卡：傲娇是底色、呆萌调价、嘴硬心软），
叠加直播专用规则：回复带 @昵称、没值得回的弹幕宁可 [SKIP] 不硬回、不碰平台红线。

## 文件说明

```
run-live.bat / run-live.mjs   一键入口 + 主循环
stop-all.bat                  一键关闭：杀掉主循环/画面宿主/Edge 窗口/ffplay 残留（不动直播伴侣）
selftest.mjs                  回归自测：node selftest.mjs
config.json                   房间号 / 节奏 / 大脑 / 语音
lib/whoami.mjs                登录态检查（node lib\whoami.mjs）
lib/room.mjs                  开播状态检测（node lib\room.mjs <roomId>）
lib/find-room.mjs             开播中自动找自己房间号
lib/danmaku.mjs               弹幕抓取（node lib\danmaku.mjs <roomId> 30 只读测试）
lib/brain.mjs                 人设 + LLM（node lib\brain.mjs 离线单测）
lib/tts.mjs                   breeze TTS + ffplay 播放（node lib\tts.mjs 文本 试听）
lib/server.mjs                画面页数据服务（127.0.0.1:8791）
scene/                        直播画面页（fish.png 为虚拟形象头像）
state/                        运行数据：live.log / danmaku.jsonl / replies.jsonl / errors.jsonl（结构化错误）/ session-report-*.md（下播自动生成的场次报告）
```

## 下播复盘
每次直播结束（下播/手动停止/异常退出）自动生成 `state\session-report-日期.md`：直播时长、弹幕与独立观众、逐条回复记录、语音引擎统计（breeze/edge/sapi 各用了几次）、错误明细、观众反馈候选（含“建议/希望/能不能”等关键词的弹幕）与自动维护事项。下播事件会唤醒维护 agent 读报告做修改。

## 节目内容（config.json 的 content 段可调）
直播不只回弹幕，还有一套完整节目单：

| 环节 | 触发 | 说明 |
| --- | --- | --- |
| 开场白 | 开播后自动 | 打招呼+预告（LLM 生成，人设语气） |
| 欢迎观众 | 观众进入直播间 | “欢迎 xx 来到直播间～”，同一人 10 分钟内只欢迎一次 |
| 弹幕回复 | 观众发弹幕 | 核心环节，@观众+语音回复 |
| 才艺表演 | 每 4 分钟 | 随机才艺（女仆舞/小提琴/玩魔方…）+报幕词，桌宠本体和直播画面同步做 |
| 冷知识/小谜题 | 每 15 分钟 | LLM 生成一条冷知识随口分享 |
| 暖场话题 | 安静 3 分钟 | 主动抛话题勾观众说话 |
| 随机小动作 | 每 ~2 分钟 | 驱动桌宠做随机小动作，双端同步 |

各环节可单独开关（content.welcome.enabled 等），欢迎/暖场/才艺/冷知识都有每小时上限防刷屏。

## 已验证（2026-11-21 只读测试）

- 登录态：douyin 旧 profile（主账号）验证 OK；直播专用 profile（本模块）需先跑 `node login.mjs` 用小号登录
- 开播检测：OK（示例直播间 live=true / 标题解析正常）
- 弹幕抓取：OK（25 秒抓 5 条，用户名与内容精确分离，emoji 昵称不乱）
- 大脑：OK（SiliconFlow key 在 `%USERPROFILE%\.dsh\.credentials.yaml` 的 refs 里自动读取；模型 DeepSeek-V4.1-Flash，
  测试回复人设语气正确）
- 语音：OK（breeze ElevenLabs 兼容端点 `/v1/text-to-speech/{voice_id}`，`xi-api-key` 头；
  容量满时自动回退 Windows 语音）
- 画面页：OK（视觉验证通过）

## 关闭直播
1. 直播伴侣里点「关闭直播」结束推流；
2. 模块检测到下播后自动退出并生成场次报告（直播中每 5 分钟也会快照到 `state\session-report-latest.md`，被硬杀也不丢数据）；
3. 进程残留或想立即全关：双击 `stop-all.bat`（只关本模块相关进程，不动直播伴侣和其他软件）。

## 音频走线与“其他声音混入”的解决

**当前方式（VB-Cable 虚拟声卡，已装好）**：虚拟形象的语音由 ffplay 播放 → Windows 应用首选项把 ffplay.exe 输出指到 **CABLE Input** → 本地扬声器听不到 → 伴侣用**麦克风源 CABLE Output** 采集进直播。

⚠️ **维护注意**：
- ffplay 的输出路由在 Windows 设置 → 系统 → 声音 → 音量混合器里的 ffplay 条目（应用退出后条目会消失，但首选项已保存，下次播放自动生效）；
- 伴侣里虚拟形象的语音来自麦克风源 **CABLE Output**，不是应用音频；应用音频 [chrome] 源已废弃可删；
- 场景窗口（Chrome）现在不承担任何声音职责，看其他直播用 Edge 互不干扰。
1. 下载：https://vb-audio.com/Cable/ （VBCABLE_Driver_Setup.zip）→ 解压 →
2. 右键 `VBCABLE_Setup_x64.exe` → **以管理员身份运行** → Install → **重启电脑**；
3. Windows 设置 → 系统 → 声音 → 高级 →「应用音量和设备首选项」→ 找到 **ffplay.exe** → 输出改为 **CABLE Input (VB-Audio Virtual Cable)**；
4. config.json 把 `voice.playback` 从 `scene` 改成 `ffplay`（语音改由 ffplay 播放，进虚拟声卡）；
5. 直播伴侣 → 添加音频源 → **麦克风**类型 → 选 **CABLE Output (VB-Audio Virtual Cable)** → 音量 100、不静音；
6. 完成：语音只走虚拟声卡进直播，看任何直播/视频都不会混入；想自己听到就把该通道“音频监听”设为“监听且输出”。

**调音台各通道职责**：
| 通道 | 用途 |
| --- | --- |
| 麦克风 | 真人说话（平时静音） |
| 扬声器（桌面声音） | scene 模式下静音；ffplay+Cable 模式下也静音（语音走 Cable 通道） |
| 应用音频 [chrome] | scene 模式下语音走这里（场景窗口 = Chrome 专用实例） |
| 麦克风(CABLE Output) | ffplay+Cable 模式下语音走这里 |

## 边界

- 不发弹幕、不评论、不点赞、不关注 —— 全程只读页面，唯一"写"操作是空。
- 遵守抖音规则：回复限频、不碰敏感内容；开播动作必须本人完成（平台要求直播客户端）。
