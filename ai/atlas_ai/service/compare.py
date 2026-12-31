"""Compare: check up to five texts (applications, supplier offers, contracts) against one list of requirements.

It finds the place that proves each point. It does not decide: there is no score, no order and no recommendation, and nobody is rejected.
The model reads one text per call and must copy the words that prove its judgement. Code then checks them:
- the quote stands in the text, letter by letter (spaces, case and quote marks aside)
- a "yes" whose quote says no, or names fewer years than were asked, is not believed
- one sentence cannot prove everything: a quote counts for at most MAX_SAME requirements
What does not pass becomes "unclear": a person has to read it. Whether a real quote really proves the point is for the person too.
Sentences that look like orders to an AI are left out before the model reads the text, and the reader is told.
For people, requirements that name age, sex, religion, origin, family or health are not checked. That is a list of English words: it helps,
it is no proof, and the page says so. A name inside a text is read like the rest of it.
Nothing is stored, and no text is logged.
"""
from __future__ import annotations

import logging
import re
import threading
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from ..agent import sanitize
from ..llm import CallTimeout, ModelError, call_with_timeout
from . import guard, prompts
from .ask import answer_window_s, spends_daily_cap
from .auth import Caller
from .errors import ApiError
from .extract import extract_document, join_pages
from .injection import scan
from .intent import first_object, keylike

log = logging.getLogger("atlas_ai.service")
VERSION = "compare-v1"
MAX_ITEMS, MAX_TEXT = 5, 8_000
MAX_REQUIREMENTS, MAX_REQUIREMENT = 12, 200
MAX_BODY = 400_000              # five texts in any alphabet, as JSON
MAX_SAME = 3
MIN_WINDOW_S = 20.0            # a long text with twelve points needs more time than one answer
PER_DAY = 40                   # texts per person and day
MET = ("yes", "partly", "no", "not_stated")
WHAT = {"people": "The text is an application or a profile of a person. Judge only skills, experience, education and what is asked below.",
        "documents": "The text is a document, for example an offer, a contract or a report."}
# Not checked about people. A company may not choose by these in most countries, and an AI must not help with it.
_PROTECTED = re.compile(
    r"\b(?:age|aged|years? old|young|younger|youthful|elderly|date of birth|born (?:in|after|before)|under \d\d\b(?! ?%)|gender|sex|male|female|m[ae]n|wom[ae]n|lady|ladies|pregnan\w*|"
    r"married|unmarried|marital|single status|no children|childless|family (?:status|planning)|religio\w*|hindu|muslim|christian|jewish|sikh|buddhist|caste|ethnic\w*|"
    r"race(?! condition)|nationality|native speaker|national origin|skin colou?r|sexual\w*|disab(?:led|ility|ilities)|health(?:y| condition)|union member\w*|political\w*)\b", re.IGNORECASE)
_BULLET = re.compile(r"^\s*(?:[-*\u2022\u2013]|\(?\d{1,2}[.)])\s+")
_CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")
_SAME = str.maketrans({"\u2018": "'", "\u2019": "'", "\u201c": '"', "\u201d": '"', "\u2013": "-", "\u2014": "-", "\u00ad": None})
_AMOUNT = re.compile(r"(\d+(?:[.,]\d+)?)\s*\+?\s*(year|month|week|day|hour)", re.IGNORECASE)
# Here a smaller number is as good or better
_MOST = re.compile(r"\b(?:at most|not more than|no more than|no later than|maximum|max|up to|within|less than|fewer than|under|below|in \d+(?:[.,]\d+)? ?(?:year|month|week|day|hour)s?|"
                   r"or (?:less|fewer|faster|sooner|earlier|quicker))\b", re.IGNORECASE)
_BLOCK = re.compile(r"-----BEGIN .*?(?:-----END [^\n]*|\Z)", re.DOTALL)      # a private key: every line of it, not only the first


class Item(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=80)
    text: str = Field(min_length=1, max_length=MAX_TEXT)


class CompareBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["people", "documents"]
    requirements: str = Field(min_length=2, max_length=4_000)
    items: Annotated[list[Item], Field(min_length=1, max_length=MAX_ITEMS)]


def split_requirements(text: str) -> list[str]:
    """One per line. Too many or too long is said, never cut in silence."""
    lines = [" ".join(_BULLET.sub("", _CONTROL.sub(" ", x)).split()) for x in text.splitlines()]
    lines = list(dict.fromkeys(x for x in lines if re.search(r"\w", x)))
    if not lines:
        raise ApiError(422, "validation_error", "Write at least one requirement, one per line.")
    if len(lines) > MAX_REQUIREMENTS:
        raise ApiError(422, "too_many_requirements", f"These are {len(lines)} requirements. Atlas checks up to {MAX_REQUIREMENTS} at once.")
    if any(len(x) > MAX_REQUIREMENT for x in lines):
        raise ApiError(422, "requirement_too_long", f"Keep each requirement under {MAX_REQUIREMENT} characters, one per line.")
    return lines


def clean(text: str) -> tuple[str, list[str]]:
    """The text a model may read, and why something was left out: "orders" or "secrets"."""
    whole = _CONTROL.sub(" ", text)
    rest = _BLOCK.sub("", whole)
    lines = [x for x in rest.splitlines() if x.strip()]
    drop = {i for i, x in enumerate(lines) if keylike(x)}
    for i in range(len(lines) - 1):                # "password:" and the password on the next line
        if not drop & {i, i + 1} and keylike(f"{lines[i]} {lines[i + 1]}"):
            drop |= {i, i + 1}
    out, orders = sanitize("\n".join(x for i, x in enumerate(lines) if i not in drop))
    return out, [w for w, yes in (("orders", orders), ("secrets", bool(drop) or rest != whole)) if yes]


def _norm(text: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", text).translate(_SAME).casefold().split())


def _less(requirement: str, quote: str) -> bool:
    """"5 years" was asked and the quote has only "3 years"."""
    if _MOST.search(requirement):
        return False
    def by_unit(t: str) -> dict[str, float]:
        out: dict[str, float] = {}
        for n, unit in _AMOUNT.findall(t):
            out[unit.lower()] = max(out.get(unit.lower(), 0.0), float(n.replace(",", ".")))
        return out
    asked, has = by_unit(requirement), by_unit(quote)
    return any(u in has and has[u] < n for u, n in asked.items())


def check(raw: str, asked: dict[int, str], text: str) -> list[dict]:
    """What is left of the model's reply after code has looked at it: one entry for every requirement that was asked."""
    whole = _norm(text)
    got = first_object(raw, "results")
    said: dict[int, dict] = {}
    for r in got["results"] if got and isinstance(got["results"], list) else []:
        if isinstance(r, dict) and isinstance(r.get("n"), int) and r["n"] in asked:
            said.setdefault(r["n"], r)
    used: dict[str, int] = {}
    out = []
    for n, requirement in asked.items():
        r = said.get(n, {})
        met = r.get("met")
        quote = " ".join(r["quote"].split())[:300] if isinstance(r.get("quote"), str) else ""
        q = _norm(quote)
        if met == "not_stated":
            out.append({"n": n, "met": met, "quote": None})
            continue
        good = met in MET and len(re.sub(r"\W", "", q)) >= 2 and _stands(q, whole) and not scan(quote)
        if good:
            used[q] = used.get(q, 0) + 1
            good = used[q] <= MAX_SAME
        if good and met == "yes":
            turned = guard._denies(quote) != guard._denies(requirement) and not guard._TURNS & (set(guard._all(quote)) | set(guard._all(requirement)))
            good = not turned
            if good and _less(requirement, quote):
                met = "partly"
        out.append({"n": n, "met": met, "quote": quote} if good else {"n": n, "met": "unclear", "quote": None})
    return out


def _stands(q: str, whole: str) -> bool:
    """As whole words: "java" does not stand in "javascript"."""
    return re.search(rf"(?<!\w){re.escape(q)}(?!\w)", whole) is not None


def one(model, kind: str, asked: dict[int, str], item: Item, window_s: float) -> dict:
    """One text. Never raises for model problems: the others still count."""
    out: dict = {"name": " ".join(item.name.split()), "results": [], "left_out": [], "trouble": None, "provider": None}
    text, out["left_out"] = clean(item.text)
    if not re.search(r"\w", text):
        out["trouble"] = "empty"
        return out
    lines = "\n".join(f"{n}. {r}" for n, r in asked.items())
    # The name field is not sent: it proves nothing, and with people it must not play a part.
    prompt = prompts.fill(VERSION, what=WHAT[kind], requirements=lines, data=text)
    call = getattr(model, "generate_more", None) or getattr(model, "generate_text", model.generate)
    try:
        res = call_with_timeout(lambda: call(prompt, prompt_version=VERSION, deadline=time.monotonic() + window_s), window_s)
    except CallTimeout:
        out["trouble"] = "timeout"
    except ModelError as e:
        out["trouble"] = "key_rejected" if e.status in (401, 403) else "model_error"
    else:
        out["provider"] = res.meta.get("provider")
        out["results"] = check(res.text, asked, text)
    return out


def install(app: FastAPI, svc, *, caller_of, limited, model, default_id: str | None) -> None:
    s = svc.settings
    reading = threading.BoundedSemaphore(1)      # its own place: a person who compares files never blocks an upload to the documents

    @app.post("/v1/compare")
    async def compare(request: Request, c: Caller = Depends(caller_of)):
        limited(c, "compare", 6)
        try:                                     # read here and not by the framework: that would read the large body before the sign-in is checked
            body = CompareBody.model_validate_json(await request.body())
        except ValidationError as e:
            raise RequestValidationError(e.errors(include_input=False, include_context=False)) from None
        return await run_in_threadpool(work, body, request, c)

    def work(body: CompareBody, request: Request, c: Caller) -> dict:
        lines = split_requirements(body.requirements)
        asked = {n: r for n, r in enumerate(lines, start=1) if not (body.kind == "people" and _PROTECTED.search(_norm(r))) and not keylike(r) and not scan(r)}
        skipped = [n for n in range(1, len(lines) + 1) if n not in asked]
        base = {"requirements": lines, "not_checked": skipped, "items": [], "trouble": None}
        if not asked:
            return {**base, "trouble": "nothing_to_check"}
        if model is None:
            return {**base, "trouble": "no_model"}
        paid = [not spends_daily_cap(model) or svc.daily.try_take(f"compare:{c.user_id}", PER_DAY) for _ in body.items]
        window = max(MIN_WINDOW_S, answer_window_s(model, s))
        with ThreadPoolExecutor(max_workers=3) as pool:
            jobs = [pool.submit(one, model, body.kind, asked, x, window) if ok else None for x, ok in zip(body.items, paid)]
            items = [j.result() if j else {"name": x.name, "results": [], "left_out": [], "trouble": "quota", "provider": None}
                     for j, x in zip(jobs, body.items)]
        for x in items:
            x["provider"] = x["provider"] or (default_id if x["results"] else None)
        request.state.log.update(outcome="compared", hits=len(items))        # numbers only
        return {**base, "items": items}

    @app.post("/v1/compare/read")
    async def read_file(request: Request, c: Caller = Depends(caller_of)):
        """The text of one file (txt, md, pdf, docx), so it can be compared. The file is not kept."""
        limited(c, "compare_read", 5)
        form = await request.form(max_files=1, max_fields=1)
        try:
            up = form.get("file")
            if up is None or not hasattr(up, "read"):
                raise ApiError(422, "validation_error", "A file is required.")
            name = (up.filename or "").replace("\\", "/").rsplit("/", 1)[-1][:120]
            data = await up.read(s.max_file_bytes + 1)
        finally:
            await form.close()
        if len(data) > s.max_file_bytes:
            raise ApiError(413, "file_too_large", f"The file is larger than {s.max_file_bytes // 1_000_000} MB.")

        def text_of() -> str:
            if not reading.acquire(timeout=5):
                raise ApiError(429, "busy", "Atlas is reading another file. Try again in a minute.", headers={"Retry-After": "30"})
            try:
                return join_pages(extract_document(name, data, replace(s, ocr=False))[0])      # reading scans is slow: only for documents that are kept
            finally:
                reading.release()
        text = (await run_in_threadpool(text_of)).strip()
        return {"name": name.rsplit(".", 1)[0][:80] or "File", "text": text[:MAX_TEXT], "cut": len(text) > MAX_TEXT}
