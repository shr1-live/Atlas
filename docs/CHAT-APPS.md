Owner: shr1-live (repo owner)
Last updated: 2026-12-23
Update when: `ai/atlas_ai/service/chat_apps.py` changes.

# Atlas in Slack and Microsoft Teams

Both are off until you enter a secret in Render. Type the secret in Render only, never in a file or a chat.

## What people see

- **Slack:** `/atlas how many leave days do I get?` Only the person who asked sees the answer.
- **Teams:** `@Atlas how many leave days do I get?` in a standard channel (not a private channel or a chat: Microsoft does not allow it). **Everyone in the channel sees the answer.**

## The rule for documents

A chat app does not tell Atlas who you are in Atlas. So both answer **only from documents that are shared with the whole company**. Everyone in that Slack workspace or Teams team, guests too, can read those answers. If guests must not see them, do not turn this on.

## Slack

1. api.slack.com/apps, **Create New App**, from scratch, your workspace.
2. **Slash Commands**, **Create**: command `/atlas`, request URL `https://<your-ai>.onrender.com/v1/chat/slack`.
3. **Basic Information**, copy the **Signing Secret** into Render as `ATLAS_SLACK_SIGNING_SECRET`.
4. **Install App**. Do not turn on public distribution.

Slack waits 3 seconds for the first reply. The free Render service sleeps after 15 quiet minutes and then needs up to a minute to wake, so the first question after a break shows an error in Slack. Ask again a minute later.

## Teams

1. Teams, your team, **Manage team**, **Apps**, **Create an outgoing webhook**.
2. Name `Atlas`, URL `https://<your-ai>.onrender.com/v1/chat/teams`.
3. Teams shows a security token once. Put it into Render as `ATLAS_TEAMS_TOKEN`.

Teams waits about 5 seconds. So Teams answers always quote the documents and never use the AI model. The sleeping server is a problem here too.

## Fixes from a chat

`@Atlas fix talentpool: <the error>` starts a code fix on your computer. See `docs/CHAT-FIX.md`.

## Safety

- Every message is checked with the secret over its exact bytes, and must be less than 5 minutes old.
- The Slack answer goes only to `https://hooks.slack.com`.
- Limits: 10 questions a minute per person, 200 a day for both together (`ATLAS_CHAT_DAILY_QUESTIONS`).
- Questions are not stored.

Not tested yet: a real Slack workspace and a real Teams team.
