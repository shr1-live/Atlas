"""The page for keys: only from this computer, only from itself, and no secret comes back out."""
import json
import re
import urllib.error
import urllib.request
from urllib.parse import urlencode

import pytest

from atlas_fixer import agenda, voice
from conftest import ORIGIN


@pytest.fixture
def s(make_api, monkeypatch):
    monkeypatch.setattr("atlas_fixer.server.QualityLink.start", lambda self: None)          # it would ask the real GitHub
    api = make_api()

    def ask(form=None, origin="self", host=None, **headers):
        h = {**headers}
        if form is not None and origin:
            h["Origin"] = api.base if origin == "self" else origin
        if host:
            h["Host"] = host
        req = urllib.request.Request(api.base + "/setup", urlencode(form).encode() if form is not None else None, h)
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, r.read().decode(), dict(r.headers)
        except urllib.error.HTTPError as e:
            return e.code, e.read().decode(), dict(e.headers)
    api.ask = ask
    api.word = re.search(r'name="word" value="([^"]+)"', ask()[1]).group(1)
    api.home = api.srv.cfg.home
    return api


def test_no_other_page_can_read_frame_or_send_it(s):
    st, body, h = s.ask(None, **{"Origin": ORIGIN})
    assert st == 200 and "Access-Control-Allow-Origin" not in h and "frame-ancestors 'none'" in h["Content-Security-Policy"] and h["X-Frame-Options"] == "DENY" and h["Cache-Control"] == "no-store"
    assert "<script" not in body and s.srv.token not in body
    on = {"do": "computer-on", "word": s.word}
    for kw in ({"origin": ORIGIN}, {"origin": None}, {"origin": "null"}, {"Sec-Fetch-Site": "cross-site"}, {"Sec-Fetch-Site": "same-site"}):
        assert s.ask(on, **kw)[0] == 403
    assert s.ask(on, host="evil.example.com")[0] == 403
    assert s.ask({**on, "word": "guess"})[0] == 400 and s.ask({"do": "computer-on"})[0] == 400
    assert not (s.home / "computer.json").exists() and s.call("GET", "/v1/computer")[1]["on"] is False


def test_the_computer_on_and_off(s):
    assert "may control this computer now" in s.ask({"do": "computer-on", "word": s.word})[1] and s.call("GET", "/v1/computer")[1]["on"] is True
    s.ask({"do": "computer-off", "word": s.word})
    assert s.call("GET", "/v1/computer")[1]["on"] is False


def test_a_key_is_tried_kept_and_never_shown(s, monkeypatch):
    key = "k" * 32
    monkeypatch.setattr(voice, "call", lambda *a: json.dumps({"voices": [{"category": "premade"}]}).encode())
    assert s.ask({"do": "voice", "word": s.word, "key": "short"})[0] == 400
    st, body, _ = s.ask({"do": "voice", "word": s.word, "key": f" {key} "})
    assert st == 200 and "1 voices are ready" in body and key not in body and s.srv.voice.key() == key and key not in s.ask()[1]
    s.srv.doctor.heal()
    s.ask({"do": "voice-remove", "word": s.word})
    assert s.srv.voice.key() is None and not (s.home / "good" / "voice.json").exists()


def test_the_calendar(s, monkeypatch):
    monkeypatch.setattr(agenda, "fetch", lambda url: "BEGIN:VCALENDAR\nEND:VCALENDAR")
    url = "https://calendar.google.com/calendar/ical/x/private-abc/basic.ics"
    assert s.ask({"do": "calendar", "word": s.word, "ics": "https://evil.example.com/x.ics"})[0] == 400
    st, body, _ = s.ask({"do": "calendar", "word": s.word, "ics": url})
    assert st == 200 and "private-abc" not in body and json.loads((s.home / "calendar.json").read_text())["ics"] == url


CHAT = {"do": "chat", "server": "https://ai.example.com", "projects": "shop = https://github.com/me/shop\n\nblog=https://github.com/me/blog", "phone": "u-1\n"}


def test_chat_is_saved_shown_and_started(s, monkeypatch):
    started = []
    monkeypatch.setattr("atlas_fixer.server.ChatLink.start", lambda self: started.append(self.cfg))
    st, body, _ = s.ask({**CHAT, "word": s.word})
    assert st == 200 and len(started) == 1 and set(started[0]["projects"]) == {"shop", "blog"} and started[0]["phone"] == ["u-1"]
    assert "shop = https://github.com/me/shop" in body and "ATLAS_FIXER_KEY" in body
    raw = json.loads((s.home / "chat.json").read_text())
    raw["projects"]["shop"]["open_pr"] = "always"
    (s.home / "chat.json").write_text(json.dumps(raw))
    first = s.srv.chat
    s.ask({**CHAT, "word": s.word, "phone": ""})
    assert json.loads((s.home / "chat.json").read_text())["projects"]["shop"]["open_pr"] == "always" and first.stop.is_set() and len(started) == 2


def test_fixes_from_the_quality_page_are_off_until_the_owner_names_the_project(s, monkeypatch):
    monkeypatch.setattr("atlas_fixer.server.ChatLink.start", lambda self: None)
    allowed = lambda: {n for n, p in json.loads((s.home / "chat.json").read_text())["projects"].items() if p.get("quality_fix") is True}  # noqa: E731
    s.ask({**CHAT, "word": s.word})
    assert allowed() == set()
    st, body, _ = s.ask({**CHAT, "word": s.word, "fixes": "Shop\n"})
    assert st == 200 and allowed() == {"shop"} and "placeholder=\"shop\">shop</textarea>" in body
    st, body, _ = s.ask({**CHAT, "word": s.word, "fixes": "shop\nother"})
    assert st == 400 and "other" in body and allowed() == {"shop"}            # a wrong name changes nothing
    s.ask({**CHAT, "word": s.word, "fixes": ""})
    assert allowed() == set()


@pytest.mark.parametrize("bad", [{"projects": "shop https://github.com/me/shop"}, {"projects": "shop = C:/x"}, {"projects": "", "phone": ""}, {"server": "http://ai.example.com"}, {"projects": "<b>x</b> = <script>"}])
def test_wrong_words_change_nothing(s, bad):
    st, body, _ = s.ask({**CHAT, "word": s.word, **bad})
    assert st == 400 and not (s.home / "chat.json").exists() and "<script>" not in body


def test_a_form_that_is_too_large(s):
    assert s.ask({"do": "x" * 30000, "word": s.word})[0] == 413
