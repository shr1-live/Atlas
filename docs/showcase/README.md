# Atlas showcase

Everything needed to present Atlas lives in this folder: the slide deck, the demo video, the Figma design, the architecture diagrams, live screenshots, and an honest plan-vs-done count.

Checked on 10 Dec 2026 against `main` = `d0d6398` (tag `v0.5.1`).

## What Atlas is

Atlas is a company assistant. People ask questions about their own department's documents, and Atlas answers with sources or says plainly that the documents do not say. Atlas also handles leave: you can request leave, a manager approves it, and the team calendar shows who is away. AI can draft a leave request, but only a person can send, approve or reject one. Every decision is written to an append-only audit log.

| | Link |
|---|---|
| Live app | https://atlas-wheat-eta.vercel.app |
| Core API (health) | https://atlas-d2ir.onrender.com/health/ready |
| AI service (health) | https://atlas-ai-vjt0.onrender.com/health/ready |
| Code | https://github.com/shr1-live/Atlas |
| Figma design | https://www.figma.com/design/nQLWCEvCJTZTe1zNE1a9Cl |

## What is in this folder

| File | What it is |
|---|---|
| [Atlas-Showcase.pptx](Atlas-Showcase.pptx) | 17-slide deck with speaker notes. It covers the product, how it works, security, quality, how it was built with AI, plan vs done, and next steps. |
| `Atlas-demo.mp4` (outside git, see below) | A 4 min 4 s demo recorded on the live site, narrated by a synthetic voice (Microsoft neural TTS). The script is in [demo-narration.json](demo-narration.json). |
| [gamma-outline.md](gamma-outline.md) | The same story as a Gamma outline: paste it into Gamma, or import the `.pptx` instead. |
| [PLAN-VS-DONE.md](PLAN-VS-DONE.md) | The full count of plan vs done, with file evidence for every row. |
| [diagrams/](diagrams/) | 5 diagrams as Mermaid source (`.mmd`), plus `.svg` and `.png` exports. |
| [screens/](screens/) | 25 screenshots of the live site: 11 light, 11 dark and 3 phone. |

The video is 7 MB, so it is not committed. It is in `D:\Downloads\Atlas-Showcase\` together with a copy of the deck and this summary. To share it, upload it to a drive or attach it to a GitHub Release.

### Figma file

- **Design system:** colour variables in a Light collection and a Dark collection (18 each), space and radius variables, and 7 Inter text styles.
- **Components:** 13 icons, Button (primary and secondary), Nav item (default and active), Source chip, User bubble, Brand mark, Avatar, and Composer.
- **Screens:** the chat at 1440 px in light and dark, and the sign-in page. Each is built from the components and bound to the variables, so these are editable layers, not pasted screenshots.

## How it works

### System

![System overview](diagrams/01-system.png)

- **Web** (React 18 + Vite + TypeScript, on Vercel) and a **browser extension** (Chrome and Edge, Manifest V3).
- **Core API** (.NET 10 minimal APIs + EF Core, on Render) has 35 routes for people, leave, approvals, setup and audit.
- **AI service** (Python 3.12 FastAPI, on Render) has 10 routes for upload, ask, the leave draft and feedback, plus 3 read-only MCP tools.
- **Supabase** provides sign-in (JWT) and one Postgres database with a `core` schema and an `ai` schema. The `ai` schema uses pgvector with an HNSW index and local bge-small embeddings.
- **Gemini** is optional. With no key, Atlas quotes the matching passage instead of writing an answer.

### Upload and ask

![Upload and ask sequence](diagrams/02-upload-ask.png)

**Upload**
1. The file is parsed in a sandboxed subprocess.
2. The text is Unicode-normalised and scanned for prompt injection. A flagged file is hidden until an admin reviews it.
3. The text is chunked, embedded and stored with the uploader's department.

**Ask**
1. The service checks the JWT and reads the caller's role and departments from the database.
2. A hybrid search (vector plus keyword) runs with the department filter inside the SQL.
3. If there is not enough evidence, Atlas refuses. Otherwise it answers.
4. Citations are checked before the answer is returned.

### Leave: AI proposes, a person decides

![Leave flow](diagrams/03-leave.png)

### Request gates (security)

![Security gates](diagrams/05-security.png)

### How it was delivered with AI

![Delivery flow](diagrams/04-delivery.png)

Branch order: feature branch, then `develop01`, then `main`. Merging into `main` deploys Vercel and both Render services, and each release is tagged (`docs/RELEASING.md`).

## How much of the plan is done

| Measure | Result |
|---|---|
| **Weighted scope** (91 items in 12 areas; Partial counts as half) | **about 78% (77.6%)** |
| Unweighted (all 91 items) | 69 of 91 = 75.8% |
| Strict (Partial counts as 0) | about 68% |
| `TASKS.md` tickets ticked | 46 of 75 = 61%. The file is behind: UX-1 to UX-5 shipped but are not ticked. |

| Area | Weight | Done |
|---|---|---|
| Product security | 10 | 100% |
| Document management | 8 | 92.9% |
| Agents | 8 | 90% |
| AI development process | 6 | 88.9% |
| Leave, approval, audit | 12 | 85.7% |
| Ask your documents | 12 | 77.8% |
| Sign-in, roles, admin | 8 | 75% |
| CI and repository rules | 6 | 68.8% |
| Tests, evals, QA | 10 | 63.6% |
| Calendar and MCP | 6 | 62.5% |
| Docs, evidence, submission | 6 | 62.5% |
| Production and operations | 8 | 50% |

The video's narration says "about seventy-seven percent". That was the count before the video existed. The video itself is a plan item, and counting it raises the total to 77.6%.

**Built but not in the plan:**
- the ChatGPT-style chat with a sidebar, attach-and-ask, and light and dark modes;
- the admin Setup page;
- the browser extension;
- upload for any signed-in user, with limits;
- the public "Request access" form;
- the accept-invite page;
- a changelog with 7 release tags.

### Numbers

| | |
|---|---|
| Tests passing in CI on `main` | **1,381**: web 221, AI 749 (174 skipped), .NET 311 (21 skipped), hooks 100 |
| Eval gate (fake model) | 40 of 40 pass. There is zero tolerance for injection, leaks and forbidden tool calls. |
| Tagged threat tests | 98 |
| Commits on `main` | 212, of which 136 carry a Claude co-author trailer |
| Decisions written down | 75 ADRs |
| Time | Plan written 27 Nov, first commit 30 Nov, live 9 Dec, v0.5.1 on 10 Dec |

### Not done yet

1. **Written answers in production.** The Gemini code is built and tested, but no key is set on Render, so Atlas quotes passages instead of writing answers. No real-model eval has run yet.
2. **Operations drills.** No rollback drill, backup-and-restore drill or cold-start numbers have been recorded.
3. **QA items from the plan.** There is no Playwright suite in CI, the eval set has 40 of the planned 60 cases, and the eval gate has never been run red on purpose.
4. **Cut features.** The admin AI stats page, the audit CSV export, and the "Show pending" switch on the calendar.
5. **Owner settings.** Branch protection, Dependabot alerts, GitHub Release pages, and the submission ZIP.

## How AI was used

- **Context files:** a root `CLAUDE.md`, a `CLAUDE.md` in each folder, and `docs/context/`. A script checks that the paths they mention exist.
- **Agents:** architect, dev, qa-engineer, code-reviewer and security-reviewer. The three reviewers read every change before a push.
- **Guardrails:** Claude Code hooks block secrets, protect locked files and guard shell commands. The hooks have 100 tests that run in CI. The eval gate and the threat tests are also in CI.
- **Honesty:** AI mistakes are logged on the day they happen in [AI-DEVELOPMENT.md](../AI-DEVELOPMENT.md).
- **This showcase:** also made with Claude Code. That covers the screenshot and recording scripts (Playwright), the narration (edge-tts), the video mix (ffmpeg), the deck (pptxgenjs), the diagrams (Mermaid) and the Figma file (Figma MCP). The demo only uses a synthetic document, "Travel and expenses policy 2026", which is uploaded and then deleted during the recording.
