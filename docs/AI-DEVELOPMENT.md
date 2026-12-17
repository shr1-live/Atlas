Owner: shr1-live (repo owner)
Last updated: 2026-11-30
Update when: an AI tool, agent, context file or guardrail changes; every time an AI failure is found (same day).

# How AI is used to build Atlas

Atlas is built by the owner working with AI agents. The owner decides scope and merges every change. This page says what is true today, not what is planned. Planned items are marked NOT BUILT.

## 1. Tools

| Tool | Role | State on 2026-11-30 |
|---|---|---|
| Claude Code (main session) | Plans, writes code and docs, reads worker output, runs checks | Working |
| Background worker agents (Claude) | Take one ticket each from the queue in `scripts/pipeline/`, in their own git worktree | Working (see `PIPELINE.md`) |
| Reviewers `code-reviewer`, `security-reviewer`, `qa-engineer` | Read the diff before every push (files in `.claude/agents/`) | Files exist. Use before each push is a rule in `CLAUDE.md`, not enforced by a hook |
| OpenCode (second tool) | Meant to take the tickets marked `[opencode]` | NOT WORKING. Its API key has expired. The owner must make a new key. No ticket has been done with it. Source: `plan/07-opencode-setup.md` |

Other agents in `.claude/agents/`: `architect`, `dev`.

## 2. Context files (what the AI reads)

- `CLAUDE.md`: 10 rules, definition of done, layout.
- `AGENTS.md`: instructions for other tools.
- `TASKS.md`: the ticket queue. A ticket is ticked only with proof next to it.
- `plan/00-master-plan.md`: the plan that wins when plan files disagree.
- `AI-USAGE-POLICY.md`: what data may go to which model.
- `.claude/agents/*.md` and `.claude/commands/`: agent and command definitions.

## 3. Guardrails

| Guardrail | State |
|---|---|
| Rules in `CLAUDE.md` (no secrets, synthetic data only, AI cannot approve leave, log failures same day) | Written rules only. Nothing enforces them yet |
| `.githooks/pre-commit` (gitleaks) | File exists. NOT RUN: gitleaks is not installed (A-009). Only the syntax was checked |
| `.claude/settings.json` | Exists |
| Hooks `block-secrets`, `guard-bash`, `protect-files` and the owner-unlock rule | NOT BUILT. Ticket A-101 |
| CI (tests, eval gate, gitleaks) | NOT BUILT. Ticket A-004 |
| Branch rules, required checks | NOT BUILT. Owner step A-100 |

Until A-101 is done, rule 10 ("do not edit `.claude/`") depends on the AI following it.

## 4. Review loop

1. One ticket, one branch.
2. The worker does the work and runs the ticket's check command.
3. The main session reads the real output. It does not trust the worker's summary.
4. The three reviewers run on the diff. Findings are fixed or written down.
5. The ticket is ticked with proof. The owner merges.

## 5. Failure log

Rule: log each AI failure on the day it is found. Each row names a concrete change.

| Date | What the AI got wrong | How it was found | Fix | Ticket |
|---|---|---|---|---|
| 2026-11-27 | A patch script turned `\b` in a regex into a backspace character, so a follow-up rule never matched (history, training repo) | A test failed | Regex written with a real backslash; a test covers it | Training repo |
| 2026-11-27 | The follow-up rule glued a new, unrelated question to the old one ("dress code" answered with the laptop policy) (history) | A real browser run | Rule narrowed; test with complete new questions added | Training repo |
| 2026-11-27 | The Day 4 guardrail downgraded a good candidate and missed the hidden order (history) | Running the notebook | Guardrail rewritten; before and after 1 of 4 and 4 of 4 | Training repo |
| 2026-11-27 | A patch script with nested quotes crashed and the notebook stayed unchanged (history) | The output looked the same as before | Changes made with direct edits | Training repo |
| 2026-11-27 | The portal said "Not Found" because an older service copy held port 8100 (history) | Checking the endpoint directly (404) | Tested on another port; old copy left alone | Training repo |
| 2026-11-27 | Tests errored with model-loading failures. First blamed on extra servers; the C: drive was 100% full (history) | Reading the error text, then the disk | Servers stopped; owner told to free space | A-002b (open) |
| 2026-11-27 | Hybrid search did not help and the similarity gate trades one error for another (history) | Measured tables | Reported as negative results, not hidden | Training repo |
| 2026-11-27 | A real language model could not run (out of memory) (history) | Ollama error log | Model path tested with a fake model only and labelled unrun | Training repo |
| 2026-11-27 | The AI did not run the three reviewers on the Day 4, Day 5 and Colab changes, and left its task file stale (history) | The AI's own review of the session | Rules 1 to 3 in `CLAUDE.md` here. Still only written rules | Training repo |
| 2026-11-30 | A worker's machine-check script printed `setx` lines for variables that were already on D: | The main session read the script output | Script fixed: it prints `setx` only for variables not on D: | A-002a |
| 2026-11-30 | Postgres tests could not start because C: was full: 21 passed, 60 errored. The errors were reported, not hidden | The test run output | Not fixed. The owner must free space on C:. Counts stay reported as 21 passed, 60 errored | A-002b (open) |
| 2026-11-30 | Day 4 and Day 5 evidence claims were unsupported: 11 tests claimed where 15 were counted; a latency table that did not match the results file; "errors share one shape" was false | QA review (`qa-engineer` agent) | Claims to be corrected against command output. The evidence pages are in the training repo, not here. Do not reuse those numbers until checked | Training repo |
| 2026-12-01 | The real-model eval workflow calls `python evals/run_evals.py --real-model`, but the runner has no such option; it was written without checking the runner (history: CI file from A-004) | Reading both files while writing the W5 D3 page | Not fixed: `.github/` is owner-locked. Recorded in `evidence/w5d3.md` and `evidence/OWNER-HANDOVER.md` | A-004 |
| 2026-12-01 | The web client calls `POST /v1/agent/leave-draft` with `{message}`, but the AI service route is `POST /v1/leave/draft` with `{text}` (the wiring fix D-7 changed the service and the web was not updated) | Reading `web/src/api/real.ts` against `ai/atlas_ai/service/app.py` | Not fixed (docs-only ticket). Recorded as W5-X1 in `evidence/w5d4.md` | B-140 |
| 2026-12-01 | `create_app_from_env()` builds the service with no model, so a deployed service would answer extractively even with a Gemini key; the cap, fallback and citation code only run in tests | Reading `service/main.py` while writing the W5 D3 page | Not fixed. Recorded as W5-X3 in `evidence/w5d4.md` | B-142 |
| 2026-12-01 | RUNBOOK, QA and EVALS still said no service can be started, no test has run and the eval runner does not exist, after those were built | Running the documented commands for the W5 D4 runbook check | Drift recorded in `evidence/w5d4.md`; those three files were not rewritten in this ticket | A-130 |

| 2026-12-10 | I moved a helper agent's work into the main workspace and removed its worktree while the agent was still saving. Its Documents page rebuild was lost and the commit had the old page | A screenshot of the Documents page showed no drop zone or search box; `git show --stat` listed no `Documents.tsx` | The page was rebuilt by a second agent. Rule for me: wait for every helper agent to finish and check the file list before moving or committing | UX-2 |
| 2026-12-10 | I told the owner the live web app was still the old build, because I searched the served file with a wrong pattern. The fix was in it | Searching again for the exact minified text (`replace(/\/api\/v1$/i,...)`) | Corrected in chat the same day. Rule for me: prove "not deployed" with the Vercel status of the commit, not with one search | UX-4 |
| 2026-12-10 | I called the first UX screenshot run a pass, but every screenshot showed the sign-in page (the demo session was lost on each page load) | Opening the screenshots instead of reading only the "no overflow" lines | Script changed to click the menu links so the session stays. Rule for me: open the images before saying a visual check passed | UX-4 |
| 2026-12-10 | Redesign: every inner page except My requests shrank to a narrow column in the new sidebar layout (a page inside a flex column with auto margins only takes its content width) | Looking at the 1366 px Documents screenshot | `.app-main > main { width: 100% }` in `web/src/styles.css`; screenshots retaken | Redesign |
| 2026-12-10 | Redesign: closing the phone drawer with Escape left focus on the page body, not on Menu (the check ran before the browser moved focus) | Playwright read `document.activeElement` after Escape at 390 px | Focus now always returns to Menu when the drawer closes; rechecked in the browser | Redesign |
| 2026-12-10 | Redesign: the chat store read saved chats only once, so a new account signed in from another tab would see and save the old account's Recent chats. Also, letting employees upload made the duplicate check reveal files in departments they cannot read | `code-reviewer` and `security-reviewer` agents on the branch diff | `key={me.id}` on the chat store, storage cleared again after sign-out; the duplicate check for non-admins only counts copies they can see; a test covers it | Redesign |
| 2026-12-10 | Redesign: a new test assumed an employee cannot see "Contractor handbook", but that seed document is shared company-wide | The test failed on its first run | Test corrected; a separate mock test now covers a department-only document | Redesign |
| 2026-12-10 | Showcase video: in the first take, the refusal answer appeared on screen after its scene had already moved on, so the narration described something the viewer could not see | Watching the frames around the scene change | The recording script now waits for the text "Not in your documents" plus 3.5 s before it moves to the next scene; re-recorded | Showcase |
| 2026-12-10 | Showcase diagrams: the leave state diagram showed a literal `\n` in its labels, and the security diagram was too tall to read on a slide | Opening the rendered PNGs | Leave rewritten as a flowchart with `<br/>`; security changed to left-to-right | Showcase |
| 2026-12-10 | Showcase count: the first plan-vs-done figure (76.8%) left out the demo video made the same day, which is itself a plan item | Re-reading the plan's M5 row while writing the summary | Recounted to 77.6% in `docs/showcase/PLAN-VS-DONE.md` and in the deck; the video's narration still says the earlier figure, and the README says so | Showcase |
| 2026-12-10 | Ask (built with AI in earlier waves): a summary question such as "What is this document about, give a brief" was always refused, because retrieval needs topic words and the question has none. The chat said "Ask anything about it" after an upload but did not tie the next question to that document. The suggested questions and the local mock answered only leave, so Atlas looked leave-only | The owner, on the live app after uploading a document | One-document asks (`document_id`), a summary path that reads the document's first passages, `pick_document` refusal, upload sets the chat's document, suggestions from document titles, mock answers from document text; 26 AI tests and 13 web tests added | Ask any document |
| 2026-12-10 | Ask any document: in its first diagnosis the AI named `ai/atlas_ai/prompts/ask_v3.md` as a cause (leave examples in the prompt). That file is a candidate prompt that production does not load; the live prompt is in `service/ask.py` and has no leave example | Re-reading `evals/compare_prompts.py` while fixing | Not changed (prompt versions are never edited in place); the claim was corrected in the PR text | Ask any document |
| 2026-12-10 | Ask any document: the web tests failed with "Invalid Chai property" in the new worktree, and the AI first suspected the code | The same test passed in the main checkout | Cause: the shell started in `d:\` (lower-case drive), so vitest loaded two copies of `expect`. Run vitest from `D:\`. Two test mistakes were also fixed: a fake citation [2] in a one-passage document, and a test that relied on jsdom reading an uploaded file's text | Ask any document |
| 2026-12-10 | Ask any document, first version of the fix: the summary detector caught normal questions ("Can I brief my manager", "key points for booking hotels") and refused them; a file titled "Document" took over "summarise this document"; the document title went into the model prompt unsanitised; every summary loaded the whole store; an admin upload or a removed document left the chat tied to a document it could not use | `code-reviewer`, `security-reviewer` and `qa-engineer` agents on the branch diff | Narrower detector, and a summary with no document falls back to a normal search; generic titles never match; title left out of the prompt; titles-only lookup with the access rule in SQL; the web only ties a chat to a document the person can ask about and drops it after a 404; one test needed a Postgres-safe change. Tests added for each | Ask any document |
| 2026-12-14 | Week 5, large documents: the worker agent's first chunker packed sentences across PDF pages, so a chunk's page number was wrong. Its first PgStore edit also embedded inside the database transaction, and its synthetic perf text contained the words "approve" and "request", which tripped the injection scanner | The agent's own page-number test failed; it re-read its diff; the perf output showed `flagged=True` | Chunking is now per page; embedding runs before the transaction; the word list was changed | W5C-2 |
| 2026-12-14 | Week 5, large documents: the agent set the default limit to 3000 passages (about 400 pages). I measured embedding at 1.4 to 4.4 passages a second on a quiet 12-core laptop, so 3000 would take 12 minutes or more inside one web request | A timing run with the real bge model before merging | Default lowered to 600 (about 80 pages), larger files get a plain 413, and background indexing is listed as not built in `docs/evidence/w5-hardening.md` | W5C-2 |
| 2026-12-14 | Week 5, AI stats: the first retention test failed because the prune timer started at 0 and Windows boot time was under an hour, so the first prune was skipped. A sloppy mutation command also left a text edit in `stats.py` | The test failed on its first run; `grep` after the mutation run found the stray text | Timer starts from minus infinity; the stray edit was reverted and the mutation re-run cleanly | W5C-5 |
| 2026-12-14 | Week 5, audit CSV: two test assertions were wrong (a record count, a header string), a test used `Blob.text()` which jsdom does not have, and a vitest run was started while dotnet tests were still running | The agent's test runs | Assertions corrected, `FileReader` used, runs now one after another | W5C-3 |
| 2026-12-14 | Week 5 reviewers found real defects in code the agents had called done: the stats log wrote a row for anonymous 413, 400 and 429 replies (a client with no token could grow the table); the stats route loaded every document and every chunk just to count them; a magic link showed success for every sign-in error, which hid SMTP and redirect faults; the download address was revoked in the same tick as the click; and the service would report ready without the new `page` column or `ai.request_log` table | `code-reviewer` and `security-reviewer` agents on the branch diff | Only signed-in calls are logged; `count_docs()` counts in SQL; only Supabase's "signups not allowed" refusal looks like success; revoke after 1 s; `schema_ready` checks the new column and table so a wrong deploy order fails at start; two tests prove the first and last fixes go red when reverted | W5C-7 |
| 2026-12-14 | Week 5: the stats agent and the ingest agent each reported the eval gate without a literal "40 of 40" line, and the CSV agent never ran the whole web test suite cleanly because the machine was busy | I re-ran the evals, the full pytest, dotnet and vitest on the merged branch myself | Counts in `docs/evidence/w5-hardening.md` come from those merged runs only | W5C-7 |
| 2026-12-16 | The Atlas Fixer fork step failed again and again with only gh's help text: the earlier "fix" removed one flag (`--remote`) from `gh repo fork`, and the error shown was the last 400 characters of the help, so the real reason was hidden | The owner reported it as a constant issue; reading `gitops.gh` showed it keeps the text before `USAGE`, or the tail of the help when nothing comes before it | The fork now goes through the GitHub API (`gh api -X POST repos/<owner>/<repo>/forks`) with a wait until it can be pushed to; a help-only output now says "no reason"; 4 new tests. Not proven against real GitHub (see docs/ISSUES-FIX-LIST.md) | FX-1 |

| 2026-12-15 | Atlas Code: the AI first built the whole change on the folder's checked-out branch (`wave/showcase`), which was 14 commits behind `origin/main`. `main` already had Atlas Fixer, a Code mode and voice, so the work would have duplicated them and conflicted | `git merge-base --is-ancestor HEAD origin/main` while preparing the branch | Rebuilt on `origin/main`: Atlas Code sits next to Atlas Fixer, and the existing Read aloud now uses the natural-voice picker instead of a second voice system. Rule for me: check the base against `origin/main` before writing code | ATLAS-CODE |
| 2026-12-15 | Atlas Code: the AI hard-coded the leave approve route in the harness guard and prompt. The owner said leave approval is only an example. The first settings pattern also used `/leave-requests/`, but the real route is `/api/v1/leave/requests/{id}/approve`, so it would never have matched | The owner, in chat; then grepping `contracts/atlas-api.openapi.json` | Guard moved to a project setting (`permissions.blockedCommands`). The pattern was fixed, and a threat test now reads the routes from the contract and checks that each one is blocked | ATLAS-CODE |
| 2026-12-15 | Atlas Code: a module named `types.py` inside the harness hid Python's standard `types` module, so running a script from that folder crashed | First smoke run | Renamed to `core_types.py` | ATLAS-CODE |
| 2026-12-15 | Atlas Code tests: the verify loop looked broken (a correct fix still "failed"). Cause: two same-size edits in one second left Python's stale `.pyc` in place, so pytest ran the old code | Running the scenario outside pytest passed | Test env sets `PYTHONDONTWRITEBYTECODE=1`. The harness behaviour is unchanged; the gotcha is noted here | ATLAS-CODE |
| 2026-12-15 | Atlas Code page: tool cards stuck out 28 px past the column; on narrow screens the side panel opened over the composer; on phones the composer was off screen | Opening the Playwright screenshots (1440, 390, dark) | One inner column; the panel starts closed below 1100 px and has a close button; the composer sticks to the bottom on phones. Screenshots retaken | ATLAS-CODE |
| 2026-12-15 | Atlas Code: the first `--agent` colour (#B5532E) was 4.39:1 on its soft background, below AA for small text | Contrast formula run before the PR | Darkened to #A84C2A (4.99:1 on soft, 5.63:1 on white) | ATLAS-CODE |
| 2026-12-15 | Atlas Code review findings in the AI's own code: an untrusted project could run any command through its `verify` setting; `&`, `$( )`, backticks and `git -C . push` got past the push block and allow rules; Grep and Glob followed symlinks out of the workspace and Write followed a dangling one; a crash inside a tool left an unpaired tool call that broke every later model call; the Markdown renderer looped forever on "```npm test```" | `code-reviewer`, `security-reviewer` and `qa-engineer` roles (one review agent) on the branch diff, each proven with a probe | All fixed, with a test for each (verify needs a trusted project; split on `&`, check inside substitutions, normalise git options, never allow-match a substitution; walk skips links that leave; resolve always follows links; every tool call always gets a result and history is repaired on resume; Markdown moves on). Minor ones fixed too: empty prompt, sub-agent stop, background-job output, capped file read, exact "always" rule for interpreters | ATLAS-CODE |
| 2026-12-16 | Atlas Code review round 2, in the AI's own new code: with ripgrep installed, a `Grep` in a folder named like `svc-1-x` parsed the wrong file path, so the secret filter missed it and `.env.local` lines were shown; `/rewind` resolved paths against the shell's folder, so after a `Bash("cd src")` it wrote the old file to `src/src/app.ts`; a code-only rewind was replayed after a resume and undid later work; files too big to snapshot were dropped silently; ripgrep obeyed `.gitignore` while the Python search did not, so the seed `data/` folder was invisible on some machines; `ATLAS_CODE_ROOTS` limited adding a project but not reading one; a resume handed back another project's session; stopping a run left background commands running; the project list could lose an entry when a terminal and the server wrote together; a reply that ended in an error was glued to the next one | `code-reviewer`, `security-reviewer` and `qa-engineer` roles (one review agent) on the round-2 diff, each finding with a failing input | All fixed with a test each: rg now ends the path with a NUL and gets `--no-ignore`; rewind resolves against the workspace, reports what it could not put back, and writes a record that is honoured on resume; reading a project outside the roots is 403; resume checks the project; stop kills background shells; the project list takes an OS file lock; the web reducer closes a streaming reply on error and on stop | ATLAS-CODE |
| 2026-12-16 | Atlas Code page: with nothing said yet, the page scrolled to the bottom on open, so the welcome heading and the ✻ mark sat behind the sticky header; the new welcome cards also mixed centred and left text | Playwright screenshot at 1440 after the redesign | Auto-scroll is skipped while the transcript is empty; the cards are left-aligned | ATLAS-ASSIST |
| 2026-12-16 | A new example task ("Add a dark mode toggle...") matched the History test's button name, so the test found two buttons and failed | `npx vitest run` | The example was reworded ("Build a dark mode toggle..."); the demo history title is unchanged | ATLAS-ASSIST |
| 2026-12-17 | Claude guard hook and `--model` had no effect when the Fixer ran `claude`: the hook never fired and `--model haiku` still reported Sonnet | A real `claude -p` run on a throwaway folder; the `init` event showed `claude-sonnet-5-5` | Through the Windows `claude.cmd` shim every argument after `--append-system-prompt` (its value has line breaks) is dropped. Moved that argument last; a test now pins it. Re-run: model `claude-haiku-5-5` used, `.env` write blocked by the guard, normal edit allowed | I trusted unit tests of the hook script and a flag list in `--help`; only a real run showed the hook was never called |

Sources: the 2026-11-27 rows come from section 6 of the status report `CAPSTONE-STATUS-REPORT.md` (training repo `FDE-Learning-Tracker-api`, docs folder). The 2026-11-30 rows come from the work session that day.

## 6. Patterns so far

- Claims made without running a check (rows 9 and 12).
- Script output not read closely (rows 4 and 10).
- Machine limits (full C: drive) hiding real test results (rows 6 and 11).

## 7. Not done yet

- Counts of commits with the AI trailer, agent runs and cost: nothing is counted yet.
- Proof that each guardrail blocks what it should: no guardrail exists yet.
