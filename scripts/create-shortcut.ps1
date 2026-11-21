# Create (or repair) the desktop shortcut for local development.
#
# The shortcut targets the signed system cmd.exe and runs the launcher .bat in the
# project root, so double-clicking never shows an "unknown publisher" prompt and no
# compiled launcher exe is needed.
#
# This file is ASCII-only on purpose: Windows PowerShell 5.1 reads BOM-less scripts in
# the ANSI code page (GBK on Chinese Windows) and garbles Chinese literals, which is how
# a garbled shortcut name ended up on the desktop before. Chinese names below are built
# from code points instead. The file is also saved as UTF-8 with BOM.
#
# Usage (from the project root):
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\create-shortcut.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\create-shortcut.ps1 -Name "Mystery Engine Dev"

param([string]$Name = 'Mystery Engine')

$ErrorActionPreference = 'Stop'

function Join-CodePoints([int[]]$Codes) { -join ($Codes | ForEach-Object { [char]$_ }) }

$root    = Split-Path -Parent $PSScriptRoot
$batName = (Join-CodePoints 0x542F, 0x52A8, 0x6E38, 0x620F) + '.bat'   # launcher bat in the project root
$bat     = Join-Path $root $batName
if (-not (Test-Path -LiteralPath $bat)) { throw "Launcher bat not found: $bat" }

# The Shell can ignore icons that live under non-ASCII paths: keep a copy under LOCALAPPDATA.
$iconDir = Join-Path $env:LOCALAPPDATA 'MysteryEngine'
New-Item -ItemType Directory -Force -Path $iconDir | Out-Null
$icon = Join-Path $iconDir 'launcher.ico'
Copy-Item -LiteralPath (Join-Path $root 'assets\mystery-engine.ico') -Destination $icon -Force

$desktop  = [Environment]::GetFolderPath('Desktop')
$shortcut = Join-Path $desktop ($Name + '.lnk')

# Remove only the exact shortcuts earlier setups created; nothing else on the desktop is touched.
$shortcutSuffix = Join-CodePoints 0x5FEB, 0x6377, 0x65B9, 0x5F0F         # Windows' own "shortcut" suffix
$stale = @(
  $shortcut,
  (Join-Path $desktop ($batName + ' - ' + $shortcutSuffix + '.lnk'))
)
foreach ($path in $stale) {
  if (Test-Path -LiteralPath $path) {
    Remove-Item -LiteralPath $path -Force
    Write-Host "removed: $path"
  }
}

$shell = New-Object -ComObject WScript.Shell
$sc = $shell.CreateShortcut($shortcut)
$sc.TargetPath       = Join-Path $env:WINDIR 'System32\cmd.exe'
$sc.Arguments        = '/c "' + $bat + '"'
$sc.WorkingDirectory = $root
$sc.IconLocation     = $icon + ',0'
$sc.Description      = 'Mystery Engine: local dev server + browser'
$sc.Save()

# Refresh the icon cache so the new icon shows right away (harmless if it fails).
try { ie4uinit.exe -show } catch { }

Write-Host "shortcut: $shortcut"
Write-Host "target:   cmd.exe /c `"$bat`""
