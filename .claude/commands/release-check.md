---
description: Check the repo is ready for the owner to merge and release
---
Check release readiness. Answer yes or no per item, with proof.

1. `git status --short` is clean and the branch is not `main` or `develop`.
2. Run `/verify` and include its results.
3. Run `/review-all` and confirm there is no open blocker.
4. `TASKS.md`: every ticket for this branch is ticked with proof, and the count line matches the checkboxes.
5. `docs/AI-DEVELOPMENT.md` has today's AI failures, if any (if the file is absent, say so).
6. If present: `.github/workflows` has CI and `docs/AI-USAGE-POLICY.md` exists. If absent, say what is missing.
7. Secrets: run `gitleaks detect` if installed; otherwise say it was not run.

End with the compare link for the owner (check the real remote with `git remote -v` first): `https://github.com/<owner>/<repo>/compare/develop...<branch>?expand=1`. Never merge, and never push to main or develop.
