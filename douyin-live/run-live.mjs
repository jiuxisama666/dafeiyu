// 大肥鱼抖音自动直播主循环
// 流程：登录检查 → 等开播（自动发现房间号）→ 开直播画面页 → 抓弹幕 → AI 回复 → TTS 语音 + 字幕
// 不发任何文字弹幕。下播自动退出。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, LIVE_STATE } from './lib/launch.mjs';
import { checkWhoami } from './lib/whoami.mjs';
import { openRoomPage, roomStatus } from './lib/room.mjs';
import { attachDanmaku } from './lib/danmaku.mjs';
import { Brain } from './lib/brain.mjs';
import { Voice } from './lib/tts.mjs';
import { spawn, execSync } from 'node:child_process';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));

// 节目内容配置（config.json 的 content 段可覆盖）
const contentCfg = {
  opening: cfg.content?.opening !== false,
  welcome: {
    enabled: cfg.content?.welcome?.enabled !== false,
    cooldownSec: cfg.content?.welcome?.cooldownSec ?? 30,
    maxPerHour: cfg.content?.welcome?.maxPerHour ?? 10,
  },
  idleTalk: {
    enabled: cfg.content?.idleTalk?.enabled !== false,
    sec: cfg.content?.idleTalk?.idleSec ?? 180,
    maxPerHour: cfg.content?.idleTalk?.maxPerHour ?? 12,
  },
  talent: { enabled: cfg.content?.talent?.enabled !== false, intervalSec: cfg.content?.talent?.intervalSec ?? 240 },
  knowledge: { enabled: cfg.content?.knowledge?.enabled !== false, intervalSec: cfg.content?.knowledge?.intervalSec ?? 900 },
};
const IDLE_FALLBACKS = ['有没有人来聊聊天呀', '刚坐下歇会儿，你们都在忙啥呢', '今天想听点什么呀，弹幕告诉我'];
const KNOWLEDGE_FALLBACKS = ['考考你们：章鱼有几个心脏？是三个哦～', '蜂蜜是不会变质的天然食物之一哦～', '章鱼的血是蓝色的，惊不惊喜～'];
const TALENT_ACTIONS = ['优雅女仆舞', '可爱宅舞', '轻快摇摆舞', '小提琴演奏', '原地专心玩魔方', '吹笛子', '抽陀螺', '踢毽子', '三球抛接', '荡秋千', '凭空生花', '扑克魔术'];
for (const [k, v] of Object.entries(process.argv.slice(2).reduce((acc, a, i, arr) => {
  if (a.startsWith('--')) acc[a.slice(2)] = arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true;
  return acc;
}, {}))) {
  if (k === 'room') cfg.roomId = String(v);
  if (k === 'no-voice') cfg.voice.enabled = false;
  if (k === 'scene-off') cfg.scene.enabled = false;
}

fs.mkdirSync(LIVE_STATE, { recursive: true });
const logFile = path.join(LIVE_STATE, 'live.log');
const dmFile = path.join(LIVE_STATE, 'danmaku.jsonl');
const replyFile = path.join(LIVE_STATE, 'replies.jsonl');
const logger = (...parts) => {
  const line = `[${new Date().toISOString()}] ${parts.join(' ')}`;
  console.log(line);
  fs.appendFileSync(logFile, line + '\n', 'utf8');
};

const state = {
  live: false,
  roomTitle: '',
  viewers: 0,
  subtitle: '',
  subtitleIdle: '大肥鱼准备中，请把本窗口交给直播伴侣采集',
  speaking: false,
  danmaku: [],
  startedAt: 0,
  lastEnter: null,
  game: null,
  ttsFile: '',
  reloadToken: 0,
};
let mainCtx = null;
let pushTimerRef = null;
let sceneUp = false;

// 场次数据留存：弹幕/回复/错误/语音引擎统计，下播后生成场次报告供复盘维护
const allDanmaku = [];
const allReplies = [];
const errLog = [];
const voiceStats = { breeze: 0, edge: 0, 'windows-sapi': 0, fail: 0 };
let sessionStartAt = 0;
const errFile = path.join(LIVE_STATE, 'errors.jsonl');
function logErr(type, detail) {
  const e = { at: new Date().toISOString(), type, detail: String(detail).slice(0, 300) };
  errLog.push(e);
  try { fs.appendFileSync(errFile, JSON.stringify(e) + '\n', 'utf8'); } catch {}
  logger(`[${type}]`, e.detail);
}
function writeSessionReport(reason) {
  try {
    if (!allDanmaku.length && !allReplies.length && !errLog.length) {
      logger('本次无直播数据，跳过场次报告');
      return '';
    }
    const ts = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = `${ts.getFullYear()}${pad(ts.getMonth() + 1)}${pad(ts.getDate())}-${pad(ts.getHours())}${pad(ts.getMinutes())}`;
    const file = path.join(LIVE_STATE, `session-report-${stamp}.md`);
    const durMin = sessionStartAt ? Math.max(1, Math.round((Date.now() - sessionStartAt) / 60000)) : 0;
    const users = [...new Set(allDanmaku.map((d) => d.user).filter(Boolean))];
    const sugRe = /建议|希望|能不能|可不可以|下次|加个|试试|提问|为什么|怎么/;
    const suggestions = allDanmaku.filter((d) => sugRe.test(d.text || ''));
    const errGroups = {};
    for (const e of errLog) errGroups[e.type] = (errGroups[e.type] || 0) + 1;
    const lines = [];
    lines.push(`# 直播场次报告 ${stamp}`);
    lines.push('');
    lines.push(`- 下播原因: ${reason}`);
    lines.push(`- 开播检测时间: ${sessionStartAt ? new Date(sessionStartAt).toISOString() : '未知'}，直播时长 ≈ ${durMin} 分钟`);
    lines.push(`- 弹幕: ${allDanmaku.length} 条，独立观众 ${users.length} 人（${users.join('、') || '无'}）`);
    lines.push(`- 回复: ${allReplies.length} 条`);
    lines.push(`- 语音引擎: breeze=${voiceStats.breeze || 0}，edge=${voiceStats.edge || 0}，windows-sapi=${voiceStats['windows-sapi'] || 0}，失败=${voiceStats.fail || 0}`);
    lines.push(`- 错误: ${errLog.length} 条` + (Object.keys(errGroups).length ? `（${Object.entries(errGroups).map(([k, v]) => `${k}×${v}`).join('、')}）` : ''));
    lines.push('');
    if (suggestions.length) {
      lines.push('## 观众反馈/建议（候选）');
      for (const d of suggestions) lines.push(`- [${d.user}] ${d.text}`);
      lines.push('');
    }
    if (allReplies.length) {
      lines.push('## 回复记录');
      for (const r of allReplies) lines.push(`- ${r.at} @${r.to} ←「${r.source}」→「${r.reply}」`);
      lines.push('');
    }
    if (errLog.length) {
      lines.push('## 错误明细');
      for (const e of errLog) lines.push(`- ${e.at} [${e.type}] ${String(e.detail).slice(0, 200)}`);
      lines.push('');
    }
    const tips = [];
    if ((voiceStats.edge || 0) + (voiceStats.fail || 0) > 0) tips.push('breeze TTS 当日容量不足（发生过回退）：检查 BreezeBlue 额度/账单，或维持 Edge 音色回退');
    if ((errGroups.brain || 0) > 0) tips.push('大脑调用出现错误：检查 SiliconFlow key/网络，或降低回复频率');
    if ((errGroups.captcha || 0) > 0) tips.push('监听页出现过验证码：下次开播前先 headed 过一次滑块');
    if ((errGroups.listener || 0) > 2) tips.push('监听页多次失效：关注直播间页稳定性，必要时降低刷新频率');
    if (allDanmaku.length === 0) tips.push('本场没有弹幕被捕获：确认采集源与监听页是否正常');
    if (tips.length) {
      lines.push('## 待维护事项');
      for (const t of tips) lines.push(`- ${t}`);
      lines.push('');
    }
    lines.push(`> 生成于 ${ts.toISOString()}，来源: live.log / danmaku.jsonl / replies.jsonl / errors.jsonl`);
    fs.writeFileSync(file, lines.join('\n') + '\n', 'utf8');
    logger('场次报告已生成:', file);
    return file;
  } catch (e) {
    logger('场次报告生成失败:', String(e?.message ?? e));
    return '';
  }
}

/** 确保独立画面宿主在跑（跑着就复用，没跑就拉起 detached 子进程，模块重启不影响画面窗口） */
async function ensureScene() {
  if (cfg.scene?.enabled === false) return false;
  const port = cfg.scene?.port ?? 8791;
  const alive = await fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.ok).catch(() => false);
  if (alive) {
    logger('直播画面宿主已在运行，直接复用（画面窗口不受模块重启影响）');
    return true;
  }
  logger('拉起直播画面宿主（独立进程）…');
  const child = spawn(process.execPath, [path.join(ROOT, 'scene-host.mjs')], {
    cwd: ROOT,
    stdio: 'ignore',
    detached: true,
    windowsHide: true,
  });
  child.unref();
  for (let i = 0; i < 25; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const ok = await fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.ok).catch(() => false);
    if (ok) {
      logger('画面宿主就绪（app 模式无边框，交给直播伴侣窗口采集）');
      return true;
    }
  }
  logger('画面宿主启动失败，继续无画面运行');
  return false;
}

function startScenePush() {
  const port = cfg.scene?.port ?? 8791;
  sceneUp = true;
  return setInterval(() => {
    fetch(`http://127.0.0.1:${port}/update`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(state),
    }).catch(() => {});
  }, 1000);
}

/** 桌宠镜像：轮询 DSH 桌宠宿主的实时状态，让直播画面里的鱼跟随桌面那只（同动画、同步碎碎念） */
const PET_SEGMENT = '/dsh-pet-7340';
let petBase = null;
function dshListenPorts() {
  try {
    const tl = execSync('tasklist /FI "IMAGENAME eq DSH NEXT.exe" /FO CSV /NH', { encoding: 'utf8' });
    const pids = [...tl.matchAll(/"DSH NEXT\.exe","(\d+)"/g)].map((m) => m[1]);
    const ns = execSync('netstat -ano -p tcp', { encoding: 'utf8' });
    const ports = new Set();
    for (const line of ns.split('\n')) {
      const m = line.trim().match(/^TCP\s+127\.0\.0\.1:(\d+)\s+\S+\s+LISTENING\s+(\d+)$/);
      if (m && pids.includes(m[2])) ports.add(m[1]);
    }
    return [...ports];
  } catch {
    return [];
  }
}
async function discoverPetBase() {
  for (const p of dshListenPorts()) {
    const base = `http://127.0.0.1:${p}${PET_SEGMENT}`;
    const ok = await fetch(`${base}/state`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok).catch(() => false);
    if (ok) return base;
  }
  return null;
}
function startPetMirror() {
  return setInterval(async () => {
    try {
      if (!petBase) petBase = await discoverPetBase();
      if (!petBase) return;
      const s = await fetch(`${petBase}/state`, { signal: AbortSignal.timeout(3000) }).then((r) => r.json());
      const leaf = (n) => s?.pets?.main?.[n]?.data ?? null;
      const animRaw = leaf('anim');
      const say = leaf('say');
      const sleepData = leaf('sleep');
      const animName = typeof animRaw === 'string' ? animRaw : animRaw?.label || animRaw?.name || animRaw?.anim || null;
      const sleeping = sleepData && (sleepData === true || sleepData.sleeping === true || sleepData.state === true);
      // say.image 是表情卡 PNG（assets/memes/<名>.png），不是动画 webm —— 走 petSayImage 卡片链路
      state.petAnim = animName || (sleeping ? '睡觉-循环' : null);
      state.petSay = say?.text || '';
      state.petSayImage = say?.image || null;
      state.petAssetBase = `${petBase}/thumb/main`;
    } catch {
      petBase = null; // DSH 端口可能漂移，下轮重新发现
    }
  }, 2000);
}

/** 动作驱动：定期让桌宠做一个小动作（宿主 /anim 指令，桌面那只和直播镜像同步做） */
let animPool = null;
async function loadAnimPool() {
  if (!petBase) return null;
  try {
    const cfgData = await fetch(`${petBase}/config`, { signal: AbortSignal.timeout(6000) }).then((r) => r.json());
    const cats = cfgData?.animations?.categories ?? [];
    const pool = [];
    for (const c of cats) for (const a of c.actions ?? []) pool.push(a);
    return pool.length ? pool : null;
  } catch {
    return null;
  }
}
async function postAnim(name) {
  try {
    if (!petBase) return false;
    const r = await fetch(`${petBase}/anim?pet=main&surface=desktop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name }),
      signal: AbortSignal.timeout(5000),
    }).then((x) => x.json()).catch(() => null);
    if (r?.ok) {
      logger(`桌宠动作指令: ${name}`);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function startAnimDriver() {
  const tick = async () => {
    try {
      if (!petBase) return;
      if (!animPool) animPool = await loadAnimPool();
      if (!animPool) return;
      const name = animPool[Math.floor(Math.random() * animPool.length)];
      await postAnim(name);
    } catch { /* 静默 */ }
  };
  setTimeout(tick, 30000);
  return setInterval(tick, 110000 + Math.floor(Math.random() * 40000));
}

async function main() {
  logger('=== 直播模块启动 ===', cfg.noVoiceMode ? '' : '');
  logger('1/5 检查抖音登录态…');
  const who = await checkWhoami({ headed: true });
  if (who.captcha) {
    logger('遇到验证码：运行 node login.mjs，在弹出的窗口里过一次滑块并确认用小号登录。');
    throw new Error('CAPTCHA');
  }
  const mainNick = String(cfg.account?.mainNickname || '').trim();
  if (who.loggedIn && mainNick && (who.nickname || '').includes(mainNick)) {
    logger('⛔ 检测到登录的是主账号！直播只能用小号。请删除 state\\profile 目录，运行 node login.mjs 用小号重新登录。');
    throw new Error('MAIN_ACCOUNT_DETECTED');
  }
  if (!who.loggedIn) {
    logger('直播模块尚未登录。运行 node login.mjs，用【小号】扫码登录一次（主账号不能登在这）。');
    throw new Error('NOT_LOGGED_IN');
  }
  logger('登录态 OK', who.nickname ? `(${who.nickname})` : '');

  logger('2/5 确定直播间号…');
  let roomId = cfg.roomId || '';
  if (!roomId) {
    logger('config.json 未填 roomId，进入自动发现循环（每轮从小号主页找直播间链接；检测到开播才会出现）…');
    const discCtx = await launch({ headed: true, offscreen: true });
    try {
      const dpage = discCtx.pages()[0] ?? (await discCtx.newPage());
      const maxRounds = Math.ceil((cfg.live?.maxHours ?? 6) * 3600 * 1000 / Math.max(10, (cfg.live?.pollIntervalSec ?? 15) * 1000));
      for (let i = 0; i < maxRounds && !roomId; i++) {
        await dpage.goto('https://www.douyin.com/user/self', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
        await dpage.waitForTimeout(6000);
        const title = await dpage.title().catch(() => '');
        if (/验证码/.test(title)) {
          logger('发现循环遇到验证码（headed 窗口在屏幕外，拉出来过一次滑块即可），30s 后重试');
          await dpage.waitForTimeout(30000);
          continue;
        }
        roomId = await dpage
          .evaluate(() => {
            const a = document.querySelector('a[href*="live.douyin.com/"]');
            if (a) {
              const m = a.getAttribute('href').match(/live\.douyin\.com\/(\d+)/);
              return m ? m[1] : '';
            }
            return '';
          })
          .catch(() => '');
        if (roomId) {
          logger('自动发现房间号:', roomId, '（已写回 config.json 固化）');
          cfg.roomId = roomId;
          try { fs.writeFileSync(path.join(ROOT, 'config.json'), JSON.stringify(cfg, null, 2) + '\n', 'utf8'); } catch {}
        } else {
          logger(`第 ${i + 1} 轮未发现开播——请在直播伴侣点「开始直播」，${Math.max(10, cfg.live?.pollIntervalSec ?? 15)}s 后重试`);
          await dpage.waitForTimeout(Math.max(10, cfg.live?.pollIntervalSec ?? 15) * 1000);
        }
      }
    } finally {
      await discCtx.close().catch(() => {});
    }
    if (!roomId) throw new Error('NO_ROOM_ID');
  }
  logger('房间号 =', roomId);

  logger('3/5 等待开播（轮询房间状态）…');
  const ctx = await launch({ headed: true, offscreen: true });
  mainCtx = ctx;
  let page = null;
  let live = false;
  const pollMs = Math.max(5, cfg.live?.pollIntervalSec ?? 15) * 1000;
  for (let i = 0; i < Math.ceil((cfg.live?.maxHours ?? 6) * 3600 * 1000 / pollMs); i++) {
    page = await openRoomPage(ctx, roomId);
    const st = await roomStatus(page);
    if (st.captcha) {
      logger('房间页遇到验证码，等下一轮再试（若反复出现，请 headed 打开过一次滑块）');
    } else if (st.live) {
      live = true;
      state.live = true;
      sessionStartAt = Date.now();
      state.startedAt = Date.now();
      state.roomTitle = st.roomTitle || state.roomTitle;
      state.viewers = st.viewers || 0;
      state.subtitleIdle = '直播中 · 听弹幕中…';
      logger('检测到开播！房间:', state.roomTitle, '在线:', st.viewers);
      break;
    } else {
      logger(`未开播（第 ${i + 1} 轮）`, st.ended ? '(页面显示已结束/未开播)' : '');
    }
    await page.waitForTimeout(pollMs);
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
  }
  if (!live) throw new Error('等待开播超时退出');

  logger('4/5 启动直播画面 + 弹幕监听 + 大脑…');
  sceneUp = await ensureScene();
  if (sceneUp) {
    pushTimerRef = startScenePush();
    startPetMirror();
  }
  startAnimDriver();

  const brain = new Brain(cfg, cfg.personaPath);
  logger('大脑就绪:', brain.cfg.provider, brain.cfg.model);

  const voice = cfg.voice?.enabled === false ? null : new Voice(cfg, path.join(ROOT, 'state'));
  if (voice) logger('语音就绪（breeze TTS，失败自动回退 Windows 本地语音）');
  else logger('语音已关闭（--no-voice），只上字幕');

  const danmaku = [];
  const recentReplies = [];
  const danmakuHealth = { mountedAt: Date.now(), nonEmptyAt: Date.now() };
  let staleWaitMs = 120000;
  let staleRebuilds = 0;
  let lastHandledReset = 0;
  // 内容节目单状态
  const speakQueue = []; // {kind, text, action?}
  const pendingWelcomes = [];
  const welcomedAt = new Map();
  const welcomeTimes = [];
  const idleTimes = [];
  let lastSpeechAt = Date.now();
  let lastWelcomeAt = 0;
  let game = null; // 猜数字游戏：{active, answer, min, max, endsAt}
  let lastHourMark = new Date().getHours();
  let reloadTokenSent = false;
  const handleDanmaku = (m) => {
    if (m.type === 'enter') {
      const u = (m.user || '').trim();
      if (!u) return;
      const now = Date.now();
      if (now - (welcomedAt.get(u) || 0) < 10 * 60 * 1000) return;
      welcomedAt.set(u, now);
      state.lastEnter = { user: u, at: now };
      pendingWelcomes.push(u);
      logger('进入', `${u} 来到直播间`);
      return;
    }
    danmaku.push(m);
    state.danmaku.push(m);
    allDanmaku.push(m);
    if (state.danmaku.length > 30) state.danmaku.shift();
    fs.appendFileSync(dmFile, JSON.stringify(m) + '\n', 'utf8');
    logger('弹幕', `${m.user}：${m.text}`);
  };
  const handleHealth = (mounted) => {
    logger(mounted ? '弹幕区已挂载 ✓' : '弹幕区未挂载（聊天列表没出现）');
  };
  let stopDanmaku = null;
  function attachListener() {
    try { stopDanmaku?.(); } catch {}
    stopDanmaku = attachDanmaku(page, handleDanmaku, {
      healthRef: danmakuHealth,
      onHealth: handleHealth,
      onHeartbeat: (hb) => {
        logger(`弹幕监听心跳: 列表条目=${hb.total} 聊天=${hb.chatCount} 初始化=${hb.initialized}`);
        if (hb.dump?.length) logger('未识别条目样本:', JSON.stringify(hb.dump.slice(0, 3)));
      },
    });
    danmakuHealth.mountedAt = Date.now();
  }
  attachListener();
  /** 监听页失效（页面被平台重置/崩溃/聊天断流）时重建：直接开全新浏览器会话（实测新标签页救不回断流的聊天） */
  async function reopenListener() {
    logger('直播间监听页失效，重建（全新浏览器会话）…');
    try { stopDanmaku?.(); } catch {}
    try { await page?.close()?.catch?.(() => {}); } catch {}
    try { await mainCtx?.close()?.catch?.(() => {}); } catch {}
    mainCtx = await launch({ headed: true, offscreen: true });
    page = await openRoomPage(mainCtx, roomId);
    attachListener();
    danmakuHealth.mountedAt = Date.now();
    danmakuHealth.nonEmptyAt = Date.now();
    danmakuHealth.lastChangeAt = Date.now();
    logger('直播间监听页已重建。');
  }

  const cadence = cfg.cadence ?? {};
  const cooldownMs = (cadence.cooldownSec ?? 8) * 1000;
  const maxPerHour = cadence.maxPerHour ?? 60;
  const ignoreRe = cadence.ignorePatterns ? new RegExp(cadence.ignorePatterns) : null;
  let lastReplyAt = 0;
  const replyTimes = [];

  // 统一开口：字幕 + 语音（首选场景窗口内播放 → 伴侣应用音频通道精确采集）+ 引擎统计
  const pushNow = () => fetch(`http://127.0.0.1:${cfg.scene?.port ?? 8791}/update`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(state),
  }).catch(() => {});

  async function waitSceneFlag(flag, val, timeoutMs) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const s = await fetch(`http://127.0.0.1:${cfg.scene?.port ?? 8791}/state`).then((r) => r.json()).catch(() => null);
      if (s && s[flag] === val) return true;
      await new Promise((r) => setTimeout(r, 250));
    }
    return false;
  }

  function cleanupTtsFiles(keepBase) {
    try {
      for (const f of fs.readdirSync(LIVE_STATE)) {
        if (/^tts-/.test(f) && f !== keepBase) fs.rmSync(path.join(LIVE_STATE, f), { force: true });
      }
    } catch {}
  }

  async function speakLine(text, { user = '' } = {}) {
    state.speaking = true;
    state.subtitle = user ? `@${user} ${text}` : text;
    const speechText = [user ? user.replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, '') : '', text].filter(Boolean).join(' ');
    const playbackMode = cfg.voice?.playback || 'scene'; // scene=场景窗口内播放；ffplay=本地默认设备（配合虚拟声卡 CABLE Input 用）
    if (voice) {
      let vr = null;
      try {
        vr = await voice.synthesize(speechText);
        voiceStats[vr.engine] = (voiceStats[vr.engine] || 0) + 1;
      } catch (e) {
        voiceStats.fail += 1;
        logErr('tts', String(e?.message ?? e));
      }
      if (vr) {
        logger('语音输出路径:', playbackMode === 'scene' && sceneUp ? '场景窗口内播放（→伴侣应用音频通道采集）' : '本地设备播放', '| engine=' + vr.engine);
      }
      if (vr && sceneUp && playbackMode === 'scene') {
        // 首选：场景窗口内播放 → 伴侣「应用音频 [msedge]」通道精确采集，不混桌面杂音
        state.ttsFile = '/tts/' + path.basename(vr.file);
        await pushNow();
        const started = await waitSceneFlag('ttsPlaying', true, 6000);
        if (started) {
          await waitSceneFlag('ttsPlaying', false, 90000);
          cleanupTtsFiles(path.basename(vr.file));
        } else {
          logger('场景播放未启动，回退本地扬声器播放');
          await voice.play(vr.file);
          cleanupTtsFiles(path.basename(vr.file));
          // 场景页面可能过旧（没有音频播放器）——推一次刷新令牌让它自动重载（每场只推一次）
          if (sceneUp && !reloadTokenSent) {
            reloadTokenSent = true;
            state.reloadToken = Date.now();
            await pushNow();
            logger('已推送场景页刷新令牌（自动重载到最新播放器）');
          }
        }
      } else if (vr) {
        await voice.play(vr.file);
      } else {
        await new Promise((r) => setTimeout(r, Math.max(2500, text.length * 260)));
      }
    } else {
      await new Promise((r) => setTimeout(r, Math.max(2500, text.length * 260)));
    }
    state.speaking = false;
    state.subtitle = '';
    state.ttsFile = '';
    lastSpeechAt = Date.now();
  }

  // 互动主循环：猜数字游戏 > 弹幕回复/点播 > 欢迎进入 > 才艺/冷知识队列 > 暖场 > 整点报时
  (async () => {
    while (state.live) {
      await new Promise((r) => setTimeout(r, 200));
      if (state.speaking) continue;
      const now = Date.now();
      while (welcomeTimes.length && now - welcomeTimes[0] > 3600 * 1000) welcomeTimes.shift();
      while (idleTimes.length && now - idleTimes[0] > 3600 * 1000) idleTimes.shift();

      // 0) 猜数字游戏：游戏期间的数字弹幕优先处理（不走人设/过滤/冷却）
      if (game && game.active) {
        const pendingGuess = danmaku.filter((d) => !d.handled && /^\d{1,3}$/.test((d.text || '').trim()));
        if (pendingGuess.length) {
          const g = pendingGuess[pendingGuess.length - 1];
          for (const d of pendingGuess) d.handled = true;
          const guess = Number(g.text.trim());
          if (guess === game.answer) {
            game.active = false;
            state.game = null;
            logger('游戏', `${g.user} 猜中！答案 ${game.answer}`);
            await speakLine(`哇 ${guess} 正中靶心！就是 ${game.answer}！${g.user.replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, '')} 猜对啦，奖励你一句夸夸：真聪明～`);
            continue;
          }
          if (guess < 1 || guess > 50) {
            await speakLine(`${guess}？范围是 1 到 50 哦`);
            continue;
          }
          if (guess > game.answer) {
            game.max = Math.min(game.max, guess - 1);
            await speakLine(`${guess}？大了大了，范围缩到 ${game.min} 到 ${game.max}`);
          } else {
            game.min = Math.max(game.min, guess + 1);
            await speakLine(`${guess}？小了小了，范围缩到 ${game.min} 到 ${game.max}`);
          }
          state.game = { active: true, min: game.min, max: game.max };
          continue;
        }
      }

      // 0.5) 游戏超时公布答案
      if (game && game.active && now > game.endsAt) {
        const ans = game.answer;
        game.active = false;
        state.game = null;
        logger('游戏', `猜数字超时，答案是 ${ans}`);
        await speakLine(`时间到！公布答案：${ans}。没猜中的都是被外星人干扰了，下次再来～`);
        continue;
      }

      // 1) 弹幕回复 / 点播才艺（最高优先级）
      const pending = danmaku.filter((d) => !d.handled && d.type !== 'enter');
      if (pending.length && now - lastReplyAt >= cooldownMs && replyTimes.length < maxPerHour) {
        const target = pending[pending.length - 1];
        // 点播才艺：弹幕里点表演直接演，不烧 LLM
        const tm = (target.text || '').match(/(女仆舞|宅舞|摇摆舞|小提琴|魔方|笛子|陀螺|毽子|秋千|抛接|魔术|生花|跳舞)/);
        if (tm) {
          const name = TALENT_ACTIONS.find((a) => a.includes(tm[1])) || TALENT_ACTIONS.find((a) => tm[1].includes(a.slice(0, 2))) || TALENT_ACTIONS[0];
          for (const d of pending) d.handled = true;
          lastReplyAt = now;
          replyTimes.push(now);
          const line = { at: new Date().toISOString(), to: target.user, reply: `点播成功：${name}`, source: target.text, kind: 'talent' };
          allReplies.push(line);
          fs.appendFileSync(replyFile, JSON.stringify(line) + '\n', 'utf8');
          logger('点播', `${target.user} 点了 ${name}`);
          await speakLine(`来咯，看我的${name}～`);
          await postAnim(name);
          continue;
        }
        if ((target.text || '').length < (cadence.minTextLength ?? 2)) { target.handled = true; continue; }
        if ((target.text || '').length > (cadence.maxTextLength ?? 60)) { target.handled = true; continue; }
        if (ignoreRe && ignoreRe.test(target.text)) { target.handled = true; continue; }
        const recentWindow = danmaku.slice(-20).map((d) => ({ user: d.user, text: d.text }));
        let reply = '';
        try {
          reply = await brain.reply(recentWindow, recentReplies);
        } catch (e) {
          logErr('brain', String(e?.message ?? e));
          lastReplyAt = Date.now();
          continue;
        }
        for (const d of pending) d.handled = true;
        if (!reply) continue; // [SKIP]
        // 人设卡要求回复自带 @昵称，主循环会统一加 @——去掉重复的那份
        const dupe = `@${target.user}`;
        if (reply.startsWith(dupe)) reply = reply.slice(dupe.length).trim();
        if (!reply) continue; // [SKIP]
        lastReplyAt = Date.now();
        replyTimes.push(now);
        staleRebuilds = 0; // 弹幕恢复捕获，重建退避重置
        staleWaitMs = 120000;
        recentReplies.push(reply);
        if (recentReplies.length > 20) recentReplies.shift();

        const line = { at: new Date().toISOString(), to: target.user, reply, source: target.text };
        allReplies.push(line);
        fs.appendFileSync(replyFile, JSON.stringify(line) + '\n', 'utf8');
        logger('回复', `@${target.user} → ${reply}`);
        await speakLine(reply, { user: target.user });
        continue;
      }

      // 2) 欢迎进入直播间的观众
      if (contentCfg.welcome.enabled && pendingWelcomes.length && now - lastWelcomeAt >= contentCfg.welcome.cooldownSec * 1000 && welcomeTimes.length < contentCfg.welcome.maxPerHour) {
        const u = pendingWelcomes.shift();
        lastWelcomeAt = now;
        welcomeTimes.push(now);
        logger('欢迎', u);
        await speakLine(`欢迎 ${u} 来到直播间～`);
        continue;
      }

      // 3) 才艺表演 / 冷知识队列
      if (speakQueue.length) {
        const item = speakQueue.shift();
        if (item.action) {
          const ok = await postAnim(item.action);
          if (!ok) continue;
        }
        logger(item.kind, item.text);
        await speakLine(item.text);
        continue;
      }

      // 4) 暖场话题（直播间安静时主动开口）
      if (contentCfg.idleTalk.enabled && now - lastSpeechAt >= contentCfg.idleTalk.sec * 1000 && idleTimes.length < contentCfg.idleTalk.maxPerHour) {
        let t = '';
        try {
          t = await brain.say('idle');
        } catch (e) {
          logErr('brain-idle', String(e?.message ?? e));
        }
        t = t || IDLE_FALLBACKS[Math.floor(Math.random() * IDLE_FALLBACKS.length)];
        idleTimes.push(now);
        logger('暖场', t);
        await speakLine(t);
        continue;
      }

      // 5) 整点报时
      const dNow = new Date();
      if (dNow.getMinutes() === 0 && dNow.getHours() !== lastHourMark) {
        lastHourMark = dNow.getHours();
        await speakLine(`唔，现在都${dNow.getHours()}点啦，时间过得真快，还有我陪着你们呢～`);
        continue;
      }
    }
  })();

  // 猜数字/冷知识轮换环节
  let knowledgeFlip = false;
  if (contentCfg.knowledge.enabled) {
    setInterval(async () => {
      if (!state.live || state.speaking || speakQueue.length || (game && game.active)) return;
      knowledgeFlip = !knowledgeFlip;
      if (knowledgeFlip) {
        let t = '';
        try {
          t = await brain.say('knowledge');
        } catch (e) {
          logErr('brain-knowledge', String(e?.message ?? e));
        }
        t = t || KNOWLEDGE_FALLBACKS[Math.floor(Math.random() * KNOWLEDGE_FALLBACKS.length)];
        speakQueue.push({ kind: 'knowledge', text: t });
      } else {
        const answer = 1 + Math.floor(Math.random() * 50);
        game = { active: true, answer, min: 1, max: 50, endsAt: Date.now() + 180000 };
        state.game = { active: true, min: 1, max: 50 };
        speakQueue.push({ kind: 'game', text: '来玩猜数字！我心里想了个 1 到 50 的整数，弹幕直接报数字，看谁先猜中～' });
      }
    }, contentCfg.knowledge.intervalSec * 1000);
  }

  // 才艺表演：隔一段时间报幕并驱动桌宠做表演动作（桌面那只和直播里同步）
  if (contentCfg.talent.enabled) {
    setInterval(async () => {
      if (!state.live || state.speaking || speakQueue.length) return;
      const name = TALENT_ACTIONS[Math.floor(Math.random() * TALENT_ACTIONS.length)];
      let intro = '';
      try {
        intro = await brain.say('talent', name);
      } catch (e) {
        logErr('brain-talent', String(e?.message ?? e));
      }
      intro = intro || `接下来看我的${name}～`;
      speakQueue.push({ kind: 'talent', text: intro, action: name });
    }, contentCfg.talent.intervalSec * 1000);
  }

  logger('5/5 运行中。下播后自动退出；Ctrl+C 手动停止。');

  // 场次报告定期快照：进程被硬杀也不丢复盘数据
  setInterval(() => {
    if (sessionStartAt) writeSessionReport('定期快照', true);
  }, 5 * 60 * 1000);

  // 开场白：开播第一句话
  if (contentCfg.opening) {
    let o = '';
    try {
      o = await brain.say('opening');
    } catch (e) {
      logErr('brain-opening', String(e?.message ?? e));
    }
    o = o || '大家好呀，我是小肥鱼，今天读弹幕聊天，偶尔给你们表演才艺～';
    logger('开场白', o);
    await speakLine(o);
  }

  // 下播监控 + 弹幕区自愈（页面死了就重建，绝不崩主进程）
  let downCount = 0;
  while (state.live) {
    await new Promise((r) => setTimeout(r, pollMs));
    try {
      // 平台重置检测：聊天列表突然清空 → 立即全新会话重建（比 stale 超时更快）
      if (danmakuHealth.resetAt && danmakuHealth.resetAt !== lastHandledReset) {
        lastHandledReset = danmakuHealth.resetAt;
        logErr('listener-reset', '聊天列表被平台重置清空，立即重建监听页');
        await reopenListener();
        continue;
      }
      // 冻结假死检测：聊天连接悄悄死亡时列表 DOM 冻结不清空（条数长期不变），旧检测发现不了 → 强制重建
      if (Date.now() - (danmakuHealth.lastChangeAt || danmakuHealth.mountedAt) > 300000) {
        logErr('listener-frozen', `弹幕列表 ${Math.round((Date.now() - (danmakuHealth.lastChangeAt || danmakuHealth.mountedAt)) / 1000)}s 条数无变化且无新弹幕，重建监听页`);
        danmakuHealth.mountedAt = Date.now();
        danmakuHealth.nonEmptyAt = Date.now();
        danmakuHealth.lastChangeAt = Date.now();
        await reopenListener();
        continue;
      }
      if (Date.now() - (danmakuHealth.nonEmptyAt || danmakuHealth.mountedAt) > staleWaitMs) {
        logErr('listener-stale', `弹幕列表 ${Math.round((Date.now() - (danmakuHealth.nonEmptyAt || danmakuHealth.mountedAt)) / 1000)}s 无消息，重建监听页（第 ${staleRebuilds + 1} 次）`);
        danmakuHealth.mountedAt = Date.now();
        danmakuHealth.nonEmptyAt = Date.now();
        await reopenListener();
        staleWaitMs = Math.min(600000, 120000 * Math.pow(2, staleRebuilds));
        continue;
      }
      const st = await roomStatus(page).catch(() => null);
      if (!st) throw new Error('roomStatus 无响应');
      state.viewers = st.viewers || state.viewers;
      if (st.captcha) {
        logErr('captcha', '监听页出现验证码');
        continue;
      }
      if (!st.live) {
        downCount += 1;
        logger(`页面显示未在播（${downCount}/${cfg.live?.downCountExit ?? 3}）`);
        if (downCount >= (cfg.live?.downCountExit ?? 3)) {
          state.live = false;
          logger('已下播，自动退出。');
        }
      } else {
        downCount = 0;
      }
    } catch (e) {
      logErr('listener', String(e?.message ?? e));
      try { await reopenListener(); } catch (e2) {
        logErr('listener-rebuild', String(e2?.message ?? e2));
        await new Promise((r) => setTimeout(r, 30000));
      }
    }
  }
  writeSessionReport('下播自动退出');
}

function cleanup() {
  if (pushTimerRef) clearInterval(pushTimerRef);
  try { mainCtx?.close()?.catch?.(() => {}); } catch {}
}
process.on('SIGINT', () => { logger('收到 Ctrl+C，退出。'); state.live = false; try { writeSessionReport('手动 Ctrl+C'); } catch {} cleanup(); process.exit(0); });

main()
  .then(() => cleanup())
  .catch((e) => {
    logger('FATAL', String(e?.message ?? e));
    try { writeSessionReport('异常退出: ' + String(e?.message ?? e).slice(0, 120)); } catch {}
    cleanup();
    process.exitCode = 1;
  });
