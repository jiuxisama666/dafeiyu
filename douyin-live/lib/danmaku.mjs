// 弹幕监听：在直播间页面周期性读取聊天列表，用内容签名去重
// 关键点：抖音聊天列表是虚拟化渲染（DOM 节点会复用），不能用节点标记去重——
// 否则复用节点带着旧标记，新弹幕会被永久跳过。这里完全不修改页面 DOM。
// 结构（2026-11 实测）：.webcast-chatroom___list > .webcast-chatroom___item > .webcast-chatroom___item-wrapper
//   wrapper 内：[徽章 span] [用户名 span] [内容 span.webcast-chatroom___content-with-emoji-text]
// 只有带内容节点的才是聊天弹幕；进入/礼物/系统消息没有内容节点，直接过滤。

/**
 * 在页面上启动弹幕抓取。返回 stop()。
 * onMessage({ user, text, at, raw }) —— 只回调新弹幕（首次挂载时的存量消息不回调）。
 * healthRef.mountedAt 每次成功读到列表都会刷新；onHealth 在挂载状态切换时回调。
 */
export function attachDanmaku(page, onMessage, { intervalMs = 300, onHealth, healthRef, onHeartbeat } = {}) {
  let stopped = false;
  let timer = null;
  let prevMounted = null;
  let initialized = false;
  let lastBeat = 0;
  let lastDumpLog = 0;
  let lastTotal = 0;
  // 新消息判定 = 内容条数快照对比：某内容在列表里的条数增加 ⇒ 有一条新弹幕。
  // 这样用户重复发同一句话也能被回复（旧“签名集合”会把重复内容永久吞掉），
  // 同时虚拟化列表的节点复用/重渲染不会误报（条数没涨就不算新）。
  // 条数回落（列表裁剪/重渲染闪动）记入 dipAt，短时间内回升不算新消息。
  let prevCounts = null; // Map sig -> 上一次快照中该内容的条数
  const dipAt = new Map(); // sig -> 最近一次条数回落时间

  async function drain() {
    if (stopped) return;
    try {
      const items = await page.evaluate(() => {
        const list = document.querySelector('.webcast-chatroom___list');
        if (!list) return { mounted: false, messages: [], total: 0, dump: [] };
        const nodes = [...list.querySelectorAll('.webcast-chatroom___item')];
        const out = [];
        const dump = [];
        for (const item of nodes) {
          const contentEl = item.querySelector('[class*="webcast-chatroom___content-with-emoji"]');
          if (contentEl) {
            const text = (contentEl.textContent || '').replace(/\s+/g, ' ').trim();
            if (!text) continue;
            let user = '';
            const sib = contentEl.previousElementSibling;
            const sibText = sib?.textContent || '';
            if (sibText.endsWith('：') || sibText.endsWith(':')) {
              user = sibText.replace(/[：:]\s*$/, '').trim();
            } else {
              const full = (item.textContent || '').trim();
              const idx = full.lastIndexOf(text);
              const head = idx > 0 ? full.slice(0, idx) : '';
              const m = head.match(/^(.*?)[：:]\s*$/s);
              user = m ? m[1].replace(/\s+/g, ' ').trim() : '';
            }
            out.push({ user, text: text.slice(0, 120) });
          } else {
            // 容错：无内容节点的条目 → 进入事件 / 「用户：内容」 / 「用户 内容」（两种渲染格式） / 其他（dump 观测）
            const cls = String(item.className || '');
            const full = (item.textContent || '').replace(/\s+/g, ' ').trim();
            if (/room-message|system/i.test(cls) || !full || full.length > 80) {
              if (full) dump.push({ cls: cls.slice(0, 80), text: full.slice(0, 60) });
              continue;
            }
            if (/进入直播间\s*$/.test(full)) {
              const u = full.replace(/进入直播间\s*$/, '').trim();
              if (u) out.push({ type: 'enter', user: u.slice(0, 30), text: '' });
              continue;
            }
            // 新版进入通知：无内容节点、形如「xxx 来了」（2026-11 抓到的新格式）→ 触发欢迎播报
            if (/^(.{1,20}?)\s*来了\s*$/.test(full)) {
              const u = full.replace(/来了\s*$/, '').trim();
              if (u) out.push({ type: 'enter', user: u.slice(0, 30), text: '' });
              continue;
            }
            const sysRe = /^(欢迎|进入|直播间|系统)|送出了|点亮了|加入了|赞了|来了来到/;
            if (!full.includes('：')) {
              // 新格式：「用户名 内容」（空格分隔，无冒号无内容节点）
              const sp = full.indexOf(' ');
              if (sp > 0 && !sysRe.test(full) && full.length - sp > 1) {
                out.push({ user: full.slice(0, sp).trim(), text: full.slice(sp + 1).trim().slice(0, 120), fallback: 'space' });
              } else {
                dump.push({ cls: cls.slice(0, 100), text: full.slice(0, 60) });
              }
              continue;
            }
            const m = full.match(/^(.{1,20}?)[：:](\S.{1,60})$/s);
            if (m && !/^(欢迎|进入|送出|关注了|点亮了)/.test(full)) {
              out.push({ user: m[1].trim(), text: m[2].trim(), fallback: true });
            } else {
              dump.push({ cls: cls.slice(0, 100), text: full.slice(0, 60), html: item.outerHTML.slice(0, 300) });
            }
          }
        }
        return { mounted: true, messages: out, total: nodes.length, dump };
      });
      if (items.mounted !== prevMounted) {
        prevMounted = items.mounted;
        try { onHealth?.(items.mounted); } catch {}
      }
      if (items.mounted) {
        if (healthRef) {
          healthRef.mountedAt = Date.now();
          if (items.total > 0) healthRef.nonEmptyAt = Date.now();
          healthRef.lastTotal = items.total;
          if (items.total !== lastTotal) healthRef.lastChangeAt = Date.now();
          // 聊天列表突然清空 = 页面被平台重置，聊天连接已死（新消息不会再进来）
          if (initialized && items.total === 0 && lastTotal > 0) {
            healthRef.resetAt = Date.now();
          }
        }
        lastTotal = items.total;
        const now = Date.now();
        if (onHeartbeat && now - lastBeat > 60000) {
          lastBeat = now;
          try { onHeartbeat({ total: items.total, chatCount: items.messages.length, initialized }); } catch {}
        }
        const curr = new Map();
        for (const m of items.messages) {
          const sig = `${m.user}||${m.text}`;
          curr.set(sig, (curr.get(sig) || 0) + 1);
        }
        if (prevCounts === null) {
          // 首次挂载：存量消息全记为已见，不当新弹幕发
          initialized = true;
        } else {
          for (const [sig, c] of curr) {
            const p = prevCounts.get(sig) || 0;
            if (c < p) {
              dipAt.set(sig, now);
            } else if (c > p && now - (dipAt.get(sig) || 0) > 15000) {
              const m = items.messages.find((x) => `${x.user}||${x.text}` === sig);
              if (m) {
                if (healthRef) healthRef.lastChangeAt = Date.now();
                try {
                  onMessage({ ...m, at: new Date().toISOString() });
                } catch { /* 回调异常不中断抓取 */ }
              }
            }
          }
          if (dipAt.size > 300) for (const [k, t] of dipAt) { if (now - t > 60000) dipAt.delete(k); }
        }
        prevCounts = curr;
        if (onHeartbeat && items.dump?.length && now - (lastDumpLog || 0) > 30000) {
          lastDumpLog = now;
          try { onHeartbeat({ total: items.total, chatCount: items.messages.length, initialized, dump: items.dump }); } catch {}
        }
      }
    } catch {
      // 页面跳转/关闭时的 evaluate 报错忽略
    }
    if (!stopped) timer = setTimeout(drain, intervalMs);
  }

  drain();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}

// 直接运行：node lib/danmaku.mjs <roomId> [秒数]  —— 只读测试，抓 N 秒弹幕打印
if (process.argv[1] && process.argv[1].endsWith('danmaku.mjs')) {
  const roomId = process.argv[2];
  const seconds = Number(process.argv[3] || 30);
  if (!roomId) {
    console.error('用法: node lib/danmaku.mjs <roomId> [秒数]');
    process.exit(1);
  }
  const { launch } = await import('./launch.mjs');
  const { openRoomPage, roomStatus } = await import('./room.mjs');
  const ctx = await launch({ headed: true, offscreen: true });
  let count = 0;
  try {
    const page = await openRoomPage(ctx, roomId);
    const st = await roomStatus(page);
    console.log('房间状态:', JSON.stringify(st));
    if (!st.live) {
      console.log('该房间当前未开播，无法测试弹幕抓取。换一个在播的房间号试试。');
    } else {
      attachDanmaku(page, (m) => {
        count += 1;
        console.log(`[${count}] ${m.user}：${m.text}`);
      });
      await page.waitForTimeout(seconds * 1000);
      console.log(`共抓到 ${count} 条`);
    }
  } finally {
    await ctx.close().catch(() => {});
    process.exit(0);
  }
}
