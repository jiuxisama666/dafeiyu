// 冒烟测试：能否用系统 Edge 启动、能否打开抖音首页、是否已登录。
import { launch, log } from './launch.mjs';

const ctx = await launch({ headed: false });
const page = ctx.pages()[0] ?? (await ctx.newPage());
try {
  await page.goto('https://www.douyin.com/', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(4000);
  const title = await page.title();
  const url = page.url();
  const cookies = await ctx.cookies('https://www.douyin.com');
  const names = cookies.map((c) => c.name);
  log('title=', title);
  log('url=', url);
  log('cookie_count=', String(cookies.length), 'has_sessionid=', String(names.includes('sessionid')));
  log('cookies=', names.slice(0, 30).join(','));
  const loggedOut = await page.locator('text=扫码登录').count().catch(() => -1);
  log('扫码登录标记数=', String(loggedOut));
} catch (e) {
  log('FAIL', String(e?.message ?? e));
} finally {
  await ctx.close();
}
