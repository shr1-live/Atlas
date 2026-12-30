""" "Build me a sales dashboard": a plan the person agreed to becomes a checked page in the projects folder, and nothing else changes."""
import json
import re
import shutil
import subprocess
import time
import zipfile
from pathlib import Path

import pytest

from atlas_fixer import build
from atlas_fixer.security import ValidationError

SAMPLE = Path(__file__).with_name("sample_app")
FILES = {f.relative_to(SAMPLE).as_posix(): f.read_text("utf-8") for f in SAMPLE.rglob("*") if f.is_file()}
WISH = {"title": "Sales dashboard", "what": "total sales, sales by month, best customers", "data": "my own Excel file", "extra": "", "engine": "ollama"}
needs_node = pytest.mark.skipif(not shutil.which("node"), reason="no node")
needs_browser = pytest.mark.skipif(not build.find_browser(), reason="no browser")


def write(files):
    return [("tool", "write_file", {"path": p, "content": t}) for p, t in files.items()]


GOOD = [*write(FILES), ("text", "It shows your sales.")]
REVIEW = [("text", "Nothing is missing.")]


@pytest.fixture
def go(make_api, fake_ollama, tmp_path):
    root = tmp_path / "Atlas Projects"

    def make(script):
        api = make_api(projects=root, ollama_url=fake_ollama(script).url)
        api.root = root
        return api
    return make


def start(api, body=WISH):
    code, r, _ = api.call("POST", "/v1/builds", body)
    assert code == 202, r
    api.wait_status(r["id"], {"done", "error", "cancelled"}, 200)
    return api.call("GET", f"/v1/jobs/{r['id']}")[1]


def test_a_wish_becomes_a_checked_app(go):
    api = go(GOOD + REVIEW)
    job = start(api)
    assert job["status"] == "done", job
    r = job["result"]
    assert r["summary"] == "It shows your sales."
    assert (job["kind"], r["project"], r["title"], r["problems"]) == ("build", "sales-dashboard", "Sales dashboard", [])
    d = api.root / "sales-dashboard"
    assert {f for f in FILES} | {"kit.js", "kit.css"} == set(build.own_files(d))
    page = (d / "index.html").read_text("utf-8")
    assert page.count("Content-Security-Policy") == 1 and "connect-src &#x27;none&#x27;" in page and page.startswith("<!doctype html>\n<meta http-equiv") and "atlas-check" not in page
    code, listed, _ = api.call("GET", "/v1/projects")
    assert [p["title"] for p in listed["projects"]] == ["Sales dashboard"] and listed["running"] is None
    if shutil.which("node"):
        assert r["checks"]["tests"] == 7
    if build.find_browser():
        assert r["checks"]["browser"] is True and api.call("GET", "/v1/projects/sales-dashboard/picture")[1]["png"].startswith("iVBOR")


@needs_node
def test_a_mistake_is_sent_back_and_repaired(go):
    bad = {**FILES, "logic.js": FILES["logic.js"].replace("n + r.amount", "n - r.amount")}
    api = go([*write(bad), ("text", "done"), *write({"logic.js": FILES["logic.js"]}), ("text", "Repaired.")] + REVIEW)
    job = start(api)
    assert job["status"] == "done" and job["result"]["problems"] == [] and job["result"]["checks"]["tests"] == 7


@needs_node
def test_a_worse_second_version_is_thrown_away(go):
    api = go(GOOD + [*write({"logic.js": "globalThis.Logic = {"}), ("text", "Better now.")])
    r = start(api)["result"]
    assert r["problems"] == [] and r["summary"] == "It shows your sales."
    assert (api.root / "sales-dashboard" / "logic.js").read_text() == FILES["logic.js"]


@needs_node
def test_what_still_fails_is_said(go):
    bad = {**FILES, "logic.js": FILES["logic.js"].replace("n + r.amount", "n - r.amount")}
    r = start(go([*write(bad), ("text", "done")]))["result"]
    assert any("adds up" in p for p in r["problems"])


@needs_node
def test_a_broken_change_leaves_the_app_as_it_was_and_undo_brings_the_version_before(go):
    api = go(GOOD + REVIEW + [*write({"logic.js": "globalThis.Logic = {"}), ("text", "Changed.")] + [("text", "x")] * 3)
    start(api)
    d = api.root / "sales-dashboard"
    job = start(api, {"project": "sales-dashboard", "change": "x", "engine": "ollama"})
    assert job["status"] == "error" and "stays as it was" in job["error"]["message"] and (d / "logic.js").read_text() == FILES["logic.js"]
    assert api.call("POST", "/v1/projects/undo", {"name": "sales-dashboard"})[0] == 409


def test_undo(go):
    api = go(GOOD + REVIEW + [*write({"app.js": FILES["app.js"] + "// new", "extra.js": "// more"}), ("text", "Changed.")] + REVIEW)
    start(api)
    d = api.root / "sales-dashboard"
    start(api, {"project": "sales-dashboard", "change": "x", "engine": "ollama"})
    assert (d / "extra.js").exists()
    assert api.call("POST", "/v1/projects/undo", {"name": "sales-dashboard"})[1] == {"title": "Sales dashboard"}
    assert (d / "app.js").read_text("utf-8") == FILES["app.js"] and not (d / "extra.js").exists() and list((d / ".versions").iterdir()) == []


def test_undo_does_not_touch_the_persons_own_file(go):
    api = go([*write({**FILES, "extra.js": "// app"}), ("text", "x")] + REVIEW + [*write({"app.js": FILES["app.js"] + "// new"}), ("text", "Changed.")] + REVIEW)
    start(api)
    d = api.root / "sales-dashboard"
    start(api, {"project": "sales-dashboard", "change": "x", "engine": "ollama"})
    m = json.loads((d / build.MARKER).read_text())
    m["files"].remove("extra.js")                                          # as if the change had removed it, and the person put an own one there
    (d / build.MARKER).write_text(json.dumps(m))
    (d / "extra.js").write_text("mine")
    code, r, _ = api.call("POST", "/v1/projects/undo", {"name": "sales-dashboard"})
    assert code == 400 and "your own file extra.js" in r["error"]["message"] and (d / "extra.js").read_text() == "mine"


def test_a_save_that_stops_halfway_changes_nothing(go, monkeypatch):
    api = go(GOOD + REVIEW + [*write({"app.js": FILES["app.js"] + "// new", "extra.js": "// more"}), ("text", "Changed.")] + REVIEW)
    start(api)
    d = api.root / "sales-dashboard"
    before = {f: (d / f).read_bytes() for f in [*build.own_files(d), build.MARKER]}
    real, broke = shutil.copyfile, []

    def copy(a, b, **k):
        if Path(b) == d / "index.html" and not broke:
            broke.append(1)
            raise OSError("No space left")
        return real(a, b, **k)
    monkeypatch.setattr(build.shutil, "copyfile", copy)
    job = start(api, {"project": "sales-dashboard", "change": "x", "engine": "ollama"})
    assert broke, job
    assert job["status"] == "error" and job["error"]["code"] == "could_not_save"
    assert {f: (d / f).read_bytes() for f in [*build.own_files(d), build.MARKER]} == before
    assert list((d / ".versions").iterdir()) == []                         # nothing for "undo" to find


@pytest.mark.parametrize("bad", ["../../mine.txt", "/etc/hosts.txt", "C:\\x.txt", "C:/x.txt", ".env.txt", "a/../../b.txt", "x.exe", "", 5])
def test_a_foreign_marker_cannot_point_outside(tmp_path, bad):
    d = tmp_path / "p" / "app"
    d.mkdir(parents=True)
    (d / build.MARKER).write_text(json.dumps({"title": "x", "at": "2026", "files": ["index.html", bad]}))
    assert build.projects(tmp_path / "p") == []


def test_a_link_in_the_project_is_not_written_through(go, tmp_path):
    api = go(GOOD + REVIEW + [*write({"app.js": FILES["app.js"] + "// new"}), ("text", "Changed.")] + REVIEW)
    start(api)
    mine = tmp_path / "mine.js"
    mine.write_text("mine")
    (api.root / "sales-dashboard" / "app.js").unlink()
    (api.root / "sales-dashboard" / "app.js").symlink_to(mine)
    start(api, {"project": "sales-dashboard", "change": "x", "engine": "ollama"})
    assert mine.read_text() == "mine"


@needs_node
def test_async_tests_and_stray_files_go_back_to_the_engine(go):
    bad = {**FILES, "tests/tests.js": 'test("later", async () => { equal(1, 2); });', "build.py": "x"}
    r = start(go([*write(bad), ("text", "done"), *write({"tests/tests.js": FILES["tests/tests.js"]}), ("text", "Repaired.")] + REVIEW))
    assert r["status"] == "done" and r["result"]["problems"] == [] and r["result"]["checks"]["tests"] == 7


def test_a_silent_claude_is_stopped_at_the_time_limit(tmp_path, monkeypatch):
    from atlas_fixer import engines
    from conftest import install_fake_exe
    install_fake_exe(tmp_path / "bin", "claude", "import time\ntime.sleep(60)", monkeypatch)
    monkeypatch.setattr(engines, "guard_selftest", lambda: True)
    (tmp_path / "r").mkdir()
    ctx = engines.EngineCtx(tmp_path / "r", "t", "", lambda *a: None, None, engines.Budget(5, time.monotonic() + 1), lambda: False)
    t0 = time.monotonic()
    with pytest.raises(engines.BudgetExceeded):
        engines.ClaudeEngine().run(ctx)
    assert time.monotonic() - t0 < 12


def test_a_change_keeps_the_old_version_and_the_persons_own_files(go):
    new = FILES["app.js"].replace('"Sales dashboard")', '"Sales 2026")')
    api = go(GOOD + REVIEW + [*write({"app.js": new}), ("text", "Changed the title.")] + REVIEW)
    start(api)
    d = api.root / "sales-dashboard"
    (d / "my sales.csv").write_text("Date,Amount\n2026-01-01,SECRET-NUMBER")
    r = start(api, {"project": "sales-dashboard", "change": "call it Sales 2026", "engine": "ollama"})["result"]
    assert r["project"] == "sales-dashboard" and "Sales 2026" in (d / "app.js").read_text()
    assert "SECRET-NUMBER" in (d / "my sales.csv").read_text()
    kept = list((d / ".versions").iterdir())
    assert len(kept) == 1 and "Sales 2026" not in (kept[0] / "app.js").read_text()
    assert json.loads((d / build.MARKER).read_text())["brief"][-1] == "Change: call it Sales 2026"
    assert "my sales.csv" not in build.projects(api.root)[0]["files"]


def test_the_same_name_makes_a_second_folder_and_foreign_folders_are_left_alone(go):
    api = go((GOOD + REVIEW))
    (api.root / "sales-dashboard").mkdir(parents=True)
    (api.root / "sales-dashboard" / "keep.txt").write_text("mine")
    r = start(api)["result"]
    assert (r["project"], r["title"]) == ("sales-dashboard-2", "Sales dashboard 2")
    assert [f.name for f in (api.root / "sales-dashboard").iterdir()] == ["keep.txt"]
    assert api.call("POST", "/v1/projects/open", {"name": "sales-dashboard"})[0] == 404


def test_only_one_at_a_time_and_it_can_be_stopped(go, monkeypatch):
    api = go([])
    hold = []
    monkeypatch.setattr(api.srv.manager.ollama, "run", lambda ctx: hold.append(1) or [time.sleep(0.05) for _ in iter(lambda: ctx.is_cancelled(), True)] and "")
    jid = api.call("POST", "/v1/builds", WISH)[1]["id"]
    code, err, _ = api.call("POST", "/v1/builds", WISH)
    assert code == 409 and err["error"]["code"] == "build_running"
    assert api.call("GET", "/v1/projects")[1]["running"] == jid
    api.call("POST", f"/v1/jobs/{jid}/cancel", {})
    assert api.wait_status(jid, {"cancelled"}, 30) == "cancelled" and not api.root.exists()
    assert api.call("POST", f"/v1/jobs/{jid}/approve", {})[0] == 409


def test_nothing_written_and_no_engine_are_errors(go, make_api, tmp_path):
    job = start(go([("text", "I would build it like this.")] * 6))
    assert job["status"] == "error" and job["error"]["code"] == "no_changes"
    api = make_api(projects=tmp_path / "p", ollama_url="http://127.0.0.1:1")
    job = start(api)
    assert job["status"] == "error" and job["error"]["code"] == "engine_unavailable"


@pytest.mark.parametrize("body", [{}, {"title": "", "what": "x"}, {"title": "x", "what": ""}, {"title": "x" * 61, "what": "x"}, {"title": 5, "what": "x"}, {"title": "x", "what": "y", "engine": "gpt"},
                                  {"title": "x", "what": "y" * 2001}, {"title": "x", "what": "y", "document": "z" * 6001}, {"title": "x", "what": "y", "document": 5}])
def test_bad_requests(go, body):
    assert go([]).call("POST", "/v1/builds", body)[0] == 400


def test_an_app_from_a_document(go, monkeypatch):
    api, seen = go(GOOD + REVIEW), []
    real = api.srv.manager.ollama.run
    monkeypatch.setattr(api.srv.manager.ollama, "run", lambda ctx: seen.append(ctx.task) or real(ctx))
    code, r, _ = api.call("POST", "/v1/builds", {**WISH, "data": "", "document": "Annual leave: 18 days.\nSick leave: 7 days.", "document_title": "Leave Policy"})
    assert code == 202 and r["document"] is True
    assert api.wait_status(r["id"], {"done", "error", "cancelled"}, 200) == "done"
    assert "| Annual leave: 18 days.\n| Sick leave: 7 days.\n" in seen[0] and '"Leave Policy"' in seen[0] and "The data: the document below" in seen[0]
    marker = (api.root / "sales-dashboard" / build.MARKER).read_text("utf-8")
    assert "Made from the document: Leave Policy" in marker and "18 days" not in marker


def test_without_a_document_nothing_is_said_about_one(tmp_path):
    spec = build.validate(WISH, tmp_path)
    assert spec["document"] == "" and "document" not in build.task_text(spec, []).split("HOW THE APP IS MADE")[0]


@pytest.mark.parametrize("name", ["../x", "nope", "", None, 5, "..", "C:\\Windows"])
def test_only_own_projects_can_be_opened_or_changed(go, name):
    api = go([])
    assert api.call("POST", "/v1/projects/open", {"name": name})[0] == 404
    if name is not None:
        assert api.call("POST", "/v1/builds", {"project": name, "change": "x"})[0] == 404


def test_open_starts_the_page_and_nothing_from_the_request(go, monkeypatch):
    api = go(GOOD + REVIEW)
    start(api)
    calls = []
    monkeypatch.setattr(build.subprocess, "Popen", lambda a, **k: calls.append(a[-1]))
    monkeypatch.setattr(build.os, "startfile", calls.append, raising=False)      # Windows: else the test opens a real page
    assert api.call("POST", "/v1/projects/open", {"name": "sales-dashboard"})[1] == {"opened": "Sales dashboard"}
    assert calls == [str(api.root / "sales-dashboard" / "index.html")]


def test_names_are_safe():
    assert [build.slug_of(x) for x in ("Sales & Stock!", "../../etc", "CON", "नमस्ते", "a" * 80)] == ["sales-stock", "etc", "app-con", "app", "a" * 40]


@pytest.fixture
def app(tmp_path):
    d = tmp_path / "app"
    shutil.copytree(SAMPLE, d)
    for f in build.KIT_FILES:
        shutil.copy(build.KIT / f, d / f)
    return d


@pytest.mark.parametrize("file,text,why", [
    ("app.js", 'fetch("x")', "network"), ("app.js", 'const u = "https://evil.example/a";', "internet address"), ("index.html", '<script src="https://cdn.example.com/x.js"></script>', "internet address"),
    ("index.html", '<script src="gone.js"></script>', "does not exist"), ("app.js", 'import x from "y"', "import"), ("app.js", 'import/**/("x").catch((e) => e)', "import"),
    ("app.js", "location.href = 'ht' + 'tp:/' + '/x'", "another address"), ("app.js", "window.open('x')", "another address"), ("app.js", "location['href'] = x", "another address"),
    ("index.html", '<meta http-equiv="refresh" content="0;url=x">', "redirect"), ("index.html", '<iframe src="x"></iframe>', "frame")])
def test_the_internet_is_refused(app, file, text, why):
    (app / file).write_text((app / file).read_text() + "\n" + text)
    assert any(why in p for p in build.read_checks(app, build.own_files(app)))


@pytest.mark.parametrize("js", ["const location = row.location; location.replace(' ', '')", "item.location = input.value;", "rows.map(({ location }) => location.replace('a', 'b'))", "const t = `You can import your file here, ${name}`;"])
def test_an_app_with_places_is_not_refused(app, js):
    (app / "app.js").write_text(js)
    assert build.read_checks(app, build.own_files(app)) == []


@pytest.mark.parametrize("js", ["const u=`a//b`; fetch('x')", "const r=/'/; fetch('x'); const z='q'", "const a = `${fetch('x')}`", "window.location = 'x'"])
def test_real_calls_are_found_behind_texts(app, js):
    (app / "app.js").write_text(js)
    assert build.read_checks(app, build.own_files(app)) != []


def test_ordinary_code_is_not_refused(app):
    (app / "app.js").write_text("""const t = "import your file"; const u = 'open(x) http'; // fetch the rows, location = here
      const k = location.pathname; if (location.href === k) open(1); const o = { import: 1 }; o.import; function open(x) { return x; }""")
    assert build.read_checks(app, build.own_files(app)) == []


def test_the_rule_comes_first_whatever_the_page_looks_like():
    for page in ("<!-- <head> --><!doctype html><html><head><title>x</title></head></html>", "<script>1</script><head></head>", "", "<!DOCTYPE html PUBLIC 'x'>\n<p>"):
        once = build.with_csp(page)
        assert once.startswith("<!doctype html>\n<meta http-equiv") and build.with_csp(once) == once
        assert build.with_csp(build.with_csp(page, probe=True)) == once


def test_strange_files_are_refused(app):
    (app / "run.exe").write_text("x")
    with pytest.raises(ValidationError):
        build.own_files(app)


@needs_node
@pytest.mark.parametrize("attack", [
    'test("x", () => { require("fs"); });', 'test("x", () => { process.exit(0); });',
    'test("x", () => { const p = test.constructor("return process")(); p.exit(0); });',
])
def test_new_code_cannot_reach_the_computer_in_node(app, tmp_path, attack):
    (app / "tests" / "tests.js").write_text(attack)
    r = build.check(app, tmp_path)
    assert not r["ok"] and r["tests"] == 0


@needs_node
def test_node_itself_may_not_read_or_start_anything_else(tmp_path):
    (tmp_path / "a").mkdir()
    (tmp_path / "secret").write_text("x")
    code = f'try {{ require("fs").readFileSync({json.dumps(str(tmp_path / "secret"))}) ; console.log("read") }} catch (e) {{ console.log(e.code) }} try {{ require("child_process").execSync("id"); console.log("ran") }} catch (e) {{ console.log(e.code) }}'
    (tmp_path / "a" / "x.js").write_text(code)
    for flag in ("--permission", "--experimental-permission"):
        out = subprocess.run(["node", flag, f"--allow-fs-read={tmp_path / 'a'}/*", str(tmp_path / "a" / "x.js")], capture_output=True, text=True)
        if "bad option" not in out.stderr:
            assert out.stdout.split() == ["ERR_ACCESS_DENIED", "ERR_ACCESS_DENIED"]
            return


def test_without_node_and_browser_nothing_is_claimed(app, tmp_path, monkeypatch):
    monkeypatch.setattr(build.shutil, "which", lambda n: None)
    monkeypatch.setattr(build, "find_browser", lambda: None)
    assert build.check(app, tmp_path) == {"ok": True, "tests": None, "browser": None, "problems": []}


@needs_browser
@pytest.mark.parametrize("js,why", [("throw new Error('boom');", "boom"), ("document.querySelector('main').replaceChildren();", "nearly empty"),
                                    ("Kit.show('#app', Kit.el('p', {}, 'A long enough text to be a page'), Kit.el('button', {onclick: () => { null.x; }}, 'Go'));", "null"),
                                    ("document.body.append(Kit.el('div', {class: 'too-wide'}, 'x'));", "too wide"), ("while (true) {}", "did not finish loading"),
                                    ("addEventListener('click', () => fetch('x'))", "network")])
def test_the_browser_check_finds_what_is_broken(app, tmp_path, js, why):
    (app / "style.css").write_text(".too-wide { width: 900px; }")
    (app / "app.js").write_text((app / "app.js").read_text() + "\n" + js)
    r = build.check(app, tmp_path)
    assert not r["ok"] and any(why in p for p in r["problems"]), r


@needs_browser
def test_a_finished_page_cannot_send_anything(app, tmp_path):
    (app / "app.js").write_text("const a = new Image(); a.src = 'ht' + 'tp://127.0.0.1:9/x'; Kit.show('#app', 'A long enough text to be a page');")
    r = build.check(app, tmp_path)
    assert any("blocked: img-src" in p for p in r["problems"]), r


def xlsx(path):
    ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("xl/workbook.xml", f'<workbook {ns} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S" sheetId="1" r:id="rId7"/></sheets></workbook>')
        z.writestr("xl/_rels/workbook.xml.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId7" Target="worksheets/sheet1.xml" Type="t"/></Relationships>')
        z.writestr("xl/styles.xml", f'<styleSheet {ns}><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>')
        z.writestr("xl/sharedStrings.xml", f'<sst {ns}><si><t>Date</t></si><si><t>Amount</t></si><si><r><t>North </t></r><r><t>&amp; East</t></r></si></sst>')
        z.writestr("xl/worksheets/sheet1.xml", f'<worksheet {ns}><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="inlineStr"><is><t>Region</t></is></c></row>'
                                               '<row><c r="A2" s="1"><v>46000</v></c><c r="B2"><v>12.5</v></c><c r="D2" t="s"><v>2</v></c></row></sheetData></worksheet>')


@needs_browser
def test_a_real_excel_file_is_read(app, tmp_path):
    import base64
    xlsx(tmp_path / "s.xlsx")
    data = base64.b64encode((tmp_path / "s.xlsx").read_bytes()).decode()
    (app / "app.js").write_text(f"const b = Uint8Array.from(atob('{data}'), (c) => c.charCodeAt(0)); Kit.readTable(new File([b], 's.xlsx')).then((r) => document.title = JSON.stringify(r), (e) => document.title = 'ERR ' + e.message);"
                                # the check's clock runs fast; unpacking does not. These short waits give it real time.
                                "let n = 0; const t = setInterval(() => { for (let i = 0; i < 4e6; i++); if (++n > 60) clearInterval(t); }, 20);")
    out = build._browse(build.find_browser(), ["--dump-dom"], app, tmp_path, lambda: False, "800,600")
    title = re.search(r"<title>(.*?)</title>", out).group(1).replace("&amp;", "&")
    assert json.loads(title) == [{"Date": "2025-12-09", "Amount": 12.5, "Column 3": "", "Region": "North & East"}]


@needs_node
def test_the_kit_reads_numbers_dates_and_csv(tmp_path):
    js = r'''require(%s); const K = globalThis.Kit; console.log(JSON.stringify([
      ["1,234.50", "₹ 1 200", "(300)", "1.234,50", "12,5", "-5", "", "abc", "1,00,000"].map((x) => String(K.toNumber(x))),
      ["2026-03-09", "9/3/2026", "31/12/2026", "12/31/2026", "9 Mar 2026", 46000, "31/02/2026", "soon"].map(K.toDate),
      K.parseCsv('\uFEFFName;Note\r\n"A;B";"say ""hi"""\r\n\r\nC;'), K.toCsv([{ a: "=1+1", b: -5, c: "x,y" }])]))''' % json.dumps(str(build.KIT / "kit.js"))
    more = """require(%s); const K = Kit; console.log(JSON.stringify([["Rs. 500","Rs.1,200.50","₹ 1,00,000/-","1234,56","0,125","1.234.567","1.5E+03","300-","−5","A-12","12%%","12 March"].map((x) => String(K.toNumber(x))),
      ["9-Mar-2026","09-Mar-26","09/03/26","2026/03/09","Mar 9, 2026","9th March 2026","9 Foo 2026"].map(K.toDate), K.sorted([{a:3000},{a:25000},{a:""},{a:100000},{a:9000}], "a").map((r) => r.a), K.parseCsv("A;B\\n1.234;x\\n12,50;y")]))""" % json.dumps(str(build.KIT / "kit.js"))
    got = json.loads(subprocess.run(["node", "-e", more], capture_output=True, text=True, check=True).stdout)
    assert got == [["500", "1200.5", "100000", "1234.56", "0.125", "1234567", "1500", "-300", "-5", "NaN", "12", "NaN"], ["2026-03-09"] * 6 + [""], [3000, 9000, 25000, 100000, ""], [{"A": "1234", "B": "x"}, {"A": "12,50", "B": "y"}]]
    out = json.loads(subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True).stdout)
    assert out[0] == ["1234.5", "1200", "-300", "1234.5", "12.5", "-5", "NaN", "NaN", "100000"]
    assert out[1] == ["2026-03-09", "2026-03-09", "2026-12-31", "2026-12-31", "2026-03-09", "2025-12-09", "", ""]
    assert out[2] == [{"Name": "A;B", "Note": 'say "hi"'}, {"Name": "C", "Note": ""}] and out[3] == "a,b,c\r\n'=1+1,-5,\"x,y\""


def test_claude_gets_one_line_as_system_text_and_the_rules_in_the_task():
    from atlas_fixer.engines import claude_command
    cmd = claude_command("claude", "p", system=build.SYSTEM)
    assert "\n" not in cmd[-1] and "Atlas Builder" in cmd[-1]
    assert "Kit.barChart" in build.task_text(build.validate(WISH, Path("/nope")), [])
