# Week 5 hardening evidence (W5C-2 to W5C-6)

Written 2026-12-14 on branch `wave/week5-capstone` (from `develop01` at `52d1438`). Every count below was run on the merged branch on 2026-12-14 unless it says otherwise. All data is synthetic. Nothing here is deployed yet.

Short version: large documents, the audit CSV export, the magic-link fix and the admin AI stats page are built and tested. The biggest honest finding is speed: embedding is slow on a CPU, so a long document cannot be indexed inside one web request on a free tier. The default limit is therefore 600 passages (about 80 pages), and anything larger needs background processing, which is not built.

## Test results (merged branch)

| Check | Command | Result |
|---|---|---|
| AI service tests | `PYTHONNOUSERSITE=1 python -m pytest ai/tests -q` | 848 passed, 277 skipped (the skips are the Postgres variants) |
| Core API tests | `dotnet test api/Atlas.sln` | 339 passed, 0 failed, 21 skipped (Postgres tests; `ATLAS_TEST_DB` not set). Two runs in a row were clean. One earlier run on the same code showed 1 failure that I could not reproduce in three later runs and did not identify, so treat it as one unexplained flaky test. |
| Web types | `npx tsc --noEmit` | no errors |
| Web tests | `npx vitest run` (from an upper-case `D:` path) | 275 passed in 23 files |
| Web build | `npm run build` | built (the usual chunk-size warning only) |
| Eval gate (fake model) | `python evals/run_evals.py` | 40 of 40, gate=PASS. This shows the guard structure works, not model quality. Result files restored afterwards. |
| Postgres variants | `ATLAS_TEST_PG=1` in a scratch venv | Run by the authors on their own branches only: `test_service_stats.py` 42 passed; `test_service_ingest_w5c2.py` plus `test_store_pg.py` 70 passed. **Not re-run on the merged branch.** |
| Docs check | `python scripts/docs_check.py` | see the end of this page |

Not run: Postgres variants of the .NET tests, a real Gemini call, a browser check of the new pages (375 px, light and dark), the deployed app.

## What was built and how it was checked

| Ticket | What | Proof |
|---|---|---|
| W5C-2 | PDF text is read page by page; chunks are 800 characters with a 60-character overlap and never mix pages; each source can show "page N"; embedding in batches of 32; limits: 10 MB PDF, 600 passages per document (413 `too_many_chunks`) | `ai/tests/test_service_ingest_w5c2.py` (runs on both stores). A hidden instruction split over a page break and over a chunk boundary is still flagged because the scan reads the full text first. |
| W5C-3 | `GET /api/v1/audit/export`: admin only, CSV, newest first, 10,000-row cap with a header when cut, formula cells escaped, the export is itself audited | `api/Atlas.Tests/AuditExportTests.cs`, 27 tests; `web/src/test/auditexport.test.tsx` |
| W5C-4 | Magic link sends `shouldCreateUser: false`; the page says the same thing whether or not the email is invited | `web/src/test/magiclink.test.tsx` (fails if the option is removed) |
| W5C-5 | `GET /v1/admin/stats`, table `ai.request_log` (no user id, no text), 30-day retention, "AI quality" page | `ai/tests/test_service_stats.py`, `web/src/test/stats.test.tsx`; two deliberate breaks (admin check removed, timeout fallback changed) made tests go red |

## Performance (measured, but not on Render)

Measured on the owner's Windows laptop while other work was running, with the real `BAAI/bge-small-en-v1.5` model and no database. Treat the times as worst-case-ish and noisy. They are **not** Render numbers.

| Input | Chunks | Embed time | Peak memory |
|---|---|---|---|
| 1 MB text | 1,468 | 215 s | 456 MB |
| 5 MB text | 7,336 | 1,826 s | 460 MB |
| 10 MB text | 14,671 | 2,668 s | 468 MB |
| 1.09 MB PDF (334 pages) | 1,666 | 589 s | 448 MB |

A later check on a quieter laptop gave 4.2 to 4.4 chunks per second, and 1.4 chunks per second in a second run; the thread count made no difference, so the cause was not found.

What this means:

- Memory stays flat as the file grows (about 450 to 470 MB, nearly all of it the model and Python). That is close to the 512 MB limit on Render free, so the service can crash with a large upload plus normal traffic. This was not measured on Render.
- Time grows with the number of chunks. At 4 chunks per second, 600 passages take about 2.5 minutes, more than a web request should take. The 600-passage default is a safety limit, not a promise of speed; on a normal server the model is much faster, but that was not measured here.
- Real fix, not built: accept the file, return "processing", and embed in a background worker, or use a hosted embedding service. A proper speed test on the Render instance is still needed (owner step A-007).

## Security checklist

| Item | Result |
|---|---|
| Admin-only routes (audit export, AI stats) refuse employees and anonymous callers | Pass (tests) |
| CSV cells starting with `=`, `+`, `-`, `@`, tab or CR are neutralised | Pass (tests) |
| Export and stats contain no leave reasons, decision notes, tokens, questions or answers | Pass (tests check columns and stored fields) |
| Injection scan runs on the whole document before chunking | Pass (tests, page break and chunk boundary) |
| Uninvited email gets no account from a magic link | Pass in the web test (option sent). **Not tested against a real Supabase project.** |
| New 413 limits and per-user upload limits | Pass (tests) |
| Reviewer findings | 3 reviewers run; see "Review" below |
| Dependency audit | not re-run this week; last run 2026-12-03 (`dependency-audit.md`), CI `security` workflow green on 10 Dec |

## Review (code, security and QA agents)

All three ran on the merged branch. No critical or high findings. Fixed in this branch:

| Finding | Fix |
|---|---|
| Stats log wrote a row for anonymous 413, 400 and 429 replies (a flood could grow the table) | Only signed-in calls are logged; a test fails if this is reverted |
| `GET /v1/admin/stats` loaded every document and chunk to count them | `count_docs()` counts in SQL |
| Service reported ready even when the `page` column or `ai.request_log` table was missing | `schema_ready` checks both, so a wrong deploy order stops the service at start (Render keeps the old version) |
| Magic link showed success for every sign-in error, hiding SMTP and redirect faults | Only Supabase's "signups not allowed" refusal looks like success; other faults are shown; tests for both |
| Download address was revoked in the same tick as the click | Revoked after 1 second |
| CSV: a leading space before `=` was not neutralised; filter values were stored without a length cap | Leading spaces are skipped when checking; filters are cut at 128 characters; test added |
| Many large uploads at once could hold every worker thread | At most 2 documents are indexed at the same time (`ATLAS_MAX_PARALLEL_INGESTS`); the rest get 429 `busy`; test added |
| Missing tests (QA) | Added: exact chunk-cap boundary, PDF with no text, real-size PDF limit (9.9 MB accepted, 10,000,001 bytes refused), pinned default limits, a strict overlap test, `days` edge values and junk |

Not fixed, on purpose or not yet:

- The injection scanner was not timed on a 2 MB input (the limit used to be 200 KB). One timing test is still worth adding.
- The `start offset` values in `chunking._segments` are unused (harmless leftover) and `extract.MAX_CHARS` is only used by tests.
- Stats tables at 375 px, and an axe run in dark mode, need a real browser check.
- The Postgres write path of the stats log is not tested with a "needle" text; only the column list is checked.
- Unicode edge tests (emoji, Cyrillic) for chunking and CSV are not added.

## Deploy notes (owner)

1. Run `ai/atlas_ai/service/sql/001_ai_schema.sql` and then `002_ai_service_role.sql` on the live Supabase database **before** the AI service deploys. They add the `page` column, the `ai.request_log` table and its policy, and they are safe to run again. If you deploy first, the new service refuses to start (and Render keeps the old one running) instead of failing on every request.
2. The AI quality page shows its numbers from the database only after step 1; until then it can only use memory and resets on restart.
3. Set `GEMINI_API_KEY` on the AI service (UX-6) to turn on written answers.

## Known limitations

- A long document (over about 80 pages) is refused with a plain message, because it cannot be indexed in time on a free tier.
- A scanned PDF with no text layer is refused; there is no OCR.
- A sentence that runs over a PDF page break is cut at the break (so every chunk has one exact page number).
- The CSV has no UTF-8 byte-order mark, so Excel may misread some non-English names when opened by double click; import it as UTF-8.
- The web upload limit and the passage cap are copies of the server values.
- The stats page was not checked in a real browser at 375 px.

## After the merge to main (2026-12-16)
- `main` `8a62416`: Core and AI both `live` on Render, `/health/ready` ok on both, web 200 (checked with the Render tools and curl).
- Merged code: `pytest ai/tests` 959 passed, 312 skipped; `dotnet test` 375 passed, 23 skipped, 0 failed; `vitest run` 385 passed (33 files); `tsc --noEmit` clean; `npm run build` OK.
- Evals gate after the merge: `python evals/run_evals.py --fake-model` gate=PASS (40 cases).
- Database: `ai.chunks.page` and `ai.request_log` exist on the live Supabase project. The policy `atlas_ai_all` on `ai.request_log` is still missing (the run was declined), so the stats page cannot record yet.
