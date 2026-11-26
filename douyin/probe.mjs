// 探测：抖音 PC 站到底用什么接口拉数据 + DOM 里能抓到什么
import { launch, log, STATE } from './launch.mjs';
import fs from 'node:fs';
import path from 'node:path';

const xhr = [];
const ctx = await launch({ headed: true, offscreen: true });
const page = ctx.pages()[0] ?? (await ctx.newPage());

page.on('response', async (res) => {
  const u = res.url();
  const rt = res.request().resourceType();
  if (rt !== 'xhr' && rt !== 'fetch') return;
  let size = 0;
  let has = '';
  try {
    const body = await res.body();
    size = body.length;
    const txt = body.toString('utf8');
    const hits = [];
    if (txt.includes('aweme_list')) hits.push('aweme_list');
    if (txt.includes('aweme_id')) hits.push('aweme_id');
    if (txt.includes('comment_list')) hits.push('comment_list');
    has = hits.join('+');
  } catch {}
  xhr.push({ url: u.slice(0, 200), method: res.request().method(), status: res.status(), size, has });
});

try {
  await page.goto('https://www.douyin.com/?recommend=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(7000);
  log('title=', await page.title());
  for (let i = 0; i < 3; i += 1) {
    await page.mouse.wheel(0, 1400);
    await page.waitForTimeout(3000);
  }
  const cards = await page.evaluate(() => {
    const out = [];
    const nodes = document.querySelectorAll('li[data-e2e="scroll-list-item"], div[data-e2e="feed-item"], a[href*="/video/"], li');
    for (const n of nodes) {
      const t = (n.innerText || '').trim().replace(/\s+/g, ' ');
      const a = n.querySelector ? n.querySelector('a[href*="/video/"]') : null;
      if (t && t.length > 4) out.push({ text: t.slice(0, 160), href: a ? a.getAttribute('href') : '' });
      if (out.length >= 12) break;
    }
    return out;
  }).catch(() => []);
  log('DOM 卡片样本=', String(cards.length));
  for (const c of cards.slice(0, 8)) log('  card:', JSON.stringify(c));
  fs.writeFileSync(path.join(STATE, 'xhr-probe.json'), JSON.stringify(xhr, null, 2), 'utf8');
  log('xhr 记录=', String(xhr.length), '→ state/xhr-probe.json');
  for (const x of xhr.filter((v) => v.size > 500).slice(0, 25)) log('  xhr:', x.status, x.size, x.has, x.url);
} catch (e) {
  log('FAIL', String(e?.message ?? e));
} finally {
  await ctx.close();
  process.exit(0);
}
