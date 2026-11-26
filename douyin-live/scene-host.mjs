// 直播画面宿主（独立常驻进程）：持有 8791 数据服务 + 无边框画面窗口
// 由 run-live 自动拉起（detached），run-live 重启/退出都不会关掉它；
// 只有手动关掉这个画面窗口，本进程才退出。
// 用法：node scene-host.mjs（一般不用手动跑，run-live 会自动拉起）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSceneServer } from './lib/server.mjs';
import { findEdge, chromium, LIVE_STATE } from './lib/launch.mjs';

// 场景窗口浏览器：优先 Chrome（独立于 msedge，避免应用音频互相污染），找不到再用 Edge
function findSceneBrowser() {
  if (cfg.scene?.browserPath && fs.existsSync(cfg.scene.browserPath)) return cfg.scene.browserPath;
  const chromeCandidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(ROOT, 'chrome', 'chrome.exe'),
  ];
  for (const p of chromeCandidates) if (fs.existsSync(p)) return p;
  return findEdge();
}

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
const port = cfg.scene?.port ?? 8791;
const sceneUrl = `http://127.0.0.1:${port}/`;

let srv;
try {
  srv = await createSceneServer({
    port,
    sceneDir: path.join(ROOT, 'scene'),
    memesDir:
      cfg.petMemesDir ||
      path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', 'dsh-pet', 'assets', 'memes'),
    stateDir: LIVE_STATE,
  });
} catch {
  console.log('scene-host: 8791 已被占用（另一个宿主在跑），退出。');
  process.exit(0);
}
const { state } = srv;

const browserExe = findSceneBrowser();
const isChrome = /chrome\.exe$/i.test(browserExe);
const profDir = path.join(LIVE_STATE, isChrome ? 'chrome-scene-profile' : 'scene-profile');
const base = {
  executablePath: browserExe,
  headless: false,
  args: [
    '--no-first-run',
    '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required',
    `--app=${sceneUrl}`,
    '--window-position=60,60',
    '--window-size=1280,720',
  ],
  ignoreDefaultArgs: ['--enable-automation', '--no-sandbox'],
};
let ctx;
try {
  ctx = await chromium.launchPersistentContext(profDir, { ...base, viewport: null });
} catch {
  ctx = await chromium.launchPersistentContext(profDir, {
    ...base,
    args: [...base.args, '--no-sandbox'],
    ignoreDefaultArgs: ['--enable-automation'],
    viewport: null,
  });
}
const page = ctx.pages()[0] ?? (await ctx.newPage());
if (!page.url().startsWith('http')) {
  await page.goto(sceneUrl, { waitUntil: 'domcontentloaded' }).catch(() => {});
}
ctx.on('close', () => process.exit(0));
console.log(`[scene-host] 就绪：画面窗口已打开 (${sceneUrl})，数据服务 :${port}`);

// 看门狗：直播模块 30s 没推送 → 标记模块未运行
setInterval(() => {
  if (state.updatedAt > 0 && Date.now() - state.updatedAt > 30000) {
    state.live = false;
    state.speaking = false;
    state.subtitle = '';
    state.subtitleIdle = '直播模块未运行（等待 run-live 启动）';
  }
}, 5000);
setInterval(() => {}, 60000);
