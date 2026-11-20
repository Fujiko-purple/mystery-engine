# 创建/修复桌面快捷方式：目标用 cmd.exe（系统签名），参数是 启动游戏.bat。
# 这样双击快捷方式不会弹「未知发布者」；图标用 ASCII 路径下的 ico（中文路径会被 Shell 忽略）。
# 用法: powershell -ExecutionPolicy Bypass -File scripts/set-shortcut-icon.ps1 [-Name 快捷方式名]

param([string]$Name = "Mystery Engine")

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$bat = Join-Path $root "启动游戏.bat"
if (-not (Test-Path $bat)) { throw "launcher bat not found" }

$iconDir = Join-Path $env:LOCALAPPDATA "MysteryEngine"
New-Item -ItemType Directory -Force -Path $iconDir | Out-Null
$icon = Join-Path $iconDir "launcher.ico"
Copy-Item -LiteralPath (Join-Path $root "assets\mystery-engine.ico") -Destination $icon -Force

$desktop = [Environment]::GetFolderPath("Desktop")
$shortcutPath = Join-Path $desktop ($Name + ".lnk")
$legacy = Join-Path $desktop "启动游戏.bat - 快捷方式.lnk"
if (-not (Test-Path $shortcutPath) -and (Test-Path $legacy)) {
  Rename-Item -LiteralPath $legacy -NewName ($Name + ".lnk")
}
if (Test-Path $shortcutPath) { Remove-Item -LiteralPath $shortcutPath -Force }

$shell = New-Object -ComObject WScript.Shell
$sc = $shell.CreateShortcut($shortcutPath)
$sc.TargetPath = Join-Path $env:WINDIR "System32\cmd.exe"
$sc.Arguments = '/c "' + $bat + '"'
$sc.WorkingDirectory = $root
$sc.IconLocation = ($icon + ",0")
$sc.Save()

try { ie4uinit.exe -show } catch { }
Write-Host ("shortcut: " + $shortcutPath)
