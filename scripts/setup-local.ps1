# One-command setup of Atlas Fixer on a Windows laptop: checks Git and Python, offers to install Ollama and a small
# local model if none is there, starts the Fixer hidden at every sign-in, and tells you the next click.
# Run:  powershell -ExecutionPolicy Bypass -File .\scripts\setup-local.ps1        (ask-first: nothing installs without a "y")
# No secrets are read or written. Everything stays on this computer.
param([string]$Model = 'qwen2.5:1.5b', [switch]$Yes)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
function Ask($q) { if ($Yes) { return $true }; return ((Read-Host "$q [y/N]") -match '^(y|yes)$') }
function Step($t) { Write-Host "`n== $t" -ForegroundColor Cyan }

Step '1/4 Git and Python'
foreach ($tool in 'git', 'python') {
  if (Get-Command $tool -ErrorAction SilentlyContinue) { Write-Host "  $tool found" }
  else { Write-Host "  $tool is missing. Install it (winget install $(if ($tool -eq 'git') {'Git.Git'} else {'Python.Python.3.12'})), reopen PowerShell, run this again."; exit 1 }
}
$gh = Get-Command gh -ErrorAction SilentlyContinue
if ($gh) { Write-Host '  gh (GitHub CLI) found: needed only to open pull requests' } else { Write-Host '  gh not found: you can still read and change code; install it later (winget install GitHub.cli) to open pull requests.' }

Step '2/4 Local model (Ollama)'
$ollama = Get-Command ollama -ErrorAction SilentlyContinue
if (-not $ollama) { foreach ($p in "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe", 'D:\Ollama\app\ollama.exe', 'C:\Ollama\app\ollama.exe') { if (Test-Path $p) { $ollama = Get-Item $p; break } } }
if (-not $ollama) {
  if (Ask 'Ollama is not installed. Install it now with winget (about 1 GB)?') { winget install --id Ollama.Ollama -e --accept-package-agreements --accept-source-agreements; $ollama = Get-Command ollama -ErrorAction SilentlyContinue }
  else { Write-Host '  Skipped. Code mode can still use Claude if the claude CLI is signed in.' }
}
if ($ollama) {
  $exe = if ($ollama.Source) { $ollama.Source } else { $ollama.FullName }
  $up = $false; try { Invoke-RestMethod http://127.0.0.1:11434/api/version -TimeoutSec 2 | Out-Null; $up = $true } catch {}
  if (-not $up) { Start-Process -WindowStyle Hidden -FilePath $exe -ArgumentList 'serve'; Start-Sleep -Seconds 6 }
  $have = ''; try { $have = (Invoke-RestMethod http://127.0.0.1:11434/api/tags -TimeoutSec 5).models.name -join ',' } catch {}
  if (-not $have) {
    if (Ask "No local model yet. Download $Model (about 1 GB) now?") { & $exe pull $Model } else { Write-Host '  Skipped.' }
  } else { Write-Host "  models found: $have" }
}

Step '3/4 Atlas Fixer (starts with Windows)'
& (Join-Path $PSScriptRoot 'install-local.ps1')

Step '4/4 Next click'
Write-Host '  Open Atlas > Settings > Local agent > Connect this laptop. Then switch the message box to Code.'
Write-Host '  Tip: small local models (1.5B to 3B) are slow and unreliable on code. Use Claude for real changes, the local model for short questions.'
