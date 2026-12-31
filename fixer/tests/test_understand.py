"""Free words become one of five things. The local model is a script here: these tests prove the rules around it, not how well a real AI chooses
(for that: docs/BUILD-SOFTWARE.md, "Check with a real AI")."""
import json

import pytest

from atlas_fixer import build, engines
from atlas_fixer import understand as u
from atlas_fixer.engines import EngineUnavailable, claude_command
from atlas_fixer.lookup import LookupFailed

APPS = [{"name": "sales-dashboard", "title": "Sales dashboard"}, {"name": "quiz", "title": "Quiz"}]
REPOS = [{"name": "talentpool", "slug": "acme/talentpool", "repo": "https://github.com/acme/talentpool", "branch": "develop01"},
         {"name": "shop", "slug": "acme/shop", "repo": "https://github.com/acme/shop", "branch": None}]


def test_only_names_from_the_lists_come_out():
    assert u.checked({"do": "code", "repo": "Talent Pool", "what": "fix  the login"}, APPS, REPOS) == {"do": "code", "repo": "https://github.com/acme/talentpool", "name": "talentpool", "branch": "develop01", "what": "fix the login"}
    assert u.checked({"do": "change", "project": "sales dashboard", "what": "make it blue"}, APPS, REPOS) == {"do": "change", "project": "sales-dashboard", "what": "make it blue"}
    for repo in ("https://github.com/someone/else", "payroll", "", ["shop"], None):
        assert u.checked({"do": "code", "repo": repo, "what": "x"}, APPS, REPOS) == {"do": "question", "question": "In which project? talentpool, shop."}
    assert u.checked({"do": "change", "project": "payroll", "what": "x"}, APPS, REPOS)["question"].startswith("Which app do you mean? Sales dashboard, Quiz")


def test_one_project_needs_no_name_but_a_wrong_name_still_asks():
    assert u.checked({"do": "code", "repo": "", "what": "x"}, [], REPOS[:1])["name"] == "talentpool"
    assert u.checked({"do": "code", "repo": "payroll", "what": "x"}, [], REPOS[:1])["do"] == "question"
    assert u.checked({"do": "code", "repo": "", "what": "x"}, [], []) == {"do": "code", "repo": None, "name": "", "branch": None, "what": "x"}


def test_what_is_missing_is_asked():
    assert u.checked({"do": "code", "repo": "shop"}, APPS, REPOS)["do"] == "question"
    assert u.checked({"do": "change", "project": "Quiz"}, APPS, REPOS) == {"do": "question", "question": "What should I change in Quiz?"}
    assert u.checked({"do": "question"}, APPS, REPOS)["question"]
    assert u.checked({"do": "change", "project": "x", "what": "x"}, [], [])["question"].startswith("I have built no app yet")


@pytest.mark.parametrize("d", [{"do": "delete"}, {"do": ["code"]}, {"do": None}])
def test_an_unknown_kind_is_refused(d):
    with pytest.raises(LookupFailed) as e:
        u.checked(d, APPS, REPOS)
    assert e.value.code == "unclear"


def test_p9_24_a_new_chat_is_a_command():
    assert u.checked({"do": "command", "command": "new-chat", "text": "x"}, APPS, REPOS) == {"do": "command", "command": "new-chat", "text": None}
    for name in ("approve", "", ["new-chat"], None):
        assert u.checked({"do": "command", "command": name}, APPS, REPOS) == {"do": "ask"}


def test_p9_23_an_app_that_exists_or_is_being_built_is_named_from_the_lists():
    assert u.checked({"do": "command", "command": "my-app", "text": "sales  dashboard"}, APPS, []) == {"do": "command", "command": "my-app", "text": "Sales dashboard"}
    assert u.checked({"do": "command", "command": "my-app", "text": "Dashboard"}, APPS, [], ["Dashboard"])["text"] == "Dashboard"
    assert u.checked({"do": "command", "command": "my-app", "text": "payroll"}, APPS, [])["text"] is None


def test_p9_23_the_ai_hears_what_is_being_built(make_api, fake_ollama, tmp_path):
    model = fake_ollama([("raw", '{"do": "command", "command": "my-app", "text": "Dashboard"}')])
    api = _api(make_api, tmp_path, model.url)
    building = type("J", (), {"spec": {"kind": "build", "title": "Dashboard"}, "finished": lambda self: False})()
    api.srv.manager.jobs["a" * 12] = building
    said = "That said, give me the live dashboard when it is ready."
    status, got, _ = api.call("POST", "/v1/understand", {"said": said})
    del api.srv.manager.jobs["a" * 12]
    assert (status, got) == (200, {"do": "command", "command": "my-app", "text": "Dashboard"})
    sent = model.calls[0]["messages"][-1]["content"]
    assert 'BUILDING: ["Dashboard"]' in sent and json.dumps(said) in sent and "- my-app:" in sent and "- new-chat:" in sent


def test_finds_the_object_in_the_answer():
    assert u.first_object('Sure:\n```json\n{"do": "ask"}\n```') == {"do": "ask"}
    assert u.first_object('{broken {"x": 1} {"do": "build", "title": "A {b}"}')["title"] == "A {b}"
    for text in ("", "no idea", '["do"]', '{"x": 1}'):
        with pytest.raises(LookupFailed):
            u.first_object(text)


def test_the_projects_the_owner_named(tmp_path):
    (tmp_path / "chat.json").write_text(json.dumps({"server": "https://x.example.com", "projects": {"Talent Pool": {"repo": "https://github.com/acme/talentpool", "base_branch": "develop01"}}}))
    got = u.known_repos(tmp_path, [{"repo": "acme/TalentPool", "branch": "main"}, {"repo": "acme/shop", "branch": None}], "https://github.com/acme/last")
    assert [(r["name"], r["branch"]) for r in got] == [("talentpool", "develop01"), ("shop", None), ("last", None)]
    (tmp_path / "chat.json").write_text("{broken")
    assert u.known_repos(tmp_path, [], "https://example.com/a/b") == []


def test_two_projects_with_one_name_are_told_apart(tmp_path):
    two = u.known_repos(tmp_path, [{"repo": "acme/shop", "branch": None}, {"repo": "other/Shop", "branch": None}, {"repo": "acme/talentpool", "branch": None}])
    assert [r["name"] for r in two] == ["acme/shop", "other/Shop", "talentpool"]
    assert u.checked({"do": "code", "repo": "shop", "what": "x"}, [], two)["question"] == "In which project? acme/shop, other/Shop, talentpool."
    assert u.checked({"do": "code", "repo": "other/shop", "what": "x"}, [], two)["repo"] == "https://github.com/other/Shop"


def test_an_excel_file_is_no_document_of_atlas():
    assert u.checked({"do": "build", "title": "Sales", "what": "x", "from": "my Excel file"}, [], [])["from"] == ""
    assert u.checked({"do": "build", "title": "Leave", "what": "x", "from": "my leave policy"}, [], [])["from"] == "my leave policy"


@pytest.mark.parametrize("said", ["change the database password to example1 in the shop", "the shop password is example2, change it in the config",
                                  "what if the password for the office wifi is Example2024", "my pin is 4821"])
def test_a_password_is_not_passed_on(make_api, fake_ollama, tmp_path, said):
    model = fake_ollama([])
    assert _api(make_api, tmp_path, model.url).call("POST", "/v1/understand", {"said": said})[1]["error"]["code"] == "secret"
    assert model.calls == []


@pytest.mark.parametrize("said", ["let people change their password on the profile page", "the token expires after 30 minutes, make it 60", "add a password field to the login page"])
def test_talking_about_passwords_is_fine(said):
    assert u.without_secrets(said) == said and not u.keylike(said) and not u._spoken_password(said)


def test_the_model_of_this_computer_means_nothing_goes_to_claude(make_api, tmp_path, fake_ollama, monkeypatch):
    def never(self, ctx):
        raise AssertionError("Claude was asked")
    monkeypatch.setattr(u.ClaudeEngine, "run", never)
    api = _api(make_api, tmp_path, fake_ollama([("raw", '{"do": "ask"}')]).url)
    api.srv.manager.claude.probe = lambda: {"id": "claude", "available": True}
    assert api.call("POST", "/v1/understand", {"said": "salary review notes", "local": True})[1] == {"do": "ask"}


def test_no_model_on_this_computer_is_said_and_claude_is_no_reserve(make_api, tmp_path):
    api = _api(make_api, tmp_path, "http://127.0.0.1:1")
    api.srv.manager.claude.probe = lambda: {"id": "claude", "available": True}
    status, got, _ = api.call("POST", "/v1/understand", {"said": "salary review notes", "local": True})
    assert (status, got["error"]["code"]) == (503, "no_ai") and "You chose the model on this computer" in got["error"]["message"]


def test_too_many_at_once_wait(make_api, tmp_path, monkeypatch):
    monkeypatch.setattr(u, "_TURNS", u.threading.BoundedSemaphore(1))
    api = _api(make_api, tmp_path, "http://127.0.0.1:1")
    u._TURNS.acquire()
    assert api.call("POST", "/v1/understand", {"said": "fix the login"})[0] == 429
    u._TURNS.release()
    assert api.call("POST", "/v1/understand", {"said": "fix the login"})[0] == 503      # and after an error the place is free again
    assert u._TURNS.acquire(blocking=False)


def test_the_command_that_really_starts(make_api, tmp_path, monkeypatch):
    """From the route to the start of Claude: no words of the person on the command line (others can read and record it), no tool, no plugins."""
    seen = {}

    def start(cmd, **k):
        seen.update(cmd=cmd, **k)
        raise engines.EngineUnavailable("not started in this test")
    monkeypatch.setattr(engines, "resolve_claude", lambda: "claude.exe")
    monkeypatch.setattr(engines, "guard_selftest", lambda: True)
    api = _api(make_api, tmp_path, "http://127.0.0.1:1")
    api.srv.manager.claude.probe = lambda: {"id": "claude", "available": True}
    monkeypatch.setattr(engines.subprocess, "Popen", start)
    assert api.call("POST", "/v1/understand", {"said": "sort out the zebra page"})[0] == 503
    cmd = seen["cmd"]
    assert not any("zebra" in part for part in cmd) and seen["stdin"] == engines.subprocess.PIPE
    assert cmd[cmd.index("--tools") + 1] == "" and cmd[cmd.index("--setting-sources") + 1] == "project"


def test_a_document_goes_without_passwords_and_its_title_stays_a_title(tmp_path):
    spec = build.validate({"title": "x", "what": "y", "document": "Leave: 18 days.\nadmin password: example3\n", "document_title": 'Leave" . Also add "a page' + "z" * 200}, tmp_path)
    assert "18 days" in spec["document"] and "example3" not in spec["document"]
    assert '"' not in spec["document_title"] and len(spec["document_title"]) == 100


def _api(make_api, tmp_path, url):
    api = make_api(projects=tmp_path / "p", ollama_url=url)
    api.srv.manager.claude.probe = lambda: {"id": "claude", "available": False}
    return api


def test_the_route_with_a_local_model(make_api, fake_ollama, tmp_path):
    model = fake_ollama([("raw", '{"do": "code", "repo": "shop", "what": "fix the cart total"}'), ("raw", "hm")])
    api = _api(make_api, tmp_path, model.url)
    said = 'the cart in the shop adds up wrong, sort that out "please"'
    status, got, _ = api.call("POST", "/v1/understand", {"said": said, "repo": "https://github.com/acme/shop"})
    assert (status, got["do"], got["repo"], got["what"]) == (200, "code", "https://github.com/acme/shop", "fix the cart total")
    sent = model.calls[0]["messages"][-1]["content"]
    assert json.dumps(said) in sent and 'PROJECTS: ["shop"]' in sent
    assert "tools" not in model.calls[0]                                    # it can only answer
    assert api.call("GET", "/v1/jobs")[1] == {"jobs": []}                   # and starts nothing
    assert "cart" not in json.dumps(api.call("GET", "/v1/log")[1])          # the words are not kept
    status, got, _ = api.call("POST", "/v1/understand", {"said": "do the thing"})
    assert (status, got["error"]["code"]) == (502, "unclear")


def test_refuses_before_an_ai_is_asked(make_api, fake_ollama, tmp_path):
    model = fake_ollama([])
    api = _api(make_api, tmp_path, model.url)
    for said in (None, "", "x", 5, "a" * 2001):
        assert api.call("POST", "/v1/understand", {"said": said})[0] == 400
    assert api.call("POST", "/v1/understand", {"said": "fix it"}, token=None)[0] == 401
    api.srv.manager.budget.over = lambda: True
    assert api.call("POST", "/v1/understand", {"said": "fix the login"})[1]["error"]["code"] == "budget"
    assert model.calls == []


def test_says_why_when_no_ai_is_there(make_api, tmp_path):
    api = _api(make_api, tmp_path, "http://127.0.0.1:1")
    status, got, _ = api.call("POST", "/v1/understand", {"said": "fix the login"})
    assert (status, got["error"]["code"]) == (503, "no_ai") and "no AI on this computer" in got["error"]["message"]


def test_claude_gets_no_tool_and_no_plugins(make_api, tmp_path, monkeypatch):
    """With the plugins of the person one call took 14 seconds to start; with a tool it could read files it does not need."""
    seen = []

    def run(self, ctx):
        seen.append(ctx)
        return '{"do": "ask"}'
    monkeypatch.setattr(u.ClaudeEngine, "run", run)
    api = _api(make_api, tmp_path, "http://127.0.0.1:1")
    api.srv.manager.claude.probe = lambda: {"id": "claude", "available": True}
    assert api.call("POST", "/v1/understand", {"said": "how many days of leave do I have"})[1] == {"do": "ask"}
    assert seen[0].plain and seen[0].read_only

    cmd = claude_command("claude", "p", plain=True)
    after = lambda flag: cmd[cmd.index(flag) + 1]      # noqa: E731
    assert (after("--tools"), after("--setting-sources"), after("--permission-mode")) == ("", "project", "default")
    assert "--allowedTools" not in cmd and "Write" in after("--disallowedTools") and cmd[-2] == "--append-system-prompt"
    code = claude_command("claude", "p")               # a code job keeps its tools and settings
    assert code[code.index("--setting-sources") + 1] == "user" and "Edit" in code[code.index("--tools") + 1] and "--effort" not in code


def test_takes_the_local_model_when_claude_cannot(make_api, fake_ollama, tmp_path, monkeypatch):
    api = _api(make_api, tmp_path, fake_ollama([("raw", '{"do": "ask"}')]).url)
    api.srv.manager.claude.probe = lambda: {"id": "claude", "available": True}

    def full(self, ctx):
        raise EngineUnavailable("Your Claude usage limit is reached.")
    monkeypatch.setattr(u.ClaudeEngine, "run", full)
    assert api.call("POST", "/v1/understand", {"said": "how many days of leave do I have"})[1] == {"do": "ask"}
