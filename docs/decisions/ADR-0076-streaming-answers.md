# ADR-0076: Streaming answers, shown as unchecked until verified

- Status: Proposed (owner to confirm)
- Supersedes: ADR-0039
- Date: 2026-12-11

## Decision
`POST /v1/ask/stream` (Server-Sent Events) sends the answer text while it is written. The web app shows that text
greyed, with "Checking the sources…", and with citation marks removed. Only the final `done` event, the same body
as `POST /v1/ask` after the citation and number checks, is shown as the answer. If the check fails, the client
drops the streamed text (`reset`) and shows the refusal or the extractive answer instead. A server without the
route makes the client use `POST /v1/ask`, as before.

## Why
People wait 5-20 seconds for a model answer, and a blank wait reads as broken. ADR-0039 (C-44) kept unchecked text
off the screen; this keeps the rule in spirit: unchecked text is visibly marked as not yet an answer, has no
citations to click, and is never copied, read aloud, saved to history or sent as feedback.

## Consequences
- Streamed text that fails the check is shown for a few seconds before it is replaced. Tests cover the reset.
- The extractive path (no model key) is sent in groups of about 4 words; it is quoted text, already checked.
- `reset` is also sent when the model fails or times out mid-answer; the extractive answer follows.
- A model answer is held back while it could still be a refusal, so a refusal never shows text.
- Rate limits and the daily cap count a streamed answer once, like `/v1/ask`.
