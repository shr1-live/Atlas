Owner: shr1-live (repo owner)
Last updated: 2026-12-23
Update when: `ai/atlas_ai/service/fix_jobs.py` or `fixer/atlas_fixer/chat.py` changes.

# "@Atlas fix this" in Teams or Slack

You write in a channel:

> @Atlas fix talentpool: upload fails with error 500, file is missing

Atlas answers at once. Atlas Fixer on your computer copies the project, changes the code, runs the tests and opens a pull request. **It never merges.**

| Say | What happens |
|---|---|
| `@Atlas fix talentpool: <the error>` or `work on this issue: <the error>` | Starts a fix |
| `@Atlas fix talentpool: issue 42` | Reads issue 42 on GitHub and fixes that. Only an issue written by somebody who works in the repository |
| `@Atlas fix status` | The last 3 fixes and their pull requests |
| `@Atlas open pr 3f2a` | Opens the pull request although the tests did not pass. Atlas asks you first |

## What you must know

- **Copy the error into your message.** Teams sends Atlas only your own message, not the alert above it. If you write only "work on this issue", Atlas asks for the text. A quoted alert is read too, if Teams sends the quote (not tested).
- **Teams: only standard channels of the team where you added the webhook.** Microsoft does not allow this kind of bot in private channels, group chats or direct chats. Slack: any channel where `/atlas` works.
- **Your computer must be on** and Atlas Fixer must run. If not, Atlas says so at once.
- Tests need the project's packages. Fixer does not install them. If tests cannot run, Atlas asks before it opens the pull request.
- The message and the code go to the engine you chose (Claude or your local model). Do not paste customer data or passwords. The message is **not** copied to GitHub; the pull request is called "Fix from chat 3f2a (talentpool)".
- Say the project name and that something is broken ("error", "fails", "bug"). Other sentences are answered from the documents as before.

## Set it up once

1. Set up Teams or Slack first: `docs/CHAT-APPS.md`.
2. On your computer create the file `chat.json` in the folder `.atlas-fixer` in your user folder:

```json
{
  "server": "https://<your-ai>.onrender.com",
  "projects": {
    "talentpool": { "repo": "https://github.com/<owner>/<name>", "base_branch": "develop", "engine": "auto" }
  },
  "default": "talentpool"
}
```

   Writing a project here means you trust its code to run on your computer. `"open_pr": "always"` inside a project opens the pull request also when tests fail; the pull request says so. `"quality_fix": true` inside a project lets the QA person of the Quality page ask for a fix too (`docs/QUALITY.md`); without it, Quality only reads. There a pull request is never opened when tests fail.
3. Restart Atlas Fixer. It makes a key in `.atlas-fixer/chat-key` and prints where it is.
4. In Render, AI service, Environment: `ATLAS_FIXER_KEY` = the text in that file. Type it in Render only.
5. Write `@Atlas fix status` in the channel. Atlas says you are not on the list and shows your id. Put that id into Render as `ATLAS_FIX_USERS`. More people: separate with a comma.
6. Optional, Teams: a message when the fix is ready. In the channel: **Workflows**, "Post to a channel when a webhook request is received". Put its address into Render as `ATLAS_TEAMS_POST_URL`. Without it, ask `fix status`. Slack gets the message by itself, if the fix takes less than 30 minutes.

**Render hours:** Fixer asks the server every 15 seconds, so the free server does not sleep while your computer is on. Check your free hours in Render.

## Safety

- Off until the key is set. Only people in `ATLAS_FIX_USERS` can start a fix, at most 10 an hour and 5 open.
- A chat message can only choose a project **name** from your file. It cannot choose a repository, a branch or a command.
- A pull request opens by itself only when the tests ran and passed. It says that no person has read it.
- Only ordinary source, test and docs files can be changed from a chat. Build files, settings, scripts, Docker files, lock files and folders that start with a dot are never pushed. Your GitHub checks still run the changed code, as for any pull request.
- Nothing is stored: after a restart of the server `fix status` is empty, the pull request is still on GitHub.

Not tested yet: a real Teams or Slack, a real GitHub push from a chat, Windows.
