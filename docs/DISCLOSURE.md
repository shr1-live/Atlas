Owner: shr1-live (repo owner)
Last updated: 2026-11-30
Update when: earlier work is copied in, a new AI tool or model is used, third-party code is added, or data sent to a model changes.

# Disclosure

Atlas was built by the owner working with AI agents (Claude Code). The owner designed the scope and merges every change.

## Earlier work that Atlas reuses

| Work | Where it came from | How it is used |
|---|---|---|
| `vector-lab`: document search with pgvector, upload of txt/md/pdf/docx, access by person and department, citations, refusals, request log, evaluation harness (81 tests recorded in the status report, not re-run here) | `FDE-Learning-Tracker-api/vector-lab` | Copied into `ai/vector_lab/` on 2026-11-30 as one commit named as pre-existing work (ticket A-005); langchain and langgraph removed, details in `ai/HISTORY-vector-lab.md`. 81 tests re-run on import: 81 passed |
| Week 1 and Week 2 code and notebooks (training) | `FDE-Learning-Tracker-api` | Ideas, prompt rules and test structure are reused. Week 1 C# code is not reused as code |
| The plan documents | `docs/plan/` in this repo | Written before the build with AI help. Copied here in the first commit |
| AI setup pattern (agents, hook, docs structure) | `fde-tracker-apiv2`, `fde-tracker-appv2` | Copied and changed |

## AI tools and models used

- Claude Code (Claude models) for planning, code, docs and review.
- Reviewer agents defined in `.claude/agents/`.
- OpenCode: set up but not working (expired key). It has produced nothing.
- Gemini free tier: planned as an optional answer model. Not called yet.
- Local embedding model `bge-small-en-v1.5`: planned. Not used yet.

## Third-party code

None is vendored yet. Ticket A-003c plans 3 to 5 MIT-licensed skills with `SOURCE.md` and `THIRD-PARTY-NOTICES.md`. This file will be updated then.

## Gemini data note

The Gemini free tier may be used by Google, for example to improve its products. So only synthetic text is ever sent to it. No real customer, employee or employer data. See `AI-USAGE-POLICY.md`.

## What is original to this repo

- The Atlas scope: answers from documents with sources, or a clear refusal, plus admin tools and developer tools.
- The rule that the AI never takes a consequential action without a person.
- The ticket queue, worker loop and machine check script (`scripts/pipeline/`, `scripts/check-machine.ps1`).
- The docs, sample evaluation cases and docs check written for this repo.
- Synthetic policies and people: not written yet.
