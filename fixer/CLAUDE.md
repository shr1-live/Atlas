# fixer/ (Atlas Fixer, local agent). Read the root `CLAUDE.md` first.

Stdlib-only Python HTTP server on 127.0.0.1. See `docs/LOCAL-AGENT.md`. Layout: `security.py` (validation, sandbox, redaction),
`tools.py` (the five model tools), `procs.py` (subprocess + test detection), `engines.py` (ollama, claude CLI), `gitops.py` (git/gh),
`jobs.py` (queue, pipeline, approve), `server.py` (HTTP, auth, CORS, SSE).
Hard rules: no `shell=True`; subprocess args are lists; the model never chooses a command (tests are detected by code); never read or store a
token (gh is the only credential path); never push to a protected branch; no API key for the claude engine; every event string is redacted and capped.
Tests: `PYTHONNOUSERSITE=1 python -I -m pytest fixer/tests -q -p no:cacheprovider` (fakes only: no network, no model).
