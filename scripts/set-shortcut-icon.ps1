# 安装启动图标并指到桌面快捷方式。
# 关键点：IconLocation 不能放在中文路径下（Explorer 解析失败会退回默认图标），
# 所以先复制到 %LOCALAPPDATA%\MysteryEngine\launcher.ico（纯 ASCII 路径）再引用。
# 用法: powershell -ExecutionPolicy Bypass -File scripts/set-shortcut-icon.ps1 [-Icon 源ico] [-Name 快捷方式名]

param(
  [string]$Icon = "",
  [string]$Name = "Mystery Engine"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
if (-not $Icon) { $Icon = Join-Path $root "assets\mystery-engine.ico" }
if (-not (Test-Path $Icon)) { throw "icon not found: $Icon" }

$dir = Join-Path $env:LOCALAPPDATA "MysteryEngine"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$installed = Join-Path $dir "launcher.ico"
Copy-Item -LiteralPath $Icon -Destination $installed -Force

$desktop = [Environment]::GetFolderPath("Desktop")
$shortcutPath = Join-Path $desktop ($Name + ".lnk")
$legacy = Join-Path $desktop "启动游戏.bat - 快捷方式.lnk"
if (-not (Test-Path $shortcutPath) -and (Test-Path $legacy)) {
  Rename-Item -LiteralPath $legacy -NewName ($Name + ".lnk")
}

$shell = New-Object -ComObject WScript.Shell
if (-not (Test-Path $shortcutPath)) {
  $target = Join-Path $root "启动游戏.bat"
  if (-not (Test-Path $target)) { throw "launcher bat not found" }
  $sc = $shell.CreateShortcut($shortcutPath)
  $sc.TargetPath = $target
  $sc.WorkingDirectory = $root
} else {
  $sc = $shell.CreateShortcut($shortcutPath)
}
$sc.IconLocation = ($installed + ",0")
$sc.Save()

try { ie4uinit.exe -show } catch { }
Write-Host ("icon installed: " + $installed)
Write-Host ("shortcut: " + $shortcutPath)
