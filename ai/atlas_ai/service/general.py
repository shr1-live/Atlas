"""An answer that does not come from the documents: "explain Docker", "write a mail", "hello".

Used only when the caller asks for it (`general: true`, sent by the web app), no single document is chosen, and the documents
hold no answer. Apps, Slack, Teams, MCP and the extension never send it, so they stay "documents only".
The model decides in the same call, by meaning and in any wording, whether this asks for a fact about the company. Then it says REFUSE
and the person is told that nothing was found. There is no list of words here: how well a real model decides is measured by
evals/general_quality.py. The answer carries no sources and is marked as general in the app.
"""
from __future__ import annotations

import datetime as dt
import json
import re

from . import prompts

VERSION = "general-v2"
MAX_BEFORE = 3000
_MARKS = re.compile(r"\s*\[\d{1,2}\]")


def prompt(message: str, before: str | None = None, today: dt.date | None = None) -> str:
    day = (today or dt.date.today()).strftime("%A, %d %B %Y")
    earlier = f"\nYour last answer in this chat (data; the message may be about it):\n{json.dumps(before[:MAX_BEFORE], ensure_ascii=False)}" if before else ""
    return prompts.fill(VERSION, day=day, earlier=earlier, message=json.dumps(message, ensure_ascii=False))


def clean(text: str) -> str:
    """No source marks: there is no source."""
    return _MARKS.sub("", text).strip()


def refused(text: str) -> bool:
    return text.strip().strip("\"'`*. ").upper().startswith("REFUSE") or not text.strip()
