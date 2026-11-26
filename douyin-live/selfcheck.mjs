// 大肥鱼直播自检看门狗：每分钟跑一次（Windows 计划任务），自动修复已知故障模式
// 1) 模块日志停滞（卡死/崩溃）→ 非正常下播则自动重启 run-live
// 2) 监听页冻结重建 ≥2 次/15 分钟 → 清理 profile 聊天状态（保留 Cookies）+ 杀监听浏览器触发干净重建
// 3) 「场景播放未启动」≥2 次/10 分钟 → 无焦点刷新 Chrome 场景窗口（WM_APPCOMMAND）
// 4) 监听窗口任务栏隐藏丢失 → 重新设置 WS_EX_TOOLWINDOW
// 5) CABLE 设备消失 → 告警
// 日志: state/selfcheck.log（>1MB 自动截断）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { resolvePython } from './lib/python-path.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const STATE = path.join(ROOT, 'state');
const LOG = path.join(STATE, 'selfcheck.log');
const LOCK = path.join(STATE, 'selfcheck.lock');
const PROFILE = path.join(STATE, 'profile');
const COUNTER = path.join(STATE, 'selfcheck.count');

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  try {
    fs.mkdirSync(STATE, { recursive: true });
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 1048576) fs.writeFileSync(LOG, '', 'utf8');
    fs.appendFileSync(LOG, line + '\n', 'utf8');
  } catch {}
  console.log(line);
}

// 单实例锁：上次运行 <110s 前启动则跳过（计划任务重叠保护）
try {
  const st = fs.existsSync(LOCK) ? fs.statSync(LOCK) : null;
  if (st && Date.now() - st.mtimeMs < 110000) {
    console.log('selfcheck: another instance is running, skip');
    process.exit(0);
  }
  fs.writeFileSync(LOCK, String(process.pid));
} catch {}
process.on('exit', () => {
  try {
    if (fs.readFileSync(LOCK, 'utf8') === String(process.pid)) fs.unlinkSync(LOCK);
  } catch {}
});

function readLines(file, n) {
  try {
    return fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).slice(-n);
  } catch {
    return [];
  }
}
function lineTs(line) {
  const m = line.match(/\[(\d{4}-\d{2}-\d{2}T[\d:.]+Z)\]/);
  return m ? Date.parse(m[1]) : 0;
}
function recentCount(lines, pattern, ms) {
  const since = Date.now() - ms;
  return lines.filter((l) => pattern.test(l) && lineTs(l) > since).length;
}
function ps(script) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', timeout: 30000, windowsHide: true });
  return r.stdout || '';
}

function main() {
  const liveLines = readLines(path.join(STATE, 'live.log'), 400);
  const lastTs = liveLines.length ? Math.max(...liveLines.map(lineTs).filter(Boolean)) : 0;
  const moduleAlive = lastTs > 0 && Date.now() - lastTs < 150000;

  // 1) 模块存活（日志新鲜度代理）——停滞时只告警，不自动拉起（用户要求：不开机自启，模块启停由本人控制）
  if (!moduleAlive) {
    const cleanExit = liveLines.some((l) => l.includes('已下播，自动退出') && lineTs(l) > Date.now() - 15 * 60000);
    if (cleanExit) {
      log('模块已正常退出（下播）');
    } else {
      log('⚠ 模块日志停滞>150s 且非正常下播 → 可能卡死/崩溃；如需开播请运行 start-live.bat（或让助手拉起）。本看门狗不自动拉起模块');
    }
  } else {
    log('模块存活 ✓（日志新鲜）');
  }

  // 2) 监听浏览器存活 + 任务栏隐藏状态
  const probe = ps(`
$ErrorActionPreference='SilentlyContinue'
Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public class HW2{[DllImport("user32.dll")]public static extern int GetWindowLong(IntPtr h,int i);[DllImport("user32.dll")]public static extern int SetWindowLong(IntPtr h,int i,int v);[DllImport("user32.dll")]public static extern bool ShowWindow(IntPtr h,int c);}'
$prof='E:\\Dafeiyu\\dafeiyu-resources\\douyin-live\\state\\profile'
$root=Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($prof) -and $_.CommandLine -notmatch '--type=' } | Select-Object -First 1
if(-not $root){ Write-Output 'NOBROWSER'; exit }
$p=Get-Process -Id $root.ProcessId -ErrorAction SilentlyContinue
if(-not $p -or $p.MainWindowHandle -eq 0){ Write-Output 'NOWINDOW'; exit }
$h=$p.MainWindowHandle
$ex=[HW2]::GetWindowLong($h,-20)
Write-Output "PID=$($root.ProcessId) EX=$ex"
if(($ex -band 0x80) -eq 0){
  [HW2]::SetWindowLong($h,-20,($ex -bor 0x80))
  [HW2]::ShowWindow($h,0)|Out-Null
  [HW2]::ShowWindow($h,8)|Out-Null
  Write-Output 'FIXED-HIDDEN'
}
`);
  if (probe.includes('NOBROWSER')) {
    log('监听浏览器不在运行（模块自愈会重建，或模块未运行）');
  } else if (probe.includes('NOWINDOW')) {
    log('监听浏览器进程在但窗口未就绪（可能正在重建）');
  } else if (probe.includes('FIXED-HIDDEN')) {
    log('监听窗口任务栏隐藏丢失 → 已重新设置 TOOLWINDOW ✓');
  } else {
    log('监听浏览器 ✓ 任务栏隐藏 ✓');
  }

  // 3) 监听冻结重建 ≥2 次/15 分钟 → 清 profile 聊天状态 + 杀监听浏览器（模块会用干净状态重建）
  const frozen = recentCount(readLines(path.join(STATE, 'errors.jsonl'), 120), /listener-frozen/, 15 * 60000);
  if (frozen >= 2 && moduleAlive) {
    log(`15 分钟内 listener-frozen ×${frozen} → 清理 profile 聊天状态（保留 Cookies）+ 杀监听浏览器`);
    const kill = ps(`
$prof='E:\\Dafeiyu\\dafeiyu-resources\\douyin-live\\state\\profile'
$root=Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($prof) -and $_.CommandLine -notmatch '--type=' } | Select-Object -First 1
if($root){ Stop-Process -Id $root.ProcessId -Force -ErrorAction SilentlyContinue; Write-Output "killed $($root.ProcessId)" } else { Write-Output 'none' }
`);
    if (probe.includes('NOBROWSER') || kill.includes('killed') || kill.includes('none')) {
      for (const t of ['Default\\Local Storage', 'Default\\Session Storage', 'Default\\IndexedDB', 'Default\\Cache', 'Default\\Code Cache', 'Default\\GPUCache', 'Default\\DawnGraphiteCache', 'Default\\DawnWebGPUCache', 'Default\\Service Worker', 'ShaderCache', 'GrShaderCache']) {
        try { fs.rmSync(path.join(PROFILE, t), { recursive: true, force: true }); } catch {}
      }
      log('profile 聊天状态已清理（Cookies 保留），模块将在冻结检测时用干净状态重建');
    }
  } else if (frozen === 1) {
    log(`listener-frozen ×1（15 分钟内）——先观察，连续 ≥2 次才清理 profile`);
  }

  // 4) 「场景播放未启动」≥2 次/10 分钟 → 无焦点刷新场景窗口
  const sceneFail = recentCount(liveLines, /场景播放未启动/, 10 * 60000);
  if (sceneFail >= 2 && moduleAlive) {
    log(`场景播放未启动 ×${sceneFail}（10 分钟内）→ 无焦点刷新 Chrome 场景窗口`);
    ps(`
Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public class PM3{[DllImport("user32.dll")]public static extern bool PostMessage(IntPtr h,uint m,IntPtr w,IntPtr l);}'
$p=Get-Process chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -match '大肥鱼' } | Select-Object -First 1
if($p){ [PM3]::PostMessage($p.MainWindowHandle,0x0319,[IntPtr]::Zero,[IntPtr]0x30000)|Out-Null; Write-Output 'reloaded' } else { Write-Output 'no-window' }
`);
  }

  // 5) CABLE 设备探活（每 5 轮一次）
  let n = 0;
  try { n = parseInt(fs.readFileSync(COUNTER, 'utf8'), 10) || 0; } catch {}
  fs.writeFileSync(COUNTER, String(n + 1));
  if (n % 5 === 0) {
    const py = path.join(ROOT, 'lib', 'play-cable.py');
    if (fs.existsSync(py)) {
      const pyexe = resolvePython();
      if (!pyexe) {
        log('CABLE 探活跳过：找不到带 sounddevice 的 python（不影响直播，但虚拟声卡路由不可用）');
      } else {
        const r = spawnSync(pyexe, [py, '--probe'], { encoding: 'utf8', timeout: 20000, windowsHide: true });
        if (r.status === 0) log('CABLE 设备 ✓ ' + String(r.stdout).trim());
        else log('CABLE 设备不可见！检查 VB-Cable 驱动/声卡设置');
      }
    }
  }
}

try {
  main();
} catch (e) {
  log('自检异常: ' + String(e?.stack ?? e));
}
