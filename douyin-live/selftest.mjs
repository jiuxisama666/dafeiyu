// 弹幕链路自测：注入仿真弹幕，验证 解析/去重/系统消息过滤/大脑/语音 全环节
// 用法：node selftest.mjs（不影响正在运行的直播模块；需要模块 profile，建议停 run-live 后跑）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './lib/launch.mjs';
import { attachDanmaku } from './lib/danmaku.mjs';
import { Brain } from './lib/brain.mjs';
import { Voice } from './lib/tts.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
const results = [];
const pass = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name} | ${detail}`);
};

const ctx = await launch({ headed: true, offscreen: true });
const page = await ctx.newPage();
await page.goto('about:blank');
await page.evaluate(() => {
  document.body.innerHTML = '<div class="webcast-chatroom"><div class="webcast-chatroom___list"></div></div>';
});
// 存量弹幕（历史消息，应被快照忽略）
await page.evaluate(() => {
  const list = document.querySelector('.webcast-chatroom___list');
  const div = document.createElement('div');
  div.className = 'webcast-chatroom___item webcast-chatroom___item_new';
  div.innerHTML = '<div class="webcast-chatroom___item-wrapper">某用户：你是谁</div>';
  list.appendChild(div);
});

const captured = [];
attachDanmaku(page, (m) => captured.push(m), {});
await page.waitForTimeout(2500);
pass('存量弹幕快照忽略', captured.length === 0, `捕获=${captured.length}`);

const inject = (html) =>
  page.evaluate((h) => {
    const list = document.querySelector('.webcast-chatroom___list');
    const div = document.createElement('div');
    div.className = 'webcast-chatroom___item webcast-chatroom___item_new';
    div.innerHTML = h;
    list.appendChild(div);
  }, html);

// 1) 容错结构（无内容节点，主播视角房间的真实形态）
await inject('<div class="webcast-chatroom___item-wrapper">测试观众A：你好呀</div>');
await page.waitForTimeout(2000);
pass('容错解析（无内容节点）', captured.some((m) => m.user === '测试观众A' && m.text === '你好呀'), JSON.stringify(captured));

// 2) 同签名重复注入 → 只触发一次
await inject('<div class="webcast-chatroom___item-wrapper">测试观众A：你好呀</div>');
await page.waitForTimeout(2500);
const dupCount = captured.filter((m) => m.user === '测试观众A' && m.text === '你好呀').length;
pass('同签名去重（只触发一次）', dupCount === 1, `捕获次数=${dupCount}`);

// 3) 系统消息 → 忽略
await inject('<div class="webcast-chatroom___item-wrapper"><div class="webcast-chatroom__room-message">测试系统消息应被忽略没有冒号</div></div>');
await page.waitForTimeout(2000);
pass('系统消息被忽略', !captured.some((m) => (m.text || '').includes('应被忽略')));

// 4) 标准结构（带内容节点，观众视角房间形态）
await inject('<div class="webcast-chatroom___item-wrapper"><div class="NkS2Invn"><span class="v8LY0gZF">测试观众B：</span><span class="cL385mHb"><span class="webcast-chatroom___content-with-emoji-text">今天吃什么</span></span></div></div>');
await page.waitForTimeout(2000);
pass('标准结构解析', captured.some((m) => m.user === '测试观众B' && m.text === '今天吃什么'));

// 5) 大脑回复（真实 LLM 调用）
const brain = new Brain(cfg, cfg.personaPath);
const t0 = Date.now();
const reply = await brain.reply([{ user: '测试观众B', text: '今天吃什么' }], []);
pass('大脑回复', Boolean(reply), `${JSON.stringify(reply)} (${Date.now() - t0}ms)`);

// 6) 语音合成+播放（真实 TTS）
const voice = new Voice(cfg, path.join(ROOT, 'state'));
const v0 = Date.now();
const vr = await voice.speak(reply || '测试语音');
pass('语音合成+播放', Boolean(vr.file), `engine=${vr.engine} (${Date.now() - v0}ms)`);

console.log('=== 结果汇总 ===');
const fails = results.filter((r) => !r.ok);
console.log('SUMMARY ' + JSON.stringify({ pass: results.length - fails.length, total: results.length, fails: fails.map((f) => f.name) }));
await ctx.close().catch(() => {});
process.exit(fails.length ? 1 : 0);
