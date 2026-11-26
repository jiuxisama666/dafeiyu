[Console]::OutputEncoding = [Text.Encoding]::UTF8
Write-Host '======== 大肥鱼直播控制台：实时日志 ========'
Write-Host '普通行      = 模块运行日志（弹幕/回复/欢迎/语音/自愈）'
Write-Host '[自检] 行   = 每分钟自动看门狗：弹幕冻结自愈、场景假死刷新、任务栏隐藏、声卡探活等自动修复'
Write-Host '关闭本窗口不影响直播；看门狗历史另存 state\selfcheck.log'
Write-Host '============================================='
Get-Content 'E:\Dafeiyu\dafeiyu-resources\douyin-live\state\live.log','E:\Dafeiyu\dafeiyu-resources\douyin-live\state\selfcheck.log' -Wait -Tail 40 -Encoding UTF8
