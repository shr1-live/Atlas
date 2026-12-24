"""Your day, from the private address of your own calendar (Google, Outlook.com and Microsoft 365 all offer one in "ICS" form).

You give the address once, at this computer, and it is not shown while you type:

    python -m atlas_fixer calendar add          (and "calendar remove")

It is a secret, like a password: who has it can read the calendar. So it is kept only in calendar.json in the Fixer folder, the page
never gets it, and no AI gets it or the events. Only reading is possible with it.
"""
from __future__ import annotations

import getpass
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta, timezone, tzinfo
from pathlib import Path
from urllib.parse import urlsplit

from . import store

HOSTS = ("calendar.google.com", "outlook.live.com", "outlook.office365.com", "outlook.office.com")
FRESH_S = 5 * 60
MAX_BYTES = 20_000_000
DAYS = ("MO", "TU", "WE", "TH", "FR", "SA", "SU")


class CalendarError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def good_address(url: str) -> bool:
    try:
        u = urlsplit(url)
        return u.scheme == "https" and u.hostname in HOSTS and not u.username and u.port in (None, 443) and len(url) < 2000 and u.path.lower().endswith(".ics")
    except ValueError:
        return False


# ---- reading the text form
def lines(text: str):
    for raw in re.sub(r"\r?\n[ \t]", "", text).splitlines():
        head, _, value = raw.partition(":")
        # a ":" can stand in a quoted parameter
        while head.count('"') % 2 and value:
            more, _, value = value.partition(":")
            head += ":" + more
        name, *params = head.split(";")
        yield name.upper(), {k.upper(): v.strip('"') for k, _, v in (p.partition("=") for p in params)}, value


def _offset(t: str) -> timedelta:
    m = re.fullmatch(r"([+-])(\d\d)(\d\d)(?:\d\d)?", t.strip())
    if not m:
        raise ValueError(t)
    d = timedelta(hours=int(m[2]), minutes=int(m[3]))
    return d if m[1] == "+" else -d


class Zone(tzinfo):
    """A time zone as the calendar file describes it (Windows has no list of zones for Python): one or two yearly switches."""

    def __init__(self, rules: list[tuple[datetime, timedelta, dict]]) -> None:
        self.rules = rules

    def utcoffset(self, d):
        if d is None:
            return None
        d = d.replace(tzinfo=None)
        best, off = None, None
        for start, offset, rule in self.rules:
            for year in (d.year, d.year - 1) if rule else (start.year,):
                at = _yearly(start, rule, year) if rule else start
                if at and at >= start and at <= d and (best is None or at > best):
                    best, off = at, offset
        return off if off is not None else self.rules[0][1]

    def dst(self, d):
        return timedelta(0)

    def tzname(self, d):
        return None


def _yearly(start: datetime, rule: dict, year: int) -> datetime | None:
    try:
        month = int(rule.get("BYMONTH", start.month))
        by = re.fullmatch(r"([+-]?\d)([A-Z]{2})", rule.get("BYDAY", ""))
        if not by:
            return start.replace(year=year, month=month)
        return datetime.combine(_nth(year, month, int(by[1]), DAYS.index(by[2])), start.time())
    except ValueError:
        return None


def _nth(year: int, month: int, n: int, weekday: int) -> date:
    """The 2nd Tuesday (2) or the last Sunday (-1) of a month. ValueError when there is none."""
    if n > 0:
        first = date(year, month, 1)
        d = first + timedelta(days=(weekday - first.weekday()) % 7 + 7 * (n - 1))
    else:
        last = (date(year + month // 12, month % 12 + 1, 1)) - timedelta(days=1)
        d = last - timedelta(days=(last.weekday() - weekday) % 7 - 7 * (n + 1))
    if d.month != month:
        raise ValueError("no such day")
    return d


def _rule(value: str) -> dict:
    return {k.upper(): v.upper() for k, _, v in (p.partition("=") for p in value.split(";")) if v}


def _when(value: str, params: dict, zones: dict[str, tzinfo], local: tzinfo):
    """A date (a whole day) or a moment with its zone. LookupError: the zone is not known."""
    value = value.strip()
    if len(value) == 8:
        return datetime.strptime(value, "%Y%m%d").date()
    d = datetime.strptime(value.rstrip("Z"), "%Y%m%dT%H%M%S")
    if value.endswith("Z"):
        return d.replace(tzinfo=timezone.utc)
    name = params.get("TZID")
    if not name:
        return d.replace(tzinfo=local)
    if name in zones:
        return d.replace(tzinfo=zones[name])
    try:
        from zoneinfo import ZoneInfo
        return d.replace(tzinfo=ZoneInfo(name))
    except Exception:  # noqa: BLE001  no such zone, or no list of zones on this computer
        raise LookupError(name) from None


def _text(v: str) -> str:
    return " ".join(re.sub(r"\\([,;\\nN])", lambda m: " " if m[1] in "nN" else m[1], v).split())[:200]


def parse(text: str, local: tzinfo) -> tuple[list[dict], int]:
    """(events, how many could not be understood)."""
    zones: dict[str, tzinfo] = {}
    events, bad = [], 0
    stack: list[str] = []
    tz, part, ev, raw = "", {}, {}, []
    rules: list = []
    for name, params, value in lines(text):
        if name == "BEGIN":
            stack.append(value.upper())
            if value.upper() == "VTIMEZONE":
                tz, rules = "", []
            elif value.upper() in ("STANDARD", "DAYLIGHT"):
                part = {}
            elif value.upper() == "VEVENT":
                ev, raw = {"skip": []}, []
        elif name == "END":
            what = stack.pop() if stack else ""
            if what in ("STANDARD", "DAYLIGHT"):
                try:
                    rules.append((datetime.strptime(part["DTSTART"][:15], "%Y%m%dT%H%M%S"), _offset(part["TZOFFSETTO"]), _rule(part.get("RRULE", ""))))
                except (KeyError, ValueError):
                    pass
            elif what == "VTIMEZONE" and tz and rules:
                zones[tz] = Zone(rules)
            elif what == "VEVENT":
                raw.append(ev)
                events.append(ev)
        elif stack[-1:] == ["VTIMEZONE"] and name == "TZID":
            tz = value
        elif stack[-1:] and stack[-1] in ("STANDARD", "DAYLIGHT"):
            part[name] = value
        elif stack[-1:] == ["VEVENT"]:
            if name in ("SUMMARY", "LOCATION"):
                ev[name] = _text(value)
            elif name in ("DTSTART", "DTEND", "RECURRENCE-ID"):
                ev[name] = (value, params)
            elif name == "EXDATE":
                ev["skip"] += [(v, params) for v in value.split(",")]
            elif name in ("RRULE", "RDATE", "UID", "STATUS", "TRANSP", "DURATION"):
                ev[name] = value
    good = []
    for e in events:
        try:
            for k in ("DTSTART", "DTEND", "RECURRENCE-ID"):
                if k in e:
                    e[k] = _when(*e[k], zones, local)
            e["skip"] = [_when(*x, zones, local) for x in e["skip"]]
            e["DTSTART"]
            good.append(e)
        except (KeyError, ValueError, LookupError):
            bad += 1
    return good, bad


def _starts(first, rule: dict, until_day: date):
    """The days or moments of a series, in order, up to `until_day`. ValueError for a rule this small reader does not know."""
    known = {"FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTHDAY", "BYMONTH", "WKST"}
    if set(rule) - known or rule.get("FREQ") not in ("DAILY", "WEEKLY", "MONTHLY", "YEARLY"):
        raise ValueError("rule")
    step, left = max(1, int(rule.get("INTERVAL", 1))), int(rule.get("COUNT", 10 ** 9))
    end = None
    if "UNTIL" in rule:
        end = datetime.strptime(rule["UNTIL"][:8], "%Y%m%d").date() if len(rule["UNTIL"]) == 8 else datetime.strptime(rule["UNTIL"].rstrip("Z"), "%Y%m%dT%H%M%S").replace(tzinfo=timezone.utc)
    whole = not isinstance(first, datetime)
    if isinstance(end, datetime) and "UNTIL" in rule and not rule["UNTIL"].endswith("Z") and not whole:
        end = end.replace(tzinfo=first.tzinfo)         # without Z it is the time of the event's own place
    d0 = first if whole else first.date()
    by = [re.fullmatch(r"([+-]?\d+)?([A-Z]{2})", x) for x in rule.get("BYDAY", "").split(",") if x]
    if not all(by):
        raise ValueError("rule")
    pairs = [(int(m[1]) if m[1] else 0, DAYS.index(m[2])) for m in by]      # type: ignore[index]
    months = [int(x) for x in rule.get("BYMONTH", "").split(",") if x]
    mdays = [int(x) for x in rule.get("BYMONTHDAY", "").split(",") if x]
    week = DAYS.index(rule.get("WKST", "MO"))
    if (rule["FREQ"] == "YEARLY" and (pairs or mdays) and not months) or (rule["FREQ"] in ("DAILY", "WEEKLY") and mdays) or (rule["FREQ"] in ("DAILY", "WEEKLY") and any(n for n, _ in pairs)):
        raise ValueError("rule")

    def in_month(y: int, m: int) -> list[date]:
        size = ((date(y + m // 12, m % 12 + 1, 1)) - date(y, m, 1)).days
        out = []
        if pairs:
            for n, wd in pairs:
                if n:
                    try:
                        out.append(_nth(y, m, n, wd))
                    except ValueError:
                        pass
                else:
                    out += [date(y, m, x) for x in range(1, size + 1) if date(y, m, x).weekday() == wd]
            if mdays:                                      # "Friday the 13th"
                out = [x for x in out if x.day in mdays or x.day - size - 1 in mdays]
        else:
            out = [date(y, m, x if x > 0 else size + 1 + x) for x in (mdays or [d0.day]) if 1 <= (x if x > 0 else size + 1 + x) <= size]
        return sorted(out)
    for n in range(0, 40_000):
        if rule["FREQ"] == "DAILY":
            days = [d0 + timedelta(days=n * step)]
            days = [x for x in days if (not pairs or x.weekday() in [w for _, w in pairs]) and (not months or x.month in months)]
            begin = d0 + timedelta(days=n * step)
        elif rule["FREQ"] == "WEEKLY":
            begin = d0 - timedelta(days=(d0.weekday() - week) % 7) + timedelta(weeks=n * step)
            days = sorted(begin + timedelta(days=(w - week) % 7) for w in ([w for _, w in pairs] or [d0.weekday()]))
            days = [x for x in days if not months or x.month in months]
        elif rule["FREQ"] == "MONTHLY":
            m = d0.month - 1 + n * step
            begin = date(d0.year + m // 12, m % 12 + 1, 1)
            days = in_month(begin.year, begin.month) if not months or begin.month in months else []
        else:
            begin = date(d0.year + n * step, 1, 1)
            days = sorted(x for m in (months or [d0.month]) for x in in_month(begin.year, m))
        if begin > until_day:
            return
        for x in days:
            if x < d0:
                continue
            at = x if whole else datetime.combine(x, first.timetz())
            if left <= 0 or x > until_day or (end is not None and ((x > end) if isinstance(end, date) and not isinstance(end, datetime) else (at > end if not whole else x > end.date()))):
                return
            left -= 1
            yield at


def on_day(events: list[dict], day: date, local: tzinfo) -> tuple[list[dict], int]:
    """What is on that day, in the order of the day, and how many series could not be understood."""
    begin = datetime(day.year, day.month, day.day, tzinfo=local)
    end = begin + timedelta(days=1)
    moved = {(e.get("UID"), _same(e["RECURRENCE-ID"])) for e in events if "RECURRENCE-ID" in e}
    out, bad = [], 0
    for e in events:
        if e.get("STATUS", "").upper() == "CANCELLED":
            continue
        first = e["DTSTART"]
        whole = not isinstance(first, datetime)
        try:
            long = _long(e, first, whole)
            if long > timedelta(days=366):
                raise ValueError("too long")
            if "RDATE" in e:                              # extra days that this small reader does not know
                raise ValueError("RDATE")
            if "RRULE" in e and "RECURRENCE-ID" not in e:
                skip = {_same(x) for x in e["skip"]}
                starts = [s for s in _starts(first, _rule(e["RRULE"]), day + timedelta(days=1)) if (s if whole else s.date()) >= day - timedelta(days=2) - long
                          and _same(s) not in skip and (e.get("UID"), _same(s)) not in moved]
            else:
                starts = [first]
        except (ValueError, OverflowError):
            bad += 1
            continue
        for s in starts:
            if whole:
                hit = s <= day < s + max(long, timedelta(days=1))
            else:
                hit = s < end and (s + long > begin or s >= begin)
            if hit:
                out.append({"what": e.get("SUMMARY") or "Busy", "where": e.get("LOCATION", ""), "all_day": whole,
                            "start": None if whole else int(s.timestamp()), "end": None if whole else int((s + long).timestamp())})
    return sorted(out, key=lambda x: (not x["all_day"], x["start"] or 0)), bad


def _same(x):
    return x.astimezone(timezone.utc) if isinstance(x, datetime) else x


def _long(e: dict, first, whole: bool) -> timedelta:
    if "DTEND" in e and isinstance(e["DTEND"], datetime) != whole:
        return max(timedelta(0), e["DTEND"] - first)
    m = re.fullmatch(r"P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?", e.get("DURATION", ""))
    return timedelta(weeks=int(m[1] or 0), days=int(m[2] or 0), hours=int(m[3] or 0), minutes=int(m[4] or 0)) if m else timedelta(days=1 if whole else 0)


# ---- the calendar of this person
class _SameHost(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return super().redirect_request(req, fp, code, msg, headers, newurl) if urlsplit(newurl).scheme == "https" and urlsplit(newurl).hostname in HOSTS else None


def fetch(url: str) -> str:
    with urllib.request.build_opener(_SameHost).open(urllib.request.Request(url, headers={"User-Agent": "AtlasFixer"}), timeout=20) as r:
        data = r.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("too large")
    text = data.decode("utf-8", "replace")
    if "BEGIN:VCALENDAR" not in text[:200]:
        raise ValueError("no calendar")
    return text


class Calendar:
    def __init__(self, home: Path) -> None:
        self.file = home / "calendar.json"
        self._lock = threading.Lock()
        self._kept: tuple[float, str, list[dict], int] | None = None

    def address(self) -> str | None:
        try:
            url = json.loads(self.file.read_text("utf-8")).get("ics")
            return url if isinstance(url, str) and good_address(url) else None
        except (OSError, ValueError, AttributeError):
            return None

    def day(self, plus=0) -> dict:
        """{"on": False} without a calendar. Times are seconds since 1970."""
        if plus not in (0, 1) or isinstance(plus, bool):
            raise CalendarError(400, "bad_day", "Only today and tomorrow.")
        url = self.address()
        if not url:
            return {"on": False, "events": [], "missed": 0}
        local = datetime.now().astimezone().tzinfo or timezone.utc
        with self._lock:
            if not self._kept or self._kept[1] != url or time.monotonic() - self._kept[0] > FRESH_S:
                try:
                    events, bad = parse(fetch(url), local)
                except Exception as e:  # noqa: BLE001  whatever it is: its words can hold the secret address, so they end here
                    gone = isinstance(e, urllib.error.HTTPError) and e.code in (401, 403, 404, 410)
                    raise CalendarError(502, "no_calendar", "The address of your calendar does not work any more. Add it again at the computer." if gone else "I could not read your calendar now.") from None
                self._kept = (time.monotonic(), url, events, bad)
            _, _, events, bad = self._kept
        found, odd = on_day(events, (datetime.now() + timedelta(days=plus)).date(), local)
        return {"on": True, "events": found[:50], "missed": bad + odd}


def command(home: Path, words: list[str], ask=getpass.getpass) -> int:
    """python -m atlas_fixer calendar add | remove"""
    if words == ["remove"]:
        store.forget(home, "calendar.json")
        print("The calendar is removed.")
        return 0
    if words != ["add"]:
        print("Use: python -m atlas_fixer calendar add     or     calendar remove", file=sys.stderr)
        return 2
    ok, say = save(home, ask("Paste the private ICS address of your calendar (you will not see it), then press Enter: ").strip())
    print(say, file=sys.stdout if ok else sys.stderr)
    return 0 if ok else 1


def save(home: Path, url: str) -> tuple[bool, str]:
    """Reads the calendar once, then keeps its address. (saved, what to say)"""
    url = url.replace("webcal://", "https://", 1)
    if not good_address(url):
        return False, "That is no ICS address of Google Calendar or Outlook. Nothing was saved."
    try:
        n = len(parse(fetch(url), timezone.utc)[0])
    except (urllib.error.URLError, OSError, ValueError):
        return False, "That address did not answer with a calendar. Nothing was saved."
    home.mkdir(parents=True, exist_ok=True)
    with os.fdopen(os.open(home / "calendar.json", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as out:
        json.dump({"ics": url}, out)
    return True, f"Saved. The calendar has {n} entries. Atlas can read your day now, nothing else."
