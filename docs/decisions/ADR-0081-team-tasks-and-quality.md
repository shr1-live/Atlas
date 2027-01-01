# ADR-0081: Team tasks, and Quality: every merged pull request is reviewed and followed until QA closes it

- Status: Proposed (the owner asked for both features on 2026-12-31 and saw the plan; owner to confirm the details)
- Date: 2027-01-01
- Replaces the rule "no new entries in the left panel" (owner, 2026-12-24) for two entries: Team tasks and Quality

## Context
The owner wants to give a task to a colleague and see what is late. And when a pull request is merged, Atlas should find the defects by itself, tell QA, have them fixed, and tell QA again. After a project is added, Atlas should be able to answer questions about it.

The hosted service runs on a free plan. The free Gemini key may keep what it is sent, so source code must not go there. The owner's computer already has Atlas Fixer, with a Claude login and access to GitHub.

## Decision
- **The code stays on the owner's computer.** Atlas Fixer looks for merges every two minutes, reads the code with the owner's Claude, and sends back short results. The hosted service stores the results and the rules, never the code.
- **The service never reaches into the computer.** The computer asks for work every 15 seconds. Work waits in `ai.qa_jobs`, so nothing is lost while the computer is off. The computer works only on repositories of its own list.
- **Claude only reads.** For a review it gets a fresh copy and no tool that writes, runs or goes online. A fix goes the way that exists since ADR-0078: a branch and a pull request.
- **Writing is off until the owner of the computer allows it, for each project.** A fix lets a model change code and runs the tests of the project on that computer, and the QA person who asks for it is somebody else. So: `"quality_fix": true` in `chat.json` or on the setup page, at most 10 an hour, only while the computer is connected. A pull request opens when the tests passed or could not run, and it says which; never when they failed.
- **Work waits for its turn.** No answer from Claude: up to 7 days, without using up a try. Trouble with GitHub: three tries. A fix is never started twice, because the first one may have opened a pull request.
- **Keys stay out.** Files with keys and passwords leave the copy before a model reads it, and results are cleaned of secrets before they are sent.
- **Two looks.** A second model checks each claimed defect in the code. What it rejects is dropped; what it cannot decide is marked "Not sure". Code checks that the file and the line exist.
- **A person decides.** Atlas never merges and never closes a defect. A defect moves only along fixed steps (`STEPS` in `quality.py`), and only for the people named there.
- **QA hears of every merge,** also when nothing was found, with things to try by hand.
- **Who sees what.** A task: the giver, the receiver, the receiver's manager, admins. A project: its QA person, its members, admins. For everybody else it does not exist. The task of a defect has the title of the defect, so the receiver's manager can read that title without being in the project; place, reason and steps stay on the page of the defect.
- **Names come from Core.** `GET /api/v1/people` gives every signed-in person the id, the name and "reports to me" of active colleagues of the same company. No e-mail address.
- **The history is only added to.** The service role may not change or delete `ai.team_events`.

## Looked at
| Choice | Why not |
|---|---|
| A GitHub App or webhook that starts the review | Needs rights on GitHub and a service that is always awake. Asking every two minutes needs neither |
| Review with the free Gemini key | Source code would go to a plan that may keep it |
| Review before the merge | Useful, and it can come later. The owner asked for merged changes, and a comment on an open pull request needs more rights |
| Atlas merges its own fix when the tests pass | The rule is that a person merges |
| Tasks in the Core API (.NET) | Cleaner for people and roles. But defects, notices and tasks belong together in one transaction, and they live in the AI service |
| One model, one look | Cheaper. But a wrong alarm costs the trust of QA |

## Measured
`evals/review_quality.py`, 2027-01-01, one run with the real Claude (claude-opus-5-5, second look claude-sonnet-5-5) on a small made-up app: **20 of 20 planted faults found, 0 of 10 clean changes with a finding**, 149 seconds in the middle and 218 at most for a change with a fault. Three more findings were side effects of planted faults. The changes are small, and each has one fault that its writer knew. In a large project the numbers will be lower.

## Consequences
- When the computer is off, reviews wait, and the page says so.
- Reviews use up the owner's Claude plan: 5 to 20 US cents of use for each small change, by Claude's own count (30 changes: 3.44 dollars).
- A review can miss a defect. The page says so, and QA has the last word.
- `sql/012_team_quality.sql` must run once. Until then both pages say that they are not set up; everything else works.
- Nobody deletes the rows when a person leaves the company. The rules for keeping data are still open (`docs/NEXT-PHASE.md`).
