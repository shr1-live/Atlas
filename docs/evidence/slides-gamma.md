# Atlas slides: content and credit plan for Gamma

Written 2026-12-02 for the owner, who will present Atlas to evaluators and the mentor. Every number below was measured on 2026-12-02 on commit `0643a9a` (see `HANDOFF.md`). Do not add a claim that is not in `docs/evidence/`.

## Credit plan (400 credits)

I could not open Gamma, so I do not know its current prices. Read the cost Gamma shows on its own buttons before each action, and follow this order:

1. **One generation only**, from the pasted text below (Gamma: "Paste in text"). Choose 13 cards, a theme once, and **no AI-generated images**: images are the part most likely to cost extra. Use the real screenshots listed at the end instead (uploading your own files should not need AI credits; confirm on the button).
2. **Fix wording by hand** in the editor (typing is not an AI action). Do not regenerate the whole deck to change a sentence.
3. Keep **at least half of the credits unused** for one regenerate or two single-slide AI edits, if a slide comes out wrong.
4. **Export** (PDF or PowerPoint) at the end and keep the file. Do not re-run the generation after you have exported.
5. If the first result is bad, change the prompt once and regenerate once. Do not iterate more than that.

## What to paste into Gamma

Paste everything between the two lines. Settings: format Presentation, 13 cards, tone "clear and honest, for a technical evaluator", **do not add extra facts, do not invent numbers**, keep my wording.

---

Title: Atlas: ask your organisation's documents, with sources or an honest refusal

Slide 1. Atlas
A capstone for the 5-week AI programme. Employees ask questions about company documents and get answers with sources, or a clear "I could not find this". One approved action is added on top: a leave request that a manager approves. Built with .NET, Python and React.

Slide 2. The problem
People cannot find policy answers quickly. A chatbot that guesses is worse than no chatbot: wrong answers about leave, expenses or security look confident. Atlas answers only from documents the person is allowed to read, and says so when the documents do not cover the question.

Slide 3. What Atlas does
- Ask: answers with citations, or a refusal.
- Leave: the AI drafts a request from plain words ("3 days off from 12 Jan"). It saves nothing. The employee presses Send. The manager approves.
- Team calendar: who is away in my department, shown as "Away" with no leave type.
- Admin: upload documents, invite users, disable users. Admin only.

Slide 4. Architecture
Web app (React) calls two services. The .NET API owns people, roles, leave, approvals and the audit log. The Python AI service owns document search, the agent and the MCP server. Postgres with pgvector stores data. Roles and departments come from a database view, never from the request or the token.

Slide 5. How the RAG works
Upload (txt, md, pdf, docx, up to 2 MB), screen for hidden instructions, split into chunks, embed with a local model (bge-small), hybrid search (vector plus keyword, merged by rank), department filter applied inside the SQL query, evidence gate (similarity of at least 0.60), then a cited answer quoting the source, or a refusal.

Slide 6. Safety by design
- The model never chooses a tool. It fills a typed form, and code calls read-only tools.
- The AI service has no create, approve or reject route.
- A document you may not see looks like a missing one (404). An action your role lacks is refused (403).
- Text inside documents is data, not instructions. Hidden-order scanning is one layer, not the whole defence.
- The AI database role has no rights on core tables. Synthetic data only.

Slide 7. Agent, workflow and MCP
A four-step leave draft (parse, validate, check balance, propose) with a retry and resume, written as plain, tested Python. An MCP server over stdio with three read-only tools: document search, leave balance, team calendar. 85 MCP tests.

Slide 8. How AI was used to build it
Parallel Claude workers, each in its own git branch and worktree. Folder-level context files for ai, api, web and evals. Three reviewers on every change: code, security, QA. Hand-made mutation checks: break a guard on purpose and watch a test fail. Every AI failure is logged. Honest result: a paired test of the context files showed no measurable difference on one small task.

Slide 9. Proof
709 Python tests, 213 .NET tests on real Postgres, 115 web tests, 48 of 48 steps in a local end-to-end run across the API and the AI service. More than 50 threat tests (injection, cross-department access, role escalation, token tampering, race conditions). 0 accessibility violations in a browser pass at phone and laptop width, light and dark. An evaluation gate of 40 cases passes.

Slide 10. Bugs the process caught
- The MCP balance tool failed on the real API reply: found by running the real services together, not by the mocks.
- Two simultaneous approvals could make pending days negative: fixed with a conditional update.
- The first migration needed an extension the real database did not have.
- The team calendar showed leave types to colleagues: now "Away" only.
- Two admins could disable each other at once: now atomic.

Slide 11. Honest limits
- No real Gemini runs yet: the 40-case pass uses a scripted fake model, so it proves the guard structure, not answer quality.
- The real embedding model once matched a related but wrong passage above the 0.60 gate, so the gate needs a real evaluation run.
- Sign-in is proven locally with a test key, not with real Supabase.
- Not deployed. No CI run on GitHub yet. The new web pages are not yet seen in a browser.

Slide 12. Learning map
The capstone shows the whole programme: LLM basics and prompts (Week 1), RAG with chunking, vector search and evaluation (Week 2), MCP, agents, workflow and human approval (Week 3), agentic coding, context files and QA (Week 4), delivery (Week 5). Each topic is marked Built, Reused, Studied or Gap.

Slide 13. Next steps
Real model runs and cost record (needs a Gemini key). Real sign-in and a hosted deploy (needs a Supabase project and a GitHub repository). CI with a deliberate red run. Mentor review and demo recording.

---

## Screenshots to upload (real, from the browser pass)

All are in `docs/evidence/w5-browser/`. Use these instead of AI images:

| Slide | File |
|---|---|
| 3 | `ask-answer-1280-light.png` |
| 3 | `requests-employee-1280-light.png` |
| 3 | `calendar-1280-light.png` |
| 6 or 9 | `approvals-1280-light.png` |
| 9 | `ask-375-light.png` (phone width) |
| 2 or 1 | `signin-1280-light.png` |

The browser pass was in mock mode, not against real services. Say so if asked.

## Speaker notes (one line each, say in your own words)

- 5: "It refuses instead of guessing, and the department rule runs in the database query."
- 6: "The model cannot approve leave. There is no such route."
- 8: "I used AI as a team with rules, and I measured where it did not help."
- 11: "These are the real gaps. I would rather show them than hide them."
