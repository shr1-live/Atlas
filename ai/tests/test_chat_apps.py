"""Slack and Teams: only signed messages, only documents for the whole company, answers only to Slack's own address."""
import base64
import hashlib
import hmac
import json
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode

import pytest
from atlas_ai.service import chat_apps
from atlas_ai.service.config import Settings
from test_service_support import AUD, ISS, LEAVE_Q, ORIGIN, make_env

SECRET = "test-only-signing-value"
TOKEN = base64.b64encode(b"test-only-teams-token-0123456789").decode()
URL = "https://hooks.slack.com/commands/T1/2/abc"


@pytest.fixture
def e(monkeypatch):
    sent = []
    monkeypatch.setattr(chat_apps, "post_to_slack", lambda url, body: sent.append((url, body)))
    env = make_env(settings=Settings(jwt_issuer=ISS, jwt_audience=AUD, web_origin=ORIGIN, slack_signing_secret=SECRET,
                                     teams_token=TOKEN, chat_daily_questions=5))
    env.sent = sent
    return env


def slack(e, text, at=None, secret=SECRET, url=URL, user="U1", tamper=b""):
    body = urlencode({"text": text, "user_id": user, "response_url": url}).encode()
    t = str(int(time.time() if at is None else at))
    sig = "v0=" + hmac.new(secret.encode(), b"v0:" + t.encode() + b":" + body, hashlib.sha256).hexdigest()
    return e.client.post("/v1/chat/slack", content=body + tamper, headers={
        "Content-Type": "application/x-www-form-urlencoded", "X-Slack-Request-Timestamp": t, "X-Slack-Signature": sig})


def wait(e, n=1):
    for _ in range(100):
        if len(e.sent) >= n:
            return e.sent
        time.sleep(0.03)
    raise AssertionError("no reply")


def teams(e, text, token=TOKEN, when=None, user="a-1"):
    body = json.dumps({"type": "message", "text": text, "from": {"aadObjectId": user},
                       "timestamp": (when or datetime.now(timezone.utc)).isoformat().replace("+00:00", "Z")}).encode()
    sig = base64.b64encode(hmac.new(base64.b64decode(token), body, hashlib.sha256).digest()).decode()
    return e.client.post("/v1/chat/teams", content=body, headers={"Authorization": f"HMAC {sig}", "Content-Type": "application/json"})


def test_the_example_from_the_slack_docs():
    body = (b"token=xyzz0WbapA4vBCDEFasx0q6G&team_id=T1DC2JH3J&team_domain=testteamnow&channel_id=G8PSS9T3V&channel_name=foobar"
            b"&user_id=U2CERLKJA&user_name=roadrunner&command=%2Fwebhook-collect&text=&response_url=https%3A%2F%2Fhooks.slack.com"
            b"%2Fcommands%2FT1DC2JH3J%2F397700885554%2F96rGlfmibIGlgcZRskXaIFfN&trigger_id=398738663015.47445629121."
            b"803a0bc887a14d10d2c447fce8b6703c")
    sig = "v0=a2114d57b48eac39b9ad189dd8316235a7b4a8d21a10bd27519666489c69b503"
    key = "8f742231b10e8888abcd99yyyzzz85a5"     # the published example value, not a secret
    assert chat_apps.slack_ok(key, body, "1531420618", sig, now=1531420620)
    assert not chat_apps.slack_ok(key, body, "1531420618", sig, now=1531420618 + 301)


def test_off_without_secrets():
    e = make_env()
    assert e.client.post("/v1/chat/slack").status_code == e.client.post("/v1/chat/teams").status_code == 404


def test_slack_answers_at_once_then_sends_the_answer(e):
    r = slack(e, LEAVE_Q)
    assert r.status_code == 200 and r.json()["response_type"] == "ephemeral" and "Looking" in r.json()["text"]
    url, body = wait(e)[0]
    assert url == URL and "25" in body["text"] and "Leave policy" in body["text"] and body["response_type"] == "ephemeral"


def test_a_copied_message_is_answered_once(e):
    now = time.time()
    slack(e, LEAVE_Q, at=now)
    assert "already sent" in slack(e, LEAVE_Q, at=now).json()["text"]
    wait(e)
    assert len(e.sent) == 1 and e.svc.stats_log.summary(7)["answered"] == 1


def test_busy_does_not_use_the_daily_count(e, monkeypatch):
    import threading
    go = threading.Event()
    real = e.store.search
    e.store.search = lambda *a, **k: go.wait(5) and real(*a, **k)
    for i in range(4):
        slack(e, LEAVE_Q, user=f"U{i}")
    assert "busy" in slack(e, LEAVE_Q, user="U9").json()["text"]
    go.set()
    wait(e, 4)
    assert "25" in teams(e, LEAVE_Q).json()["text"]        # the fifth of five


def test_no_department_documents_in_a_chat(e):
    q = "What are the published band names assistant specialist lead?"
    slack(e, q)
    assert "Specialist" not in wait(e)[0][1]["text"] and "whole company" in e.sent[0][1]["text"]
    assert "Specialist" not in teams(e, q).json()["text"]


@pytest.mark.parametrize("kw", [{"secret": "wrong"}, {"at": time.time() - 900}, {"at": time.time() + 900}, {"tamper": b"&text=x"}])
def test_slack_refuses_what_it_cannot_verify(e, kw):
    assert slack(e, LEAVE_Q, **kw).status_code == 401 and e.sent == []


@pytest.mark.parametrize("url", ["https://evil.example/x", "http://hooks.slack.com/x", "https://hooks.slack.com.evil.example/x",
                                 "https://hooks.slack.com@evil.example/", "http://127.0.0.1/", "https://hooks.slack.com:8443/x", ""])
def test_the_answer_goes_to_slack_only(e, url):
    assert "Ask a question" in slack(e, LEAVE_Q, url=url).json()["text"]
    time.sleep(0.05)
    assert e.sent == []


def test_markup_from_a_document_is_plain_text(e):
    from atlas_ai.service.store import new_record
    e.store.add(new_record("Zebra", "it", "org", ["Zebra rule: call <!channel> & wait."], sha256="z", filename="z", mime="m", uploaded_by="u"))
    slack(e, "zebra rule")
    assert "&lt;!channel&gt; &amp; wait" in wait(e)[0][1]["text"]


def test_teams_answers_from_the_documents(e):
    r = teams(e, f"<at>Atlas</at>&nbsp;{LEAVE_Q}\n")
    assert r.status_code == 200 and r.json()["type"] == "message" and "25" in r.json()["text"]
    assert "Ask a question" in teams(e, "<at>Atlas</at>").json()["text"]


def test_teams_refuses_what_it_cannot_verify(e):
    other = base64.b64encode(b"another-token-0123456789").decode()
    assert teams(e, LEAVE_Q, token=other).status_code == 401
    assert teams(e, LEAVE_Q, when=datetime.now(timezone.utc) - timedelta(minutes=10)).status_code == 401
    assert e.client.post("/v1/chat/teams", content=b"{}", headers={"Authorization": "Bearer x"}).status_code == 401


def test_daily_limit_for_all_chats_together(e):
    texts = [teams(e, LEAVE_Q, user=f"p{i}").json()["text"] for i in range(6)]
    assert "25" in texts[4] and "all its chat questions" in texts[5]


def test_a_broken_teams_token_stops_the_start(monkeypatch):
    monkeypatch.setenv("ATLAS_TEAMS_TOKEN", "not base64!")
    with pytest.raises(RuntimeError) as err:
        Settings.from_env()
    assert "not base64!" not in str(err.value)
    assert SECRET not in repr(Settings(slack_signing_secret=SECRET)) and TOKEN not in repr(Settings(teams_token=TOKEN))
