// 一次性登录：用抖音【直播专用小号】扫码登录 douyin-live 专用 profile
// ⚠️ 主账号绝不能登在这里。自动检测：读到主账号直接判本次登录无效。
//    主账号识别串来自本地 config.json 的 account.mainNickname（不入库）。
// 用法：node login.mjs
import fs from 'node:fs';
import path from 'node:path';
import { launch, LIVE_STATE } from './lib/launch.mjs';

// 主账号识别串（昵称片段）：从本地 config.json 读取，避免把账号名写进代码
let mainNick = '';
try {
  const cfgPath = path.join(path.dirname(LIVE_STATE), 'config.json');
  mainNick = String(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).account?.mainNickname || '').trim();
} catch {}

console.log('正在打开抖音（可见窗口）… 请用【直播专用小号】扫码登录！');
if (mainNick) console.log('⚠️ 主账号不能登在这里。登错就关掉窗口重跑。\n');
else console.log('⚠️ 未配置 account.mainNickname，本次不做主账号校验。\n');

const ctx = await launch({ headed: true, offscreen: false });
const page = ctx.pages()[0] ?? (await ctx.newPage());
const status = { loggedIn: false, nickname: '', note: 'timeout' };
try {
  await page.goto('https://www.douyin.com/', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
  for (let i = 0; i < 100; i++) {
    await page.waitForTimeout(3000);
    let hasSession = false;
    try {
      const cookies = await ctx.cookies('https://www.douyin.com');
      hasSession = cookies.some((c) => c.name === 'sessionid' || c.name === 'sessionid_ss');
    } catch {
      break; // 窗口被手动关了
    }
    if (hasSession) {
      status.loggedIn = true;
      status.note = 'session';
      break;
    }
    if (i % 10 === 9) console.log(`…等待扫码中 ${(i + 1) * 3}s / 300s`);
  }
  if (status.loggedIn) {
    // 读昵称：user/self 页元素 + 页面标题兜底
    for (let a = 0; a < 3 && !status.nickname; a++) {
      await page.goto('https://www.douyin.com/user/self', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
      await page.waitForTimeout(6000);
      const t = await page.title().catch(() => '');
      if (/验证码/.test(t)) console.log('（出现滑块验证码，请在窗口里手动过一下）');
      const m = t.match(/^(.+?)的抖音/);
      const nick = await page
        .evaluate(() => document.querySelector('[data-e2e="profile-card-nickname"]')?.textContent?.trim() || '')
        .catch(() => '');
      status.nickname = nick || (m ? m[1] : '');
    }
    if (mainNick && status.nickname.includes(mainNick)) {
      console.log('⛔⛔ 检测到登录的是主账号！本次登录无效。');
      console.log('请：1) 关闭窗口  2) 删除 state\\profile 目录  3) 重跑 node login.mjs 用小号登录');
      status.note = 'MAIN_ACCOUNT';
      status.loggedIn = false;
    } else if (status.nickname) {
      console.log(`✅ 已登录，昵称 =「${status.nickname}」（非大号），登录态已保存到 state\\profile。`);
      status.note = 'ok';
    } else {
      console.log('✅ 登录会话已保存，但这次没读到昵称——之后启动 run-live 时还会再核对一次（若是主账号会被拒绝）。');
      status.note = 'nickname-unreadable';
    }
  } else {
    console.log('等待超时：没检测到登录。重跑 node login.mjs 再试。');
  }
} catch (e) {
  status.note = 'error:' + String(e?.message ?? e).slice(0, 120);
  console.log('出错:', status.note);
} finally {
  fs.mkdirSync(LIVE_STATE, { recursive: true });
  fs.writeFileSync(path.join(LIVE_STATE, 'whoami.json'), JSON.stringify({ at: new Date().toISOString(), ...status }, null, 2), 'utf8');
  console.log('RESULT ' + JSON.stringify(status));
  try { await ctx.close(); } catch {}
}
process.exit(status.loggedIn ? 0 : 2);
