// 解析可用的 python 解释器（虚拟声卡路由 play-cable.py 依赖它 + sounddevice）
// 不能依赖 PATH：用户 cmd 控制台 / 计划任务环境里 bundled python 常常不在 PATH，
// 所以优先用绝对路径候选，逐个验证「能 import sounddevice」后缓存。
import { spawnSync } from 'node:child_process';

const CANDIDATES = [
  'E:\\AutoClaw\\AutoClaw2\\resources\\vendor\\python\\python.exe',
  'python',
];

let cached = '';

export function resolvePython() {
  if (cached) return cached;
  for (const exe of CANDIDATES) {
    try {
      const r = spawnSync(exe, ['-c', 'import sounddevice'], { encoding: 'utf8', timeout: 20000, windowsHide: true });
      if (r.status === 0) {
        cached = exe;
        return cached;
      }
    } catch {}
  }
  return '';
}
