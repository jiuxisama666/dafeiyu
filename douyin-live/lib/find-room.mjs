// 辅助：找出大肥鱼账号自己的直播间号（开播中运行才有效，只读）
// 用法：node lib/find-room.mjs
import { launch } from './launch.mjs';

const ctx = await launch({ headed: true, offscreen: true });
try {
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.goto('https://www.douyin.com/user/self', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(7000);
  const title = await page.title();
  if (/验证码/.test(title)) {
    console.log('遇到验证码，请 headed 打开过一次滑块后再试。');
    process.exit(2);
  }
  const found = await page.evaluate(() => {
    const out = [];
    for (const a of document.querySelectorAll('a[href*="live.douyin.com/"]')) {
      const m = (a.getAttribute('href') || '').match(/live\.douyin\.com\/(\d+)/);
      if (m) out.push({ roomId: m[1], text: (a.innerText || '').replace(/\s+/g, ' ').slice(0, 60) });
    }
    return out;
  }).catch(() => []);
  if (found.length) {
    console.log('发现直播间链接：');
    for (const f of found) console.log(`  roomId=${f.roomId}  (${f.text})`);
    console.log('\n把上面的 roomId 填进 config.json 即可。');
  } else {
    console.log('当前主页上没有发现直播间链接（该账号大概率没在开播）。');
    console.log('开播后再运行本脚本；或直接看直播伴侣/手机上的直播间分享链接里的数字。');
  }
} finally {
  await ctx.close().catch(() => {});
  process.exit(0);
}
