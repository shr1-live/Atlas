# ADR-0077: Chat history saved to the account

- Status: Proposed (owner to confirm)
- Date: 2026-12-11

## Decision
Core stores each person's chats (`core.chats`, `/api/v1/chats`): title, the chosen document's id and title, and the
questions and checked answers. Only the owner, taken from the token, can list, read, change or delete them; admins
cannot. At most 100 chats a person (the oldest is dropped), 400 items and 200 KB a chat. Settings > Data and
privacy has "Save chats to your account" (on by default) and "Delete all chats".

## Why
Chats were kept per browser tab, so they were lost on another device or after closing the tab, which people expect
from any chat product.

## Consequences
- Questions and answers are now stored data: never logged or audited, deleted with the account (cascade).
- Turning sync off keeps chats in this tab only; already saved chats stay until deleted.
