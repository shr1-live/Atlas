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
    assert page.count("Content-Security-Policy") == 1 and "connect-src &#x27;none&#x27;" in page and "atlas-check" not in page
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
                                  {"title": "x", "what": "y" * 2001}])
def test_bad_requests(go, body):
    assert go([]).call("POST", "/v1/builds", body)[0] == 400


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
    monkeypatch.setattr(build.subprocess, "Popen", lambda a, **k: calls.append(a))
    assert api.call("POST", "/v1/projects/open", {"name": "sales-dashboard"})[1] == {"opened": "Sales dashboard"}
    assert calls == [["xdg-open", str(api.root / "sales-dashboard" / "index.html")]]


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
    ("index.html", '<script src="gone.js"></script>', "does not exist"), ("app.js", 'import x from "y"', "import")])
def test_the_internet_is_refused(app, file, text, why):
    (app / file).write_text((app / file).read_text() + "\n" + text)
    assert any(why in p for p in build.read_checks(app, build.own_files(app)))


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
                                    ("document.body.append(Kit.el('div', {class: 'too-wide'}, 'x'));", "too wide")])
def test_the_browser_check_finds_what_is_broken(app, tmp_path, js, why):
    (app / "style.css").write_text(".too-wide { width: 900px; }")
    (app / "app.js").write_text((app / "app.js").read_text() + "\n" + js)
    r = build.check(app, tmp_path)
    assert not r["ok"] and any(why in p for p in r["problems"]), r


@needs_browser
def test_a_finished_page_cannot_send_anything(app, tmp_path):
    (app / "app.js").write_text("new Image().src = 'ht' + 'tp://127.0.0.1:9/x'; Kit.show('#app', 'A long enough text to be a page');")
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
    out = build._browse(build.find_browser(), ["--dump-dom"], app / "index.html", tmp_path, lambda: False, "800,600")
    title = re.search(r"<title>(.*?)</title>", out).group(1).replace("&amp;", "&")
    assert json.loads(title) == [{"Date": "2025-12-09", "Amount": 12.5, "Column 3": "", "Region": "North & East"}]


@needs_node
def test_the_kit_reads_numbers_dates_and_csv(tmp_path):
    js = r'''require(%s); const K = globalThis.Kit; console.log(JSON.stringify([
      ["1,234.50", "₹ 1 200", "(300)", "1.234,50", "12,5", "-5", "", "abc", "1,00,000"].map((x) => String(K.toNumber(x))),
      ["2026-03-09", "9/3/2026", "31/12/2026", "12/31/2026", "9 Mar 2026", 46000, "31/02/2026", "soon"].map(K.toDate),
      K.parseCsv('\uFEFFName;Note\r\n"A;B";"say ""hi"""\r\n\r\nC;'), K.toCsv([{ a: "=1+1", b: -5, c: "x,y" }])]))''' % json.dumps(str(build.KIT / "kit.js"))
    out = json.loads(subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True).stdout)
    assert out[0] == ["1234.5", "1200", "-300", "1234.5", "12.5", "-5", "NaN", "NaN", "100000"]
    assert out[1] == ["2026-03-09", "2026-03-09", "2026-12-31", "2026-12-31", "2026-03-09", "2025-12-09", "", ""]
    assert out[2] == [{"Name": "A;B", "Note": 'say "hi"'}, {"Name": "C", "Note": ""}] and out[3] == "a,b,c\r\n'=1+1,-5,\"x,y\""


def test_claude_gets_one_line_as_system_text_and_the_rules_in_the_task():
    from atlas_fixer.engines import claude_command
    cmd = claude_command("claude", "p", system=build.SYSTEM)
    assert "\n" not in cmd[-1] and "Atlas Builder" in cmd[-1]
    assert "Kit.barChart" in build.task_text(build.validate(WISH, Path("/nope")), [])
