# ADR-0080: a task assistant that may change one thing: the person's own to-do list

- Status: Proposed (owner to confirm; the owner said yes to building it and to the new table on 2026-12-31)
- Date: 2026-12-31
- Limits the rules "the model never picks a tool" and "no write tool exists in `ai/`" (ADR-0033) for `service/tasks.py` only

## Context
A person wants to say "send the report on Friday, and the invoice is done" and have the list changed. That needs a model that chooses between tools, reads the result and goes on. The document service forbids exactly that, for a good reason: a model that acts can be led by words in a document.

## Decision
- `POST /v1/tasks/ask` lets the model choose one of four tools: `create_task`, `list_tasks`, `update_task`, `delete_tasks`. It works on `ai.tasks` only, and only on the rows of the signed-in person. The person comes from the token, never from the model.
- Code checks each call against a schema. A wrong call goes back to the model as an error, so it can correct itself. At most 6 tool calls, one more reply for the last word, and 30 seconds for one sentence; 60 sentences per person and day.
- **`delete_tasks` deletes nothing.** It notes the tasks as `confirm`, and the rest of the wish goes on. The person presses Yes, and the browser deletes them one by one with `DELETE /v1/tasks/{id}`.
- Adding and changing happen at once: the person asked for it in that sentence, sees the result, and can change it back.
- A title that looks like a password is hidden from the model, and the model cannot change that title.
- What was done is a list written by code (`actions`), with the old title when it was changed. The model's own words are marked "The AI says". When the model says that it did something and the list is empty, the page adds "Nothing was changed."
- The model gets no document, no passage and no other tool here. The only foreign words are the person's own task titles.
- The page works without any model: add, edit, tick and delete are plain routes.

## Looked at
| Choice | Why not |
|---|---|
| The provider's own tool calling (Gemini, Claude) | Two different formats, and none for the local models. One JSON format, checked by our own code, works with all of them |
| Tasks in the Core API (.NET) | Cleaner on paper. But the AI service would then need a way to change data in Core, and the rule against that protects users, roles and access |
| Tasks in the browser, like reminders | Lost on another device |

## Consequences
- The rules stay as they are for documents, chats, apps, Slack, Teams and MCP. Another tool here needs a new ADR.
- Reminders ("remind me in ten minutes") and private notes stay in the browser and are not sent.
- Nobody deletes the rows when a person leaves. Until the rules for keeping data exist (`docs/NEXT-PHASE.md`, section 3, line 5), the database owner runs `delete from ai.tasks where org_id = '<company>' and user_id = '<person>'`.
- `/v1/tasks/ask`, `/v1/compare` and `/v1/ask/image` are not in the numbers of the AI quality page yet, and the first two have a daily limit of their own.
- `sql/011_tasks.sql` must run once. Until then the page says that it is not set up; everything else works.
