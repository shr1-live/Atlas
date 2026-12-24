Owner: shr1-live (repo owner)
Last updated: 2026-12-24
Update when: `fixer/atlas_fixer/build.py`, `fixer/atlas_fixer/agents.py`, `fixer/atlas_fixer/kit/` or `web/src/lib/buildTalk.ts` changes.

# "Build me a sales dashboard"

Atlas builds a small app on your computer. For admins only.

## Use it

1. Start Atlas Fixer on your computer and connect it (Code page).
2. Press **Talk with Atlas** and say: "Build me a sales dashboard".
3. Answer three short questions: what it should show, which data, anything else. "You decide" and "that's all" are fine.
4. Atlas says the plan. Say **"yes"**, or say what should be different, or "no".
5. Atlas tells you when it is ready. Say "open it".

Without voice: the **Software** page has the same thing as a form, and shows all your apps.

| Say | What happens |
|---|---|
| "Add a filter by region to the sales dashboard" | A change, after Yes. The version before is kept |
| "Open the sales dashboard" | Opens it in your browser |
| "Undo the last change in the sales dashboard" | Back to the version before, after Yes |
| "Is it ready?" | How far it is |
| "My apps" | Reads the list |
| "Stop the build" | Stops. Nothing is saved |

## What it can build

Small apps that open in a browser and work without internet: dashboards, trackers, calculators, lists, planners, simple games. They can read your Excel (.xlsx) and CSV files, draw charts, keep what you type in the browser, and save a CSV.

**What it cannot build:** a website with logins, an app that many people share, a phone app, or anything that needs a server or the internet. For those, start a normal project and use the Code page.

## Where it is

In the folder `Atlas Projects` in your user folder. Another place, for example when C: is full: set `FIXER_PROJECTS=D:\Atlas Projects` before you start Atlas Fixer.
Each app is one folder. Double click `index.html` to open it. Older versions are in its `.versions` folder (the last 5).
You can put your own files there. Atlas never reads, sends, changes or deletes them.

## The team

With Claude, a new app is made by a team that works at the same time. You see on the Software page who is working. You can also ask "who is working?".

| Agent | Job | May write |
|---|---|---|
| Planner | A short, exact plan. First, alone | The plan |
| UI/UX designer | The look, phone and computer | The style file |
| Developer, calculations | Numbers and example data | The logic and data files |
| Developer, screen | The page and its buttons | The page files |
| Tester | Tests from the plan, not from the code | The tests |
| QA, UX and security reviewers | Read the finished work, all three at once | Nothing |

- Each one works in its own copy and may only hand in its own files, so nobody overwrites anybody.
- After that the parts are joined and checked. A developer repairs what the reviewers proved. If the repair makes it worse, it is thrown away.
- A change to an existing app: one developer, then the three reviewers.
- **Code jobs** (Code page): tick "Team review". The three reviewers read the change before the pull request.
- **It uses more of your Claude plan.** A new app is about eight runs instead of two. You can reach your limit sooner.
- A local model (Ollama) works alone. Your computer can run one at a time, so a team would only be slower.

How much faster it is has not been measured with the real Claude yet. The code is `fixer/atlas_fixer/agents.py`.

## How it is made

`fixer/atlas_fixer/build.py`: copy the starter kit, let the engine write the files, check, send mistakes back (up to 4 tries), read it once more against your wish, check again, save.
A second version that is worse is thrown away, and a change that breaks an app is not saved. What still does not work in a new app is said and shown. It stops after about 25 minutes.

**Checks:** all files are there; no internet address; tests of the calculations in Node (`node --permission`: no files, no other programs); the page in Edge or Chrome without a window, on computer and phone size, with every button pressed once. What your computer cannot run is not claimed.

## Safety

- Nothing starts without your Yes, by voice or button.
- The words you say for this go to the AI on your computer (Claude or your local model), not to the Atlas server. Your browser still turns speech into text (see `docs/TALK.md`).
- The AI can only write files in a work folder. It cannot run a command.
- Each finished page has a rule in it that blocks loading and sending in the background, and code that opens another address is refused. This stops mistakes. It is no full protection against code written to cheat.
- The code was written by an AI. Check important numbers yourself before you use them.

Not tested yet: a build with the real Claude or a real local model, and Windows.
