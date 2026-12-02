<#
Atlas machine check (ticket A-002a). READ-ONLY.
Prints PASS / WARN / FAIL for disk, RAM, tools and cache folders.
It never changes anything, never writes a file, never reads or prints secrets.
Run:  powershell -File scripts/check-machine.ps1
Exit code: 0 if no FAIL, 1 if at least one FAIL.
#>

$ErrorActionPreference = 'Continue'
$results = New-Object System.Collections.ArrayList

function Add-Result([string]$Check, [string]$Status, [string]$Detail) {
    [void]$results.Add([pscustomobject]@{ Status = $Status; Check = $Check; Detail = $Detail })
}

function Get-FreeGB([string]$Letter) {
    try {
        $d = Get-PSDrive -Name $Letter -PSProvider FileSystem -ErrorAction Stop
        return [math]::Round($d.Free / 1GB, 2)
    } catch { return $null }
}

# ---- Disk space ----
$c = Get-FreeGB 'C'
if ($null -eq $c) { Add-Result 'Disk C:' 'WARN' 'drive not found' }
elseif ($c -lt 2)  { Add-Result 'Disk C:' 'FAIL' ("{0} GB free (need at least 2 GB)" -f $c) }
elseif ($c -lt 10) { Add-Result 'Disk C:' 'WARN' ("{0} GB free (10 GB or more is better)" -f $c) }
else               { Add-Result 'Disk C:' 'PASS' ("{0} GB free" -f $c) }

$d = Get-FreeGB 'D'
if ($null -eq $d)  { Add-Result 'Disk D:' 'WARN' 'drive not found' }
elseif ($d -lt 2)  { Add-Result 'Disk D:' 'WARN' ("{0} GB free (low)" -f $d) }
elseif ($d -lt 10) { Add-Result 'Disk D:' 'WARN' ("{0} GB free (10 GB or more is better)" -f $d) }
else               { Add-Result 'Disk D:' 'PASS' ("{0} GB free" -f $d) }

# ---- Free RAM ----
try {
    $os = Get-CimInstance Win32_OperatingSystem -ErrorAction Stop
    $freeRam = [math]::Round($os.FreePhysicalMemory / 1MB, 2)
    $totRam  = [math]::Round($os.TotalVisibleMemorySize / 1MB, 2)
    $txt = "{0} GB free of {1} GB" -f $freeRam, $totRam
    if ($freeRam -lt 1)     { Add-Result 'Free RAM' 'FAIL' $txt }
    elseif ($freeRam -lt 3) { Add-Result 'Free RAM' 'WARN' $txt }
    else                    { Add-Result 'Free RAM' 'PASS' $txt }
} catch { Add-Result 'Free RAM' 'WARN' 'could not read memory info' }

# ---- Tools ----
function Get-ToolVersion([string]$Cmd, [string[]]$VArgs) {
    $found = Get-Command $Cmd -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $found) { return $null }
    try {
        $out = & $found.Source @VArgs 2>&1 | Select-Object -First 1
        return ([string]$out).Trim()
    } catch { return 'found, version unreadable' }
}

# name, command, args, wanted major (or $null), missing status
$tools = @(
    @{ N = 'git';      C = 'git';      A = @('--version'); W = $null; M = 'FAIL' },
    @{ N = 'dotnet';   C = 'dotnet';   A = @('--version'); W = '10';  M = 'FAIL' },
    @{ N = 'python';   C = 'python';   A = @('--version'); W = '3.12'; M = 'FAIL' },
    @{ N = 'node';     C = 'node';     A = @('--version'); W = '22';  M = 'FAIL' },
    @{ N = 'gh';       C = 'gh';       A = @('--version'); W = $null; M = 'WARN' },
    @{ N = 'claude';   C = 'claude';   A = @('--version'); W = $null; M = 'WARN' },
    @{ N = 'opencode'; C = 'opencode'; A = @('--version'); W = $null; M = 'WARN' }
)
foreach ($t in $tools) {
    $v = Get-ToolVersion $t.C $t.A
    if ($null -eq $v) { Add-Result $t.N $t.M 'not found on PATH'; continue }
    if ($t.W) {
        $m = [regex]::Match($v, '\d+(\.\d+)*')
        $ver = $m.Value
        $ok = $false
        if ($ver) {
            if ($t.W.Contains('.')) { $ok = $ver.StartsWith($t.W + '.') -or $ver -eq $t.W }
            else { $ok = ($ver.Split('.')[0] -eq $t.W) }
        }
        if ($ok) { Add-Result $t.N 'PASS' ("{0} (want {1})" -f $v, $t.W) }
        else     { Add-Result $t.N 'WARN' ("{0} (want {1})" -f $v, $t.W) }
    } else {
        Add-Result $t.N 'PASS' $v
    }
}

# ---- Postgres 16 + pgvector ----
$psql = Get-ToolVersion 'psql' @('--version')
$pgRoot = 'C:\Program Files\PostgreSQL\16'
$pgNative = Test-Path $pgRoot
$vecFile = Join-Path $pgRoot 'share\extension\vector.control'
if ($pgNative -and (Test-Path $vecFile)) {
    Add-Result 'postgres 16 + pgvector' 'PASS' ("native Postgres 16 with pgvector found; psql: {0}" -f $(if ($psql) { $psql } else { 'not on PATH' }))
} elseif ($psql) {
    Add-Result 'postgres 16 + pgvector' 'WARN' ("{0}; could not confirm pgvector (a Docker or cloud database may be used)" -f $psql)
} elseif ($pgNative) {
    Add-Result 'postgres 16 + pgvector' 'WARN' 'Postgres 16 folder found but pgvector not found and psql not on PATH'
} else {
    Add-Result 'postgres 16 + pgvector' 'WARN' 'psql and native Postgres 16 not found'
}

# ---- Cache and temp folders ----
$envNames = @('TEMP', 'TMP', 'PIP_CACHE_DIR', 'NPM_CONFIG_CACHE', 'NUGET_PACKAGES', 'HF_HOME')
$fixNames = @()   # only the variables that are not on D: yet; the ones already on D: are left alone
foreach ($n in $envNames) {
    $val = [Environment]::GetEnvironmentVariable($n, 'Process')
    if ([string]::IsNullOrEmpty($val)) { $val = [Environment]::GetEnvironmentVariable($n, 'User') }
    if ([string]::IsNullOrEmpty($val)) {
        Add-Result "env $n" 'WARN' 'not set (the tool uses a default folder on C:)'
        $fixNames += $n
    } elseif ($val -match '^[dD]:') {
        Add-Result "env $n" 'PASS' $val
    } elseif ($val -match '^[cC]:') {
        Add-Result "env $n" 'WARN' ("{0} (on C:)" -f $val)
        $fixNames += $n
    } else {
        Add-Result "env $n" 'WARN' ("{0} (not on D:)" -f $val)
        $fixNames += $n
    }
}
$cacheDirs = @{ TEMP = 'temp'; TMP = 'temp'; PIP_CACHE_DIR = 'pip'; NPM_CONFIG_CACHE = 'npm'; NUGET_PACKAGES = 'nuget'; HF_HOME = 'hf' }

# ---- Print table ----
Write-Host ''
Write-Host 'Atlas machine check (read-only)'
Write-Host '-------------------------------'
foreach ($r in $results) {
    $color = switch ($r.Status) { 'PASS' { 'Green' } 'WARN' { 'Yellow' } default { 'Red' } }
    Write-Host ('{0,-5} {1,-24} {2}' -f $r.Status, $r.Check, $r.Detail) -ForegroundColor $color
}

$fails = @($results | Where-Object { $_.Status -eq 'FAIL' }).Count
$warns = @($results | Where-Object { $_.Status -eq 'WARN' }).Count
$passes = @($results | Where-Object { $_.Status -eq 'PASS' }).Count
Write-Host ''
Write-Host ("Totals: {0} PASS, {1} WARN, {2} FAIL" -f $passes, $warns, $fails)

# ---- Suggested commands (printed only, never run) ----
if ($fixNames.Count -gt 0) {
    Write-Host ''
    Write-Host 'To move these caches to D:, the owner can run these lines (NOT run by this script).'
    Write-Host 'Variables that are already on D: are not listed. Make the folders first, then run setx, then open a new terminal.'
    Write-Host ''
    $dirs = ($fixNames | ForEach-Object { 'D:\dev-cache\' + $cacheDirs[$_] } | Select-Object -Unique) -join ', '
    Write-Host "  mkdir $dirs"
    foreach ($n in $fixNames) { Write-Host ('  setx {0} "D:\dev-cache\{1}"' -f $n, $cacheDirs[$n]) }
}

if ($fails -gt 0) { exit 1 } else { exit 0 }
