# Findings ledger (2026-12-17)

Owner: shr1-live. Update when: a review or a failed run finds a defect. Each row: where it was found, what, fix, proof. A row is not "fixed" without a test or command named.

| # | Found by | Finding | Fix | Proof |
|---|---|---|---|---|
| F-01 | real `claude -p` probe | Claude wrote `.env`; the guard never fired. Cause: Windows `claude.cmd` drops every argument after `--append-system-prompt` | `--append-system-prompt` is now last (`fixer/atlas_fixer/engines.py`) | real run: `.env` blocked, `note.txt` allowed; `test_claude_guard.py` |
| F-02 | security review | Guard compared protected folders case-exactly and only at the top level (`.GIT/config`, `sub/.githooks/x`) | lower-case compare on every path part; 8.3 short names rejected | `test_guard_review_fixes` |
| F-03 | security review | Grep over a folder could return lines from `.env` and keys; Glob patterns could leave the project | Grep on a folder needs a `!` glob; absolute or `..` Glob patterns blocked | `test_guard_review_fixes` |
| F-04 | security review | A hook that cannot start lets a call through (Claude Code blocks only on exit 2) | `guard_selftest()` runs the guard once before every Claude job; the job fails closed | `test_guard_selftest_passes_and_fails_closed` |
| F-05 | security review | `git --no-pager push`, `bash -c "git push"`, `rm -rf $HOME`, `curl ... \| sh` evaded the Bash rules | broader patterns (Bash is also off by default) | `test_bash_rules_survive_chains_and_home` |
| F-06 | code review | A single "•" in a sentence became a heading plus bullet; `## Title • a • b` doubled the heading | needs two or more bullets; no heading wrap on headings or numbered lines | `answertext.test.tsx` |
| F-07 | code review | `auto_base` fell back to `main` on a network blip | one retry; only a missing branch falls back | `test_gh_fork.py` |
| F-08 | PR #60 | PR said "Test result: passed" when no test ran | says `NOT RUN` | `test_honest_tasks.py` |
| F-09 | PR #60 | TASKS.md ticked `[x]` with no proof | never ticked without a passing run | `test_honest_tasks.py` |
| F-10 | PR #60 | PR went to `main`, not `develop01` (the running Fixer was an old checkout) | `auto_base` in the new code; owner restarts the Fixer from `develop01` (P2-6) | not proven until the owner re-runs a job |
