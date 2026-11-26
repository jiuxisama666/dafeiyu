// 直播间状态检测（只读）：打开 live.douyin.com/<roomId> 判断是否在播
// 判据：[data-e2e="living-container"] 存在 => 直播中；含"直播已结束/未开播/暂时离开"文案 => 未播
import { launch } from './launch.mjs';

const LIVE_TITLE_SUFFIX = / - 抖音直播.*$/;

export async function openRoomPage(ctx, roomId) {
  const page = ctx.pages().find((p) => p.url().includes(`live.douyin.com/${roomId}`))
    ?? (await ctx.newPage());
  if (!page.url().includes(`live.douyin.com/${roomId}`)) {
    await page.goto(`https://live.douyin.com/${roomId}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(5000);
  }
  return page;
}

export async function roomStatus(page) {
  return page
    .evaluate(() => {
      const title = document.title || '';
      const living = Boolean(document.querySelector('[data-e2e="living-container"]'));
      const body = document.body?.innerText || '';
      const ended = /直播已结束|直播回放|未开播|主播暂时离开|暂时离开了一下|当前时间未开播/.test(body.slice(0, 4000));
      const hasPlayer = Boolean(document.querySelector('video'));
      const chatroom = Boolean(document.querySelector('.webcast-chatroom'));
      let viewers = 0;
      const m = body.match(/在线观众\s*(\d+)/);
      if (m) viewers = Number(m[1]);
      const aud = document.querySelector('[data-e2e="live-room-audience"]');
      if (!viewers && aud) {
        const am = (aud.textContent || '').match(/(\d+)/);
        if (am) viewers = Number(am[1]);
      }
      let liveTitle = '';
      const nick = document.querySelector('[data-e2e="live-room-nickname"]');
      if (nick) liveTitle = (nick.textContent || '').trim().slice(0, 60);
      return { live: living || (hasPlayer && !ended), ended, hasPlayer, chatroom, viewers, liveTitle, title };
    })
    .then((r) => ({
      ...r,
      captcha: /验证码/.test(r.title || ''),
      roomTitle: (r.title || '').replace(LIVE_TITLE_SUFFIX, ''),
    }));
}

/** 轮询直到开播。ctx 需保持存活；返回 page。onPoll(status) 每轮回调。 */
export async function waitForLive(ctx, roomId, { pollIntervalSec = 15, maxWaitMs = 12 * 3600 * 1000, onPoll } = {}) {
  const deadline = Date.now() + maxWaitMs;
  let page = null;
  while (Date.now() < deadline) {
    page = await openRoomPage(ctx, roomId);
    const st = await roomStatus(page);
    if (onPoll) onPoll(st);
    if (st.live) return page;
    await page.waitForTimeout(Math.max(5, pollIntervalSec) * 1000);
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
    await page.waitForTimeout(5000);
  }
  throw new Error('等待开播超时');
}

// 直接运行：node lib/room.mjs <roomId>  （只读探测一次）
if (process.argv[1] && process.argv[1].endsWith('room.mjs')) {
  const roomId = process.argv[2];
  if (!roomId) {
    console.error('用法: node lib/room.mjs <roomId>');
    process.exit(1);
  }
  const ctx = await launch({ headed: true, offscreen: true });
  try {
    const page = await openRoomPage(ctx, roomId);
    const st = await roomStatus(page);
    console.log(JSON.stringify(st, null, 2));
  } finally {
    await ctx.close().catch(() => {});
    process.exit(0);
  }
}
