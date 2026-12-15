# One-time setup: starts Atlas Fixer (127.0.0.1:8787) hidden every time you sign in to Windows.
# Run:  powershell -ExecutionPolicy Bypass -File .\scripts\install-local.ps1      Undo: add -Remove
# Only changes one file in your Startup folder. No admin rights, no secrets.
param([switch]$Remove)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$startup = [Environment]::GetFolderPath('Startup')
$vbs = Join-Path $startup 'atlas-fixer.vbs'
if ($Remove) { Remove-Item $vbs -ErrorAction SilentlyContinue; Write-Host 'Removed. Atlas Fixer will no longer start with Windows.'; exit 0 }
$py = (Get-Command pythonw.exe -ErrorAction SilentlyContinue).Source
if (-not $py) { $py = (Get-Command python.exe).Source }
$fixer = Join-Path $root 'fixer'
@"
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = "$fixer"
sh.Environment("Process")("PYTHONNOUSERSITE") = "1"
sh.Run """$py"" -m atlas_fixer", 0, False
"@ | Set-Content -Path $vbs -Encoding ASCII
Write-Host "Installed: $vbs"
Write-Host 'Starting Atlas Fixer now (hidden)...'
& wscript.exe $vbs
Start-Sleep -Seconds 4
try { (Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8787/health).Content } catch { Write-Host 'Not answering yet: wait a few seconds and open Atlas > Settings > Local agent > Connect this laptop.' }
Write-Host 'Next: Atlas > Settings > Local agent > Connect this laptop (one click).'
