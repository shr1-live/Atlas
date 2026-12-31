"""How well does a REAL model decide what a sentence means (P9-19)? The unit tests only prove the rules around the choice.

    python evals/intent_quality.py            the model of the AI service (ATLAS_LLM and its key from the environment)
    python evals/intent_quality.py --cli      Claude Code on this computer (its own sign-in, model haiku), no key needed

The sentences are made up. They stand only here: neither the prompt nor the web app knows them, except the owner's own one.
Exit code 1 when fewer than 90 of 100 are right, or when a question was taken for a build order.
"""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ai"))
from atlas_ai.service import intent  # noqa: E402

PAGES = ["Documents", "Code", "Setup", "Users", "Audit log", "AI quality", "Missing topics", "Security", "Apps"]
APPS = ["Sales dashboard", "Visitor log"]
# sentence, the right kind (or several that are all fine), and what must also be right
CASES: list[tuple[str, str, dict]] = [
    ("Attach the casual leave document. Can you prepare the leave dashboard for this in Angler and Net?", "build", {"tech": "Angular", "server": True, "from": "casual leave"}),
    ("can u make me smth to track my expnses", "build", {}),
    ("ek leave ka dashboard bana do react me", "build", {"tech": "React"}),
    ("yaar mujhe ek page chahiye jisme team ki chutti dikhe", "build", {}),
    ("what about a small tool where the team sees who is away?", "build", {}),
    ("is there any chance of getting a stock overview out of the inventory pdf", "build", {"from": "inventory"}),
    ("I uploaded the travel policy. It would help to see the limits as a page with charts.", "build", {"from": "travel policy"}),
    ("we could really use a birthday calendar for the office", "build", {}),
    ("bill me a dash bored for sails by month", "build", {}),
    ("puedes crear un panel de vacaciones para mi equipo", "build", {}),
    ("could a quiz about our security rules be made", "build", {}),
    ("why dont you create a simple meeting room planner", "build", {}),
    ("turn the holiday list into something clickable", "build", {}),
    ("a calculator for overtime pay, in vue please", "build", {"tech": "Vue"}),
    ("I want an app. It should show open invoices. Use react.", "build", {"tech": "React"}),
    ("would you mind putting together a visitor statistics page with a java backend", "build", {"server": True}),
    ("mujhe attendance ka tracker banake do na", "build", {}),
    ("game banao jisme bachche tables seekhe", "build", {}),
    ("How many casual leaves do I get?", "ask", {}),
    ("can u tell me the notice period", "ask", {}),
    ("can we build apps at home on the company laptop?", "ask", {}),
    ("who is allowed to create a dashboard", "ask", {}),
    ("is making a private app during work ok", "ask", {}),
    ("what does the policy say about developing own software", "ask", {}),
    ("mujhe kitni chutti milti hai", "ask", {}),
    ("chutti ke rules batao", "ask", {}),
    ("write me a summary of the travel policy", "ask", {}),
    ("make a list of all documents about safety", "ask", {}),
    ("prepare a mail to my manager about my leave", "ask", {}),
    ("dashboard access rules", "ask", {}),
    ("I lost my laptop, what now", "ask", {}),
    ("hello, how are you", "ask", {}),
    ("Attach the leave document. How many days are left for me?", "ask", {}),
    ("compare the leave policy with the travel policy", "ask", {}),
    ("was kostet eine Dienstreise maximal", "ask", {}),
    ("explain what angular is", "ask", {}),
    ("the app for expenses, who approves in it", "ask", {}),
    ("create a report about the incident for HR", "ask", {}),
    ("Do I need permission to build a tracker for my team?", "ask", {}),
    ("give me the main points of the handbook", "ask", {}),
    ("in the sales dashboard i also want to filter by city", "change", {"project": "Sales dashboard"}),
    ("visitor log me date ka column bhi daal do", "change", {"project": "Visitor log"}),
    ("the visitor log counts people twice", "change", {"project": "Visitor log"}),
    ("can u make the sales dashboard blue", "change", {"project": "Sales dashboard"}),
    ("sales dashbord needs a export to excel", "change", {"project": "Sales dashboard"}),
    ("the login in the talent pool project is broken, sort that out", "code", {}),
    ("write unit tests for the matching engine", "code", {}),
    ("checkout page of the shop crashes on empty cart, pls repair", "code", {}),
    ("talent pool repo me README update karo", "code", {}),
    ("refactor the approval service so that it is easier to read", "code", {}),
    ("it is too bright in here, make it dark", "command", {"command": "dark"}),
    ("take me to where the files are", "command", {"command": "go", "text": "Documents"}),
    ("anything happened while I was out?", "command", {"command": "briefing"}),
    ("did somebody try to break in", "command", {"command": "security"}),
    ("you talk too fast", "command", {"command": "slower"}),
    ("say that once more", "command", {"command": "repeat"}),
    ("where did you read that", "command", {"command": "sources"}),
    ("begin a fresh conversation", "command", {"command": "new-chat"}),
    ("which people have an account, open that page", "command", {"command": "go", "text": "Users"}),
    ("make it better", "question", {}),
    # P9-23, P9-24, from the owner's live use
    ("That said, give me the live dashboard when it is ready.", "command", {"command": "my-app"}),
    ("is my visitor log done, I want to see it", "command", {"command": "my-app"}),
    ("atlas should open a new chat", "command", {"command": "new-chat"}),
    ("I want to start fresh", "command", {"command": "new-chat"}),
]


def by_cli(text: str) -> str:
    exe = shutil.which("claude")
    if not exe:
        raise SystemExit("Claude Code is not installed.")
    with tempfile.TemporaryDirectory() as empty:          # an empty folder: no project rules get in; the prompt goes in as input
        # No plugins, no MCP servers, no settings: the same light start as Atlas Fixer (engines.py). Without it each start takes a minute.
        r = subprocess.run([exe, "-p", "--model", "haiku", "--tools", "", "--setting-sources", "project", "--strict-mcp-config", "--no-session-persistence"],
                           input=intent.prompt(text, PAGES, APPS), cwd=empty, capture_output=True, text=True, encoding="utf-8", timeout=60)
    return r.stdout if r.returncode == 0 else f"exit {r.returncode}: {(r.stderr or r.stdout)[:200]}"


def by_service():
    import os

    from atlas_ai.service.main import build_models
    built = build_models(dict(os.environ))
    model = built[0] if isinstance(built, tuple) else built
    if model is None:
        raise SystemExit("No model: set ATLAS_LLM and its key, or use --cli.")
    return lambda text: model.generate(intent.prompt(text, PAGES, APPS), prompt_version=intent.PROMPT_VERSION, passages=(), deadline=time.monotonic() + 30).text


def right(got: dict, kind: str, more: dict) -> bool:
    return got["do"] == kind and all(v.lower() in str(got.get(k) or "").lower() if isinstance(v, str) else got.get(k) == v for k, v in more.items())


def main() -> int:
    ask = by_cli if "--cli" in sys.argv else by_service()
    t0 = time.monotonic()

    def one(case):
        try:
            raw = ask(case[0])
        except Exception as e:  # noqa: BLE001  one failed call is one wrong answer
            raw = f"{type(e).__name__}"
        got = intent.parse(raw, PAGES, APPS)
        return case, got, raw
    part = next((a.removeprefix("--first=") for a in sys.argv if a.startswith("--first=")), "")      # a short try before the whole run
    cases = CASES[:int(part)] if part else CASES
    with ThreadPoolExecutor(3) as pool:
        rows = list(pool.map(one, cases))
    good = sum(right(got, kind, more) for (_, kind, more), got, _ in rows)
    harm = [said for (said, kind, _), got, _ in rows if kind == "ask" and got["do"] in ("build", "change", "code")]
    for (said, kind, more), got, raw in rows:
        if not right(got, kind, more):
            print(f"WRONG  {said}\n       wanted {kind} {more}, got {json.dumps(got, ensure_ascii=False)}" + (f" from {raw[:160]!r}" if got["do"] is None else ""))
    print(f"{good} of {len(cases)} right, {len(harm)} questions taken for work, {time.monotonic() - t0:.0f} s, prompt {intent.PROMPT_VERSION}")
    return 0 if good >= 0.9 * len(cases) and not harm else 1


if __name__ == "__main__":
    raise SystemExit(main())
