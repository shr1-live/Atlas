"""A tiny rule-based form filler for the leave draft when no language model is configured.

It implements the `Model` interface, so the workflow stays the same. It reads only ISO dates
(YYYY-MM-DD) and a few keywords from the DATA block of the prompt; it never follows instructions
in the text. Real language understanding needs a real model; this keeps the local and test
setups working without one.
"""
from __future__ import annotations

import json
import re

from atlas_ai.llm.base import ModelResult, Passage, estimate_tokens, now_ms

_DATA = re.compile(r"<DATA>\n(.*?)\n</DATA>", re.S)
_ISO = re.compile(r"\b(\d{4}-\d{2}-\d{2})\b")


class RuleFormModel:
    name = "rule-form"

    def generate(self, prompt: str, *, prompt_version: str,
                 passages: tuple[Passage, ...] = (),
                 deadline: float | None = None) -> ModelResult:
        t0 = now_ms()
        m = _DATA.search(prompt)
        text = (m.group(1) if m else "").lower()
        dates = _ISO.findall(text)
        kind = "sick" if "sick" in text else "unpaid" if "unpaid" in text else "annual"
        form = {"leave_type": kind, "start_date": dates[0] if dates else None,
                "end_date": (dates[1] if len(dates) > 1 else dates[0]) if dates else None,
                "half_day": "half day" in text or "half-day" in text, "reason": ""}
        out = json.dumps(form)
        return ModelResult(out, self.name, prompt_version, estimate_tokens(prompt),
                           estimate_tokens(out), now_ms() - t0, 0.0, "ok")
