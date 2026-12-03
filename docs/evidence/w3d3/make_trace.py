"""Regenerate docs/evidence/w3d3/trace.fake.json and trace.fake.md from FAKE runs of the leave workflow.

Run from the repo root:  python -I docs/evidence/w3d3/make_trace.py
FakeModel and a fake Core (counts calls, can fail on demand). No network, no key, no database.
Four runs: (A) crash after the working-days call was saved, then resume with the same key;
(B) the balance call fails twice then works (retry shown in the trace); (C) missing dates, one
needs-input round, then done; (D) Core refuses (permanent), the run stops after one call.
Log lines are captured too. All values are synthetic.
"""
import io
import json
import logging
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "ai"))

from atlas_ai.leave import (CorePermanentError, CoreTransientError, LeaveConfig,  # noqa: E402
                            LeaveWorkflow, MemoryStore)
from atlas_ai.llm import FakeModel  # noqa: E402

TODAY = date(2026, 1, 5)


def form(**kw):
    d = {"leave_type": "annual", "start_date": "2026-01-12", "end_date": "2026-01-14",
         "half_day": False, "reason": "family trip"}
    d.update(kw)
    return json.dumps(d)


class FakeCore:
    def __init__(self, fail=None):
        self.calls = {"get_balance": 0, "get_working_days": 0, "get_calendar": 0}
        self.fail = {k: list(v) for k, v in (fail or {}).items()}

    def _go(self, name):
        self.calls[name] += 1
        if self.fail.get(name):
            raise self.fail[name].pop(0)

    def get_balance(self, year=None):
        self._go("get_balance")
        return {"annual_days_left": 10, "sick_days_left": 5}

    def get_working_days(self, start_date, end_date, half_day):
        self._go("get_working_days")
        return {"working_days": 3}

    def get_calendar(self, start_date, end_date):
        self._go("get_calendar")
        return {"events": []}


class Crash(BaseException):
    pass


class CrashingStore(MemoryStore):
    def __init__(self, crash_on):
        super().__init__()
        self.n, self.crash_on = 0, crash_on

    def save(self, key, state):
        super().save(key, state)
        self.n += 1
        if self.n == self.crash_on:
            raise Crash()


buf = io.StringIO()
h = logging.StreamHandler(buf)
h.setFormatter(logging.Formatter("%(levelname)s %(message)s"))
for name in ("atlas_ai.llm", "atlas_ai.leave"):
    lg = logging.getLogger(name)
    lg.addHandler(h)
    lg.setLevel(logging.INFO)

sleeps: list = []


def make(model, core, store):
    return LeaveWorkflow(model, core, store, config=LeaveConfig(), today=lambda: TODAY,
                         sleep=sleeps.append)


def section(title):
    buf.write(f"--- {title}\n")


# A: crash after the working-days call was saved, then resume (same key)
section("A crash and resume")
core_a, model_a, store_a = FakeCore(), FakeModel([form()]), CrashingStore(crash_on=4)
try:
    make(model_a, core_a, store_a).run("demo-key-1", "3 days leave from 12 January")
except Crash:
    pass
buf.write("(process killed after the working-days call was saved)\n")
final_a = make(model_a, core_a, store_a).run("demo-key-1", "3 days leave from 12 January")

# B: balance fails twice, then works
section("B retry then success")
sleeps.clear()
core_b = FakeCore(fail={"get_balance": [CoreTransientError(), CoreTransientError()]})
final_b = make(FakeModel([form()]), core_b, MemoryStore()).run("demo-key-2", "3 days from 12 January")
sleeps_b = list(sleeps)

# C: missing dates, one needs-input round, then done
section("C needs input once")
model_c = FakeModel([form(start_date=None, end_date=None), form()])
w_c = make(model_c, FakeCore(), MemoryStore())
first_c = w_c.run("demo-key-3", "I need some leave")
final_c = w_c.run("demo-key-3", "12 to 14 January")

# D: permanent refusal from Core
section("D permanent failure")
core_d = FakeCore(fail={"get_balance": [CorePermanentError()]})
final_d = make(FakeModel([form()]), core_d, MemoryStore()).run("demo-key-4", "3 days from 12 January")

out = ROOT / "docs" / "evidence" / "w3d3"
(out / "trace.fake.json").write_bytes((json.dumps({
    "note": "FAKE model and FAKE Core. Not a real run. Made by docs/evidence/w3d3/make_trace.py. "
            "Run A: process crash simulated, second run resumed from the checkpoint. "
            "Runs B, C, D: retry, needs-input round, permanent failure.",
    "A_crash_and_resume": {"core_calls": core_a.calls, "model_calls": model_a.calls, "final": final_a},
    "B_retry_then_success": {"core_calls": core_b.calls, "sleeps": sleeps_b, "final": final_b},
    "C_needs_input_once": {"first_reply_status": first_c["status"], "first_reply_question": first_c["question"],
                           "model_calls": model_c.calls, "final": final_c},
    "D_permanent_failure": {"core_calls": core_d.calls, "final": final_d},
}, indent=2) + "\n").encode("utf-8"))


def rows(st):
    return "\n".join(f"| {t['run']} | {t['node']} | {t['outcome']} | "
                     f"{t.get('call', '')} {t.get('attempt', '')} |".replace("  |", " |")
                     for t in st["trace"])


page = f"""# Fake trace: leave workflow (W3 D3)

FAKE MODEL AND FAKE CORE. Not a real Gemini run and not the real Core API. Made by `python -I docs/evidence/w3d3/make_trace.py`; the JSON twin is `trace.fake.json`. All values are synthetic.

## A. Crash after the working-days call, then resume (same key)

Model calls: {model_a.calls}. Core calls: {core_a.calls}. Final status: `{final_a['status']}`. Node runs: {final_a['node_runs']}. `saved`: {final_a['proposal']['saved']}.

| Run | Node | Outcome | Retry call and attempt |
|---|---|---|---|
{rows(final_a)}

## B. The balance call fails twice, then works

Core calls: {core_b.calls}. Sleeps between tries: {sleeps_b}. Final status: `{final_b['status']}`.

| Run | Node | Outcome | Retry call and attempt |
|---|---|---|---|
{rows(final_b)}

## C. Dates missing: one question, then done

First reply: `{first_c['status']}` ("{first_c['question']}"). Final status: `{final_c['status']}`, rounds {final_c['rounds']}, model calls {model_c.calls}.

| Run | Node | Outcome | Retry call and attempt |
|---|---|---|---|
{rows(final_c)}

## D. Core refuses (permanent): one call, no retry

Core calls: {core_d.calls}. Final status: `{final_d['status']}`, error code `{final_d['error']['code']}`, proposal: {final_d['proposal']}.

| Run | Node | Outcome | Retry call and attempt |
|---|---|---|---|
{rows(final_d)}

## Log lines of all four runs

A `leave_node` line per node and per Core retry, and a `model_call` line per model call. Fixed words and numbers only: the request text, the reason and Core data are never logged.

```text
{buf.getvalue().rstrip()}
```
"""
(out / "trace.fake.md").write_bytes(page.replace("\r\n", "\n").encode("utf-8"))
print(page)
