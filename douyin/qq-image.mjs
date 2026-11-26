// 直接走本机 OneBot HTTP 接口发一张图片到 QQ（绕开上层 agent 的 token 限制）。
// 用法: node qq-image.mjs private:<QQ号> "E:\path\to\pic.png"
//       node qq-image.mjs group:123456789 "https://example.com/a.jpg"
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ONEBOT = process.env.ONEBOT_URL || 'http://127.0.0.1:3000';
// token 不入库：优先读环境变量 ONEBOT_TOKEN，其次读本目录下 .onebot-token（已被 .gitignore 忽略）
const __dir = path.dirname(fileURLToPath(import.meta.url));
function readToken() {
  if (process.env.ONEBOT_TOKEN) return process.env.ONEBOT_TOKEN.trim();
  try {
    return fs.readFileSync(path.join(__dir, '.onebot-token'), 'utf8').trim();
  } catch {
    throw new Error('缺少 OneBot token：请设置环境变量 ONEBOT_TOKEN，或在本目录创建 .onebot-token 文件');
  }
}
const TOKEN = readToken();
const MAX = 6 * 1024 * 1024;

const [key, imageRef] = process.argv.slice(2);
if (!key || !imageRef) {
  console.error('用法: node qq-image.mjs <private:QQ|group:群号> <本地路径|http(s)地址>');
  process.exit(2);
}
const m = /^(private|group):(\d+)$/.exec(key);
if (!m) {
  console.error('key 格式应为 private:QQ号 或 group:群号');
  process.exit(2);
}

let buf;
if (/^https?:\/\//i.test(imageRef)) {
  const res = await fetch(imageRef, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`下载失败 HTTP ${res.status}`);
  buf = Buffer.from(await res.arrayBuffer());
} else {
  const p = path.resolve(imageRef);
  if (!fs.existsSync(p)) throw new Error(`文件不存在：${p}`);
  buf = fs.readFileSync(p);
}
if (buf.length > MAX) throw new Error(`图片过大：${buf.length} 字节`);

const seg = [{ type: 'image', data: { file: 'base64://' + buf.toString('base64') } }];
const action = m[1] === 'private' ? 'send_private_msg' : 'send_group_msg';
const body = m[1] === 'private' ? { user_id: Number(m[2]), message: seg } : { group_id: Number(m[2]), message: seg };

const res = await fetch(`${ONEBOT}/${action}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
  body: JSON.stringify(body),
  signal: AbortSignal.timeout(30000),
});
const json = await res.json().catch(() => ({}));
console.log(JSON.stringify({ status: res.status, bytes: buf.length, retcode: json.retcode, messageId: json.data?.message_id ?? null }));
process.exit(res.ok && (json.retcode === 0 || json.retcode === undefined) ? 0 : 1);
