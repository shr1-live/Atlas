# Changelog

Versions follow `vMAJOR.MINOR.PATCH`. Below `v1.0.0` means working but not finished.
Each version is a git tag on `main`: https://github.com/shr1-live/Atlas/tags

## Unreleased

## v0.17.0 (2027-01-01)

- **Team tasks** (left panel): give a task to a colleague with a date. They get a message at the new bell. See what is late, who has what, what you gave and what is for you. Move a task by button or by dragging. The giver, the receiver, the receiver's manager and admins see it.
- **Quality** (left panel): Atlas looks at every merged pull request, finds what may be broken and tells QA, also when nothing was found. QA lets Atlas write the fix, gives it to a developer, or says that it is no defect. After a person has merged the fix, Atlas checks the same defect again and tells QA. Atlas never merges and never closes a defect.
- **Ask the project:** after a project is added, its people ask about the code and get file and line.
- **Measured with the real Claude:** 20 of 20 planted faults found, no false alarm on 10 clean changes. Small made-up app, one run (`evals/results/review-quality-2027-01-01.md`).
- The code is read on the owner's computer and goes to Claude with that login. Atlas stores only the results. When the computer is off, or Claude gives no answers, reviews wait.
- **Atlas writes a fix only where you allow it:** on the settings page of Atlas Fixer, for each project. Empty means that Quality only reads.
- Atlas Fixer never opens the "choose a GitHub account" window of Git for Windows any more.
- Needs `sql/012_team_quality.sql` (done on the live database) and the new version of Atlas Fixer: restart it. Guide: `docs/QUALITY.md`.
- Not done yet: a whole round on a real merged pull request, and a look at the new pages on a phone.

## v0.16.0 (2026-12-31)

Tested with stand-in models only: no real AI has answered in these new parts yet.

- **Tasks:** your own to-do list, on the home screen and by voice. Say "send the report on Friday, and the invoice is done". Atlas adds, changes and ticks; it never deletes without your yes. It also works by hand, without any AI. Needs `sql/011_tasks.sql`.
- **Compare:** check up to five offers or CVs against what you need. Every answer has the sentence from the text that proves it. No score and no winner: you decide. Lines about age, gender, religion and other personal traits are left out when Atlas knows the word.
- **Ask about a picture:** put a photo or a screenshot in the question box, or paste it, and ask. The picture is made smaller in your browser and Atlas does not keep it.
- These three pages name the AI service that gets your words, and that it may keep them on a free plan. Without an AI they say so before you type.
- **A second AI can take over** when the first one fails or hangs. Off until you set `ATLAS_BACKUP=1` on the AI service, with the keys of both Gemini and Claude: the same text then goes to a second company. AI quality shows it.
- The prompts are files with a version number (`ai/atlas_ai/prompts/`). The words the AI gets for a question are the same as before.

## v0.15.0 (2026-12-31)

- **You see what Atlas does while you talk:** Talk lists each step, the seconds of the one it is at, and the running build with its agents.
- **Nothing important stands at the far right any more.** Talk is a band at the top of the page, on the phone too: it moves the page down and stays in sight when you scroll. The home screen is one column with your apps in a grid. A conversation without sources stands in the middle.
- **A refused AI key says why:** an admin sees Google's reason in plain words and three steps to repair it. Quotes or spaces copied with the key no longer break it.
- **Sample documents:** an admin can add nine made-up company documents with one click on Documents, to try every kind of question.
- Each new app or change opens its own chat. It shows the steps, the agents and each file as they are written, then the result with "Open it". It stays after a reload of the page.
- "Give me the dashboard when it is ready" no longer starts another build: the AI can now say that you mean an app that exists or is being made. You get its progress, or Atlas asks to open it.
- "Open a new chat", "I want to start fresh" and the like open a new chat: the AI decides. Every sentence of two words or more that is no fixed command now goes to an AI, so with only Atlas Fixer a question takes some seconds longer. Update Atlas Fixer for this.
- Atlas no longer says that a build "can take up to half an hour". It tells the real step and minutes.
- **The calm British voice is now the voice of Talk.** It is loaded once (92 MB; on phones and over mobile data only when you ask). Until it is there, and when an answer is read aloud, the browser speaks with a man's voice, or a lowered one where it has none.
- **Talk listens sooner:** after a tap in about 4 seconds, not 19 (measured with demo data and 2 alerts). Atlas greets in one line, and alerts no longer close the microphone on you: they are told when you say nothing for 4 seconds.
- **Spoken answers begin sooner:** "One moment" is said once, not twice, and a plain question waits at most 4 seconds for the AI to decide what it is, not 15.
- **Turn into code:** one click on a document (admin, at the computer, with Atlas Fixer) makes a small app with tests from its rules, steps or tables. You see the step, can stop it, then open the app or its code files. An app that did not pass a check shows only its code files.
- **Atlas checks what the AI wrote before you see it:** the opposite of the document, something the document does not say, a link that is in no document, or the AI's own instructions are stopped. You then get the quote and the reason.
- **Hidden orders in uploaded files** are found in more forms: encoded, spelled out, with digits for letters, in Hindi, or as a note to the AI.
- An answer with a numbered list is no longer thrown away because of its "1. 2. 3.".
- All guards and what they caught in the tests: `docs/GUARDRAILS.md`.
- **New screens, made for the phone first.** Home, Documents, Code and Manage are always in reach at the bottom of the screen. Alerts are a strip in the page and no longer cover it. The question box is two lines. Manage has a first page that shows what waits. Users and Documents show the list first and the form second. Home is light with a navy top for everybody.
- **A missing topic can be closed in one go:** add a document for it, "Check now", read the answer, say yes. Atlas never closes a topic itself. Every step is saved, so a check goes on after a restart (`sql/010_workflow_runs.sql`).
- A question typed in Quick actions on another page is no longer lost.
- The white scrollbar in the navy sidebar (Windows) is gone.
- For the capstone: compare ways to cut and search documents, find out if the search or the writing lost an answer, compare models, a model as judge (`evals/rag_quality.py`); a load test (`perf/ask_load.py`); where the time of a request went; MCP resources and prompts. All topics: `docs/NEXT-PHASE.md`.

## v0.14.2 (2026-12-31)

- A test report against the 25 rows of the training sheet, with what is missing: `docs/evidence/SHEET-REPORT-2026-12-31.md`.

## v0.14.1 (2026-12-31)

- The server allows 50 AI answers per person and day, not 3. After the third, every answer was only quoted from the documents, with no reason shown.
- An answer written without AI now says why.

## v0.14.0 (2026-12-31)

- The assistant has one name everywhere: Atlas. Your saved voice setting stays. A downloaded Atlas voice is moved to its new place when it is next loaded, with no new download.

## v0.13.2 (2026-12-31)

- An app is now written by the model you chose. Before, choosing the model on your computer did not apply to builds, so the words and a document still went to Claude. A code task you speak follows the choice too. For orders from the phone, update Atlas Fixer.
- "Do anything" in the sidebar is now "Quick actions".

## v0.13.1 (2026-12-31)

- A request that names a document ("work on a leave dashboard, the document I attached") is no longer just searched in the documents when the server's AI cannot answer: Atlas Fixer's AI decides what you meant.

## v0.13.0 (2026-12-31)

- Atlas no longer stays silent: a quick answer to a new chat is read aloud, an answer that came back empty or cannot be read is said as such, and a server that does not answer does not leave it waiting. It also no longer says that something was done when it got no confirmation: a stopped build is "stopped" only when the job says so.

## v0.12.0 (2026-12-30)

- Ask page: the question is one small line in place of the wide blue bar, and the answer is wider. While you talk with Atlas, the voice panel no longer covers the answer: it has its own column and the sources move under the answer. On small screens it is a low strip at the top.
- **Ask is an assistant, not only a document search**: Atlas looks in your documents first. When they hold no answer and no single document is chosen, the AI may answer from general knowledge ("explain Docker", "write a mail"). Such an answer has no sources and says "General answer, not from your documents". The AI itself decides, by meaning, whether a question is about the company; such a question still needs a document. `evals/general_quality.py` checks that with a real model. A working AI key is needed. The laptop model, Slack, Teams, MCP and the extension stay "documents only".
- When the AI key is refused, the page and the voice say so together with "not in your documents", and an admin sees Google's own reason code in the status route and the log.
- **An AI decides what you want, not a list of words** (admins): every sentence that is no fixed command goes to the AI of the Atlas server, which decides: a question, a command, a new app, a change, code work, or one question back. Any wording, spelling or language. It starts nothing: you still see the plan and say yes. Your sentence goes to the AI provider set on the server, not when you chose the model on your computer. Sentences that look like a password are not passed on. When the server's AI cannot answer, Atlas Fixer's AI is asked, and then the old word rules. New route `POST /v1/assistant/understand`; `evals/intent_quality.py` checks a real model with 60 sentences. Needs a working AI key on the server.
- Fix (word rules, the reserve): an order beside another sentence is an order again. "Attach the casual leave document. Can you prepare the leave dashboard for this in Angular?" was searched in the documents; now Atlas takes the document from the first sentence and asks "Do you want me to build ...?". With a question beside it, it stays a question. "Angler" is heard as Angular.
- "can u", "could u", "is it possible for you to build ..." and "I was wondering if you could make ..." are understood like "can you". "Can u tell me the leave policy" stays a question.
- When an order asks for .NET, the plan says that Atlas cannot build that part: the apps run in the browser only, without a server.

## v0.11.0 (2026-12-30)

- **Real Angular and React apps** (admins, at the computer): "build me a leave dashboard in Angular" now makes a real Angular app. The AI writes it on your computer; GitHub's machine installs, tests and builds it in one private repository, and the finished app comes back with its source. Nothing is installed on your computer, and it costs nothing extra in GitHub's free allowance. The plan names the repository before you say yes, and "a simple page" keeps everything on the computer. A red build is repaired at most three times. For Vue and others the plan says that you get a simple page. New: `GET /v1/builds/place`, `FIXER_APPS_REPO`. See `docs/BUILD-SOFTWARE.md` for company software.
- **Any coding task in your own words** (admins, at the computer): "the cart in the shop adds up wrong, sort that out" no longer needs a fixed sentence. The AI behind Atlas Fixer decides whether it is a question, a new app, a change to an app or a coding task in one of your projects, and asks one short question when a fact is missing. Atlas says the plan and starts after one Yes. For a coding task the change is shown in the chat and nothing is pushed before you approve it. Only projects you named are possible. Such a sentence goes to Claude over the internet, or stays on the computer when you chose the laptop model; the page says so. Questions with a question word, notes and computer orders do not go there. New route: `POST /v1/understand`.
- Security: the text for Claude no longer stands on a command line, where other programs can read and record it. A code job by voice needs a clear yes ("right" is not enough) within 5 minutes, and Atlas names the owner of the repository.
- **An order is an order** (admins): "create a dashboard in React which shows my leaves based on my document" now starts a build, typed, spoken or from Ctrl+K, and is no longer searched in the documents. Atlas finds the document (or asks which one), shows the plan and starts after one Yes. The first part of the document, at most 6000 characters, goes to the AI that Atlas Fixer uses; the plan says so. A sentence that was misheard or cut off gets a short question first. Needs the new Atlas Fixer: with an older one Atlas stops the build and says why.
- When Atlas Fixer does not run, an order says exactly that and how to start it. The order is kept in this browser tab: say "go on".
- Fix: the Ask page no longer crashes ("Something went wrong") when Atlas cannot answer from the documents. For such a refusal the AI service sends `"answer": null`; the page read it as text and failed on `.replace`. The API layer now turns it into an empty text and the page guards it too. The old test sent an empty string, so it never caught this.
- Fix (diagnosis): the "Something went wrong" screen now shows the technical error (name, message, top of the stack) as copyable plain text under "Technical details", and writes it to the browser console, so a crash on a page can be reported exactly instead of guessed.
- Fix: the first sign-in after Atlas Core wakes from sleep no longer fails. Before, a slow wake-up made the download of Supabase's signing keys time out after 5 seconds and `/api/v1/me` returned an error, so the app showed nothing. Now the first download is one shared load with its own 50 second limit and up to three tries (only for errors that can recover; a 401, 403 or 404 is not repeated), requests that arrive together share it, and after a failure the next try waits 5 seconds. A refresh with keys already cached makes one try of at most 5 seconds and keeps the old keys if it fails.
- **The ten points, second part**: Atlas looks things up and reads current docs while it works; code works out the numbers in an answer and shows the calculation; a second model checks answers when two are set; the cost of a job is shown before it starts, and the same question is not paid twice; tests run in a sandbox when Docker runs, and a project's packages are installed first; agents can change the same file and their work is merged; one step back, "Take it back" for a pull request, a log of every action, and `python -m atlas_fixer watch` in the terminal.
- **Your accounts, read only**: Gmail, Jira, Figma, a database, Render and Vercel, with a daily database copy that is checked (`docs/LOCAL-AGENT.md`).
- **Self-repair**: Atlas repairs red checks, does issues with the label `atlas`, looks into server errors, and answers failed checks and review comments on its own pull requests. It never merges. Off until you switch it on (`docs/LOCAL-AGENT.md`).
- **Memory** over all sessions that you can see, change and delete; a **project map** for large projects; **cost** per job with a limit for a day and the small model for small tasks; a **second opinion** by another model before a pull request that nobody has read.
- **Everything Atlas can do**: one window with every feature, a button for each, and what it still needs. Also in Ctrl+K and by voice.
- **No command line**: keys, calendar, computer control, Teams and phone are set on a page that only your own computer can open.
- **Atlas Fixer heals itself** after a crash, a broken settings file or a part that stopped. "Watch in VS Code" shows a running job live.
- A new tab connects to Atlas Fixer by itself after the first time. The installer stops an older Atlas Fixer first.
- Admin actions and "helpful" votes are kept over a restart (after `sql/007_audit.sql`). The Security tab shows who changed what, AI quality shows the votes.
- "Fix issue 42" reads the GitHub issue by itself (only from people who work in the repository). "Put a meeting with Raj tomorrow at 4 in my calendar" makes a meeting file for your calendar program.
- Real voice: Atlas can speak with a ready-made ElevenLabs voice (own key, kept in Atlas Fixer), with its other voices as reserve. The computer sound is off by default. Atlas works with Wispr Flow: dictated words are sent by themselves and answered aloud.
- New design: navy and blue, with no green and no yellow anywhere (statuses, code changes, online dot). New logo, new typeface (Atkinson Hyperlegible Next, bundled, made for easy reading), light and dark. `web/DESIGN.md` is rewritten.
- Answers: the sources sit beside the answer on wide screens, and the sentences that match the answer are highlighted.
- Home: the documents you can ask about are listed with "Summarise" and "Ask in it".
- Documents: the library comes first; the upload form is beside it (below it on phones, with an "Add a document" button).
- Security watch (admins only): refused and changed things on the AI service are counted, fixed rules raise alerts, a Security page shows them, and an admin can block an address for a time (off on Render until `ATLAS_PROXY_HOPS` is set). Admin actions on documents and apps are now kept after a restart. Needs `sql/006_security.sql`, NOT run on the live database yet; without it the events are kept in memory only. See `docs/SECURITY-WATCH.md`.
- Atlas voice (admins, optional 92 MB download): a calm British voice that runs in the browser (Kokoro, Apache-2.0), with a light computer sound. Polite wording with "sir", "ma'am" or the name; a start sound and a short status; talk over it to stop it, "go on" to continue; rings that follow the voice; a full screen with live numbers. New packages `onnxruntime-web` and `misaki-js`; the site now sends `Cross-Origin-Opener-Policy` and `Cross-Origin-Embedder-Policy`.
- The home screen of an admin is one place now: what needs you, your day, and what you run, with one box for questions and orders, typed or spoken. The pages "Software" and "Assistant" are gone, and all admin pages are tabs of "Manage", so the menu has three entries. The talk button is a set of turning rings with a light that beats and shows the voice.
- New for admins: several orders in one sentence, routines, watched web sites, preferences, your calendar for today and tomorrow with a word before a meeting, mail drafts, "what is this error on my screen", typing into an open program, apps that fit your own Excel or CSV file, and your computer from your phone. See `docs/ASSISTANT.md`.
- A team of agents, with Claude, for new apps, changes and code jobs. The task manager looks at the work first and decides: alone, or as many agents as there are parts that can be written at the same time. 17 agents are always there (architect, backend, .NET, frontend, database, matching engine, UI/UX, QA, reviewers, DevOps, docs and more); he can add others and use the ones in `.claude/agents` of the repository. There is no fixed limit on the number. See `docs/AGENTS-TEAM.md`.
- Control the computer by voice: open programs, websites and files, sound, screenshot, lock, close, shut down. Off until it is switched on at the computer; serious things need a "yes". See `docs/COMPUTER-VOICE.md`.
- "Build me a sales dashboard": Atlas asks three questions, waits for Yes, builds a small app on the owner's computer, tests it in a browser and opens it. See `docs/BUILD-SOFTWARE.md`.
- "@Atlas fix talentpool: <the error>" in Teams or Slack: Atlas Fixer on the owner's computer makes the fix, runs the tests and opens a pull request. Only named people can start it; nothing is merged. Off until `ATLAS_FIXER_KEY` and `chat.json` exist. See `docs/CHAT-FIX.md`.
- Atlas speaks first: new alerts and due reminders show on every page and are said aloud when talk is open.
- Talk: free words for commands (needs an AI key), reminders and notes in the browser, and opening programs from your own list through Atlas Fixer. Blocking and "forget everything" need a press of Yes.
- Talk with Atlas (admins only): hands-free voice on every page. Ask and listen, interrupt, choose the voice and speed, "Hey Atlas", and spoken commands (briefing, status report, open a page, new chat, search in one document, sources, dark mode). No command deletes, sends or approves anything. The browser does the speech; Atlas gets only text. See `docs/TALK.md`.
- Follow-up questions (everyone): "and in London?" is read together with the question before it, and also searched on its own. The page says so and can ask it as a new question. 21 of 24 such questions reach the right passage (6 before), `evals/followup_quality.py`.
- Briefing on the home page (admins only): `GET /v1/briefing`.
- Multi-step search: "Compare the travel and expenses policies", "A vs B" and two questions in one are searched part by part (at most 3), each with the same access rule. A part with no evidence, or over the limit, is named and never guessed. The laptop model still searches once. Works without an AI model. `/v1/ask` can return `searches`.
- Search is measured now: 94 natural questions over 18 synthetic documents, with the real search model and Postgres (`evals/search_quality.py`, results in `docs/evidence/search-quality.md`). Two rules changed because of it: a word match counts half as much as a meaning match, and the evidence gate looks at the best passage, not the first one. The right passage reaches the answer in 46 of 70 questions (40 before), with no more wrong passes.
- Second search: when too little is found and an AI model is set, the model words the question again (it sees only the question, which means a question that would be refused now goes to the AI provider; `ATLAS_DEEPER_SEARCH=0` turns this off), Atlas searches with the same access rule, and only a checked model answer is shown. The page says "Searched again in other words".
- Optional reranker (`ATLAS_RERANK=1`): 52 of 70. Off by default because it does not fit in Render's free memory.
- Checked documents: an admin sets an owner and a review day and confirms the content. Lists and sources show it, and an answer warns when a document is past its review day.
- AI quality now counts questions from the web page (`/v1/ask/stream` was missing), Slack, Teams and MCP.
- Missing topics: a refused question has the button "Ask for this to be added". Only then is the question kept (without a name, 180 days), and admins see the list, most asked first.
- Scanned PDFs (`ATLAS_OCR=1`): pages that are pictures are read with tesseract, up to 10 per file; the upload says how many pages could not be read. Off by default.
- Online MCP server (`ATLAS_MCP=1`): `POST /mcp`, protocol 2026-07-28 and the older handshake, two read-only tools, same sign-in and documents as the web app. Off by default.
- Slack command and Teams webhook (`docs/CHAT-APPS.md`), each off until its secret is set. They answer only from documents shared with the whole company.
- llama.cpp as a local model provider (`LLAMACPP_MODEL`), for strongly compressed models that Ollama cannot run yet.
- Database: new `ai/atlas_ai/service/sql/005_knowledge.sql`. NOT run on the live database yet; without it only reviews and missing topics are unavailable (503).
- Safety scan: ordinary rules about people ("Managers approve leave requests", "Do not bypass the security policy") no longer hide a document. Orders to the assistant are still flagged.
- Apps: a per-app "AI-written answers" switch, off by default. While it is off, the app's text never goes to a model provider. Needs `sql/004_tenant_ai_model.sql` before it can be turned on; without it every app counts as off and keeps working.
- Fix: Gemini was asked for JSON on `/v1/ask` and `/v1/assist/ask`, so a refusal could come back quoted and be missed. Answers are now plain text.
- Fix: bullets after a new heading were added to the list above it. `styles.css` contained itself twice.
- Default Gemini model is `gemini-3.5-flash-lite` (Google already sends `gemini-2.5-flash` calls there).

## v0.10.1 (2026-12-23)
- Fix: the `<atlas-assist>` widget now supports light and dark mode properly. It follows the host page's theme (not only the operating system), accepts `theme="light|dark"`, and has a sun/moon button whose choice is remembered.
- Docs: CLAUDE.md rules 12 to 16 (use your tools, analyse first, test with real inputs, durable integrations, watch long-running work) and the branch flow (feature, develop01, main).

## v0.10.0 (2026-12-18)
- New: Atlas serves many apps. An admin registers an app (name, web origins, quotas) and gets a one-time private key and a ready snippet; the app signs short RS256 tokens with the user's labels; Atlas filters documents by those labels inside the database query and keeps each app's documents apart (`docs/ASSIST-PLATFORM.md`). New routes `/v1/admin/apps*`, `/v1/assist/ask`, `PUT` and `DELETE /v1/assist/documents/{external_id}`, `/v1/assist/health`; CORS per app origin; per-app quotas (questions per day, documents, bytes). The service's own admin routes no longer list or change an app's documents.
- New: the `<atlas-assist>` widget (`widget/`, no build), served at `GET /widget/atlas-assist.js`.
- Database: new `ai/atlas_ai/service/sql/003_assist_tenants.sql` (`ai.tenants`, `ai.documents.external_id`). NOT run on the live database yet; uploads keep working without it and the app routes answer 503 until it is run. New env `ATLAS_PUBLIC_URL`.
- Removed: leave requests, approvals and team calendar (Atlas is a document assistant; leave was only an example). Core: the leave, holiday, team calendar and setup allowance routes, entities, rules and tests are gone, and so are the `idempotency` and `outbox` tables' code. AI service: the leave draft route, the leave package, the Core client for leave, and the MCP tools `check_leave_balance` and `list_team_calendar` (only `search_documents` stays). Evals: the 3 leave cases and the balance tool case are removed (40 cases became 36; `expected_case_count` is now 36 in `evals/thresholds.json`). New Core migration `RemoveLeave` drops the old leave tables; it is NOT applied to any database, including the live one (owner decision). The roles employee, manager and admin and `users.manager_id` stay; a manager has no special feature now.
- AI answers: when Google refuses the Gemini key (HTTP 401 or 403) Atlas now says so (the Ask page's model list and the answer caption) instead of quietly quoting the document.
- Atlas Code: when it cannot start a run (no key, missing Ollama model, refused key) it prints the reason and what to do; before, it printed only a token count.
- Core: the two start-up Data Protection warnings are no longer logged.

## v0.9.0 - 2026-12-17 (background uploads, Atlas Code audit log and safety, Fixer honesty)
- Atlas Code on Windows: the shell's working folder is tracked correctly (`pwd -W`), so a command no longer looks like it left the workspace.
- Uploads: a document is indexed in the background. The web page gets an answer at once and checks the job every 1.5 s, so a big file no longer ends in a timeout (an older client still gets the one-step answer). Jobs are in memory: a restart loses a running one and the page says so.
- Ctrl+K: type a leave sentence ("vacation next week") and choose "Draft a leave request": Atlas fills the draft box on My requests. You press Send; a manager decides.
- Quality: `scripts/mutation_check.py` breaks one operator at a time and counts what the tests catch; `limits.py` went from 26 of 34 to 33 of 33.
- Atlas Code: tests that a file telling the agent to run a command, edit `.git` or read `.env` is denied.
- Atlas Code: an audit log of every tool call (`$ATLAS_HOME/audit/<date>.jsonl`: time, session, tool, outcome, permission key, argument hash). No file contents, command output or secrets are stored; a fault in the log never stops a run.
- Atlas Fixer: the Claude guard is self-tested before every Claude job and the job stops if it cannot start; Bash rules also catch `bash -c`, chains, `$HOME` and `curl | sh`.
- Atlas Fixer: a pull request with no test run says NOT RUN, and TASKS.md is never ticked without a passing run.

## v0.8.0 - 2026-12-17 (Atlas Code, Claude as the Fixer harness, the goes-down fixes)
- Atlas Fixer, Claude as the harness: every Claude tool call now goes through `fixer/atlas_fixer/claude_guard.py` (a PreToolUse hook): never write `.git`, `.github`, `.githooks`, `.claude`, `.env`, settings or the eval baseline; never read `.env`, `*.pem`, `*.key`; stay inside the project folder. It blocks on any fault. The Atlas Code harness itself is unchanged.
- Atlas Fixer: choose the Claude model (account default, Sonnet, Opus, Haiku) on the Code page. Fixed: on Windows the `claude.cmd` shim dropped every argument after `--append-system-prompt`, so `--model` was silently ignored; that argument is now last.
- Atlas Fixer: a pull request and its starting branch now use `develop01` when the repository has one (feature to develop01 to main).
- Atlas Fixer page: "Files touched" no longer counts search patterns as files and shows the real changed files; the Changes line counts files from the diff.
- Answers: text that a PDF flattened into one line with inline bullets ("Lost or Stolen Asset • If an asset ... • After ...") is now shown as a heading and a bullet list.
- New workflow `.github/workflows/live-check.yml`: after each merge to `main`, and on weekdays at working hours, it checks the live web page, Core and AI health (`scripts/live_check.py`). A failure turns the run red and GitHub e-mails the owner. Weekday runs also wake the free servers.
- Core: Npgsql GSS encryption is off and Data Protection is in-memory on purpose, to stop the two start-up log errors (bearer-token sign-in needs no keys).
- Atlas Fixer: ticking a task no longer creates a `TASKS.md` in a repo that has none.
- Atlas Fixer: opening a pull request from a fork no longer uses `gh repo fork` (it kept failing and showed only gh's help text). The fork is now made through the GitHub API, the Fixer waits until the fork can be pushed to, and any other gh failure shows its real reason.
- Atlas Code: a coding agent that works like Claude Code, on your own computer. It plans with a task list, reads, searches, edits files, runs commands and tests, fixes what fails and checks its work. It asks before it changes anything (modes: Ask first, Accept edits, Plan only, Auto). Terminal: `python -m atlas_ai.harness`. Web: the new **Code** page (`python -m atlas_ai.harness serve`). Guide: `docs/ATLAS-CODE.md`.
- **Do anything (Ctrl+K)**: one box, anywhere in Atlas. Type a question and it is answered from your documents; type a change and Atlas Code picks it up; type a page name and you go there. The sidebar has a "Do anything" button for it, and it works with the keyboard alone.
- The home screen now shows what Atlas can do (documents, code, leave, team calendar), so a new person does not have to guess what to type. Only the pages your role allows are shown.
- Atlas Code's welcome is now four plain cards (fix, build, understand, review) with an example in each, and the heading no longer scrolls out of sight when the page opens.
- Atlas Code can read the repository with a new `Git` tool: status, diff, staged, log, show, branch, blame. It never commits, pushes or changes anything; a commit still goes through a command that asks you first.
- Atlas Code safety fixes found in review: with ripgrep installed, a search in some folder names could show a line from a secret file; undo could put a file back in the wrong folder after the agent changed folder, and could undo your later work after a restart; searches now find files that `.gitignore` hides; `ATLAS_CODE_ROOTS` now limits reading a project as well as adding one; Stop also stops background commands.
- Atlas Code, faster and organised by project: many projects under one home folder (`~/.atlas`, each with its own sessions and undo points), a project switcher in the Code page, live streaming of answers, read-only tools run in parallel, ripgrep search, prompt caching, a fast model for sub-agents, `/rewind` undo, and background commands (`/shells`). Guide: `docs/ATLAS-CODE.md`.
- Voice: Read aloud and the new voice assistant pick the most natural voice the browser has (no more robotic default voice). Long answers are read in full. The Code page adds hands-free talk and an optional server neural voice.
- Hygiene: two unused imports removed (`check_python.py` passes again); `check-context.py` no longer treats `NAME=1 python ...` commands as file paths.
- Ask about any document, not only leave. "What is this document about?" and "Summarise ..." now give a short summary with sources instead of "Not in your documents".
- After you upload a document in a chat, the next questions in that chat use that document. A new "Search in" box under the question picks all documents or one.
- Documents page: "Ask about this" on every ready document.
- Suggested questions come from your own documents (no more fixed leave questions). Wording no longer says Atlas is about leave.
- A summary with no document named now asks "Which document do you mean?". Refusals say what to try next.
- Local demo mode (`VITE_MOCK=1`) answers from document text on any topic; before, it only answered questions with the word "leave", "holiday" or "days".
- API: `POST /v1/ask` takes an optional `document_id` (404 if you cannot read it) and can return reason `pick_document`.

## v0.7.0 (15 Dec 2026, `8a62416`)
- Long documents: PDFs are read page by page; each source can show "page N"; chunks overlap by about 60 characters; PDF limit 10 MB; a document may have up to 600 passages (about 80 pages) and larger ones get a clear message. At most 2 documents are indexed at once.
- Admin: new "AI quality" page (answers, refusals by reason, answer speed, model use, flagged documents) from `GET /v1/admin/stats`. The new table `ai.request_log` holds no question, answer, file name or user id.
- Admin: "Export CSV" on the Audit log (`GET /api/v1/audit/export`); formula-looking cells are neutralised; the export is itself audited.
- Sign-in: a magic link no longer creates an account for an address that was not invited; real mail faults are shown.
- Docs: capstone brief, handover guide, third-party notices, Week 5 hardening evidence.
- Showcase folder `docs/showcase/`: a 17-slide deck, a Gamma outline, 5 architecture and flow diagrams, 25 live screenshots, a plan-vs-done count (about 78% of the planned scope) and a project summary. The narrated demo video and the Figma design are linked from its README.
- **Deploy order:** run `001_ai_schema.sql` then `002_ai_service_role.sql` on Supabase first. The AI service now refuses to start without the new column and table.
- Error tracking with Sentry in the web app, the AI service and the Core API. Off until a DSN is set (`VITE_SENTRY_DSN`, `SENTRY_DSN`). Errors only: no tracing, no session replay, no breadcrumbs. Headers, cookies, bodies, query strings, URL fragments, the user and exception message text are removed before anything is sent. The web app shows a plain "Something went wrong" message instead of a blank page if a screen crashes.
- Chat looks more like ChatGPT (per `web/DESIGN.md`): the sidebar's middle scrolls on its own so Recent chats are never cut off; one account row with Theme and Sign out icons; "Search in" is a small pill inside the question box; under each answer, Copy, thumbs up and thumbs down icons; the "quoted word for word" note is one quiet line under the answer.
- "Atlas is waking up": when the free server is asleep (502, 503, 504 or no answer), pages that can retry say so and try again by themselves after 10 seconds (at most 6 times in 5 minutes).
- Attach in one step: the paperclip opens the file picker (or drop a file on the question box) and the file uploads at once to your department. The old attach form is gone.
- Sidebar like ChatGPT: no duplicate "Ask" link (New chat does that), Search chats, and Rename and Delete on every chat.
- Answers are formatted (paragraphs, lists, bold, code) and appear word by word; no "Atlas" name above each answer.
- Answers without the AI model are now structured: the sentence that best answers the question first, then up to 3 key points as cited bullets (all quoted word for word). Summaries are a bullet list.
- Regenerate the latest answer; Copy and Edit your own question; Read aloud on answers; speak a question with the microphone (where the browser supports it).
- API: chat history saved per person, so chats follow you across devices: `GET /api/v1/chats`, `GET`, `PUT` and `DELETE /api/v1/chats/{id}`, `DELETE /api/v1/chats`. Only the owner can see a chat (admins too get 404). At most 100 chats per person (the oldest goes); a chat holds at most 400 items and 200 KB. New migration `Chats` (table `core.chats`).
- Settings (click your name): theme, word-by-word answers, "answer ready" notifications, delete all chats, your account, usage and limits. The theme icon moved into Settings.
- Real streaming: the answer appears while it is written (`POST /v1/ask/stream`, server-sent events). Until the citation and number checks pass, the text is grey under "Checking the sources…" with no citations; text that fails the check is replaced (ADR-0076, supersedes ADR-0039). An older server falls back to `/v1/ask`.
- AI service: `POST /v1/ask/stream` sends the answer as server-sent events (`status`, `delta`, `reset`, `done`, `error`; `done` is the same body as `/v1/ask`). Same sign-in, limits, daily model share, access checks and logging as `/v1/ask`, on one shared code path. Model text streams live; text that fails the citation or number check is reset and the quoted (extractive) answer follows. Claude is now an optional answer model (`ANTHROPIC_API_KEY`, default `claude-haiku-5-5`, official `anthropic` SDK); `ATLAS_LLM=claude|gemini|none` chooses. Gemini answers can stream too. Tested with fakes and a mock HTTP transport only; no live model call yet.
- Chat history follows you: chats are saved to your account (Settings > Data and privacy > "Save chats to your account", on by default) and appear in Recent on any device; delete one or all (ADR-0077).
- Settings > Account: set a password, so you can sign in without waiting for an email link.
- Security: the web CSP allows only the Sentry ingest host (no longer every `sentry.io` host); the microphone is allowed for this site only, so voice questions work.
- Laptop model (Ollama) as an answer engine, next to Gemini, Claude and "no AI" (quoted answers). Pick it per question in the new Model menu; `GET /v1/llm/status` shows which engines are available. Live tokens per second while an answer is written, and a caption on the finished answer (engine, model, speed, seconds).
- Code mode in the chat box ("Documents | Code", or start a message with `@atlas `): give a public GitHub repo and a task; the local agent "Atlas Fixer" (`fixer/`, runs only on your laptop) clones it, edits with Ollama or your own `claude` seat, runs the tests, shows the diff and, after you approve, opens a pull request and updates your task list. Settings > Local agent holds its address and token. Online/Offline badge in the app. See `docs/LOCAL-AGENT.md`.
- Laptop model in Documents mode: the Model menu now shows "Laptop model (Ollama)" from your local agent, not the hosted server (which can never see your laptop). The hosted service finds the passages (`POST /v1/ask/context`), your laptop writes the answer (local agent `POST /v1/generate`), and the browser checks the citations and numbers before showing it; a failed check falls back to the quoted answer. "Start Ollama" starts it from the app (`POST /v1/ollama/start`, fixed command).
- Forms: fields no longer touch (a spacing rule was being overridden); Users puts Email with Role and Manager with Expiry.
- Content pages are a narrower 960 px column with more room between form fields; on Documents, Title and Department sit side by side.

- **Not done yet:** a real Gemini run (no key set), a Render speed and memory test, the rollback and restore drills, background indexing for very long documents, and the magic link against real Supabase. The mentor review of the capstone brief is the owner's step.

## v0.6.0 (10 Dec 2026, `6921de9`)
- Ask about any document, not only leave. "What is this document about?" and "Summarise ..." now give a short summary with sources instead of "Not in your documents".
- After you upload a document in a chat, the next questions in that chat use that document. A new "Search in" box under the question picks all documents or one.
- Documents page: "Ask about this" on every ready document.
- Suggested questions come from your own documents (no more fixed leave questions). Wording no longer says Atlas is about leave.
- A summary with no document named now asks "Which document do you mean?". Refusals say what to try next.
- Local demo mode (`VITE_MOCK=1`) answers from document text on any topic; before, it only answered questions with the word "leave", "holiday" or "days".
- API: `POST /v1/ask` takes an optional `document_id` (404 if you cannot read it) and can return reason `pick_document`.

## v0.5.1 (10 Dec 2026, `d0d6398`)
- Security: `Microsoft.Bcl.Cryptography` raised from 10.0.2 to 10.0.16 in the Core API (high severity, GHSA-jhxf-6qff-p2jg). `dotnet list package --vulnerable` now reports none.

## v0.5.0 (10 Dec 2026, `f2bcd66`)
- New look: one chat page like ChatGPT. A sidebar with New chat and Recent chats; attach a document and ask in the same box. Light and dark.
- Anyone signed in can add a document to their own department and ask about it at once. Limits: 5 uploads a minute, 20 documents each. Flagged files stay hidden until an admin looks.
- Documents page open to everyone; you can remove your own uploads.
- Admin Setup page: company name, departments, leave types, yearly allowance, holidays, with a checklist.
- Approvals shows Approve and Reject only to the person who can decide.
- Clearer message when a file has no readable text (scanned pages, slides saved as PDF).
- Review fixes: recent chats can no longer carry over to another account in the same tab; the duplicate check no longer reveals files in other departments.

## v0.4.1 (10 Dec 2026, `326310c`)
- A duplicate upload now shows the heading "Already uploaded" instead of "Something went wrong".
- Added this changelog.

## v0.4.0 (10 Dec 2026, `ceaa304`)
- Ask: chat-style page with sources, example questions and recent questions.
- Documents: drag-and-drop upload, search, status chips, "Ask a question now" after an upload.
- Leave: balance cards, request timeline, working-days preview, manager and admin inbox, month calendar.
- Menu: changes with the person's role; admin screens sit under an "Admin" label.
- Browser extension for Chrome and Edge in `extension/`.
- Admins can open Approvals.

## v0.3.0 (9 Dec 2026, `86a450d`)
- Go-live: Render (API and AI service), Vercel (web) and Supabase connected; sign-in works.
- The web app ignores a trailing `/api/v1` in `VITE_CORE_URL` and `VITE_AI_URL`.

## v0.2.0 (8 Dec 2026, `3e350e5`)
- Weeks 4 and 5: MCP calendar tool, QA and review fixes, local wiring check, deploy drafts.

## v0.1.0 (2 Dec 2026, `a35d579`)
- First merge to `main`: weeks 1 to 3 (AI service, Core API, web app with demo data).

## Not done yet (before `v1.0.0`)
- Admin Setup page and People page (today departments, leave types and balances need SQL).
- Written answers need `GEMINI_API_KEY` on the Atlas-Ai service; until then Ask quotes the matching passage.
