"""A second opinion: another model reads a finished change before anybody else sees it. It can only read."""
from __future__ import annotations

import re

from .agents import findings

SYSTEM = "You check the finished work of another programmer. You only read. "
ASK = ("Another AI made the change below. Check it against the task. Look into the files where you need to.\n"
       "Name only real faults: it does not do what the task says, it breaks something else, it is unsafe, it hides an error, or a test was made weaker. Not style, not taste, not ideas.\n"
       "Answer with one short line for each fault, each beginning with \"- \". When there is none, answer exactly: NOTHING FOUND\n\n")


def other_model(used: str | None) -> str:
    """Not the one that did the work: the same model overlooks the same things."""
    return "sonnet" if "opus" in (used or "").lower() else "opus"


def read_answer(text: str) -> list[str] | None:
    """The faults, [] for none, None when the answer says neither: that is "not checked", never "fine"."""
    found = findings(text)
    if found:
        return found
    return [] if re.search(r"\bNOTHING FOUND\b", text or "") else None
