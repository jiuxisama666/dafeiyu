# 关闭大肥鱼直播模块的所有相关进程（run-live / scene-host / 监听页 / 画面窗口）
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File kill-douyin-live.ps1 [-excludePid 12345]
# excludePid = 调用方自己的进程号（run-live 调用时排除自己，避免自杀导致清理中断）
param([uint32]$excludePid = 0)

Get-CimInstance Win32_Process | Where-Object {
  $_.ProcessId -ne $excludePid -and (
    ($_.Name -eq 'node.exe' -and (
      $_.CommandLine -like '*douyin-live*run-live.mjs*' -or
      $_.CommandLine -like '*douyin-live*scene-host.mjs*'
    )) -or
    ($_.Name -eq 'msedge.exe' -and (
      $_.CommandLine -like '*douyin-live\state\profile*' -or
      $_.CommandLine -like '*douyin-live\state\scene-profile*'
    ))
  )
} | ForEach-Object {
  Write-Host ("kill: " + $_.Name + " pid=" + $_.ProcessId)
  Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
}
