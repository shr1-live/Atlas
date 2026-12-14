# Starts Atlas Fixer (127.0.0.1:8787), the AI service (127.0.0.1:8200) and serves web/dist (127.0.0.1:5173).
# Local/demo settings only. Put no secrets in this file. Stop with Ctrl+C (child processes are stopped on exit).
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$py = if ($env:PYTHON) { $env:PYTHON } else { 'python' }
$procs = @()
try {
  Write-Host '[1/3] Atlas Fixer'
  $env:PYTHONNOUSERSITE = '1'
  $procs += Start-Process -FilePath $py -ArgumentList '-m', 'atlas_fixer' -WorkingDirectory (Join-Path $root 'fixer') -NoNewWindow -PassThru

  Write-Host '[2/3] AI service (in-memory store)'
  $llm = 'none'
  if ($env:OLLAMA_MODEL) {
    $llm = 'ollama'
    Write-Host '  OLLAMA_MODEL is set: the AI service uses the local ollama provider (ATLAS_LLM=ollama, ATLAS_MODEL_TIMEOUT_S=120).'
  } else {
    Write-Host '  OLLAMA_MODEL is not set: extractive answers (ATLAS_LLM=none). Set OLLAMA_MODEL to use a local model.'
  }
  Write-Host '  To use the HOSTED web app with this Fixer, set FIXER_ALLOWED_ORIGINS to include its web origin.'
  Write-Host '  Warning: any XSS bug on an allowed origin could drive the Fixer. List only origins you control.'
  Write-Host "  The Fixer runs a cloned repo's own tests, which executes that repo's code as you: use repos you trust."
  if (-not $env:SUPABASE_JWKS_URL) {
    Write-Host '  SUPABASE_JWKS_URL is not set: the AI service needs a JWKS to verify caller tokens, so it is NOT started.'
  } else {
    $env:ATLAS_STORE = 'memory'; $env:ATLAS_LLM = $llm; $env:ATLAS_MODEL_TIMEOUT_S = '120'; $env:ATLAS_ENV = 'development'
    $procs += Start-Process -FilePath $py -ArgumentList '-m', 'uvicorn', '--factory', 'atlas_ai.service.main:create_app_from_env', '--host', '127.0.0.1', '--port', '8200' -WorkingDirectory (Join-Path $root 'ai') -NoNewWindow -PassThru
  }

  Write-Host '[3/3] Web app (web/dist) on http://127.0.0.1:5173'
  $dist = Join-Path $root 'web\dist'
  if (-not (Test-Path (Join-Path $dist 'index.html'))) {
    Write-Host '  web/dist is missing: run "npm run build" in web/ first.'
  } else {
    $procs += Start-Process -FilePath $py -ArgumentList '-m', 'http.server', '5173', '--bind', '127.0.0.1' -WorkingDirectory $dist -NoNewWindow -PassThru
  }
  Wait-Process -Id ($procs | ForEach-Object { $_.Id })
} finally {
  foreach ($p in $procs) { if ($p -and -not $p.HasExited) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } }
}
