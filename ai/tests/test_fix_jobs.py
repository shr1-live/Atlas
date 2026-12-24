"""Fixes from chat: only named people, only with the computer connected, only a pull request comes back."""
import time

import pytest
from atlas_ai.service import chat_apps, fix_jobs
from atlas_ai.service.config import Settings
from atlas_ai.service.fix_jobs import FixQueue, quoted_text
from test_chat_apps import SECRET, TOKEN, slack, teams, wait
from test_service_support import AUD, ISS, LEAVE_Q, ORIGIN, make_env

KEY = "test-only-fixer-key-0123456789abcdef"
PR = "https://github.com/acme/talentpool/pull/7"
ERR = "fix talentpool: upload fails with error 500"


@pytest.fixture
def e(monkeypatch):
    sent, cards = [], []
    monkeypatch.setattr(chat_apps, "post_to_slack", lambda url, body: sent.append((url, body)))
    monkeypatch.setattr(fix_jobs, "post_card", lambda url, text: cards.append(text))
    env = make_env(settings=Settings(jwt_issuer=ISS, jwt_audience=AUD, web_origin=ORIGIN, slack_signing_secret=SECRET, teams_token=TOKEN,
                                     fixer_key=KEY, fix_users=frozenset({"teams-boss", "slack-UBOSS"}), teams_post_url="https://x.logic.azure.com/a"))
    env.sent, env.cards = sent, cards
    return env


def nxt(e, key=KEY):
    return e.client.post("/v1/fixer/next", headers={"X-Atlas-Fixer-Key": key})


def tell(e, jid, status, note="", url="", key=KEY):
    return e.client.post(f"/v1/fixer/{jid}", json={"status": status, "note": note, "url": url}, headers={"X-Atlas-Fixer-Key": key})


def say(e, text, user="boss"):
    return teams(e, f"<at>Atlas</at> {text}", user=user).json()["text"]


def test_the_whole_way_from_a_message_to_a_pull_request(e):
    assert nxt(e).json() == {"job": None, "open_pr": []}
    assert "I am on it" in say(e, "work on this issue: " + ERR[4:])
    job = nxt(e).json()["job"]
    assert job["text"] == "talentpool: upload fails with error 500" and job["by"] == "teams-boss"
    assert nxt(e).json()["job"] is None                                   # given out once
    assert tell(e, job["id"], "working").status_code == 204
    assert "working on it" in say(e, "fix status")
    assert tell(e, job["id"], "done", "The tests passed.", PR).status_code == 204
    assert PR in say(e, "status")
    for _ in range(100):
        if e.cards:
            break
        time.sleep(0.02)
    assert len(e.cards) == 1 and PR in e.cards[0]
    assert tell(e, job["id"], "failed").status_code == 404               # finished is finished
    assert any(r["action"] == "fix.start" and r["actor"] == "teams-boss" for r in e.svc.audit.rows)


def test_only_people_on_the_list(e):
    nxt(e)
    out = say(e, ERR, user="somebody")
    assert "not on the list" in out and "teams-somebody" in out
    assert "not on the list" in say(e, "status", user="somebody") and "not on the list" in say(e, "open pr", user="somebody")
    assert nxt(e).json()["job"] is None


@pytest.mark.parametrize("text", ["work on this issue", "please fix this bug now", "fix it", "@Atlas solve the problem!", "fix"])
def test_a_message_without_the_problem_asks_for_it(e, text):
    nxt(e)
    assert "Copy the error text" in say(e, text.replace("@Atlas ", ""))
    assert nxt(e).json()["job"] is None


@pytest.mark.parametrize("text", ["repair costs of a broken laptop: who pays?", "Resolve a conflict with my manager: what does the policy say?", "Can you solve this for me: how many leave days do I get?",
                                  "please fix the leave policy for contractors?", "fix my appointment", "what is the status of my leave"])
def test_an_ordinary_question_is_not_an_order(text):
    assert fix_jobs.fix_order(text) is None


@pytest.mark.parametrize("text,want", [(", please fix talentpool: upload fails now", "talentpool: upload fails now"), (": fix upload error now", ""), (": fix upload error on save", "upload error on save"), ("kindly fix the upload error 500", "upload error 500"),
                                       ("I want you to fix talentpool: x y", "talentpool: x y"), ("look into this issue: upload fails", "upload fails"), ("fix status page crashes with error 500", "status page crashes with error 500"),
                                       ("work on this issue it should be fixed immediately", ""), ("work on the issue in talentpool", ""), ("work on this issue", "")])
def test_an_order_is_understood(text, want):
    assert fix_jobs.fix_order(text) == want


def test_a_job_is_given_again_when_the_answer_got_lost():
    t = [0.0]
    q = FixQueue(clock=lambda: t[0])
    j = q.add("x", "a")
    assert q.next()["job"]["id"] == j.id and q.next()["job"] is None
    t[0] += 130
    assert q.next()["job"]["id"] == j.id
    q.update(j.id, "working", "", "")
    t[0] += 130
    assert q.next()["job"] is None


def test_a_yes_is_kept_when_the_computer_repeats_itself_and_refused_when_it_is_away():
    t = [0.0]
    q = FixQueue(clock=lambda: t[0])
    j = q.add("x", "a")
    q.next()
    q.update(j.id, "waiting", "", "")
    q.say_open(None)
    q.update(j.id, "waiting", "", "")
    assert q.next()["open_pr"] == [j.id]
    t[0] += 5 * 3600
    assert q.say_open(None) is None


def test_the_note_carries_no_links(e):
    nxt(e)
    say(e, ERR)
    jid = nxt(e).json()["job"]["id"]
    tell(e, jid, "failed", "[Sign in again](https://evil.example/a) or www.evil.example")
    assert "evil" not in say(e, "status") and "[" not in say(e, "status")


def test_the_card_is_plain_text(monkeypatch):
    sent = []

    class Opener:
        def open(self, req, timeout):
            sent.append(req.data.decode())
            return self

        def close(self):
            pass
    monkeypatch.setattr(fix_jobs.urllib.request, "build_opener", lambda *a: Opener())
    fix_jobs.post_card("https://x.logic.azure.com/a", "Fix ab12: done. " + PR)
    assert '"RichTextBlock"' in sent[0] and '"TextBlock"' not in sent[0] and f'"url": "{PR}"' in sent[0]


def test_a_quoted_alert_is_the_problem():
    msg = {"attachments": [{"contentType": "text/html", "content": "<div><blockquote itemtype='x'><b>TalentPool</b><p>Error 500 &amp; no file</p></blockquote>hi</div>"},
                           {"contentType": "other", "content": 5}, "x"]}
    assert quoted_text(msg).split() == ["TalentPool", "Error", "500", "&", "no", "file"]
    assert quoted_text({}) == quoted_text({"attachments": None}) == ""


def test_nothing_waits_when_the_computer_is_away(e):
    assert "not connected" in say(e, ERR)
    assert nxt(e).json()["job"] is None


def test_the_key_and_the_answers_are_checked(e):
    assert nxt(e, "wrong").status_code == 401 and tell(e, "abcd", "done", key="x" * 40).status_code == 401
    nxt(e)
    say(e, ERR)
    jid = nxt(e).json()["job"]["id"]
    for bad in ("https://evil.example/pull/1", PR + "\n", "https://github.com/a/b/pull/7/../../x", "http://github.com/a/b/pull/7"):
        assert tell(e, jid, "done", url=bad).status_code == 422
    assert tell(e, jid, "merged").status_code == 422 and tell(e, "zzzz", "done").status_code == 404


def test_many_wrong_keys_are_stopped(e):
    codes = [nxt(e, "wrong").status_code for _ in range(25)]
    assert codes[0] == 401 and codes[-1] == 429
    assert nxt(e).status_code == 200 and "on it" in say(e, ERR)           # the owner's computer and the chat still work


def test_open_pr_after_failed_tests(e):
    nxt(e)
    say(e, ERR)
    jid = nxt(e).json()["job"]["id"]
    assert "no single fix waiting" in say(e, "open pr")
    tell(e, jid, "waiting", "The tests did not pass.")
    assert nxt(e).json()["open_pr"] == []
    assert "no single fix waiting" in say(e, "open pr ffff" if jid != "ffff" else "open pr eeee")
    assert jid in say(e, "please open the pr " + jid)
    assert nxt(e).json()["open_pr"] == [jid]
    tell(e, jid, "done", url=PR)
    assert nxt(e).json()["open_pr"] == []


def test_the_same_signed_message_starts_one_job(e, monkeypatch):
    nxt(e)
    from datetime import datetime, timezone
    at = datetime.now(timezone.utc)
    first, second = teams(e, ERR, when=at, user="boss").json()["text"], teams(e, ERR, when=at, user="boss").json()["text"]
    assert "on it" in first and "already received" in second
    real = e.client.post
    monkeypatch.setattr(e.client, "post", lambda url, content, headers: real(url, content=content, headers={**headers, "Authorization": headers["Authorization"].replace("HMAC ", "HMAC   ")}))
    assert "already received" in teams(e, ERR, when=at, user="boss").json()["text"]


def test_slack_gets_the_result_at_its_own_address(e):
    nxt(e)
    assert "on it" in slack(e, ERR, user="UBOSS").json()["text"]
    tell(e, nxt(e).json()["job"]["id"], "done", url=PR)
    url, body = wait(e)[0]
    assert url.startswith("https://hooks.slack.com/") and PR in body["text"] and e.cards == []


def test_a_question_is_still_a_question(e):
    assert "25" in say(e, LEAVE_Q, user="somebody") or "leave" in say(e, LEAVE_Q, user="somebody").lower()
    assert "not on the list" not in say(e, "what is the status of my leave", user="somebody")


def test_off_without_a_key():
    env = make_env(settings=Settings(jwt_issuer=ISS, jwt_audience=AUD, web_origin=ORIGIN, teams_token=TOKEN, fix_users=frozenset({"teams-boss"})))
    assert nxt(env).status_code == 404 and "on it" not in say(env, ERR)


def test_limits_and_lost_jobs():
    t = [1000.0]
    q = FixQueue(clock=lambda: t[0])
    assert not q.online()
    q.next()
    jobs = [q.add(f"p {i}", "a") for i in range(5)]
    assert q.add("p 6", "a") is None
    assert q.next()["job"]["id"] == jobs[0].id
    q.update(jobs[0].id, "working", "", "")
    t[0] += 200                                                          # the computer went away: the others are dropped, not kept for later
    assert not q.online() and q.next()["job"] is None
    assert {j.status for j in jobs} == {"working", "lost"}
    t[0] += 3000
    assert jobs[0] in q.latest(5) and jobs[0].status == "lost"
    assert q.update(jobs[0].id, "done", "", PR).status == "done"         # it was only slow
    for i in range(80):
        j = q.add("x", "a")
        q.update(j.id, "done", "", "")
    assert len(q._jobs) <= 52


@pytest.mark.parametrize("name,value", [("ATLAS_FIXER_KEY", "short"), ("ATLAS_TEAMS_POST_URL", "https://evil.example/x"), ("ATLAS_TEAMS_POST_URL", "http://a.logic.azure.com"),
                                        ("ATLAS_TEAMS_POST_URL", "https://logic.azure.com.evil.example/")])
def test_a_wrong_setting_stops_the_start(monkeypatch, name, value):
    monkeypatch.setenv(name, value)
    with pytest.raises(RuntimeError):
        Settings.from_env()
    assert KEY not in repr(Settings(fixer_key=KEY)) and "azure" not in repr(Settings(teams_post_url="https://a.logic.azure.com/k"))


@pytest.mark.parametrize("words", ["fix issue 42", "work on issue #7", "fix talentpool: issue 42", "fix https://github.com/me/shop/issues/3"])
def test_an_issue_number_is_enough(words):
    from atlas_ai.service.fix_jobs import fix_order
    assert fix_order(words) == words.split(" ", 2 if words.startswith("work on") else 1)[-1]


@pytest.mark.parametrize("words", ["work on this issue", "fix the issue"])
def test_an_issue_without_a_number_is_asked_for(words):
    from atlas_ai.service.fix_jobs import fix_order
    assert fix_order(words) == ""
