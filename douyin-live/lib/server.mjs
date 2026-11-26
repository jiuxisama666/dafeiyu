// 直播画面数据服务：独立常驻进程（scene-host）持有，重启直播模块不影响画面窗口
// GET  /state    → 场景页轮询的数据
// POST /update   ← run-live 每 1s 推送最新状态（JSON patch）
// GET  /healthz  → 存活探测
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

export function createSceneServer({ port = 8791, sceneDir, memesDir, stateDir } = {}) {
  const state = {
    live: false,
    roomTitle: '',
    viewers: 0,
    subtitle: '',
    subtitleIdle: '大肥鱼准备中，请把本窗口交给直播伴侣采集',
    speaking: false,
    danmaku: [],
    startedAt: 0,
    lastEnter: null,
    game: null,
    ttsFile: '',
    ttsPlaying: false,
    updatedAt: 0,
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/update' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        try {
          const patch = JSON.parse(body || '{}');
          if (Array.isArray(patch.danmaku)) state.danmaku = patch.danmaku.slice(-30);
          for (const k of ['live', 'roomTitle', 'viewers', 'subtitle', 'subtitleIdle', 'speaking', 'petAnim', 'petSay', 'petSayImage', 'petAssetBase', 'startedAt', 'lastEnter', 'game', 'ttsFile', 'reloadToken']) {
            if (k in patch) state[k] = patch[k];
          }
          state.updatedAt = Date.now();
        } catch { /* 忽略坏包 */ }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      });
      return;
    }
    if (url.pathname === '/state') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(state));
      return;
    }
    if (url.pathname.startsWith('/memes/') && /\.png$/i.test(url.pathname)) {
      const name = decodeURIComponent(url.pathname.slice('/memes/'.length));
      if (/^[^\\/]+$/.test(name) && memesDir) {
        try {
          res.writeHead(200, { 'Content-Type': 'image/png' });
          res.end(fs.readFileSync(path.join(memesDir, name)));
        } catch { res.writeHead(404); res.end(); }
      } else { res.writeHead(404); res.end(); }
      return;
    }
    if (url.pathname === '/tts-status' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        try {
          const p = JSON.parse(body || '{}');
          state.ttsPlaying = Boolean(p.playing);
        } catch {}
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('"ok"');
      });
      return;
    }
    if (url.pathname.startsWith('/tts/') && /\.(mp3|wav)$/i.test(url.pathname)) {
      const name = decodeURIComponent(url.pathname.slice('/tts/'.length));
      if (/^tts-[\w-]+\.(mp3|wav)$/i.test(name) && stateDir) {
        try {
          const buf = fs.readFileSync(path.join(stateDir, name));
          res.writeHead(200, { 'Content-Type': name.endsWith('.mp3') ? 'audio/mpeg' : 'audio/wav' });
          res.end(buf);
        } catch { res.writeHead(404); res.end(); }
      } else { res.writeHead(404); res.end(); }
      return;
    }
    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ok');
      return;
    }
    if (url.pathname === '/' || url.pathname === '/index.html') {
      try {
        const html = fs.readFileSync(path.join(sceneDir, 'index.html'), 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
      } catch {
        res.writeHead(404);
        res.end('scene/index.html 不存在');
      }
      return;
    }
    if (url.pathname === '/fish.png') {
      try {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(fs.readFileSync(path.join(sceneDir, 'fish.png')));
      } catch { res.writeHead(404); res.end(); }
      return;
    }
    if (url.pathname.startsWith('/pet/') && /\.(webm|png)$/i.test(url.pathname)) {
      try {
        const buf = fs.readFileSync(path.join(sceneDir, url.pathname));
        res.writeHead(200, { 'Content-Type': url.pathname.endsWith('.webm') ? 'video/webm' : 'image/png' });
        res.end(buf);
      } catch { res.writeHead(404); res.end(); }
      return;
    }
    res.writeHead(404);
    res.end();
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({ server, state }));
  });
}
