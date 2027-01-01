# Run this from crown-episode\dusk on the Windows render node.
[CmdletBinding()]
param([switch]$ValidateOnly, [switch]$ImportCast)
$ErrorActionPreference = 'Stop'
$base = Split-Path -Parent $PSScriptRoot
if ((Split-Path -Leaf $PSScriptRoot) -ne 'dusk' -or
    (Split-Path -Leaf $base) -ne 'crown-episode' -or
    (Split-Path -Leaf (Split-Path -Parent $base)) -ne '.worktrees') {
    throw 'Requires an isolated .worktrees\crown-episode clone'
}
$d = Join-Path $base 'Project'
$p = Join-Path $d 'ElderBoomHollowMassiveMed.uproject'
$ue = 'C:\Program Files\Epic Games\UE_5.6\Engine\Binaries\Win64\UnrealEditor-Cmd.exe'
foreach ($file in @($p,$ue,"$PSScriptRoot\match.json","$base\relic.glb","$PSScriptRoot\sequence.py",
                    "$PSScriptRoot\encode.ps1","$PSScriptRoot\render.ps1",
                    "$PSScriptRoot\impacts.py","$PSScriptRoot\ingest.py",'C:\ffmpeg\ffmpeg.exe')) {
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing $file" }
}
foreach ($item in @('Paving','Sanctum','Offering','Vigil','Seat0','Seat1','Seat2','Seat3','Seat4','Seat5','Seat7','Seat8')) {
    if (!(Test-Path -LiteralPath "$PSScriptRoot\$item.glb" -PathType Leaf)) { throw "Missing mesh $item" }
}
if (!$ImportCast -and !(Test-Path -LiteralPath "$base\cast.json")) {
    throw 'Use -ImportCast for the first import'
}
$m = Get-Content "$PSScriptRoot\match.json" -Raw -Encoding UTF8 | ConvertFrom-Json
if ($m.study -or !$m.fires -or !$m.winner -or $m.step -ne .25 -or $m.frames.Count -gt 440 -or !$m.frames.Count) {
    throw 'A complete replay is required'
}
foreach ($f in $m.frames) {
    if ($null -ne $f.holder -and $f.socket.Count -ne 12) { throw 'Expected 48 fps crown animation' }
    if ($f.cam.Count -ne 8 -or $f.units.Count -ne 9) { throw 'Invalid camera or cast' }
}
if ($ValidateOnly) { "Ready for $($m.frames.Count*12) frames"; return }
if (Get-CimInstance Win32_Process -Filter "Name LIKE 'UnrealEditor%'" |
    Where-Object {$_.CommandLine -and $_.CommandLine.Contains($base)}) {
    throw 'The replay clone is already open'
}

function Invoke-CrownCommandlet([string]$Name) {
    if ((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1MB -lt 3) { throw 'Insufficient memory' }
    $log = "$base\$Name.log"
    $opts = @($p,'-run=pythonscript',"-script=$PSScriptRoot\$Name.py",'-nullrhi','-NoShaderCompile',
              '-NoSound','-nop4','-NoSplash','-Unattended','-NoAssetRegistryCache','-NoAsyncLoadingThread',
              '-NoAnalytics','-NoLiveCoding','-corelimit=6','-NoZenAutoLaunch','-ddc=NoZenLocalFallback',
              "-abslog=$log")
    $start = Get-Date
    $proc = Start-Process -FilePath $ue -ArgumentList $opts -PassThru -NoNewWindow
    $proc.PriorityClass = 'BelowNormal'
    while (!$proc.WaitForExit(2500)) {
        if ((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1MB -lt 1 -or
            ((Get-Date) - $start).TotalSeconds -gt 900) {
            $proc.Kill()
            throw "Stopped $Name for memory pressure or timeout"
        }
    }
    if ((Get-Item $log).LastWriteTime -lt $start -or
        !(Select-String -LiteralPath $log -Quiet -SimpleMatch -Pattern 'PREVIEW_READY')) {
        throw "Commandlet failed, check $log"
    }
}

Push-Location -LiteralPath $base
try {
    if ($ImportCast) { Invoke-CrownCommandlet 'import_cast' }
    Invoke-CrownCommandlet 'ingest'
    Invoke-CrownCommandlet 'sequence'
    # Keep earlier captures separate. A shorter replay must not reuse trailing frames.
    if (Test-Path -LiteralPath "$d\Hunt") {
        Rename-Item -LiteralPath "$d\Hunt" -NewName ('Hunt-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
    }
    & "$PSScriptRoot\render.ps1"
    Copy-Item "$base\sequence.log" "$PSScriptRoot\sequence.log" -Force
    & "$PSScriptRoot\encode.ps1"
} finally {
    Pop-Location
}
