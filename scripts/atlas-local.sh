#!/usr/bin/env sh
# Starts Atlas Fixer (127.0.0.1:8787), the AI service (127.0.0.1:8200) and serves web/dist (127.0.0.1:5173).
# Local/demo settings only. Put no secrets in this file. Stop with Ctrl+C.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PY="${PYTHON:-python3}"
PIDS=""
trap 'kill $PIDS 2>/dev/null || true' EXIT INT TERM

echo "[1/3] Atlas Fixer"
( cd "$ROOT/fixer" && PYTHONNOUSERSITE=1 "$PY" -m atlas_fixer ) &
PIDS="$PIDS $!"

echo "[2/3] AI service (in-memory store)"
LLM=none
if [ -n "${OLLAMA_MODEL:-}" ]; then
  LLM=ollama
  echo "  OLLAMA_MODEL is set: the AI service uses the local ollama provider (ATLAS_LLM=ollama, ATLAS_MODEL_TIMEOUT_S=120)."
else
  echo "  OLLAMA_MODEL is not set: extractive answers (ATLAS_LLM=none). Set OLLAMA_MODEL to use a local model."
fi
echo "  To use the HOSTED web app with this Fixer, set FIXER_ALLOWED_ORIGINS to include its web origin."
echo "  Warning: any XSS bug on an allowed origin could drive the Fixer. List only origins you control."
echo "  The Fixer runs a cloned repo's own tests, which executes that repo's code as you: use repos you trust."
if [ -z "${SUPABASE_JWKS_URL:-}" ]; then
  echo "  SUPABASE_JWKS_URL is not set: the AI service needs a JWKS to verify caller tokens, so it is NOT started."
else
  ( cd "$ROOT/ai" && ATLAS_STORE=memory ATLAS_LLM=$LLM ATLAS_MODEL_TIMEOUT_S=120 ATLAS_ENV=development "$PY" -m uvicorn --factory atlas_ai.service.main:create_app_from_env --host 127.0.0.1 --port 8200 ) &
  PIDS="$PIDS $!"
fi

echo "[3/3] Web app (web/dist) on http://127.0.0.1:5173"
if [ ! -f "$ROOT/web/dist/index.html" ]; then
  echo "  web/dist is missing: run 'npm run build' in web/ first."
else
  ( cd "$ROOT/web/dist" && "$PY" -m http.server 5173 --bind 127.0.0.1 ) &
  PIDS="$PIDS $!"
fi
wait
