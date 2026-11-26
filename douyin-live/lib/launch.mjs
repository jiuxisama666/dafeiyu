// douyin-live 专用浏览器启动器：独立的持久化 profile（douyin-live/state/profile）
// ⚠️ 与 dafeiyu-resources/douyin 的 profile 完全隔离——那边登录的是主账号，
//    直播只能用小号登录本模块自己的 profile，绝不动主账号。
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { findEdge } from '../../douyin/launch.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const LIVE_ROOT = path.dirname(__dirname);
export const LIVE_STATE = path.join(LIVE_ROOT, 'state');
export const LIVE_PROFILE = path.join(LIVE_STATE, 'profile');

// playwright-core 从 douyin 模块解析（那边装好了）
const require = createRequire(new URL('../../douyin/package.json', import.meta.url));
const { chromium } = require('playwright-core');

export { findEdge, chromium };

export function log(...parts) {
  const line = `[${new Date().toISOString()}] ${parts.join(' ')}`;
  console.log(line);
  fs.mkdirSync(LIVE_STATE, { recursive: true });
  fs.appendFileSync(path.join(LIVE_STATE, 'live.log'), line + '\n', 'utf8');
}

// 把监听浏览器窗口从任务栏隐藏（WS_EX_TOOLWINDOW）：
// 否则任务栏常驻一个 Edge 图标，悬停弹预览、误关还触发自愈重建（“越关越开”）。
// 窗口本身照常渲染（--disable-backgrounding-occluded-windows 已加），只是不在任务栏/Alt-Tab 出现。
function hideWindowFromTaskbar() {
  const script = `
$ErrorActionPreference='SilentlyContinue'
Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public class TBH{[DllImport("user32.dll")]public static extern int GetWindowLong(IntPtr h,int i);[DllImport("user32.dll")]public static extern int SetWindowLong(IntPtr h,int i,int v);[DllImport("user32.dll")]public static extern bool ShowWindow(IntPtr h,int c);}'
$prof='${LIVE_PROFILE}'
for($try=0;$try -lt 30;$try++){
  Start-Sleep -Milliseconds 1000
  $found=0
  $ids=(Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($prof) }).ProcessId
  foreach($id in $ids){
    $p=Get-Process -Id $id -ErrorAction SilentlyContinue
    if($p -and $p.MainWindowHandle -ne 0){
      $h=$p.MainWindowHandle
      $ex=[TBH]::GetWindowLong($h,-20)
      [TBH]::SetWindowLong($h,-20,($ex -bor 0x80))
      [TBH]::ShowWindow($h,0)|Out-Null
      [TBH]::ShowWindow($h,8)|Out-Null
      $found=1
    }
  }
  if($found -eq 1){ exit 0 }
}
`;
  try {
    const b64 = Buffer.from(script, 'utf16le').toString('base64');
    const child = spawn('powershell.exe', ['-NoProfile', '-EncodedCommand', b64], { stdio: 'ignore', windowsHide: true });
    child.on('error', () => {});
  } catch { /* 隐藏失败不影响监听 */ }
}

export async function launch({ headed = true, slowMo = 0, offscreen = false } = {}) {
  fs.mkdirSync(LIVE_PROFILE, { recursive: true });
  const ctx = await chromium.launchPersistentContext(LIVE_PROFILE, {
    executablePath: findEdge(),
    headless: !headed,
    slowMo,
    viewport: { width: 1280, height: 900 },
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    args: [
      '--disable-blink-features=AutomationControlled',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-features=msEdgeSidebarV2',
      // 监听页只读弹幕不发声：防止抖音播放器自动取消静音把直播流（鱼语音回声）从扬声器外放
      '--mute-audio',
      ...(offscreen ? ['--window-position=-32000,-32000', '--window-size=1280,900'] : []),
    ],
    ignoreDefaultArgs: ['--enable-automation'],
  });
  await ctx.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });
  if (offscreen && headed) hideWindowFromTaskbar();
  return ctx;
}
