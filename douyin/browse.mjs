// 刷抖音推荐流：拦截 /aweme/v1/web/tab/feed/ 的响应，收集视频元数据，落盘 state/feed.jsonl
// 用法: node browse.mjs [滚动轮数, 默认 8]
import { launch, log, STATE } from './launch.mjs';
import fs from 'node:fs';
import path from 'node:path';

const rounds = Number(process.argv[2] || 8);
const feedFile = path.join(STATE, 'feed.jsonl');
fs.mkdirSync(STATE, { recursive: true });

const seen = new Set();
const collected = [];

function pickAwemes(json) {
  const list = Array.isArray(json?.aweme_list) ? json.aweme_list : [];
  const out = [];
  for (const a of list) {
    const id = String(a?.aweme_id ?? a?.awemeId ?? '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      awemeId: id,
      desc: String(a?.desc ?? '').slice(0, 300),
      author: String(a?.author?.nickname ?? ''),
      authorId: String(a?.author?.uid ?? ''),
      diggCount: Number(a?.statistics?.digg_count ?? 0),
      commentCount: Number(a?.statistics?.comment_count ?? 0),
      shareCount: Number(a?.statistics?.share_count ?? 0),
      createTime: Number(a?.create_time ?? 0),
      durationMs: Number(a?.video?.duration ?? 0),
      url: `https://www.douyin.com/video/${id}`,
      at: new Date().toISOString(),
    });
  }
  return out;
}

const ctx = await launch({ headed: true, offscreen: true });
const page = ctx.pages()[0] ?? (await ctx.newPage());

page.on('response', async (res) => {
  const u = res.url();
  if (!/\/aweme\/v[12]\/web\//.test(u)) return;
  try {
    const ct = res.headers()['content-type'] || '';
    if (!ct.includes('json')) return;
    const json = await res.json();
    const items = pickAwemes(json);
    if (items.length) {
      collected.push(...items);
      fs.appendFileSync(feedFile, items.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');
      log('抓到视频', String(items.length), '累计', String(collected.length));
    }
  } catch {
    /* 忽略非 JSON / 已销毁响应 */
  }
});

try {
  await page.goto('https://www.douyin.com/?recommend=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(6000);
  const title = await page.title();
  log('页面标题=', title);
  if (/验证码/.test(title)) {
    log('被验证码拦住，需要人工过一下（headed 模式打开后手动完成）');
    throw new Error('CAPTCHA_PAGE');
  }
  for (let i = 0; i < rounds; i += 1) {
    await page.mouse.wheel(0, 1200 + Math.floor(Math.random() * 600));
    await page.waitForTimeout(2500 + Math.floor(Math.random() * 2000));
    if (i % 3 === 0) log('滚动轮次', String(i + 1), '累计视频', String(collected.length));
  }
  log('结束，共收集', String(collected.length), '条 →', feedFile);
} catch (e) {
  log('FAIL', String(e?.message ?? e));
} finally {
  await ctx.close();
  fs.writeFileSync(
    path.join(STATE, 'feed-summary.json'),
    JSON.stringify({ at: new Date().toISOString(), count: collected.length, items: collected }, null, 2),
    'utf8',
  );
  process.exit(0);
}
