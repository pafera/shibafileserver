#
# install-windows.ps1 — Build and install shibafileserver for Windows.
#
# Builds with `shibac build --release` and installs to
# $HOME\bin\shibafileserver.exe.
#
# There is no strip step, unlike the macOS and Linux scripts: Windows has no
# standard `strip` tool, and the .exe is installed as built.
#
# $env:SHIBAC names the compiler (default: shibac on PATH).
#
# Usage:
#   .\scripts\install-windows.ps1
#
# If script execution is disabled on this machine, run it with:
#   powershell -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1

$ErrorActionPreference = 'Stop'

$ProjectRoot  = Split-Path -Parent $PSScriptRoot
$BinDir       = Join-Path $HOME 'bin'
$DestBinary   = Join-Path $BinDir 'shibafileserver.exe'
$SourceBinary = Join-Path $ProjectRoot 'target\shiba\release\shibafileserver.exe'

Push-Location $ProjectRoot
try {
    Write-Host '==> Building binary (shibac build --release)...'
    $Shibac = if ($env:SHIBAC) { $env:SHIBAC } else { 'shibac' }
    & $Shibac build --release
    if ($LASTEXITCODE -ne 0) {
        throw "shibac build --release failed with exit code $LASTEXITCODE"
    }

    if (-not (Test-Path -LiteralPath $SourceBinary -PathType Leaf)) {
        throw "built binary not found at $SourceBinary"
    }

    Write-Host "==> Installing to $DestBinary..."
    New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
    # Fails if a running shibafileserver.exe holds the file open: stop it first.
    Copy-Item -LiteralPath $SourceBinary -Destination $DestBinary -Force

    Write-Host "==> Done. Installed shibafileserver to $DestBinary"

    $onPath = ($env:PATH -split ';') |
        Where-Object { $_ -and ($_.TrimEnd('\') -ieq $BinDir.TrimEnd('\')) }
    if (-not $onPath) {
        Write-Warning "$BinDir is not on your PATH. Add it to run shibafileserver by name."
    }
}
finally {
    Pop-Location
}
