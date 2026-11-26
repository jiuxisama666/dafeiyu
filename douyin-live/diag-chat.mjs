// 一次性诊断：用独立临时 profile 打开直播间，检查聊天列表挂载状态（不碰正式 profile）
import { chromium, findEdge, LIVE_STATE } from './lib/launch.mjs';
import { openRoomPage } from './lib/room.mjs';
import fs from 'node:fs';
import path from 'node:path';

const roomId = process.argv[2] || JSON.parse(fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/( [A-Za-z]:)/, '$1')), '..', 'config.json'), 'utf8')).roomId;
const prof = LIVE_STATE + '-diagprof';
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
    '--window-position=-32000,-32000',
    '--window-size=1280,900',
  ],
  ignoreDefaultArgs: ['--enable-automation'],
});
const page = await openRoomPage(ctx, roomId);
await page.waitForTimeout(15000);
const info = await page.evaluate(() => ({
  title: document.title,
  url: location.href.slice(0, 80),
  hasList: !!document.querySelector('.webcast-chatroom___list'),
  listItems: document.querySelectorAll('.webcast-chatroom___item').length,
  chatroomNode: !!document.querySelector('[class*="chatroom"]'),
  loginWall: /扫码|登录|二维码/.test((document.body.innerText || '').slice(0, 500)),
  bodySnippet: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 260),
}));
console.log('DIAG=' + JSON.stringify(info, null, 1));
await ctx.close().catch(() => {});
process.exit(0);
