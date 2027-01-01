"""Quality: from a merged pull request to a defect that QA closed. The computer is played by the test through its real routes; no model runs here."""
import json
from datetime import timedelta

import pytest
from atlas_ai.service.people import FakePeople
from atlas_ai.service.quality import FIXES_PER_HOUR, LEASE, MAX_TRIES, MAX_WAIT, STEPS
from atlas_ai.service.rows import now
from test_service_support import AUD, ISS, ORIGIN, Settings, make_env

KEY = "k" * 40
REPO = "acme/shop"
# u-hr is QA, u-eng the developer, u-mgr has nothing to do with the project
PEOPLE = {"u-eng": ("Eva", True, "u-mgr"), "u-hr": ("Hana", True, None), "u-mgr": ("Max", True, None), "u-admin": ("Ada", True, None), "u-off": ("Olaf", False, None)}
DEFECT = {"title": "The total is wrong with two vouchers", "file": "src/cart.py", "line": 41, "severity": "high", "sure": True, "reason": "The second voucher is added, not taken off.",
          "steps": ["Add two vouchers", "Look at the total"]}


class World:
    def __init__(self):
        self.t = make_env(seed=False, people=FakePeople(PEOPLE), settings=Settings(jwt_issuer=ISS, jwt_audience=AUD, web_origin=ORIGIN, fixer_key=KEY))
        self.q, self.rows, self.org = self.t.client.app.state.quality, self.t.svc.rows, self.t.svc.settings.org_id

    def call(self, method, path, who="u-hr", code=200, **body):
        r = self.t.client.request(method, "/v1/quality" + path, json=body or None, headers=self.t.h(who))
        assert r.status_code == code, f"{r.status_code} {r.text}"
        return r.json() if r.content else None

    def computer(self, path, code=200, key=KEY, **body):
        r = self.t.client.post("/v1/fixer/quality" + path, json=body, headers={"X-Atlas-Fixer-Key": key})
        assert r.status_code == code, f"{r.status_code} {r.text}"
        return r.json() if r.content else None

    def next(self, fix=True, **kw):
        return self.computer("/next", projects=[{"repo": REPO, "branch": "main", "fix": fix}], **kw)

    def project(self, members=("u-eng",)):
        self.next()
        p = self.call("POST", "/projects", "u-admin", 201, name="Shop", repo=REPO, qa_user="u-hr", members=list(members))
        self.rows.change("qa_projects", self.org, p["id"], {"since": now() - timedelta(hours=1)})
        job = self.next()["job"]
        assert job["kind"] == "read"
        self.done(job, {"about": "A small shop", "areas": [{"name": "Cart", "what": "Adds up", "files": ["src/cart.py"]}], "tests": "pytest"})
        return p

    def done(self, job, result=None, ok=True, note="", code=204, later=""):
        self.computer(f"/jobs/{job['id']}", code, ok=ok, note=note, result=result or {}, later=later)

    def tasks(self, who="u-eng"):
        return self.t.client.get("/v1/team/tasks", headers=self.t.h(who)).json()

    def fix_of_eva(self, p, pr=9):
        """A defect with Eva, whose pull request waits for its merge."""
        return self.step(self.step(self.defect(p), "assign", person="u-eng"), "fixed", "u-eng", url=f"https://github.com/{REPO}/pull/{pr}")

    def merge(self, p, pr=7, url=None, **more):
        m = {"pr": pr, "title": "Vouchers", "url": url or f"https://github.com/{REPO}/pull/{pr}", "author": "eva", "merge_sha": "a" * 40, "merged_at": now().isoformat(), **more}
        return self.computer("/looked", project_id=p["id"], merged=[m])["new"]

    def defect(self, p, **more):
        self.merge(p)
        job = self.next()["job"]
        assert job["kind"] == "review" and job["body"]["pr"] == 7 and job["notes"]["about"] == "A small shop"
        self.done(job, {"summary": "Adds vouchers", "try_this": ["Use one voucher"], "defects": [{**DEFECT, **more}]})
        return self.one(self.call("GET", f"/projects/{p['id']}")["defects"][0]["id"])

    def one(self, did, who="u-hr"):
        return self.call("GET", f"/defects/{did}", who)

    def step(self, d, do, who="u-hr", code=200, **more):
        return self.call("POST", f"/defects/{d['id']}/step", who, code, rev=more.pop("rev", d["rev"]), do=do, **more)

    def notices(self, who="u-hr"):
        return [n["words"] for n in self.t.client.get("/v1/notices", headers=self.t.h(who)).json()["items"]]


@pytest.fixture
def w():
    return World()


# ---------- the whole way ----------
def test_from_a_merge_to_a_closed_defect_with_a_fix_by_atlas(w):
    p = w.project()
    d = w.defect(p)
    assert d["status"] == "found" and d["sure"] and d["line"] == 41 and d["review"]["pr"] == 7
    assert w.notices()[0] == "Shop: #7 Vouchers was merged, 1 possible defect."
    w.step(d, "fix")
    job = w.next()["job"]
    assert job["kind"] == "fix" and job["body"]["file"] == "src/cart.py"
    url = f"https://github.com/{REPO}/pull/8"
    w.done(job, {"url": url}, note="The tests passed.")
    d = w.one(d["id"])
    assert d["status"] == "fix_ready" and d["fix_url"] == url and "review and merge" in w.notices()[0]
    assert w.next()["watch"][0]["fixes"] == [url]
    assert w.merge(p, 8) == 1                                   # the fix is a merge like any other: it is reviewed too
    assert w.one(d["id"])["status"] == "checking"
    jobs = [w.next()["job"], w.next()["job"]]
    assert {j["kind"] for j in jobs} == {"check", "review"}
    w.done(next(j for j in jobs if j["kind"] == "check"), {"gone": "yes", "why": "The second voucher is taken off now."})
    d = w.one(d["id"])
    assert d["status"] == "ready" and "ready for your test" in w.notices()[0]
    assert w.step(d, "close", note="Tested with two vouchers")["status"] == "closed"
    assert [h["what"] for h in w.one(d["id"])["history"]] == ["found", "fix", "fix_url", "merged", "looks_gone", "close"]


def test_a_fix_by_a_developer_is_a_team_task_that_closes_itself(w):
    d = w.defect(w.project())
    d = w.step(d, "assign", person="u-eng", due="2027-02-01", note="Before the sale")
    tasks = lambda: w.t.client.get("/v1/team/tasks", headers=w.t.h("u-eng")).json()  # noqa: E731
    assert tasks()[0]["title"].startswith("Fix: The total") and "src/cart.py" not in tasks()[0]["details"] and tasks()[0]["due"] == "2027-02-01" and tasks()[0]["defect_id"] == d["id"]
    assert w.one(d["id"], "u-eng")["can"] == ["fixed"]
    w.step(d, "close", "u-eng", 403)
    d = w.step(d, "fixed", "u-eng", note="A minus was missing")
    assert d["status"] == "ready" and tasks()[0]["status"] == "done" and w.notices()[0].startswith("Eva fixed it, please test")
    d = w.step(d, "reopen", note="Still wrong with three")
    assert d["status"] == "found" and d["fixer"] is None and "opened this defect again" in w.notices("u-eng")[0]


def test_a_merge_without_defects_still_tells_qa_what_to_try(w):
    p = w.project()
    w.merge(p)
    w.done(w.next()["job"], {"summary": "Only words", "try_this": ["Open the page"], "defects": []})
    assert w.notices()[0] == "Shop: #7 Vouchers was merged, nothing found. See what to try."
    r = w.call("GET", f"/projects/{p['id']}")["reviews"][0]
    assert r["status"] == "done" and r["try_this"] == ["Open the page"] and r["defects"] == 0


def test_a_fix_that_does_not_fix_comes_back(w):
    p = w.project()
    d = w.step(w.defect(p), "assign", person="u-eng")
    d = w.step(d, "fixed", "u-eng", url=f"https://github.com/{REPO}/pull/9")
    assert d["status"] == "fix_ready"
    w.merge(p, 9)
    jobs = [w.next()["job"], w.next()["job"]]
    w.done(next(j for j in jobs if j["kind"] == "check"), {"gone": "no", "why": "The same line is unchanged."})
    d = w.one(d["id"])
    assert d["status"] == "found" and d["note"] == "The same line is unchanged."
    assert "still there" in w.notices()[0] and "still there" in w.notices("u-eng")[0]


@pytest.mark.parametrize("answer", [{"ok": False, "note": "The limit is reached."}, {"result": {"gone": "maybe"}}, {"result": {}}])
def test_a_check_without_a_clear_answer_never_says_fixed(w, answer):
    p = w.project()
    d = w.step(w.step(w.defect(p), "assign", person="u-eng"), "fixed", "u-eng", url=f"https://github.com/{REPO}/pull/9")
    w.merge(p, 9)
    jobs = [w.next()["job"], w.next()["job"]]
    w.done(next(j for j in jobs if j["kind"] == "check"), **answer)
    assert w.one(d["id"])["status"] == "ready" and "not sure" in w.notices()[0]
    assert w.one(d["id"])["history"][-1]["what"] == "not_checked"


def test_a_fix_closed_without_a_merge(w):
    p = w.project()
    d = w.step(w.step(w.defect(p), "assign", person="u-eng"), "fixed", "u-eng", url=f"https://github.com/{REPO}/pull/9")
    w.computer("/looked", project_id=p["id"], closed=[d["fix_url"]])
    assert w.one(d["id"])["status"] == "found" and "closed without a merge" in w.notices()[0]


def test_atlas_cannot_fix_it(w):
    d = w.step(w.defect(w.project()), "fix")
    w.done(w.next()["job"], ok=False, note="The tests did not pass.")
    d = w.one(d["id"])
    assert d["status"] == "found" and d["note"] == "The tests did not pass." and "give it to a person" in w.notices()[0]


def test_taking_a_fix_back_stops_the_job(w):
    d = w.step(w.defect(w.project()), "fix")
    job = w.next()["job"]
    w.step(d, "reopen", note="I do it myself")
    w.done(job, {"url": f"https://github.com/{REPO}/pull/8"})               # comes too late
    assert w.one(d["id"])["status"] == "found"


# ---------- who may do what ----------
def test_a_stranger_sees_no_project(w):
    p = w.project()
    d = w.defect(p)
    review = d["review"]["id"]
    assert w.call("GET", "", "u-mgr")["projects"] == []
    for path in (f"/projects/{p['id']}", f"/defects/{d['id']}", f"/reviews/{review}", f"/projects/{p['id']}/questions", "/projects/nonsense"):
        w.call("GET", path, "u-mgr", 404)
    w.step(d, "close", "u-mgr", 404)
    w.call("POST", f"/projects/{p['id']}/questions", "u-mgr", 404, text="Where is the cart?")
    w.call("POST", f"/projects/{p['id']}/defects", "u-mgr", 404, title="x")
    assert w.call("GET", f"/reviews/{review}", "u-eng")["defects"][0]["id"] == d["id"]


def test_only_an_admin_adds_changes_and_removes_projects(w):
    p = w.project()
    for who in ("u-hr", "u-eng", "u-mgr"):
        w.call("POST", "/projects", who, 403, name="x", repo=REPO, qa_user="u-hr")
        w.call("PATCH", f"/projects/{p['id']}", who, 403, name="x")
        w.call("DELETE", f"/projects/{p['id']}", who, 403)
    assert w.call("GET", "", "u-hr")["offers"] == []
    d = w.defect(p)
    w.call("DELETE", f"/projects/{p['id']}", "u-admin", 204)
    w.call("GET", f"/defects/{d['id']}", "u-admin", 404)


@pytest.mark.parametrize("do", [s for s, (_, who) in STEPS.items() if who == "qa"])
def test_a_member_cannot_take_the_steps_of_qa(w, do):
    w.step(w.defect(w.project()), do, "u-eng", 403, note="x", person="u-eng")


def test_every_step_only_from_its_own_states(w):
    d = w.defect(w.project())
    for do in ("fixed", "close", "reopen"):
        assert w.step(d, do, code=409, note="x")["error"]["code"] == "wrong_state"
    assert set(d["can"]) == {"fix", "assign", "reject"}
    w.step(d, "reject", code=422)                                           # without a reason
    d = w.step(d, "reject", note="It is meant to be so")
    assert d["status"] == "rejected" and w.one(d["id"])["can"] == ["reopen"]
    assert w.step(d, "close", code=409, rev=1)["error"]["code"] == "changed"


def test_a_fix_goes_only_to_a_member_with_an_account(w):
    d = w.defect(w.project())
    for who in ("u-mgr", "u-off", "nobody"):
        w.step(d, "assign", code=422, person=who)
    w.step(d, "assign", code=422)


@pytest.mark.parametrize("url", ["http://github.com/acme/shop/pull/1", "https://github.com/acme/other/pull/1", "javascript:alert(1)", "https://evil.example/acme/shop/pull/1"])
def test_the_address_of_a_fix_is_a_pull_request_of_this_project(w, url):
    d = w.step(w.defect(w.project()), "assign", person="u-eng")
    w.step(d, "fixed", "u-eng", 422, url=url)


# ---------- projects ----------
def test_only_what_the_computer_offers_can_be_added(w):
    r = w.call("POST", "/projects", "u-admin", 409, name="x", repo=REPO, qa_user="u-hr")
    assert "not connected" in r["error"]["message"]
    w.next()
    assert w.call("GET", "", "u-admin")["offers"] == [REPO]
    w.call("POST", "/projects", "u-admin", 409, name="x", repo="acme/secret", qa_user="u-hr")
    w.call("POST", "/projects", "u-admin", 422, name="x", repo=REPO, qa_user="u-off")
    w.call("POST", "/projects", "u-admin", 201, name="x", repo="ACME/Shop", qa_user="u-hr")
    w.call("POST", "/projects", "u-admin", 409, name="x", repo=REPO, qa_user="u-hr")
    assert w.call("GET", "", "u-admin")["offers"] == []


def test_the_state_of_a_project(w):
    w.next()
    p = w.call("POST", "/projects", "u-admin", 201, name="Shop", repo=REPO, qa_user="u-hr")
    assert p["state"] == "reading" and "QA person" in w.notices()[0]
    w.done(w.next()["job"], ok=False, note="GitHub did not answer.")
    got = w.call("GET", f"/projects/{p['id']}")
    assert got["state"] == "failed" and got["trouble"] == "GitHub did not answer."
    w.call("POST", f"/projects/{p['id']}/read", code=202)
    w.call("POST", f"/projects/{p['id']}/read", code=202)                   # a second click is not a second job
    w.done(w.next()["job"], {"about": "x"})
    assert w.next()["job"] is None and w.call("GET", f"/projects/{p['id']}")["state"] == "ready"


def test_a_new_qa_person_is_told(w):
    p = w.project()
    got = w.call("PATCH", f"/projects/{p['id']}", "u-admin", qa_user="u-eng", members=["u-hr", "u-eng", "u-hr"])
    assert got["qa_user"] == "u-eng" and got["members"] == ["u-hr"] and "now the QA person" in w.notices("u-eng")[0]


# ---------- the computer ----------
def test_the_computer_needs_the_key(w):
    p = w.project()
    for path, body in (("/next", {}), ("/looked", {"project_id": p["id"]}), (f"/jobs/{p['id']}", {"ok": True})):
        w.computer(path, 401, key="wrong", **body)


def test_without_a_key_there_are_no_routes_for_a_computer():
    t = make_env(seed=False)
    assert t.client.post("/v1/fixer/quality/next", json={}).status_code == 404
    assert t.client.get("/v1/quality", headers=t.h("u-admin")).json()["connected"] is False


def test_the_same_merge_twice_is_one_review(w):
    p = w.project()
    assert w.merge(p) == 1 and w.merge(p) == 0
    assert w.next()["job"]["kind"] == "review" and w.next()["job"] is None


@pytest.mark.parametrize("bad", [{"merged_at": "2020-01-01T00:00:00Z"}, {"url": "https://github.com/acme/other/pull/7"}, {"url": f"https://github.com/{REPO}/pull/70"}, {"merge_sha": "$(x)"}, {"pr": 0}])
def test_an_old_or_strange_merge_is_left_out(w, bad):
    assert w.merge(w.project(), **bad) == 0


def test_the_same_answer_twice_counts_once(w):
    p = w.project()
    w.merge(p)
    job = w.next()["job"]
    for _ in range(2):
        w.done(job, {"defects": [DEFECT]})
    assert len(w.call("GET", f"/projects/{p['id']}")["defects"]) == 1


def test_a_lost_job_is_given_out_again_and_then_given_up(w):
    p = w.project()
    w.merge(p)
    for n in range(MAX_TRIES):
        job = w.next()["job"]
        assert job and w.next()["job"] is None, n
        w.rows.change("qa_jobs", w.org, job["id"], {"taken_at": now() - LEASE - timedelta(minutes=1)})
    assert w.next()["job"] is None
    r = w.call("GET", f"/projects/{p['id']}")["reviews"][0]
    assert r["status"] == "failed" and "could not review it" in w.notices()[0]
    w.call("POST", f"/reviews/{r['id']}/again", "u-eng", 403)
    w.call("POST", f"/reviews/{r['id']}/again", code=202)
    w.call("POST", f"/reviews/{r['id']}/again", code=409)
    assert w.next()["job"]["kind"] == "review"


def test_a_busy_computer_gets_no_job(w):
    w.merge(w.project())
    assert w.next(busy=True)["job"] is None and w.next()["job"]


def test_a_question_comes_before_a_review(w):
    p = w.project()
    w.merge(p)
    asked = w.call("POST", f"/projects/{p['id']}/questions", "u-eng", 202, text="Where is the total added up?")
    job = w.next()["job"]
    assert job["id"] == asked["id"] and job["body"] == {"text": "Where is the total added up?"}
    w.done(job, {"answer": "In total().\n\nIt adds the lines.", "places": [{"file": "src/cart.py", "line": 12}, {"line": 3}, "x"], "commit": "abc"})
    got = w.call("GET", f"/projects/{p['id']}/questions")[0]
    assert got["answer"] == "In total().\n\nIt adds the lines." and got["places"] == [{"file": "src/cart.py", "line": 12}] and got["by_user"] == "u-eng"


def test_a_question_needs_the_computer(w):
    p = w.project()
    w.q.computer._at = float("-inf")
    assert w.call("POST", f"/projects/{p['id']}/questions", code=409, text="Where is it?")["error"]["code"] == "offline"


def test_what_a_model_sends_is_cut_and_checked(w):
    p = w.project()
    w.merge(p)
    wild = [{**DEFECT, "title": "x" * 900, "reason": "y" * 9000, "line": "12; drop", "steps": "none", "status": "closed", "org_id": "other"},
            {**DEFECT, "severity": "apocalyptic"}, {"title": ""}, "text", {**DEFECT, "sure": "certainly"}]
    w.done(w.next()["job"], {"summary": {"a": 1}, "try_this": [1, None, "ok"], "defects": wild})
    got = w.call("GET", f"/projects/{p['id']}")
    (d,), r = got["defects"], got["reviews"][0]
    assert len(d["title"]) == 200 and len(d["reason"]) == 2000 and d["line"] is None and d["steps"] == [] and d["status"] == "found"
    assert r["partly"] is True and r["summary"] == "" and r["try_this"] == ["ok"]      # what was left out is said
    assert "Only a part" in w.notices()[0]


def test_a_large_answer_passes_only_with_the_key(w):
    p = w.project()
    w.merge(p)
    job = w.next()["job"]
    body = {"defects": [{**DEFECT, "reason": "y" * 1900} for _ in range(30)]}
    assert len(json.dumps(body)) > 60_000
    w.computer(f"/jobs/{job['id']}", 413, key="wrong", ok=True, result=body)
    w.done(job, body)
    assert len(w.call("GET", f"/projects/{p['id']}")["defects"]) == 30


# ---------- what the three reviews of 2027-01-01 found ----------
def test_atlas_writes_a_fix_only_where_the_owner_of_the_computer_allows_it(w):
    d = w.defect(w.project())
    w.next(fix=False, busy=True)
    got = w.one(d["id"])
    assert got["atlas_fix"] == "no" and "fix" not in got["can"] and w.step(d, "fix", code=409)["error"]["code"] == "fix_off"
    w.next(busy=True)
    assert w.one(d["id"])["atlas_fix"] == "yes" and "fix" in w.one(d["id"])["can"]
    w.q.computer._at = float("-inf")
    assert w.one(d["id"])["atlas_fix"] == "off" and w.step(d, "fix", code=409)["error"]["code"] == "offline"
    assert w.one(d["id"])["status"] == "found"


def test_at_most_ten_fixes_an_hour(w):
    d = w.defect(w.project())
    for _ in range(FIXES_PER_HOUR):
        d = w.step(w.step(d, "fix"), "reopen", note="Not now")
    w.step(d, "fix", code=429)
    assert w.step(d, "assign", person="u-eng")["status"] == "fixing"           # a person can always have it


def test_work_waits_for_claude_without_using_up_its_tries(w):
    p = w.project()
    w.merge(p)
    for _ in range(MAX_TRIES + 2):
        w.done(w.next()["job"], ok=False, note="limit", later="wait")
    review = w.call("GET", f"/projects/{p['id']}")["reviews"][0]
    assert review["status"] == "waiting" and not any("could not review" in n for n in w.notices())
    job = w.next()["job"]
    w.rows.change("qa_jobs", w.org, job["id"], {"created_at": now() - MAX_WAIT - timedelta(hours=1)})
    w.done(job, ok=False, note="limit", later="wait")
    assert w.call("GET", f"/projects/{p['id']}")["reviews"][0]["status"] == "failed" and "could not review" in w.notices()[0]


def test_trouble_with_github_is_tried_three_times(w):
    p = w.project()
    w.merge(p)
    for n in range(MAX_TRIES):
        assert w.call("GET", f"/projects/{p['id']}")["reviews"][0]["status"] == "waiting", n
        w.done(w.next()["job"], ok=False, note="GitHub did not answer.", later="retry")
    assert w.next()["job"] is None and w.call("GET", f"/projects/{p['id']}")["reviews"][0]["status"] == "failed"


def test_a_restart_of_the_computer_gives_work_out_again_but_never_a_second_fix(w):
    p = w.project()
    d = w.defect(p)
    w.next(run="one")
    w.merge(p, 20)
    review = w.next(run="one")["job"]
    w.step(d, "fix")
    fix = w.next(run="one")["job"]
    assert (review["kind"], fix["kind"]) == ("review", "fix") and w.next(run="one")["job"] is None
    assert w.next(run="two")["job"]["id"] == review["id"]
    got = w.one(d["id"])
    assert got["status"] == "found" and "pull request already" in got["note"] and w.next(run="two")["job"] is None


def test_a_check_that_never_comes_back_has_a_way_out(w):
    p = w.project()
    d = w.fix_of_eva(p)
    w.merge(p, 9)
    d = w.one(d["id"])
    assert d["status"] == "checking" and {"fixed", "reopen"} <= set(d["can"])
    assert w.step(d, "fixed")["status"] == "ready"
    assert [j["kind"] for j in iter(lambda: w.next()["job"], None)] == ["review"]           # the check was stopped


def test_a_fix_that_went_into_another_branch(w):
    p = w.project()
    d = w.fix_of_eva(p)
    w.computer("/looked", project_id=p["id"], elsewhere=[d["fix_url"]])
    got = w.one(d["id"])
    assert got["status"] == "found" and got["history"][-1]["what"] == "fix_elsewhere" and "not into main" in w.notices()[0] and "not into main" in w.notices("u-eng")[0]
    assert w.tasks()[0]["status"] == "done"


def test_a_closed_fix_ends_the_task_and_tells_the_developer(w):
    p = w.project()
    d = w.fix_of_eva(p)
    w.computer("/looked", project_id=p["id"], closed=[d["fix_url"]])
    assert w.tasks()[0]["status"] == "done" and "closed without a merge" in w.notices("u-eng")[0]


def test_the_time_of_a_look_counts_only_when_it_is_complete(w):
    p = w.project()
    w.computer("/looked", project_id=p["id"], more=True)
    assert w.next(busy=True)["watch"][0]["looked_at"] is None
    w.computer("/looked", project_id=p["id"])
    assert w.next(busy=True)["watch"][0]["looked_at"]


def test_not_a_defect_ends_the_task_and_tells_everybody(w):
    p = w.project()
    d = w.call("POST", f"/projects/{p['id']}/defects", "u-eng", 201, title="The button is grey")
    w.step(d, "reject", note="It is meant to be grey")
    assert "not a defect" in w.notices("u-eng")[0]
    d = w.call("POST", f"/projects/{p['id']}/defects", "u-eng", 201, title="The button is red")
    d = w.step(w.step(d, "assign", person="u-hr"), "fixed")
    w.step(d, "close")
    assert "what you reported and closed it" in w.notices("u-eng")[0]


def test_the_developer_before_hears_that_somebody_else_has_it(w):
    p = w.project(("u-eng", "u-admin"))
    d = w.step(w.defect(p), "assign", person="u-eng")
    w.step(d, "assign", person="u-admin")
    assert "gave this fix to somebody else" in w.notices("u-eng")[0] and w.tasks()[0]["status"] == "done"


def test_somebody_who_was_taken_out_hears_nothing_more(w):
    p = w.project()
    assert "You are in the project Shop now" in w.notices("u-eng")[0]
    d = w.step(w.defect(p), "assign", person="u-eng")
    w.call("PATCH", f"/projects/{p['id']}", "u-admin", members=[])
    got = w.one(d["id"])
    assert got["status"] == "found" and got["fixer"] is None and got["history"][-1]["what"] == "left" and "Nobody fixes this any more" in w.notices()[0]
    before = w.notices("u-eng")
    w.call("POST", f"/defects/{d['id']}/comments", "u-admin", 201, text="Who takes it?")
    assert w.notices("u-eng") == before


def test_a_member_whose_account_is_gone_does_not_block_a_change(w):
    p = w.project(("u-eng", "u-mgr"))
    w.t.svc.people.known = {**PEOPLE, "u-eng": ("Eva", False, "u-mgr")}
    assert w.call("PATCH", f"/projects/{p['id']}", "u-admin", name="Shop 2", members=["u-eng", "u-mgr"])["members"] == ["u-mgr"]
    w.call("PATCH", f"/projects/{p['id']}", "u-admin", 422, members=["u-off"])          # but nobody like that comes in


def test_an_admin_sees_what_the_computer_cannot_use(w):
    w.project()
    w.next(refused=[{"repo": "folder", "why": "This is not an address on github.com."}])
    assert w.call("GET", "", "u-admin")["refused"] == [{"repo": "folder", "why": "This is not an address on github.com."}] and w.call("GET", "")["refused"] == []
    assert w.call("GET", "")["projects"][0]["watched"] is True
    w.computer("/next", projects=[])
    assert w.call("GET", "")["projects"][0]["watched"] is False


def test_a_question_is_refused_at_once_when_claude_gives_no_answers(w):
    p = w.project()
    w.next(busy=True, state="claude")
    assert w.call("GET", "")["computer"] == "claude"
    assert w.call("POST", f"/projects/{p['id']}/questions", code=409, text="Where is it?")["error"]["code"] == "limit"


def test_the_task_of_a_defect_changes_only_with_the_defect(w):
    d = w.step(w.defect(w.project()), "assign", person="u-eng")
    task = w.tasks()[0]
    for who, change in (("u-eng", {"status": "done"}), ("u-hr", {"assignee": "u-mgr"})):
        r = w.t.client.patch(f"/v1/team/tasks/{task['id']}", json={"rev": task["rev"], **change}, headers=w.t.h(who))
        assert r.status_code == 409 and r.json()["error"]["code"] == "on_defect", r.text
    assert w.t.client.delete(f"/v1/team/tasks/{task['id']}", headers=w.t.h("u-hr")).status_code == 409
    r = w.t.client.patch(f"/v1/team/tasks/{task['id']}", json={"rev": task["rev"], "status": "doing"}, headers=w.t.h("u-eng"))
    assert r.status_code == 200 and w.one(d["id"])["status"] == "fixing"


def test_a_person_reports_a_defect(w):
    p = w.project()
    d = w.call("POST", f"/projects/{p['id']}/defects", "u-eng", 201, title="The button is grey", severity="low", steps=["Open it"])
    assert d["sure"] and d["review_id"] is None and w.notices()[0] == "Eva reported a defect in Shop: The button is grey"
    w.call("POST", f"/defects/{d['id']}/comments", "u-eng", 201, text="Only on a phone")
    assert w.one(d["id"])["history"][-1]["note"] == "Only on a phone" and w.notices()[0].startswith("Eva wrote on")
