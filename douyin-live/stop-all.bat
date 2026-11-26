@echo off
title Douyin-live Stop All
echo Disabling self-check watchdog...
schtasks /Change /TN DafeiyuLiveSelfCheck /DISABLE >nul
echo Closing dafeiyu-live processes (node / msedge / ffplay / scene chrome)...
echo (Live Companion is NOT touched - stop the stream in its own window)
powershell -NoProfile -Command "$pats = @('*run-live.mjs*','*scene-host.mjs*','*douyin-live*'); $n = Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $c = $_.CommandLine; ($pats | Where-Object { $c -like $_ }) }; $n | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Write-Host ('  killed node: ' + @($n).Count)"
powershell -NoProfile -Command "$e = Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | Where-Object { $_.CommandLine -like '*douyin-live*' }; $e | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Write-Host ('  killed msedge: ' + @($e).Count)"
powershell -NoProfile -Command "$f = (Get-Process ffplay -ErrorAction SilentlyContinue); $f | ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }; Write-Host ('  killed ffplay: ' + @($f).Count)"
powershell -NoProfile -Command "$c = Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | Where-Object { $_.CommandLine -like '*chrome-scene-profile*' }; $c | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Write-Host ('  killed scene chrome: ' + @($c).Count)"
echo.
echo Done. Remember to stop the stream in Live Companion yourself.
pause
