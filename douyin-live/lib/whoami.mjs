// 登录态检查：只读。返回 { loggedIn, nickname, uid, sessionCookie, captcha }
import { launch } from './launch.mjs';

export async function checkWhoami({ headed = true } = {}) {
  // 注意：抖音对 headless 会话必弹验证码，必须 headed（offscreen 窗口不碍事）
  const ctx = await launch({ headed, offscreen: true });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  const out = { at: new Date().toISOString(), loggedIn: false, nickname: '', uid: '', sessionCookie: false, captcha: false };
  try {
    await page.goto('https://www.douyin.com/', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(6000);
    const title = await page.title();
    if (/验证码/.test(title)) {
      out.captcha = true;
      return out;
    }
    const cookies = await ctx.cookies('https://www.douyin.com');
    out.sessionCookie = cookies.some((c) => c.name === 'sessionid' || c.name === 'sessionid_ss');
    const info = await page
      .evaluate(() => {
        const bodyText = document.body?.innerText || '';
        const loginBtn = /(^|\n)\s*登录\s*(\n|$)/.test(bodyText.slice(0, 5000));
        // 尽力从 RENDER_DATA / 头部拿昵称
        let nickname = '';
        const el = document.querySelector('[data-e2e="profile-card-nickname"], [class*="nickname"]');
        if (el) nickname = (el.textContent || '').trim().slice(0, 40);
        return { loginBtn, nickname };
      })
      .catch(() => ({ loginBtn: true, nickname: '' }));
    out.loggedIn = Boolean(out.sessionCookie) && !info.loginBtn;
    out.nickname = info.nickname || '';
    return out;
  } catch (e) {
    out.error = String(e?.message ?? e);
    return out;
  } finally {
    await ctx.close().catch(() => {});
  }
}

// 直接运行时：node lib/whoami.mjs
if (process.argv[1] && process.argv[1].endsWith('whoami.mjs')) {
  const res = await checkWhoami({ headed: false });
  console.log(JSON.stringify(res, null, 2));
  process.exit(res.loggedIn ? 0 : 2);
}
