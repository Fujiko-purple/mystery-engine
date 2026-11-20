$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) { throw "csc not found" }
$root = Split-Path -Parent $PSScriptRoot
$icon = Join-Path $root "assets\mystery-engine.ico"
$out = Join-Path $root "Mystery Engine.exe"
& $csc /nologo /target:winexe /win32icon:$icon /out:$out (Join-Path $root "launcher\Launcher.cs")
if ($LASTEXITCODE -ne 0) { throw "csc failed" }
Write-Host ("built " + $out)
