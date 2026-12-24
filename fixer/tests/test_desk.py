"""The screen, typing, the calendar and the phone. No Windows, no internet and no real Claude here."""
import json
import zlib
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from atlas_fixer import agenda, computer, desk as desk_module, phone
from atlas_fixer.agenda import Calendar, CalendarError, on_day, parse
from atlas_fixer.computer import ComputerError
from atlas_fixer.desk import Desk, png
from test_computer import pc  # noqa: F401


class Claude:
    def __init__(self, said="It says the disk is full."):
        self.said, self.seen = said, []

    def probe(self):
        return {"id": "claude", "available": self.said is not None}

    def run(self, ctx):
        self.seen.append((ctx.task, ctx.read_only, sorted(p.name for p in ctx.root.iterdir())))
        return self.said


class Screen:
    def __init__(self, stays=99, front=True):
        self.typed, self.stays, self.ok = "", stays, front

    def picture(self):
        return png(2, 1, b"\x01\x02\x03\x00\x04\x05\x06\x00")

    def front(self, h):
        return self.ok

    def in_front(self, h):
        self.stays -= 1
        return self.stays >= 0

    def keys(self, t):
        self.typed += t
        return len(t)


@pytest.fixture
def desk(pc, tmp_path, monkeypatch):  # noqa: F811
    monkeypatch.setattr(desk_module, "WAIT_S", 0)
    return Desk(pc, SimpleNamespace(claude=Claude()), tmp_path / "work", Screen())


def code(f, *a):
    with pytest.raises((ComputerError, CalendarError)) as e:
        f(*a)
    return e.value.code


def test_the_picture_is_a_real_png():
    p = png(2, 1, b"\x01\x02\x03\x00\x04\x05\x06\x00")
    assert p.startswith(b"\x89PNG") and zlib.decompress(p[p.index(b"IDAT") + 4:-16]) == b"\x00\x03\x02\x01\x06\x05\x04"


def test_look_needs_a_yes_and_keeps_nothing(desk):
    assert code(desk.look, "what is this error", False) == "needs_yes" and code(desk.look, "what is this error", "yes") == "needs_yes"
    assert desk.look("what is this error", True) == "It says the disk is full."
    task, read_only, files = desk.manager.claude.seen[0]
    assert "what is this error" in task and read_only is True and files == ["screen.png"] and list(desk.workdir.iterdir()) == []
    assert code(desk.look, "", True) == "bad_question"
    desk.manager.claude.said = None
    assert code(desk.look, "what is it", True) == "no_claude"
    computer.switch(desk.pc.home, False)
    assert code(desk.look, "what is it", True) == "computer_off"


def test_typing(desk):
    assert code(desk.type, "hi", "word", False) == "needs_yes"
    assert "I did not press Enter" in desk.type("Hello Raj,\nthe report\tis ready.\r\n", "word", True) and desk.screen.typed == "Hello Raj, the report is ready."
    assert code(desk.type, "hi", "excel", True) == "not_open"
    desk.pc.sys.open += [(8, "Windows PowerShell"), (9, "Bitwarden"), (10, "a - Notepad"), (11, "b - Notepad"), (12, "Sign in - Edge"), (13, "me@box: ~ - Bash")]
    assert [code(desk.type, "hi", w, True) for w in ("powershell", "bitwarden", "notepad", "edge")] == ["not_there", "not_there", "several", "not_there"]
    for t in ("my password is tiger", "4111 1111 1111 1111", "the OTP is 4432", "ghp_abcdefghijklmnop1234"):
        assert code(desk.type, t, "word", True) == "secret"
    assert "I typed" in desk.type("hi", "Microsoft Word", True)
    assert code(desk.type, "x" * 1501, "word", True) == "bad_text"


def test_typing_stops_when_another_window_comes(desk):
    desk.screen = Screen(stays=1)
    with pytest.raises(ComputerError, match="stopped after 40 letters"):
        desk.type("a" * 100, "word", True)
    assert len(desk.screen.typed) == 40
    desk.screen = Screen(front=False)
    assert code(desk.type, "hi", "word", True) == "not_in_front" and desk.screen.typed == ""


def test_a_mail_is_only_words(desk):
    desk.manager.claude.said = "Subject: The report is late\n\nHi Raj,\nit comes on [date]."
    assert desk.draft("tell Raj the report is late") == {"subject": "The report is late", "text": "Hi Raj,\nit comes on [date]."}
    desk.manager.claude.said = "no"
    assert code(desk.draft, "tell Raj") == "claude"


# ---- calendar
IST = timezone(timedelta(hours=5, minutes=30))


def ics(*events, zone=""):
    return "BEGIN:VCALENDAR\r\n" + zone + "".join("BEGIN:VEVENT\r\n" + e.replace("|", "\r\n") + "\r\nEND:VEVENT\r\n" for e in events) + "END:VCALENDAR\r\n"


def titles(text, day, local=IST):
    ev, bad = parse(text, local)
    out, odd = on_day(ev, day, local)
    return [(e["what"], None if e["all_day"] else datetime.fromtimestamp(e["start"], local).strftime("%H:%M")) for e in out], bad + odd


T = date(2026, 12, 24)                                                     # a Thursday


@pytest.mark.parametrize("event,want", [
    ("SUMMARY:A|DTSTART:20261224T043000Z|DTEND:20261224T050000Z", [("A", "10:00")]),
    ("SUMMARY:A|DTSTART;TZID=Asia/Kolkata:20261224T100000|DTEND;TZID=Asia/Kolkata:20261224T110000", [("A", "10:00")]),
    ("SUMMARY:A|DTSTART;VALUE=DATE:20261224|DTEND;VALUE=DATE:20261225", [("A", None)]),
    ("SUMMARY:A|DTSTART;VALUE=DATE:20261220|DTEND;VALUE=DATE:20261224", []),
    ("SUMMARY:Long\\, very\r\n  long|DTSTART:20261223T200000Z|DTEND:20261224T020000Z", [("Long, very long", "01:30")]),
    ("SUMMARY:A|DTSTART:20261201T043000Z|DURATION:PT30M|RRULE:FREQ=WEEKLY;BYDAY=TU,TH", [("A", "10:00")]),
    ("SUMMARY:A|DTSTART:20261201T043000Z|RRULE:FREQ=WEEKLY;BYDAY=TU", []),
    ("SUMMARY:A|DTSTART:20261201T043000Z|RRULE:FREQ=WEEKLY;BYDAY=TU,TH|EXDATE:20261224T043000Z", []),
    ("SUMMARY:A|DTSTART:20261210T043000Z|RRULE:FREQ=WEEKLY;INTERVAL=2", [("A", "10:00")]),
    ("SUMMARY:A|DTSTART:20261203T043000Z|RRULE:FREQ=WEEKLY;INTERVAL=2", []),
    ("SUMMARY:A|DTSTART:20261201T043000Z|RRULE:FREQ=DAILY;COUNT=24", [("A", "10:00")]),
    ("SUMMARY:A|DTSTART:20261201T043000Z|RRULE:FREQ=DAILY;COUNT=23", []),
    ("SUMMARY:A|DTSTART:20261201T043000Z|RRULE:FREQ=DAILY;UNTIL=20261224T000000Z", []),
    ("SUMMARY:A|DTSTART:20261201T043000Z|RRULE:FREQ=DAILY;UNTIL=20261224T043000Z", [("A", "10:00")]),
    ("SUMMARY:A|DTSTART:20260122T043000Z|RRULE:FREQ=MONTHLY;BYDAY=4TH", [("A", "10:00")]),
    ("SUMMARY:A|DTSTART:20260129T043000Z|RRULE:FREQ=MONTHLY;BYDAY=-1TH", []),
    ("SUMMARY:A|DTSTART:20260124T043000Z|RRULE:FREQ=MONTHLY", [("A", "10:00")]),
    ("SUMMARY:Birthday|DTSTART;VALUE=DATE:19901224|RRULE:FREQ=YEARLY", [("Birthday", None)]),
    ("SUMMARY:A|DTSTART:20261224T043000Z|STATUS:CANCELLED", []),
    ("SUMMARY:A|DTSTART:20260124T043000Z|RRULE:FREQ=MONTHLY;BYDAY=TH;BYMONTHDAY=24", [("A", "10:00")]),
    ("SUMMARY:A|DTSTART:20260124T043000Z|RRULE:FREQ=MONTHLY;BYDAY=TH;BYMONTHDAY=13", []),
    ("SUMMARY:A|DTSTART:20261201T100000|RRULE:FREQ=DAILY;UNTIL=20261224T100000", [("A", "10:00")]),
])
def test_what_is_on_a_day(event, want):
    assert titles(ics(event), T) == (want, 0)


def test_a_moved_meeting_is_told_once():
    a = "UID:x|SUMMARY:Standup|DTSTART:20261201T043000Z|RRULE:FREQ=DAILY"
    b = "UID:x|SUMMARY:Standup, later|RECURRENCE-ID:20261224T043000Z|DTSTART:20261224T063000Z"
    assert titles(ics(a, b), T) == ([("Standup, later", "12:00")], 0)


def test_the_zone_in_the_file_is_used_also_in_summer():
    berlin = ("BEGIN:VTIMEZONE\r\nTZID:Own Berlin\r\nBEGIN:STANDARD\r\nDTSTART:16010101T030000\r\nTZOFFSETFROM:+0200\r\nTZOFFSETTO:+0100\r\nRRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=10\r\nEND:STANDARD\r\n"
              "BEGIN:DAYLIGHT\r\nDTSTART:16010101T020000\r\nTZOFFSETFROM:+0100\r\nTZOFFSETTO:+0200\r\nRRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=3\r\nEND:DAYLIGHT\r\nEND:VTIMEZONE\r\n")
    e = "SUMMARY:A|DTSTART;TZID=Own Berlin:20260105T090000|RRULE:FREQ=DAILY"
    assert titles(ics(e, zone=berlin), date(2026, 12, 24))[0] == [("A", "13:30")] and titles(ics(e, zone=berlin), date(2026, 7, 1))[0] == [("A", "12:30")]


def test_what_is_not_understood_is_counted_not_guessed():
    assert titles(ics("SUMMARY:A|DTSTART;TZID=Mars/Base:20261224T100000", "SUMMARY:B|DTSTART:20261224T043000Z", "SUMMARY:C|DTSTART:20261201T043000Z|RRULE:FREQ=DAILY;BYSETPOS=2", "SUMMARY:D",
                      "SUMMARY:E|DTSTART:20261224T043000Z|DURATION:P9999999D", "SUMMARY:F|DTSTART:20260101T043000Z|RRULE:FREQ=YEARLY;BYDAY=TH", "SUMMARY:G|DTSTART:20261201T043000Z|RDATE:20261224T043000Z"), T) == ([("B", "10:00")], 6)


def test_the_address_is_a_secret(tmp_path, monkeypatch, capsys):
    url = "https://calendar.google.com/calendar/ical/me/private-abc123/basic.ics"
    for bad in ("http://calendar.google.com/a.ics", "https://evil.example/a.ics", "https://calendar.google.com.evil.example/a.ics", "https://u:p@calendar.google.com/a.ics", "x"):
        assert agenda.command(tmp_path, ["add"], ask=lambda _t, b=bad: b) == 1
    monkeypatch.setattr(agenda, "fetch", lambda u: ics("SUMMARY:Now|DTSTART:" + datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")))
    assert agenda.command(tmp_path, ["add"], ask=lambda _: url) == 0
    out = capsys.readouterr()
    assert "abc123" not in out.out + out.err
    c = Calendar(tmp_path)
    assert c.day()["on"] is True and c.day()["events"][0]["what"] == "Now" and "abc123" not in json.dumps(c.day())
    assert code(c.day, 7) == "bad_day"
    c._kept = None
    monkeypatch.setattr(agenda, "fetch", lambda u: (_ for _ in ()).throw(RuntimeError(u)))
    with pytest.raises(CalendarError) as e:
        c.day()
    assert "abc123" not in str(e.value) + repr(e.value.__cause__) and e.value.__suppress_context__
    p = phone.Phone(["me"], SimpleNamespace(claude=Claude(), ollama=Claude()), SimpleNamespace(home=tmp_path, sys=SimpleNamespace(works=True)), None, c, None)
    assert p.do({"by": "me", "op": "info", "body": {}})[0] == 200 and p.do({"by": "me", "op": "info", "body": {"agenda": True}})[0] == 502
    agenda.command(tmp_path, ["remove"])
    assert c.day() == {"on": False, "events": [], "missed": 0}


# ---- the phone
def test_the_phone_can_do_little_and_only_for_the_owner(make_api, tmp_path):
    api = make_api(projects=tmp_path / "p")
    s = api.srv
    computer.switch(s.cfg.home, True)
    s.computer.sys = SimpleNamespace(works=True, lock=lambda: True)
    p = phone.Phone(["me"], s.manager, s.computer, s.sites, s.agenda, s.cfg.projects)
    say = lambda op, body=None, by="me": p.do({"by": by, "op": op, "body": body or {}})  # noqa: E731
    assert say("sites") == (200, {"sites": []}) and say("projects")[1]["projects"] == [] and say("computer", {"action": "lock"}) == (200, {"say": "Locked."})
    status, r = say("sites", by="another-admin")
    assert status == 403 and '"phone": ["another-admin"]' in r["error"]["message"]
    for a in ("shutdown", "find-file", "open-file", "open-program", "screenshot", "recycle-file", None):
        assert say("computer", {"action": a, "yes": True})[1]["error"]["code"] == "not_from_phone"
    assert say("exec")[0] == 400 and say("job", {"id": "x"})[0] == 404 and say("build", {"title": ""})[0] == 400
    assert phone.Phone([], s.manager, s.computer, s.sites, s.agenda, s.cfg.projects).do({"by": "", "op": "sites", "body": {}})[0] == 403


def test_the_link_passes_an_order_on_and_asks_more_often(monkeypatch):
    from atlas_fixer.chat import ChatLink
    sent = []
    link = ChatLink({"server": "https://x", "projects": {}, "phone": ["me"]}, "k", None, phone=SimpleNamespace(do=lambda o: (200, {"ok": o["op"]})))
    link._post = lambda path, body=None: sent.append((path, body)) or ({"job": None, "orders": [{"id": "a", "op": "sites"}], "soon": True} if path.endswith("next") else None)
    link.once()
    import time
    time.sleep(0.2)
    assert link.soon is True and sent[1] == ("/v1/fixer/orders/a", {"status": 200, "answer": {"ok": "sites"}})


def test_the_routes(make_api, tmp_path):
    api = make_api()
    assert api.call("GET", "/v1/day")[1] == {"on": False, "events": [], "missed": 0}
    assert api.call("POST", "/v1/screen", {"question": "what is it", "yes": True})[1]["error"]["code"] == "computer_off"
    assert api.call("POST", "/v1/type", {"text": "x", "where": "word", "yes": True})[1]["error"]["code"] == "computer_off"
