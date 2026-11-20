# 把桌面「启动游戏.bat - 快捷方式」的图标换成 assets/launcher.ico
# 用法: powershell -ExecutionPolicy Bypass -File scripts/set-shortcut-icon.ps1 [-Icon 路径] [-Name 快捷方式名]

param(
  [string]$Icon = "",
  [string]$Name = "启动游戏.bat - 快捷方式"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
if (-not $Icon) { $Icon = Join-Path $root "assets\launcher.ico" }
if (-not (Test-Path $Icon)) { throw "图标不存在: $Icon" }

$desktop = [Environment]::GetFolderPath("Desktop")
$shortcutPath = Join-Path $desktop ($Name + ".lnk")

if (-not (Test-Path $shortcutPath)) {
  $target = Join-Path $root "启动游戏.bat"
  if (-not (Test-Path $target)) { throw "找不到 启动游戏.bat" }
  $shell = New-Object -ComObject WScript.Shell
  $sc = $shell.CreateShortcut($shortcutPath)
  $sc.TargetPath = $target
  $sc.WorkingDirectory = $root
  $sc.IconLocation = "$Icon,0"
  $sc.Save()
  Write-Host "已创建快捷方式: $shortcutPath"
} else {
  $shell = New-Object -ComObject WScript.Shell
  $sc = $shell.CreateShortcut($shortcutPath)
  $sc.IconLocation = "$Icon,0"
  $sc.Save()
  Write-Host "已更新图标: $shortcutPath -> $Icon"
}

# Explorer 图标缓存：改名或挪动图标后通常需要刷新一次资源管理器
Write-Host "如果桌面还显示旧图标，重启一次 explorer.exe 或注销重登。"
