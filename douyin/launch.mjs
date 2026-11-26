// 共享浏览器启动器：用系统已装的 Edge（不下载 chromium），持久化 profile 保留登录态。
import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = __dirname;
export const STATE = path.join(ROOT, 'state');
export const PROFILE = path.join(STATE, 'profile');

export const EDGE_CANDIDATES = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

export function findEdge() {
  for (const p of EDGE_CANDIDATES) if (fs.existsSync(p)) return p;
  throw new Error('找不到 Microsoft Edge，请确认已安装');
}

export async function launch({ headed = false, slowMo = 0, offscreen = false } = {}) {
  fs.mkdirSync(STATE, { recursive: true });
  fs.mkdirSync(PROFILE, { recursive: true });
  const ctx = await chromium.launchPersistentContext(PROFILE, {
    executablePath: findEdge(),
    headless: !headed,
    slowMo,
    viewport: { width: 1280, height: 900 },
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    args: [
      '--disable-blink-features=AutomationControlled',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-features=msEdgeSidebarV2',
      ...(offscreen ? ['--window-position=-32000,-32000', '--window-size=1280,900'] : []),
    ],
    ignoreDefaultArgs: ['--enable-automation'],
  });
  // 抹掉最明显的自动化痕迹
  await ctx.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });
  return ctx;
}

export function log(...parts) {
  const line = `[${new Date().toISOString()}] ${parts.join(' ')}`;
  console.log(line);
  fs.mkdirSync(STATE, { recursive: true });
  fs.appendFileSync(path.join(STATE, 'douyin.log'), line + '\n', 'utf8');
}
