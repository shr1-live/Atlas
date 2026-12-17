# Wakes the free Render servers before a demo. Core wakes the AI service too. Read-only health calls, no secrets.
# Usage: powershell -File scripts/wake.ps1
$urls = @("https://atlas-d2ir.onrender.com/health/ready", "https://atlas-ai-vjt0.onrender.com/health/ready", "https://atlas-wheat-eta.vercel.app/ask")
foreach ($u in $urls) {
  for ($i = 1; $i -le 6; $i++) {
    try {
      $sw = [Diagnostics.Stopwatch]::StartNew()
      $r = Invoke-WebRequest -Uri $u -UseBasicParsing -TimeoutSec 90
      "{0} {1} {2:n1}s (try {3})" -f $u, $r.StatusCode, $sw.Elapsed.TotalSeconds, $i
      break
    } catch { "{0} not ready yet (try {1}): {2}" -f $u, $i, $_.Exception.Message; Start-Sleep -Seconds 10 }
  }
}
