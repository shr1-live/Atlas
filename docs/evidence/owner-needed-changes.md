# Changes only the owner can make (locked files)

Claude may not edit `.github/`, `.claude/`, `.githooks/` or `evals/baseline.json` (root rule 10). Each item below says the exact change. Date written: 2026-12-07, branch `ticket/fin-ai`.

## 1. CI: add a Python hygiene step (file `.github/workflows/ci.yml`, job `ai`)

Why: `scripts/check_python.py` (compileall + pyflakes) exists but nothing runs it in CI, so an unused import (found in `ai/atlas_ai/service/app.py`) was only caught by a review notebook.

Change: in job `ai`, after the `Install and test` step, add:

```yaml
      - name: Python hygiene
        if: steps.has.outputs.found == 'true'
        run: |
          pip install pyflakes==4.1.0
          python scripts/check_python.py --strict
          python scripts/make_lock.py --check
```

Note: `make_lock.py --check` compares against the venv, so it only passes after `pip install -r ai/requirements-service.txt -r ai/requirements.txt` (not the lock). If you prefer, add only the `check_python.py` line.

## 2. Reviewer agents keep the Bash tool (files `.claude/agents/code-reviewer.md`, `security-reviewer.md`, `qa-engineer.md`)

Finding: the reviewers are described as read-only ("Use Bash only for read-only commands") but have `tools: Read, Grep, Glob, Bash`. Bash can write files, so read-only is a promise in text, not enforced by the tool list.

Judgement: tighten for `code-reviewer` and `security-reviewer`, which only need `git diff`, `git log`, `grep` and test runs.
- Option A (strongest): set `tools: Read, Grep, Glob` for both. Cost: they can no longer run `git diff` or tests; the caller must paste the diff or point at files.
- Option B (keep Bash, add a guard): add a PreToolUse hook in `.claude/settings.json` for these two agents that allows only `git diff|log|status|show`, `grep`, `rg`, `python -m pytest`, and denies redirects (`>`, `>>`, `tee`) and `rm`, `mv`, `git commit|push|checkout|reset`.
- Keep Bash for `qa-engineer`: it runs tests and browser checks by design.

## 3. Eval baseline file does not exist

`evals/baseline.json` is named in `.claude/commands/eval.md`, `.claude/commands/verify.md` and `.github/pull_request_template.md` (`--compare evals/baseline.json`), but no such file exists and `evals/run_evals.py` has no `--compare` option. Those two commands print a missing-file note ("if present"), so nothing breaks, but the name is misleading. Either (a) create the baseline from `evals/results/latest.md` when you want drift detection and add `--compare` to the runner, or (b) edit the two command files to compare against `evals/thresholds.json` (the real gate). Context docs under `docs/context/` and the `CLAUDE.md` files no longer name the file as a path (done in this branch).
