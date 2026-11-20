# 创建/修复桌面快捷方式，指向带内嵌图标的 Mystery Engine.exe。
# 说明：.bat 本身不能带图标；.lnk 放在中文路径下时 IconLocation 可能被 Shell 忽略，
# 所以启动器改成 exe（图标编译进资源），快捷方式默认继承 exe 图标。
# 用法: powershell -ExecutionPolicy Bypass -File scripts/set-shortcut-icon.ps1 [-Name 快捷方式名]

param([string]$Name = "Mystery Engine")

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root "Mystery Engine.exe"
if (-not (Test-Path $exe)) { throw "launcher not found, run scripts/build-launcher.ps1 first" }

$desktop = [Environment]::GetFolderPath("Desktop")
$shortcutPath = Join-Path $desktop ($Name + ".lnk")
$legacy = Join-Path $desktop "启动游戏.bat - 快捷方式.lnk"
if (-not (Test-Path $shortcutPath) -and (Test-Path $legacy)) {
  Rename-Item -LiteralPath $legacy -NewName ($Name + ".lnk")
}

$shell = New-Object -ComObject WScript.Shell
if (Test-Path $shortcutPath) { Remove-Item -LiteralPath $shortcutPath -Force }
$sc = $shell.CreateShortcut($shortcutPath)
$sc.TargetPath = $exe
$sc.WorkingDirectory = $root
$sc.Save()

try { ie4uinit.exe -show } catch { }
Write-Host ("shortcut: " + $shortcutPath)
Write-Host ("target: " + $exe)
