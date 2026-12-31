Owner: shr1-live (repo owner)
Last updated: 2026-12-30
Update when: `fixer/atlas_fixer/build.py`, `fixer/atlas_fixer/kit/`, `fixer/atlas_fixer/frameworks.py`, `fixer/atlas_fixer/starters/` or `web/src/lib/buildTalk.ts` changes.

# "Build me a sales dashboard"

Atlas builds a small app on your computer. For admins only.

## Use it

1. Start Atlas Fixer on your computer and connect it (Code page).
2. Press **Talk with Atlas** and say: "Build me a sales dashboard".
3. Answer three short questions: what it should show, which data, anything else. "You decide" and "that's all" are fine.
4. Atlas says the plan. Say **"yes"**, or say what should be different, or "no".
5. Atlas tells you when it is ready. Say "open it".

Without voice: type the same into the box on the home screen. Your apps are there too.

| Say | What happens |
|---|---|
| "Create a dashboard from my leave document" | Finds the document (or asks which one), and shows the plan at once |
| "Go on" | Goes on with an order that waited because Atlas Fixer did not run |
| "Add a filter by region to the sales dashboard" | A change, after Yes. The version before is kept |
| "Open the sales dashboard" | Opens it in your browser |
| "Undo the last change in the sales dashboard" | Back to the version before, after Yes |
| "Is it ready?" | How far it is |
| "My apps" | Reads the list |
| "Stop the build" | Stops. Nothing is saved |

## In your own words

You do not need these sentences. Say what you want, for example "the cart in the shop adds up wrong, sort that out". When no fixed sentence fits, an AI chooses (the AI of the Atlas server, else the AI behind Atlas Fixer), also for a question. No list of words decides whether it is asked. It chooses one of six things: a question for the documents, a command (a new chat, or an app that exists or is being made: its progress, or an offer to open it), a new app, a change to an app, a coding task in one of your projects, or one short question back. It only chooses. You always hear the plan first, and nothing starts without your Yes.

**The chat of a build:** each new app or change opens its own chat. It shows the steps, each agent and each file as Atlas Fixer tells them, then the result with "Open it". The chat is kept in this browser tab, also after a reload; it is not saved to your account. There is no picture of the app while it is made: an Angular or React app is built on GitHub.

**A coding task in a project:** Atlas can only name projects you gave it: the ones in `chat.json`, the ones in self-repair, and the one you used last in Code mode. Your Yes also means that you trust the project, because its tests run on your computer. The job is shown in the chat. Read the change there; nothing is pushed before you approve it. It works at the computer, not from the phone.

**Where the sentence goes:** to Claude over the internet, or to the local model when Claude is not there. The Ask page says so while it waits. If you chose the laptop model or "no AI" in the Model menu, only the model on this computer reads it, and Claude is not used as a reserve. When the server's AI cannot answer, your questions are read this way too, which takes some seconds. When it is a question after all, it goes to the documents on the Atlas server, as always. Known kinds of keys, and a password that contains a digit and is written like "password is ...", are not passed on; other passwords are not recognised, so do not say any. Private notes, reminders and orders for the computer are understood in the browser; only for a program that is not on the computer's list is the AI asked first.

**When no AI answers:** a clear order ("fix ...", "add ...", "..., sort that out") gets the reason. It is not searched in the documents.

**Check with a real AI:** the tests prove the rules around the choice, not how good it is. For that, send the 30 sentences in `web/src/test/understand.test.ts` and some questions through `understand` with a real model and count the right choices. Done on 2026-12-30 with Claude Haiku: 48 of 48 right (28 work orders seen as work, 10 questions as questions, 10 sentences with one exact right answer). It was a run by hand; no log is kept in the repository. One choice takes about 5 seconds alone and about 10 when four run at once. Not checked: a local model.

## What it can build

Small apps that open in a browser and work without internet: dashboards, trackers, calculators, lists, planners, simple games. They can read your Excel (.xlsx) and CSV files, draw charts, keep what you type in the browser, and save a CSV.

**Real Angular and React apps** work too: see the next part.

**What it cannot build:** a website with logins, an app that many people share, a phone app, an app in Vue or another framework, or anything that needs a server or the internet. For those, start a normal project and give Atlas coding tasks in it. When you ask for Vue, the plan says that you get a simple page.

## Angular and React

Say "build me a leave dashboard in Angular" (or React). You need the GitHub program `gh`, signed in on your computer.

1. Atlas says the plan and the name of the repository where the code will go. Say "yes", or "a simple page" to keep everything on your computer.
2. The AI writes the app here. GitHub's machine installs the packages, runs the tests and builds it. Nothing is installed on your computer.
3. When something fails, the AI gets the end of the log and repairs it, at most three times. If it still does not build, nothing is saved, and you hear why. An app that builds but still has a fault in the browser is saved, and you hear the fault. Such an app opens CSV files, not Excel files.
4. The finished app is saved in your projects folder and opens like every other app. Its code is in the folder `source`, with a README for a programmer.

**What it costs:** nothing extra in the free allowance. GitHub Free includes $12 of machine time a month for private repositories, about 2,000 minutes. One build took about one minute. Without a payment method GitHub stops when it is used up; with one, it charges. The writing counts in your Claude plan.

**Where the code goes:** to one private repository, `atlas-apps`, in the GitHub account that is signed in. Atlas makes it when you say yes for the first time. Each build is a branch. Atlas sends nothing when the repository is not private, or when it is not the one you said yes to. Old branches stay until you delete them. Another repository, for example of your company: set `FIXER_APPS_REPO=company/atlas-apps` before you start Atlas Fixer. It must exist already.

### Can I build confidential company software with it?

Only when your company allows it. Two companies see the code: Anthropic, whose Claude writes it, and GitHub, which builds it. What is needed:

- a yes from your company (IT or security) for both;
- a Claude plan with business terms (Team, Enterprise or API). There Anthropic does not train on your code, and keeps it 30 days as a standard. On a personal plan it depends on a setting ([data usage](https://code.claude.com/docs/en/data-usage));
- a repository in the GitHub organisation of the company, not in a personal account.

Never put real customer data, personal data, keys or passwords into an order. Atlas stops when it sees a known kind of key in the code, but it does not recognise everything. When code may not leave the computer at all, use a simple page with a local model.

## Where it is

In the folder `Atlas Projects` in your user folder. Another place, for example when C: is full: set `FIXER_PROJECTS=D:\Atlas Projects` before you start Atlas Fixer.
Each app is one folder. Double click `index.html` to open it. Older versions are in its `.versions` folder (the last 5).
You can put your own files there. Atlas never reads, sends, changes or deletes them.

## The team

With Claude, Atlas decides who works on it: one developer, or a team at the same time. You see it on the home screen, and you can ask "who is working?". See `docs/AGENTS-TEAM.md`.

## How it is made

`fixer/atlas_fixer/build.py`: copy the starter kit, let the developer or the team write the files, check, send mistakes back (up to 4 tries), read it once more against your wish (the reviewers, or the developer himself), check again, save.
A second version that is worse is thrown away, and a change that breaks an app is not saved. What still does not work in a new app is said and shown. It stops after about 25 minutes.

**Checks:** all files are there; no internet address; tests of the calculations in Node (`node --permission`: no files, no other programs); the page in Edge or Chrome without a window, on computer and phone size, with every button pressed once. What your computer cannot run is not claimed.

## Safety

- Nothing starts without your Yes, by voice or button.
- The words you say for this go to the AI on your computer (Claude or your local model), not to the Atlas server. Your browser still turns speech into text (see `docs/TALK.md`).
- For an app from a document, the first part of its text (at most 6000 characters, internet addresses taken out) goes to that AI too: with Claude over the internet, with a local model not. The plan says it before your Yes. The text is not kept in the app's list of wishes.
- The AI can only write files in a work folder. It cannot run a command.
- Each finished page has a rule in it that blocks loading and sending in the background, and code that opens another address is refused. This stops mistakes. It is no full protection against code written to cheat.
- The code was written by an AI. Check important numbers yourself before you use them.

Tested for real on Windows on 2026-12-30, with Claude and GitHub: a leave dashboard in Angular (3 min 6 s, 10 tests), the same in React (3 min 20 s, 11 tests), and a change to the Angular app (2 min 48 s, 13 tests). All three passed the first time.

Not tested yet: a real local model, a repository of a company, stopping a build while GitHub works, and what happens when the free minutes are used up.
