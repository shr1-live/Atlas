# Atlas Fixer (local agent)

Atlas Fixer runs on your own laptop, on `127.0.0.1` only. You give it a task ("fix this bug", "turn this table into a dashboard") and a
public GitHub repo (or a local folder you allowed). It clones the repo into a throwaway folder, changes it with a model, runs the repo's own
tests, shows you the diff, and only after you approve does it push (fixes from a chat: see below) a branch, open a pull request and update a task list. It never merges.

**Read this first: cloning a repo and running its tests executes that repo's code as you** (its test command, its test files, its plugins and hooks run
with your user rights). The Fixer limits what it can (a throwaway folder and home, a reduced environment, no hooks, no token variables) but it is **not a sandbox**.
Only run repositories you trust. The API makes you say so: `POST /v1/jobs` is refused (`400 repo_not_trusted`) unless `trust_repo` is `true` or the repo owner is in `FIXER_TRUSTED_OWNERS`.

Code: `fixer/` (Python 3.12 standard library only, no dependencies). Tests: `fixer/tests`.

## Run it

```
python -m atlas_fixer          # from the fixer/ folder
```

or `scripts/atlas-local.ps1` (Windows) / `scripts/atlas-local.sh` (macOS, Linux), which also start the AI service and serve `web/dist`.

On first start it creates a random token in `~/.atlas-fixer/token` (owner-only permissions where the OS supports it) and prints the **path**,
never the token. Every route except `GET /health` needs the header `X-Atlas-Local-Token: <contents of that file>`.

| Env var | Default | Meaning |
|---|---|---|
| `FIXER_PORT` | `8787` | Port on 127.0.0.1 (any other host is refused). |
| `FIXER_ALLOWED_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173,https://atlas-wheat-eta.vercel.app` | Browser origins allowed by CORS (comma list). **To use the hosted web app it must include the deployed web origin** (for example `https://your-app.example`). Any script that runs on an allowed origin (an XSS bug there) could drive the Fixer with a token the page holds: list only origins you control. |
| `FIXER_TRUSTED_OWNERS` | none | GitHub owners (comma list) whose repos may run without `trust_repo:true`. Local folders always need `trust_repo:true`. |
| `FIXER_NUM_CTX` | `8192` | Context window asked of Ollama (`options.num_ctx`, 1024-131072). A `step` note appears when a prompt fills more than 90% of it. |
| `FIXER_PROJECTS` | `Atlas Projects` in your user folder | Where new apps are saved ("build me a sales dashboard"). |
| `FIXER_APPS_REPO` | `atlas-apps` in the signed-in GitHub account | The private repository where Angular and React apps are built, for example `company/atlas-apps`. |
| `FIXER_LOCAL_ROOTS` | none | Folders (`;` or `:` list) in which a local `repo` path is accepted. Empty means local folders are refused. |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | Must be loopback. |
| `OLLAMA_MODEL` | first installed model | Model for the ollama engine. |
| `FIXER_HOME` / `FIXER_WORKDIR` | `~/.atlas-fixer` / temp dir | Token folder / throwaway clones. On start only old job folders (12 hex characters with a marker file) are deleted; a non-empty `FIXER_WORKDIR` that the Fixer did not create is refused. |
| `FIXER_TEST_TIMEOUT` | `300` | Seconds for the repo's test command. |

Requirements: `git`; `gh` logged in (`gh auth login`) for approve; `ollama` for the local engine; `claude` for the Claude engine.

## API

`GET /health` -> `{"ok":true,"version":"0.1.0","offline":bool,"engines":[{"id":"ollama","available":bool,"installed":bool,"models":[...],"model":str|null},{"id":"claude","available":bool}]}`.
`offline` is true when a 1.5 s connection to github.com:443 fails. With a valid `X-Atlas-Local-Token` header the answer also has `"token_ok":true` (without it, or with a wrong one, the key is absent).

`POST /v1/jobs` `{"task":str(<=4000),"repo":str,"engine":"ollama"|"claude"|"auto","base_branch":str|null,"task_ref":{"kind":"tasks_md"|"github_issue"|"none","ref":str}|null,"trust_repo":bool}` -> `202 {"id"}`.
`trust_repo` (default false) says you trust the repository to run its own code; without it (and without the owner in `FIXER_TRUSTED_OWNERS`) the answer is `400 repo_not_trusted`.
A local folder job clones the **last commit only** (uncommitted changes in the folder are not seen).
`repo` is `https://github.com/<owner>/<name>(.git)` or a folder inside `FIXER_LOCAL_ROOTS`. Everything else (ssh, other hosts, `file://`, `..`) is a 400.
Two jobs run at once; up to 20 wait (then 429).

`GET /v1/jobs/{id}` -> `{id,status,engine,branch,files,tests_passed,result}`; status is `queued|running|awaiting_approval|approving|done|error|cancelled`.

`GET /v1/jobs/{id}/events` (SSE, replayable: a late client first gets all past events). Browsers cannot set headers on `EventSource`,
so read it with `fetch` and a stream reader. Events:
`step {name: clone|plan|edit|test|review, status: running|done|failed}`, `token {text}`, `stats {tokens,tokens_per_s,engine,model}`,
`file {path,action: read|write}`, `test {command,passed,output_tail}`, `diff {patch}`,
`awaiting_approval {branch,files,tests_passed,engine,risky_files:[str],diff_truncated:bool}`, `approve_failed {message}`, `done {branch,pr_url|null,task_updated,summary}`, `error {code,message}`.
`step` may carry a `note` (for example when the model context is nearly full). The diff is capped at 400000 characters and the changed files at 200.

`POST /v1/jobs/{id}/approve` `{"open_pr":bool,"update_task":bool,"confirm_risky":bool}` -> 202 (watch the events for `done`). Refusals:
`409 risky_files` (changed files that choose what tests or builds run, such as `package.json`, `conftest.py`, `Makefile`, `.github/**`, `*.sh`; resend with `confirm_risky:true` after reading them),
`409 diff_too_large` (diff cut at the cap: review in GitHub, you can only discard), `409 no_remote` (a local folder with no GitHub origin), `409 bad_state`.
If a push or PR step fails (network, permissions) the job keeps its workspace and branch, emits `approve_failed {message}` and goes back to `awaiting_approval`, so approve can be retried.
`POST /v1/jobs/{id}/cancel`.

`GET /v1/github/prs` -> `{"open":int or null,"items":[{repo,number,title,url}]}`: open pull requests of the projects in `chat.json`, kept for a minute. `null`: no project listed, or GitHub could not be read.

## Programs and folders (Talk with Atlas)
`GET /v1/day`, `/v1/day/tomorrow` -> `{"on","events","missed"}` (`agenda.py`). `POST /v1/screen` `{"question","yes"}`, `POST /v1/type` `{"text","where","yes"}` -> `{"say"}`; `POST /v1/draft` `{"what"}` -> `{"subject","text"}` (`desk.py`). `POST /v1/files/columns` `{"file"}` -> `{"columns"}`.
`GET /v1/sites`, `POST /v1/sites` `{"name","url"}`, `POST /v1/sites/remove` `{"name"}`, `POST /v1/sites/check` `{"name"?}` -> `{"sites": [...]}`: the watched web sites (`sites.py`, `docs/ASSISTANT.md`).
`POST /v1/understand` `{"said", "repo"?}` (`said`: 2 to 2000 characters, `repo`: the project used last) -> 200 with `do`: `ask`; `command` + `command` (`new-chat` or `my-app`), `text` (the app's title or null); `question` + `question`; `build` + `title`, `what`, `from`; `change` + `project`, `what`; or `code` + `repo`, `name`, `branch`, `what` (`repo` null: no project is known). An AI chooses, and it starts nothing. Apps and projects can only come from the owner's lists. Errors: 400 `bad_words`, `secret`; 402 `budget`; 502 `unclear`; 503 `no_ai`; 504 `too_long`. The words are not written to the log.

`POST /v1/builds` `{"title","what","data","extra","engine"?,"file"?,"document"?,"document_title"?}` or `{"project","change","engine"?}` -> 202 `{"id","document"}` (`document` in: text of a document, at most 6000 characters; out: `true` when it is used): a new small app, or a change to one (`docs/BUILD-SOFTWARE.md`). With `"stack":"angular"` or `"react"` it is built on GitHub, and `"upload"` must name the repository the person said yes to (400 `say_where`); a change to such an app needs `"upload"` too. `GET /v1/builds/place` -> `{"ready","repo","why"}` tells where that is. 409 `build_running`: one at a time. Follow it with `GET /v1/jobs/{id}`, which then also has `kind`, `title`, `step`, `seconds`.
`GET /v1/voice` -> `{"on","voices":[{"id","name","about"}],"left"}`; `POST /v1/voice` `{"text","voice","speed"?}` -> `audio/mpeg`. ElevenLabs with the key from `python -m atlas_fixer voice add` (kept in `voice.json` in the Fixer folder, never returned). 409 `no_voice`/`bad_key`, 402 `used_up`, 429 `busy`.

`GET /v1/computer` -> `{"on","works","programs":[names]}`; `POST /v1/computer` `{"action","name","yes"?}` -> `{"say","files"?}`. Fixed actions only, 403 `computer_off` until switched on at the computer, 409 `needs_yes` for serious ones (`docs/COMPUTER-VOICE.md`). `POST /v1/projects/undo` `{"name"}` -> `{"title"}`.
`GET /v1/projects` -> `{"folder","running":id or null,"projects":[{name,title,at,checks,problems,summary}]}`; `POST /v1/projects/open` `{"name","folder"?}`; `GET /v1/projects/{name}/picture` -> `{"png":base64 or null}`. 404 `no_project`.

`GET /v1/apps` -> `{"apps":[names]}`; `POST /v1/apps/open` `{"name":str}` -> `{"opened":name}`. Only names from `~/.atlas-fixer/apps.json`, which you write yourself (`docs/TALK.md`).
No shell, exact arguments, no variables whose names contain KEY, TOKEN, SECRET or PASSWORD, one start per 2 seconds. No file means nothing can be opened.

## Laptop answers (the web app's "local model" menu)
The hosted AI service cannot reach Ollama (it runs on your laptop). So: the hosted service finds the passages with the usual
access checks (`POST /v1/ask/context`, no model, no daily unit), the browser sends the prompt to this agent, the agent writes
the answer with Ollama, and the browser checks the citations and numbers against the passages before showing it.
- `POST /v1/generate` body `{"system":str (max 8000),"prompt":str (max 60000),"max_tokens":int|null (1-4096)}` -> SSE:
  `token` `{text}`, `stats` `{tokens,tokens_per_s,model}`, `done` `{text,tokens_out,tokens_per_s,model,seconds}`,
  `error` `{code,message}` (`ollama_unavailable`, `ollama_error`, `timeout`). Errors before the stream: 400 `bad_request`, 413,
  429 `busy` (more than 2 generations at once). Closing the connection cancels the generation. No tools, no files, the prompt is
  never logged. Same token, Origin and Host rules as every route; the model and `FIXER_NUM_CTX` are the same as for jobs.
- `POST /v1/ollama/start` (no body needed) -> `{"available":bool,"models":[str],"started":bool,"hint":str|null}`.
  Already answering: `started:false`. Otherwise it finds `ollama` on PATH (on Windows also `%LOCALAPPDATA%\Programs\Ollama\ollama.exe`)
  and starts `ollama serve` detached, then waits up to 20 s for `/api/tags`. Hints: `Ollama is not installed`,
  `No models installed: run: ollama pull qwen2.5:7b-instruct`, or "did not answer in time". One start attempt per 20 s (429 `rate_limited`).
- Limits of autostart: the argument list is fixed (`serve`, nothing from the request), there is no shell, and the process gets a
  minimal environment (PATH, HOME, USERPROFILE, APPDATA, LOCALAPPDATA, SYSTEMROOT; `OLLAMA_HOST` only if `OLLAMA_URL` uses a
  port other than 11434). It never stops or restarts Ollama. It cannot install Ollama or download models, and it cannot start
  an Ollama that lives elsewhere (a container, another machine): `OLLAMA_URL` must stay loopback.

## Engines

- `ollama`: local model, free, works offline. The agent loop is ours: tools `list_tree`, `search`, `read_file`, `write_file`, `run_tests`, all sandboxed to the clone.
  Uses Ollama native tool calling; if the model has none, it falls back to a strict JSON action format. The model sees a file tree and reads files on demand, never the whole repo.
- `claude`: runs `claude -p ... --output-format stream-json --verbose --tools Read,Grep,Glob,Edit,Write --allowedTools Read,Grep,Glob,Edit,Write --disallowedTools Bash --permission-mode acceptEdits --permission-prompts none --setting-sources user --strict-mcp-config --no-session-persistence`
  with the clone as the working directory. It uses the seat you are logged in with. **No API key is used or asked for**: variables whose names contain KEY, TOKEN, SECRET or PASSWORD are removed from the child environment. No `--dangerously-skip-permissions`, no Bash tool.
- `auto`: ollama first (two tries, the second gets the failing test output); if ollama is unavailable or the tests fail twice, claude gets one try.
  A Claude error such as "not logged in" or a usage limit is reported in plain words (and makes `auto` fall back) instead of ending as "no changes".

Limits per job: 30 model steps per attempt and engine, 20 minutes in total (if the limit hits after files were changed, the changes still go to tests and review). If the tests still fail, you still get the diff (the `awaiting_approval` event carries `tests_passed:false` and the PR body says so).

## Offline mode

| Works with no internet | Needs internet |
|---|---|
| Fixer, ollama engine, local folder repos (`FIXER_LOCAL_ROOTS`), repo tests (if they need no network), the diff | `claude` engine, cloning a GitHub URL, push, PR, issue comment (`gh`) |

`/health` reports `offline:true` so a UI can grey out those parts. For an offline demo: a local folder + ollama, then stop at the diff (approve needs GitHub).

## What the launch scripts cannot do yet (nothing is faked)

- The web app in `web/dist` is a Vite build with its API and Supabase settings baked in at build time (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_CORE_URL`)
  and it needs Supabase sign-in and the Core (.NET) API. A purely local AI service with no Supabase and no Core cannot serve it. `VITE_MOCK` is the only offline path and it is a different build.
- The AI service verifies caller tokens against a JWKS (`SUPABASE_JWKS_URL`), so the script starts it only when you have set that variable.
- The AI service **has an ollama provider**: set `ATLAS_LLM=ollama` and `OLLAMA_MODEL` (and `ATLAS_MODEL_TIMEOUT_S=120`, a local model is slow). The scripts pass these through when you set `OLLAMA_MODEL`;
  otherwise they start it with `ATLAS_LLM=none` (extractive answers). `OLLAMA_NUM_CTX` (default 8192) sets its context window and `OLLAMA_DEADLINE_S` its whole-answer limit (default: at least 120 s).
- To use the **hosted** web app with your local Fixer, set `FIXER_ALLOWED_ORIGINS` to include the deployed web origin (see the table above and its XSS warning).

## Security notes

- Binds to 127.0.0.1 only and checks the `Host` header (DNS-rebinding). Token in a file, compared in constant time. CORS only for listed origins; Chrome's Private Network Access preflight is answered for them.
- **Repo tests run arbitrary repo code as you.** The test command is detected from files in the repo (`package.json`, `pytest` config, `*.csproj`, `go.mod`), so whoever controls the repo controls what runs, and a model could try to influence it.
  Mitigations (not a sandbox): `trust_repo` / `FIXER_TRUSTED_OWNERS`; the model's `write_file` refuses build and test configuration (`package.json`, `package-lock.json`, `.npmrc`, `conftest.py`, `pytest.ini`, `tox.ini`, `setup.cfg`, `setup.py`, `pyproject.toml`, `Makefile`, `*.csproj`, `*.sln`, `Directory.Build.*`, `global.json`, `go.mod`, `go.sum`, `.github/**`, `*.sh`, `*.bat`, `*.ps1`);
  changed files of that kind (for example edited by the Claude engine or by the tests) are listed as `risky_files` and need `confirm_risky` to approve; the test run gets a minimal environment (PATH and temp variables, a throwaway HOME), no tokens.
  Use a container or VM for anything you do not fully trust.
- **No dependency install.** The Fixer never runs `npm install` or `pip install`, because those run repo code too. Prepare the repo yourself (or accept that tests fail for missing packages); the failing output is shown in the diff view.
- Git in the working copy runs with hooks, fsmonitor and ssh command switched off, `ext::` transport refused; hooks are deleted and `.git/config` is restored from the post-clone copy after each engine run and test run.
- Tools are sandboxed: no `..`, no absolute paths, no symlink escapes, no `.git` (also not through Windows tricks: `name:stream`, trailing dot or space, `GIT~1`), no `.env`/`*.pem`/`*.key`/secret-named files, no binary, no file over 200 KB. The model cannot choose a command; the test command is detected from the repo (the npm placeholder `no test specified` is ignored).
- No `shell=True`; all subprocess arguments are lists. Tool results and file text are treated as data in the system prompt (a best-effort defence, not a guarantee).
- Push goes only through `gh` (used as git's credential helper for one push). That single command runs with your real profile (so `gh` finds its login) but without any variable whose name contains TOKEN, SECRET, PASSWORD, KEY or CREDENTIAL; the program never reads or stores a token. It refuses `main`, `master`, `develop`, `develop01`, `release/*` and any branch not named `atlas-fixer/...`. For a repo you cannot push to it forks first. It never merges.
- Event text is capped and passed through a redactor for GitHub tokens, `sk-` keys and bearer tokens (best effort). Jobs live in memory; throwaway clones are deleted on finish, cancel and start.
- The server accepts at most 32 connections at once and drops a silent client after 30 s. The PR body shows the task and the engine summary inside code fences with `@` mentions neutralised.
- Windows note: owner-only token permissions use `icacls` best effort.

## Fixes from Teams or Slack

`fixer/atlas_fixer/chat.py` asks the hosted AI service for work, so nothing can call into your computer. Off until you write `~/.atlas-fixer/chat.json`. See `docs/CHAT-FIX.md`.
Here the chat replaces the approve click, with stricter rules: only named people, tests must have run and passed (or that person says "open pr"), only ordinary source, test and docs files (`chat_safe`). The pull request says that no person has read it.

## One-click connect and start with Windows

- `GET /pair?return=<web origin>` answers a redirect to that origin with the token in the `#fragment` (`/#atlas-pair=<token>`), **only** if the origin is in `FIXER_ALLOWED_ORIGINS` and the Host is loopback. A fragment is never sent over the network or logged. The web app picks it up at start (`pickUpPairing` in `web/src/lib/localAgent.ts`), keeps it in the tab (sessionStorage) and clears the address bar. In the app: Settings > Local agent > **Connect this laptop**. You do that once per browser: later a new tab connects by itself on the start page, when Atlas Fixer runs. **Disconnect** stops that.
- `scripts/install-local.ps1` puts one hidden launcher in your Startup folder so the Fixer starts when you sign in to Windows. Undo with `-Remove`.

## Keys and switches without a command line

Open `http://127.0.0.1:8787/setup` (in Atlas: **Everything Atlas can do**, Health, **Keys and switches**). There you save the ElevenLabs key and the calendar address, switch control of the computer on or off, and set up Teams, Slack and the phone.
The page comes from Atlas Fixer itself. No other web page can read or send it: no other origin is allowed, it cannot be put in a frame, each form has a one-time word, and the browser must say that the form comes from this page. A key is never shown again.
The commands (`voice add`, `calendar add`, `computer on`) still work.

## Self-repair

Atlas looks after your projects by itself. Switch it on in Atlas: **Everything Atlas can do**, Self-repair. Add a project, say that you trust it, switch it on.

| What happens | What Atlas does |
|---|---|
| An automatic check (GitHub Actions) on your branch is red | Runs it once more, because many are only shaky. Red again: reads the log, repairs the cause, opens a pull request |
| An issue has the label `atlas` | Does it, one pull request each. The issue must come from somebody who works in the project |
| The site of the project answers with a server error for 10 minutes | Looks for the cause in the last changes |
| A check of its own pull request is red | Adds a repair to the same branch, at most 3 times |
| You review its pull request, or write a comment that begins with `atlas` | Changes what you want, on the same branch |
| The time of a task has come ("every Monday at 9 look for old packages") | Does it, and tells you only when there is something to tell |

Limits that cannot be switched off:

- It never merges and never pushes to a main branch. You merge.
- It does not change files that decide what a build or a test run does (workflows, `package.json`, configs, scripts). Then it asks you.
- It does not push when the tests fail here, when its change would take tests away or skip them, or when the second model saw a fault that nobody saw repaired. The push holds exactly the files that were checked.
- Two tries for a problem, one open pull request for each. A pull request that you close without merging means no.
- A number of jobs for a day (you choose, 5 at first), and one at a time. Your own work goes first.
- When the limit of Claude is reached, it waits an hour. That does not count as a try.

It needs `gh` signed in and Claude Code, and this computer must be on. Settings: `autopilot.json` in the Fixer folder. API: `GET/POST /v1/autopilot`, `POST /v1/autopilot/look`.
**Not tried yet with real GitHub Actions.** Begin with one small project.

## Memory, project map, cost, second opinion

- **Memory** (`memory.json`): your rules, facts and decisions, for all projects or one. You see, change and delete every line in Atlas. Atlas adds lines from your review comments when they sound like a rule ("always", "never", "we use"), from what you merged or closed, and the command that runs the tests. A line that looks like a key is refused. The lines go to the AI with each task of that project. API: `/v1/memory`, `/v1/memory/change`, `/v1/memory/remove`.
- **Project map**: for each job, Atlas lists the files and the names in them, finds the 12 that fit the task best, and gives that short list and the versions of your packages to the AI. Nothing is stored.
- **Cost** (`spend.json`): what each job used, from the numbers of Claude Code. A clearly small task (a typo, a colour) goes to the small model first; when the tests do not pass, the normal model does it again. A limit for a day stops new jobs, and a running job at its next step. So a step that already runs can go over the limit. A run that is stopped tells no price; then the usual price for its tokens is used. API: `GET/POST /v1/budget`.
- **Second opinion**: another Claude model reads each change that nobody reads before it is pushed (self-repair, Teams, Slack). What it finds is repaired once and read again. The pull request says what it found, or "NOT CHECKED" when it could not read it.
- **Watch in VS Code**: a button on a running code job. The folder of the job opens in VS Code; press Ctrl+Shift+G there. `POST /v1/jobs/{id}/vscode`.

## Internet, sandbox, merging, going back

- **Looking things up** (`lookup.py`, on by default): while Claude writes code it may search with a few words (up to 200 letters, never something that looks like a key) and open pages of known documentation sites. The list is `DOC_HOSTS` in `claude_guard.py`; every other address is refused before the call. The pages it opened are shown in Atlas and in the pull request. "Look up the newest React version" asks the internet directly: `POST /v1/lookup {question}` -> `{say, pages}`. The local model has no internet.
- **Packages first**: a fresh copy of a project has no packages, so its tests could not start. Atlas now installs them: `npm ci` (or pnpm, yarn) without install scripts, or a Python environment from `requirements*.txt` in the job folder. When that fails, the test result says so.
- **Sandbox** (`sandbox.py`): when Docker runs on this computer, the packages are installed and the tests run in a container. It sees only the copy of the project, has no internet during the tests, no rights and limited memory, and cannot change the history. Without Docker the tests run directly on this computer, as before; Atlas says which one it was. Atlas never installs Docker. Choice in Atlas under Health: automatic, only in the sandbox, or off. API: `GET/POST /v1/work {web, sandbox}`.
- **Agents in the same file**: each agent works in a copy, like on a branch. The changes are merged line by line. When two agents changed the same lines, one more agent joins them; if it cannot, the first version stays and the job is told what is missing. The tests run after that.
- **One step back**: while a change waits for you, "One step back" puts back the version from before the last repair by a reviewer. `POST /v1/jobs/{id}/back`.
- **Take it back**: for a pull request that Atlas made. Not merged: it is closed. Merged: a new pull request turns it around, and you merge that. It refuses when later work changed the same lines, or when the change was merged as several commits. `POST /v1/undo {pr}`.
- **Log** (`log.jsonl`): every order and action, when, who asked, and if it worked. Never the text you typed, a question or a key. `GET /v1/log`.
- **In the terminal**: `python -m atlas_fixer watch` shows the change of the running job while it is made.
- **Cost before a job**: Atlas shows what jobs of the same kind took (lowest, usual, highest of the last ten). With no earlier job it says that it does not know. `POST /v1/estimate {task}`.
- **Your style** (`style.py`): spaces, quotes, names, test names and design values are counted from the code. Only what is clear (4 of 5) is kept, as one line in the memory that starts with "Code style:". Change that line, and yours is used from then on.

## Your other accounts and backups

Keys are typed on the setup page and stay in `connections.json`. Each key goes only to its own service. Atlas only reads.

| Account | What Atlas reads | Key |
|---|---|---|
| Gmail | sender and subject of unread mails; the text is not opened | app password (needs 2-step verification) |
| Jira | your open tasks; the text of a task that you name in a code task ("do SHOP-12") | API token |
| Figma | sizes, colours and texts of a design whose link is in a code task | token that may read files |
| Database (Postgres) | tables, and answers to a question | address; best is a user that may only read |
| Render, Vercel | the last deploys | API key |

- **Ask the database**: Claude gets the names of tables and columns and your question, never a row. It writes one `SELECT`. Atlas checks the words, and the connection itself is opened read-only. The rows go only to your screen. Needs `psql`. `POST /v1/database {question}`.
- **Backups**: once a day `pg_dump` writes a copy into "Atlas Backups" in your home folder. Each copy is opened once to see that it is whole; the newest 14 stay. A copy holds all data of the database, so keep that folder private. Needs `pg_dump` in a version that is not older than the database. Atlas never puts a copy back by itself. By hand: `pg_restore --no-owner -d "<address of an EMPTY database>" "<file>"`. API: `GET/POST /v1/backups {on}`, `POST /v1/backups/now`.
- Only your own code tasks open these accounts: a task from Teams, Slack, a phone or an issue does not.

## Atlas Fixer heals itself

`python -m atlas_fixer keep` (the installer uses it) starts the program again after a crash, or when it does not answer for four minutes; the times are in `keep.log`. Every five minutes the program also checks itself: a part that stopped is started again, a settings file that cannot be read is put back from the last good copy (yours stays as `NAME.broken`), and old working folders are deleted. The list is in Atlas under Health. API: `GET /v1/doctor`, `POST /v1/doctor/heal`.
It cannot repair: a missing program (Git, `gh`, Claude Code), a sign-in that ended, or a full disk. Then it says what you must do.

