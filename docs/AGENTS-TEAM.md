Owner: shr1-live (repo owner)
Last updated: 2026-12-24
Update when: `fixer/atlas_fixer/agents.py` changes.

# The team of agents

Atlas Fixer can let several AI agents work at the same time. This is for new apps, changes to apps, and code jobs (also from "@Atlas fix ..."). You set nothing: **Atlas decides who works, how many, and when.** It needs Claude on your computer.

## How it decides

1. The **task manager** always starts. He reads the task and the files.
2. Small work: he does it alone. That is the fastest way.
3. Larger work: he writes a plan and picks agents. All that can start at once start at once. An agent that needs the result of another one waits only for that one.
4. The parts are joined and the tests run. What does not fit is repaired. If there is a lot to repair, he can pick a team again.
5. The reviewers he asked for read the result at the same time. A repair that makes it worse is thrown away.

## The agents that are always there

| Work | Agents |
|---|---|
| Planning | architect, task manager |
| Building | dev, backend-dev, backend-dotnet, frontend-dev, database, matching-engine |
| UI and UX | ui-ux-designer, ux-designer |
| Review and testing | code-reviewer, security-reviewer, qa-engineer, qa-reviewer |
| Ship and docs | devops, docs-writer |
| More | data-engineer, performance-reviewer |

They are there for every job, but not all of them run every time: a wrong word on a button needs no database developer. If none fits, the task manager describes a new one. In a repository he can also use its own agents from `.claude/agents` (their text; not their tool list).

## How many

There is no fixed number. What limits it is real:

- **Files.** Every agent that writes needs files of its own. Two agents never get the same file.
- **Memory.** About 450 MB for each agent on your computer. When memory is short, the others wait.
- **Your Claude plan.** If Claude says "too many at once", fewer run together and the rest waits. If your limit is used up, it stops and says so. **A team uses more of your plan than one agent.**
- **Time.** An app stops after about 25 minutes, a code job after its own time limit.
- **You.** Stop ends all of them.

## Safety

- Every agent has the same limits as one: files in the work folder only, no commands, no secrets, the guard always on.
- Reviewers can only read.
- An agent works in a copy. Only its own files are taken over.
- DevOps and database agents write files. They do not deploy and do not run a script. A code job still waits for your approval, and you merge.

A local model (Ollama) works alone: your computer can run one at a time.

Not tested yet: a team with the real Claude. So how much faster it is has not been measured.
