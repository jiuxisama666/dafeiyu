// 扫码登录：开一个真实 Edge 窗口打开抖音，等用户扫码；登录态由持久化 profile 保留。
// 用法: node login.mjs [等待秒数, 默认 600]
import { launch, log, STATE } from './launch.mjs';
import fs from 'node:fs';
import path from 'node:path';

const waitSec = Number(process.argv[2] || 600);
const shots = path.join(STATE, 'shots');
fs.mkdirSync(shots, { recursive: true });

const ctx = await launch({ headed: true });
const page = ctx.pages()[0] ?? (await ctx.newPage());
let ok = false;
try {
  await page.goto('https://www.douyin.com/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  log('窗口已打开，请在抖音网页里扫码登录');
  const deadline = Date.now() + waitSec * 1000;
  let i = 0;
  while (Date.now() < deadline) {
    await page.waitForTimeout(5000);
    i += 1;
    const cookies = await ctx.cookies('https://www.douyin.com');
    const names = cookies.map((c) => c.name);
    const hasSession = names.includes('sessionid') || names.includes('sessionid_ss');
    const title = await page.title().catch(() => '');
    if (i % 3 === 0) {
      const shot = path.join(shots, `login-${String(i).padStart(3, '0')}.png`);
      await page.screenshot({ path: shot }).catch(() => {});
      log(`等待扫码… ${i * 5}s title=${title} sessionid=${hasSession} shot=${path.basename(shot)}`);
      if (i % 6 === 0) console.log('SHOT ' + shot);
    }
    if (hasSession) {
      ok = true;
      log('登录成功，cookies 已保存到 profile');
      const who = await page.evaluate(() => {
        const el = document.querySelector('[data-e2e="user-info"] , .user-info, header img');
        return el ? el.getAttribute('alt') || el.getAttribute('src') || '' : '';
      }).catch(() => '');
      log('用户信息=', String(who).slice(0, 120));
      await page.goto('https://www.douyin.com/', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
      await page.waitForTimeout(3000);
      const shot = path.join(shots, 'logged-in.png');
      await page.screenshot({ path: shot }).catch(() => {});
      console.log('SHOT ' + shot);
      break;
    }
  }
  if (!ok) log('超时未登录');
} catch (e) {
  log('FAIL', String(e?.message ?? e));
} finally {
  await page.waitForTimeout(2000);
  await ctx.close();
  log('窗口已关闭，loggedIn=' + String(ok));
  process.exit(0);
}
