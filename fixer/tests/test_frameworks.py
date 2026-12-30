"""Angular and React apps: written here, built on GitHub. GitHub is a stand-in in these tests; the real one is tried by hand (docs/BUILD-SOFTWARE.md)."""
import json
from pathlib import Path

import pytest

from atlas_fixer import build, frameworks, gitops
from atlas_fixer.config import Config

WISH = {"title": "Leave dashboard", "what": "leave days by month", "data": "", "extra": "", "engine": "ollama", "stack": "angular", "upload": "me/atlas-apps"}
PAGE = ('<!doctype html><html><head><title>x</title><base href="/"><link rel="modulepreload" href="chunk.js"><link rel="stylesheet" crossorigin href="styles.css"></head>'
        '<body><app-root></app-root><script src="main.js" type="module"></script></body></html>')
JS = 'var top="mine";const p=document.createElement("p");p.textContent="Twelve people, four on leave today.";document.body.append(p);'
SPEC = "import { days } from './days';\nit('adds', () => expect(days([1, 2])).toBe(3));\n"
CODE = {"src/app/days.ts": "export const days = (x: number[]) => x.reduce((a, b) => a + b, 0);\n", "src/app/days.spec.ts": SPEC}


def write(files):
    return [("tool", "write_file", {"path": p, "content": t}) for p, t in files.items()]


class GitHub:
    """Answers like the gh program. `runs`: how each build ends, "ok" or the name of the step that fails."""

    def __init__(self, runs=("ok",), private=True):
        self.runs, self.private, self.calls, self.pushed, self.js = list(runs), private, [], [], JS

    def gh(self, args, cwd, home, timeout=90, stdin_text=None):
        self.calls.append(args)
        two = " ".join(args[:2])
        if two == "api user":
            return "me\n"
        if args[0] == "api":
            if self.private is None:
                raise gitops.GitError("gh_failed", "gh api failed: gh: Not Found (HTTP 404)")
            return "private\n" if self.private is True else "internal\n"
        if two == "repo create":
            self.private = "--private" in args
            return ""
        end = self.runs[min(len(self.pushed), len(self.runs)) - 1]
        if two == "run list":
            return json.dumps([{"databaseId": 7, "status": "completed", "conclusion": "success" if end == "ok" else "failure", "url": ""}])
        if "--log-failed" in args:
            return f"build\t{end}\t2026-12-30T10:00:00.0000000Z src/app/app.ts:3 - error TS2322: wrong type"
        if two == "run view":
            return json.dumps({"jobs": [{"steps": [{"name": end, "conclusion": "failure"}] if end != "none" else []}]})
        if two == "run download":
            out = Path(args[args.index("--dir") + 1])
            (out / "out").mkdir(parents=True)
            for name, text in {"out/index.html": PAGE, "out/main.js": self.js, "out/styles.css": "", "tests.txt": " Test Files  1 passed (1)\n      Tests  6 passed (6)\n"}.items():
                (out / name).write_text(text, "utf-8")
            return ""
        raise AssertionError(args)

    def push(self, slug, branch, cwd, home, owner_login=None):
        self.pushed.append((slug, branch, {f.relative_to(cwd).as_posix(): f.read_text("utf-8") for f in cwd.rglob("*") if f.is_file() and ".git" not in f.relative_to(cwd).parts}))


@pytest.fixture
def go(make_api, fake_ollama, tmp_path, monkeypatch):
    def make(script, github):
        monkeypatch.setattr(gitops, "gh", github.gh)
        monkeypatch.setattr(gitops, "git_push", github.push)
        monkeypatch.setattr(frameworks, "POLL_S", 0.01)
        api = make_api(projects=tmp_path / "apps", ollama_url=fake_ollama(script).url)
        api.root = tmp_path / "apps"
        return api
    return make


def start(api, body=WISH):
    code, r, _ = api.call("POST", "/v1/builds", body)
    assert code == 202, r
    api.wait_status(r["id"], {"done", "error", "cancelled"}, 100)
    return api.call("GET", f"/v1/jobs/{r['id']}")[1]


def test_an_angular_app_is_built_on_github_and_saved_with_its_source(go):
    hub = GitHub(private=None)                                             # there is no repository yet
    api = go([*write({**CODE, "src/main.ts": "// changed", "angular.json": "{}", "src/notes.csv": "a,b"}), ("text", "It shows the leave.")], hub)
    job = start(api)
    assert job["status"] == "done", job
    r = job["result"]
    assert (r["problems"], r["checks"]["tests"], r["stack"]) == ([], 6, "angular")
    assert next(c for c in hub.calls if c[:2] == ["repo", "create"])[2:4] == ["me/atlas-apps", "--private"]
    slug, branch, sent = hub.pushed[0]
    assert slug == "me/atlas-apps" and branch.startswith("atlas-fixer/leave-dashboard-") and r["code"].endswith(branch)
    assert sent["src/app/days.spec.ts"] == SPEC and "bootstrapApplication" in sent["src/main.ts"] and "@angular/build:application" in sent["angular.json"]
    assert "contents: read" in sent[".github/workflows/build.yml"] and "package-lock.json" not in sent and "src/notes.csv" not in sent
    d = api.root / "leave-dashboard"
    page = (d / "index.html").read_text("utf-8")
    assert '<script defer src="main.js"></script>' in page and "type=\"module\"" not in page and "<base" not in page and "crossorigin" not in page and page.count("Content-Security-Policy") == 1
    assert (d / "source/src/app/days.ts").is_file() and (d / "source/package.json").is_file()
    listed = api.call("GET", "/v1/projects")[1]["projects"]
    assert [(p["title"], p["stack"]) for p in listed] == [("Leave dashboard", "angular")]
    if build.find_browser():
        assert r["checks"]["browser"] is True                              # also with a variable called "top", which a page may not have outside a function


def test_a_red_build_goes_back_with_the_log_and_is_repaired(go, monkeypatch):
    hub, told = GitHub(runs=("Test", "ok")), []
    real = frameworks.EngineCtx
    monkeypatch.setattr(frameworks, "EngineCtx", lambda *a, **k: (told.append(a[7]), real(*a, **k))[1])
    api = go([*write(CODE), ("text", "done"), *write({"src/app/days.ts": CODE["src/app/days.ts"] + "// better\n"}), ("text", "Repaired.")], hub)
    job = start(api)
    assert job["status"] == "done" and len(hub.pushed) == 2 and hub.pushed[0][1] == hub.pushed[1][1]
    assert told[0] is None and "TS2322" in told[1]


def test_an_app_that_opens_is_kept_when_github_stops_during_a_repair(go):
    hub = GitHub(runs=("ok", "none"))
    hub.js += 'throw new Error("boom");'
    api = go([*write(CODE), ("text", "done"), *write({"src/app/more.ts": "export const more = 1;\n"}), ("text", "Repaired.")], hub)
    if not build.find_browser():
        pytest.skip("no browser")
    job = start(api)
    assert job["status"] == "done" and any("boom" in p for p in job["result"]["problems"]) and len(hub.pushed) == 2


@pytest.mark.parametrize("name,text,found", [
    ("src/a.ts", "const r = fetch('/x');", True), ("src/a.ts", "window.location.href = next;", True), ("src/a.css", "a { background: url(https://example.com/a.png) }", True),
    ("src/a.ts", "import { days } from './days';\nlocation = signal('');\nthis.leaves.submit(row);", False), ("src/a.tsx", "export const A = () => <Row location={place} />;", False),
])
def test_plain_ways_out_of_the_page_are_seen(name, text, found):
    assert bool(frameworks.goes_out(name, text)) is found


def test_it_stops_after_three_repairs_and_saves_nothing(go):
    hub = GitHub(runs=("Build",))
    script = []
    for n in range(6):
        script += [*write({**CODE, "src/app/x.ts": f"// {n}"}), ("text", "done")]
    api = go(script, hub)
    job = start(api)
    assert job["status"] == "error" and job["error"]["code"] == "not_built" and "me/atlas-apps" in job["error"]["message"]
    assert len(hub.pushed) == 1 + frameworks.REPAIRS and not (api.root / "leave-dashboard").exists()


def test_the_same_code_is_not_sent_twice(go):
    hub = GitHub(runs=("Build",))
    api = go([*write(CODE), ("text", "done")] + [("text", "I see nothing wrong.")] * 5, hub)
    assert start(api)["status"] == "error" and len(hub.pushed) == 1


@pytest.mark.parametrize("step,code", [("Install", "machine"), ("none", "no_minutes")])
def test_a_fault_of_github_is_not_given_to_the_ai(go, step, code):
    hub = GitHub(runs=(step,))
    job = start(go([*write(CODE), ("text", "done")] * 4, hub))
    assert job["status"] == "error" and job["error"]["code"] == code and len(hub.pushed) == 1


def test_nothing_goes_to_a_repository_that_is_not_private(go):
    hub = GitHub(private=False)
    api = go([*write(CODE), ("text", "done")], hub)
    assert api.call("GET", "/v1/builds/place")[1]["ready"] is False
    job = start(api)
    assert job["status"] == "error" and "not private" in job["error"]["message"] and hub.pushed == []


def test_nothing_goes_to_another_repository_than_the_one_of_the_yes(go):
    hub = GitHub()
    job = start(go([*write(CODE), ("text", "done")], hub), {**WISH, "upload": "you/atlas-apps"})
    assert job["error"]["code"] == "other_place" and hub.pushed == []


def test_without_a_yes_for_github_it_does_not_begin(go):
    api = go([], GitHub())
    code, r, _ = api.call("POST", "/v1/builds", {k: v for k, v in WISH.items() if k != "upload"})
    assert code == 400 and r["error"]["code"] == "say_where"
    assert api.call("POST", "/v1/builds", {**WISH, "stack": "vue"})[0] == 400


def test_a_change_begins_with_the_saved_source_and_undo_works(go):
    hub = GitHub()
    more = {"src/app/more.ts": "export const more = 1;\n"}
    api = go([*write(CODE), ("text", "First."), *write(more), ("text", "Second.")], hub)
    start(api)
    (api.root / "leave-dashboard/source/src/mine.json").write_text("{}", "utf-8")      # the person's own file: never sent
    code, r, _ = api.call("POST", "/v1/builds", {"project": "leave-dashboard", "change": "add more", "engine": "ollama"})
    assert (code, r["error"]["code"]) == (400, "say_where")
    job = start(api, {"project": "leave-dashboard", "change": "add more", "engine": "ollama", "upload": "me/atlas-apps"})
    assert job["status"] == "done", job
    sent = hub.pushed[1][2]
    assert sent["src/app/days.spec.ts"] == SPEC and sent["src/app/more.ts"] and "src/mine.json" not in sent
    assert api.call("POST", "/v1/projects/undo", {"name": "leave-dashboard"})[0] == 200
    assert not (api.root / "leave-dashboard/source/src/app/more.ts").exists() and (api.root / "leave-dashboard/source/src/app/days.ts").exists()


def test_a_script_with_an_import_left_in_it_is_seen_in_the_browser(tmp_path):
    if not build.find_browser():
        pytest.skip("no browser")
    out = tmp_path / "out"
    out.mkdir()
    (out / "index.html").write_text(PAGE, "utf-8")
    (out / "main.js").write_text('import "./chunk.js";' + JS, "utf-8")
    (out / "styles.css").write_text("", "utf-8")
    frameworks.as_file(out)
    assert any("import" in p for p in build.look_at(out, tmp_path, lambda: False)[1])


def test_the_starters_are_complete_and_pinned():
    for stack in frameworks.STACKS:
        d = frameworks.STARTERS / stack
        p = json.loads((d / "package.json").read_text("utf-8"))
        assert all(v[0].isdigit() for v in {**p["dependencies"], **p["devDependencies"]}.values()) and {"test", "build"} <= set(p["scripts"])
        for f in d.rglob("*.json"):
            json.loads(f.read_text("utf-8"))
    text = (frameworks.STARTERS / "build.yml").read_text("utf-8")
    assert all(len(x.split("@")[1].split()[0]) == 40 for x in text.splitlines() if "uses:" in x) and "secrets" not in text.replace("no secrets", "")


def test_the_number_of_tests_is_read_from_the_log():
    assert frameworks.tests_passed("\x1b[2m      Tests \x1b[22m \x1b[32m12 passed\x1b[39m (12)") == 12
    assert frameworks.tests_passed(" Tests  1 failed | 3 passed (4)") == 3 and frameworks.tests_passed("nothing") is None


def test_the_repository_of_a_company_can_be_set(monkeypatch):
    monkeypatch.setenv("FIXER_APPS_REPO", "company/atlas-apps")
    assert Config.from_env().apps_repo == "company/atlas-apps"
