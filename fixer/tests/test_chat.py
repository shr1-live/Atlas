"""Fixes from a team chat: the owner's own list decides, tests must pass, only a pull request comes out."""
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from atlas_fixer import gitops
from atlas_fixer.chat import ChatError, ChatLink, chat_safe, pick_project, read_config
from atlas_fixer.jobs import JobManager
from atlas_fixer.config import Config
from conftest import FAKE_GH, HAPPY, install_fake_exe

KEY = "test-only-fixer-key-0123456789"
BAD = ("tool", "write_file", {"path": "calc.py", "content": "def add(a, b):\n    return 0\n"})


class Server:
    """What the hosted service says: one job, then nothing."""

    def __init__(self, text, open_pr=False):
        self.told, self.jobs, self.open_pr, self.code = [], [{"id": "ab12", "text": text, "by": "teams-boss"}], open_pr, 200
        outer = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                code = outer.code if self.headers["X-Atlas-Fixer-Key"] == KEY else 401
                out = b""
                if code == 200 and self.path == "/v1/fixer/next":
                    waiting = outer.open_pr and outer.told and outer.told[-1]["status"] == "waiting"
                    out = json.dumps({"job": outer.jobs.pop(0) if outer.jobs else None, "open_pr": ["ab12"] if waiting else []}).encode()
                elif code == 200:
                    outer.told.append({**body, "path": self.path})
                self.send_response(code)
                self.send_header("Content-Length", str(len(out)))
                self.end_headers()
                self.wfile.write(out)
        self.srv = HTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.srv.server_address[1]}"

    def last(self, want, timeout=120):
        end = time.time() + timeout
        while time.time() < end:
            if self.told and self.told[-1]["status"] in want:
                return self.told[-1]
            time.sleep(0.05)
        raise AssertionError(self.told)


@pytest.fixture
def run(tmp_path, demo_repo, fake_ollama, monkeypatch):
    root, repo = demo_repo
    log, made = tmp_path / "gh.log", []
    monkeypatch.setenv("FAKE_GH_LOG", str(log))
    monkeypatch.setattr(gitops, "git_push", lambda slug, branch, cwd, home, login=None: made.append(branch))
    install_fake_exe(tmp_path / "bin", "gh", FAKE_GH, monkeypatch)
    links = []

    def go(script, text="fix demo: add gives a wrong sum", open_pr=False, policy="tests"):
        server = Server(text, open_pr)
        cfg = Config(port=0, home=tmp_path / "home", workdir=tmp_path / "ws", local_roots=[root.resolve()], ollama_url=fake_ollama(script).url)
        chat = {"server": server.url, "projects": {"demo": {"repo": str(repo), "engine": "ollama", "open_pr": policy}}, "default": "demo"}
        link = ChatLink(chat, KEY, JobManager(cfg), every=0.1, look=0.05)
        links.append(link)
        link.start()
        server.pushed, server.gh = made, lambda: [json.loads(x) for x in log.read_text().splitlines()] if log.exists() else []
        return server
    yield go
    for x in links:
        x.stop.set()


def test_a_chat_message_becomes_a_pull_request(run):
    s = run(HAPPY)
    end = s.last({"done", "failed"})
    assert end["status"] == "done" and end["url"] == "https://github.com/acme/demo/pull/7" and end["note"].startswith("Project demo. The tests passed.")
    assert [t["status"] for t in s.told] == ["working", "done"] and len(s.pushed) == 1 and s.pushed[0].startswith("atlas-fixer/")
    create = next(c for c in s.gh() if c["args"][:2] == ["pr", "create"])
    assert "No person has read this change yet" in create["stdin"] and "A human approved" not in create["stdin"] and "`teams-boss`" in create["stdin"]
    assert not any("merge" in c["args"] for c in s.gh())


def test_failed_tests_ask_first_then_open_on_the_word_of_the_person(run):
    s = run([BAD, ("text", "tried"), BAD, ("text", "tried again")])
    w = s.last({"waiting", "failed", "done"})
    assert w["status"] == "waiting" and "open pr ab12" in w["note"] and s.pushed == []
    s.open_pr = True
    end = s.last({"done", "failed"})
    assert end["status"] == "done" and "did NOT pass" in end["note"]


def test_always_opens_it_and_says_the_tests_failed(run):
    end = run([BAD, ("text", "a"), BAD, ("text", "b")], policy="always").last({"done", "failed"})
    assert end["status"] == "done" and "did NOT pass" in end["note"]


def test_the_message_is_not_published(run):
    s = run(HAPPY, text="demo: login fails Password=Hunter2!x for Asha Rao")
    assert s.last({"done", "failed"})["status"] == "done"
    said = json.dumps(s.gh()) + s.pushed[0]
    assert "Hunter2" not in said and "Asha" not in said and "Fix from chat ab12 (demo)" in said


@pytest.mark.parametrize("path,ok", [("src/app/upload.py", True), ("web/src/Page.tsx", True), ("tests/test_upload.py", True), ("docs/GUIDE.md", True), ("Dockerfile", False), ("render.yaml", False),
                                     ("vite.config.ts", False), ("requirements.txt", False), ("yarn.lock", False), (".husky/x.js", False), ("CLAUDE.md", False), ("package.json", False), ("conftest.py", False),
                                     ("scripts/run.py", False), (".github/a.md", False), ("docker-compose.yml", False), ("pom.xml", False), ("src\\.env.ts", False), ("a.sh", False), ("setup.py", False)])
def test_only_ordinary_files_may_change_from_a_chat(path, ok):
    assert chat_safe(path) is ok


def test_a_job_given_twice_runs_once(run):
    s = run(HAPPY)
    s.jobs.append(dict(s.jobs[0]) if s.jobs else {"id": "ab12", "text": "fix demo: again", "by": "x"})
    s.last({"done", "failed"})
    time.sleep(0.5)
    assert [t["status"] for t in s.told] == ["working", "done"]


def test_files_that_run_things_are_never_pushed_from_a_chat(run, monkeypatch):
    monkeypatch.setattr("atlas_fixer.chat.chat_safe", lambda f: False)
    s = run(HAPPY)
    end = s.last({"done", "failed"})
    assert end["status"] == "failed" and "Nothing was pushed" in end["note"] and s.pushed == []


def test_no_change_is_said_plainly(run):
    end = run([("text", "I cannot find the cause. The log line is missing.")] * 3).last({"done", "failed"})
    assert end["status"] == "failed" and end["note"].startswith("I changed nothing. I cannot find the cause")


def test_a_wrong_key_is_said_and_starts_nothing(run, capsys):
    s = Server("x")
    link = ChatLink({"server": s.url, "projects": {}, "default": None}, "wrong", None, every=0.05)
    link.start()
    time.sleep(0.5)
    link.stop.set()
    assert "the key is not the same as ATLAS_FIXER_KEY" in capsys.readouterr().err and s.told == [] and len(s.jobs) == 1


CFG = {"projects": {"talentpool": {}, "atlas": {}}, "default": None}


@pytest.mark.parametrize("text,want", [("talentpool: upload fails now", ("talentpool", "upload fails now")), ("Talent Pool: upload fails now", ("talentpool", "upload fails now")),
                                       ("upload fails in talent pool", ("talentpool", "upload fails in talent pool")), ("atlas and talentpool fail", (None, "atlas and talentpool fail")),
                                       ("billing: totals are wrong today", (None, "billing: totals are wrong today")),
                                       ("Error 500: no file", (None, "Error 500: no file"))])
def test_the_project_comes_from_the_words(text, want):
    assert pick_project(CFG, text) == want
    if text.startswith("Error"):
        assert pick_project({**CFG, "default": "atlas"}, text)[0] == "atlas"


def test_the_file(tmp_path):
    assert read_config(tmp_path) is None
    good = {"server": "https://a.example/", "projects": {"Talent Pool": {"repo": "https://github.com/a/b"}}}
    (tmp_path / "chat.json").write_text(json.dumps(good), encoding="utf-8-sig")          # Notepad adds these bytes
    assert read_config(tmp_path) == {"server": "https://a.example", "projects": {"talentpool": {"repo": "https://github.com/a/b"}}, "default": "talentpool", "phone": []}
    (tmp_path / "chat.json").write_text(json.dumps({"server": "https://a.example", "phone": ["me"]}))
    assert read_config(tmp_path)["projects"] == {} and read_config(tmp_path)["phone"] == ["me"]
    for bad in ({**good, "server": "http://a.example"}, {**good, "projects": {}}, {**good, "default": "x"}, {**good, "projects": {"a": {}}},
                {**good, "projects": {"a": {"repo": "x", "open_pr": "yes"}}}, [], {}, {**good, "phone": "me"}, {"server": "https://a.example", "phone": []}):
        (tmp_path / "chat.json").write_text(json.dumps(bad))
        with pytest.raises(ChatError):
            read_config(tmp_path)
