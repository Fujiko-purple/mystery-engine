# 把桌面「启动游戏.bat - 快捷方式」的图标换成 assets/mystery-engine.ico
# 用法: powershell -ExecutionPolicy Bypass -File scripts/set-shortcut-icon.ps1 [-Icon 路径] [-Name 快捷方式名]

param(
  [string]$Icon = "",
  [string]$Name = "启动游戏.bat - 快捷方式"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
if (-not $Icon) { $Icon = Join-Path $root "assets\mystery-engine.ico" }
if (-not (Test-Path $Icon)) { throw "icon not found: $Icon" }

$desktop = [Environment]::GetFolderPath("Desktop")
$shortcutPath = Join-Path $desktop ($Name + ".lnk")

if (-not (Test-Path $shortcutPath)) {
  $target = Join-Path $root "启动游戏.bat"
  if (-not (Test-Path $target)) { throw "launcher bat not found" }
  $shell = New-Object -ComObject WScript.Shell
  $sc = $shell.CreateShortcut($shortcutPath)
  $sc.TargetPath = $target
  $sc.WorkingDirectory = $root
  $sc.IconLocation = "$Icon,0"
  $sc.Save()
  Write-Host "created shortcut: $shortcutPath"
} else {
  $shell = New-Object -ComObject WScript.Shell
  $sc = $shell.CreateShortcut($shortcutPath)
  $sc.IconLocation = "$Icon,0"
  $sc.Save()
  Write-Host "updated icon: $shortcutPath -> $Icon"
}

Write-Host "If the desktop still shows the old icon, restart explorer.exe or sign out and back in."
