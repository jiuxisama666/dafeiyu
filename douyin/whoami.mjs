// 只读探针：看持久化 profile 现在登录的是哪个抖音号（不写 cookie、不做写入操作）
import { launch, log, STATE } from './launch.mjs';
import fs from 'node:fs';
import path from 'node:path';

const shots = path.join(STATE, 'shots');
fs.mkdirSync(shots, { recursive: true });

const ctx = await launch({ headed: false });
const page = ctx.pages()[0] ?? (await ctx.newPage());
const out = { at: new Date().toISOString(), url: '', title: '', loggedIn: null, nickname: '', uid: '', sessionCookie: false };
try {
  await page.goto('https://www.douyin.com/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(5000);
  out.url = page.url();
  out.title = await page.title();
  const cookies = await ctx.cookies('https://www.douyin.com');
  out.sessionCookie = cookies.some((c) => c.name === 'sessionid' || c.name === 'sessionid_ss');
  const info = await page.evaluate(() => {
    const bodyText = document.body?.innerText || '';
    const loginBtn = /登录/.test(bodyText.slice(0, 4000));
    const imgs = [...document.querySelectorAll('header img, [data-e2e="user-info"] img')].map((i) => i.alt || i.src || '');
    return { loginBtn, imgs: imgs.slice(0, 5), textHead: bodyText.slice(0, 400) };
  }).catch((e) => ({ error: String(e?.message ?? e) }));
  out.loggedIn = out.sessionCookie && !info.loginBtn;
  out.nickname = (info.imgs || []).join(' | ').slice(0, 200);
  const shot = path.join(shots, 'whoami.png');
  await page.screenshot({ path: shot }).catch(() => {});
  out.shot = shot;
} catch (e) {
  out.error = String(e?.message ?? e);
} finally {
  await ctx.close();
  fs.writeFileSync(path.join(STATE, 'whoami.json'), JSON.stringify(out, null, 2), 'utf8');
  log('WHOAMI', JSON.stringify(out));
  process.exit(0);
}
