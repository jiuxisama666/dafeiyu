' 隐藏窗口运行自检（计划任务每分钟调用本 VBS，避免黑窗闪烁）
CreateObject("WScript.Shell").Run """E:\Dafeiyu\tools\node\node.exe"" ""E:\Dafeiyu\dafeiyu-resources\douyin-live\selfcheck.mjs""", 0, False
