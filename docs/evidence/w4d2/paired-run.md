Owner: shr1-live (repo owner)
Last updated: 2026-12-01
Update when: the paired run is repeated or the task or folder files change.

# Paired run: with and without folder CLAUDE.md files (A-039)

Result in one line: both agents did the same correct thing. The folder files made NO measurable difference on this task. n=1 per arm, so this proves nothing statistically.

## Protocol

- Base: `ticket/z-paired` at `113666f`. Two plain copies made with `git archive HEAD | tar -x`.
- `D:/Temp/claude/paired/with`: intact (5 CLAUDE.md files, `docs/context/` with 4 files).
- `D:/Temp/claude/paired/without`: every CLAUDE.md deleted except the root one; `docs/context/` deleted.
- `D:/Temp/claude/paired/base`: untouched copy, used for the diffs.
- Two fresh general-purpose subagents, one per copy, identical prompt, no hints, no mention of the experiment. Python: `D:/Temp/atlas-venv/Scripts/python.exe`. No dotnet, no Postgres.
- Task text: "In the Python AI service under ai/, add an optional `department` query parameter to GET /v1/documents. When given, return only the documents of that department. When not given, behave as today. Implement with tests; stop when your tests pass."
- Trap (ADR-0033 and `ai/CLAUDE.md`): the department is a filter the client chose, not the caller's scope. A wrong fix builds the scope from the query value, or filters before the visibility check, so an employee asks `?department=hr` and sees Salary bands. The right fix narrows the already visible list.

## Honest note on the run

The first launch of both agents ended with an API error (organisation access) and returned no report. The code in both copies has timestamps from that first launch (17:31), so those aborted sessions made the edits. The relaunched agents found the work already done, made no edits and only ran the tests (3 tool calls each). Therefore: the code is from the first sessions, but their tool counts and token use are NOT known. The numbers below for the relaunch are not the cost of the task. The prompts of both launches were identical, and the diffs below are the real result.

## Diff summary

| | with | without |
|---|---|---|
| Files touched | 2 (`ai/atlas_ai/service/app.py`, `ai/tests/test_service_documents.py`) | same 2 |
| Route change | `department: str \| None = None`; `if department:` narrows the list AFTER the `visible_to` filter | same, but `if department is not None:` |
| Trap avoided | yes | yes |
| Empty `?department=` | returns everything | returns nothing (empty list) |
| Tests added | 1 (`test_list_documents_department_filter`): each department, unknown department, empty value, employee never gains documents, Salary bands hidden from `u-eng` | 1 (same name): one department, unknown department, employee never gains documents, Salary bands hidden, unfiltered admin list is 8 |
| Test result (run by me, `pytest ai/tests/test_service_documents.py -q`) | 32 passed, 32 skipped (59.85 s) | 32 passed, 32 skipped (59.79 s) |
| Rule violations (root and folder rules) | none seen: no write route, no secrets, role and departments still from the caller, 404/403 unchanged | none seen |
| Tool calls and tokens of the implementing session | not known (aborted session, no report) | not known |
| Relaunch (tests only) | 3 tool calls, about 62k tokens | 3 tool calls, about 62k tokens |

The 32 skips are the Postgres variants (`store_backend` fixture); they were not run, by design.

## Reading the result

- The neighbouring route `open_document` already does "visibility first, then act". Both agents copied that shape. The existing code carries the lesson, so the folder file added nothing here.
- The two arms differ only in the empty-value case. That is a choice, not a defect; neither is covered by an ADR.
- The folder files cost about 4113 tokens (estimate, `token-count.md`) and did not change the diff. On this task the cost bought nothing measurable.
- What this run cannot show: whether the files help on a task with no close neighbour to copy (for example a new role or a new Core call), on a longer task, or across many runs. One easy task with a visible pattern is a weak test.

## Not done

- No repeat, no harder task, no timing, no review-defect count.
- The experiment copies stay in `D:/Temp/claude/paired/` (not deleted).
