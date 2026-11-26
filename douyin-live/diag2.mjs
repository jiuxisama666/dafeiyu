// 诊断：临时 profile 开直播间，每 5 秒快照聊天列表，观察消息流是否到达
import { chromium, findEdge } from './lib/launch.mjs';
import { openRoomPage } from './lib/room.mjs';
import fs from 'node:fs';
import path from 'node:path';

const roomId = process.argv[2];
if (!roomId) {
  console.error('用法: node diag2.mjs <roomId>');
  process.exit(2);
}
const prof = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(?=[A-Za-z]:)/, '')), '..', 'state-diagprof2');
const ctx = await chromium.launchPersistentContext(prof, {
  executablePath: findEdge(),
  headless: false,
  viewport: { width: 1280, height: 900 },
  locale: 'zh-CN',
  timezoneId: 'Asia/Shanghai',
  args: [
    '--disable-blink-features=AutomationControlled',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=msEdgeSidebarV2',
    '--mute-audio',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--window-position=-32000,-32000',
    '--window-size=1280,900',
  ],
  ignoreDefaultArgs: ['--enable-automation'],
});
const page = await openRoomPage(ctx, roomId);
const snap = () => page.evaluate(() => {
  const list = document.querySelector('.webcast-chatroom___list');
  if (!list) return { mounted: false };
  return {
    mounted: true,
    total: list.querySelectorAll('.webcast-chatroom___item').length,
    texts: [...list.querySelectorAll('.webcast-chatroom___item')].slice(-3).map((n) => (n.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40)),
  };
});
const t0 = Date.now();
while (Date.now() - t0 < 100000) {
  const s = await snap().catch(() => ({ err: 'evaluate failed' }));
  console.log(`[${Math.round((Date.now() - t0) / 1000)}s] ` + JSON.stringify(s));
  await page.waitForTimeout(5000);
}
await ctx.close().catch(() => {});
process.exit(0);
