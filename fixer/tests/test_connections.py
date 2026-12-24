"""Reading other accounts, the database and backups. Web services are played; the database is real when ATLAS_TEST_DB is set (postgresql://...)."""
import base64
import io
import json
import os
import subprocess
import time
import urllib.error
from types import SimpleNamespace

import pytest

from atlas_fixer import backup, connections
from atlas_fixer.budget import Budget
from atlas_fixer.connections import ConnectionFailed, Connections, only_select, pg_env
from atlas_fixer.engines import ClaudeEngine
from test_second import go  # noqa: F401

DB = os.environ.get("ATLAS_TEST_DB", "")
needs_db = pytest.mark.skipif(not DB, reason="ATLAS_TEST_DB is not set")
JIRA = {"site": "team.atlassian.net", "user": "a@b.c", "key": "jira-key-1"}


class Web:
    def __init__(self, answers):
        self.answers, self.calls = answers, []

    def __call__(self, req, timeout):
        self.calls.append((req.full_url, dict(req.header_items())))
        a = next((v for k, v in self.answers.items() if k in req.full_url), 404)
        if isinstance(a, int):
            raise urllib.error.HTTPError(req.full_url, a, "x", {}, io.BytesIO(b"secret words of the server"))
        return io.BytesIO(json.dumps(a).encode())


ISSUES = {"issues": [{"key": "SHOP-7", "fields": {"summary": "Cart is empty", "status": {"name": "To do"}}}]}
ISSUE = {"fields": {"summary": "Cart is empty", "description": {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Add an item, reload."}]}]}}}


def test_a_key_is_tried_then_kept_and_goes_only_to_its_own_address(tmp_path):
    w = Web({"search/jql": ISSUES})
    c = Connections(tmp_path, w)
    assert c.save("jira", {**JIRA, "site": "https://Team.atlassian.net/browse"}) == "1 open task for you in Jira."
    assert all(u.startswith("https://team.atlassian.net/") for u, _ in w.calls) and base64.b64decode(w.calls[0][1]["Authorization"][6:]) == b"a@b.c:jira-key-1"
    assert c.read("jira")["rows"] == [{"title": "SHOP-7: Cart is empty", "note": "To do", "url": "https://team.atlassian.net/browse/SHOP-7"}]
    assert "jira-key-1" not in json.dumps(c.view()) and [x["on"] for x in c.view()] == [False, True, False, False, False, False]
    c.remove("jira")
    assert not (tmp_path / "connections.json").exists()


@pytest.mark.parametrize("site", ["evil.example", "team.atlassian.net.evil.example", "evil.example/team.atlassian.net", "team.atlassian.net@evil.example", ""])
def test_the_jira_key_goes_nowhere_else(tmp_path, site):
    w = Web({"": {}})
    with pytest.raises(ConnectionFailed):
        Connections(tmp_path, w).save("jira", {**JIRA, "site": site})
    assert w.calls == [] and not (tmp_path / "connections.json").exists()


def test_a_wrong_key_is_not_kept_and_its_answer_not_repeated(tmp_path):
    with pytest.raises(ConnectionFailed) as e:
        Connections(tmp_path, Web({"": 401})).save("figma", {"key": "k" * 20})
    assert "did not accept" in e.value.message and "secret words" not in e.value.message and not (tmp_path / "connections.json").exists()


def test_no_redirect_with_a_key(tmp_path):
    import threading
    from http.server import BaseHTTPRequestHandler, HTTPServer
    hits = []

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def do_GET(self):
            hits.append((self.path, self.headers.get("X-Figma-Token")))
            self.send_response(302)
            self.send_header("Location", "/second")
            self.end_headers()
    s = HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    with pytest.raises(ConnectionFailed):
        Connections(tmp_path)._json(f"http://127.0.0.1:{s.server_address[1]}/first", {"X-Figma-Token": "k"}, "Figma")
    s.shutdown()
    assert [p for p, _ in hits] == ["/first"]


def test_deploys(tmp_path):
    w = Web({"/deploys": [{"deploy": {"status": "build_failed", "finishedAt": "2026-12-24T10:00:00Z"}}], "render.com/v1/services": [{"service": {"id": "srv-12345", "name": "api", "dashboardUrl": "https://dashboard.render.com/x"}}],
             "vercel.com": {"deployments": [{"name": "web", "state": "READY", "created": 1766570000000, "inspectorUrl": "https://vercel.com/x"}, {"name": "web", "state": "ERROR", "created": 1}]}})
    c = Connections(tmp_path, w)
    assert c.save("render", {"key": "r"}) == "Render: the last deploy failed for api."
    assert c.save("vercel", {"key": "v"}) == "Vercel: 1 project, no failed deploy."


def test_what_a_task_names_is_read_for_the_agent(tmp_path):
    box = {"type": "FRAME", "name": "Home", "absoluteBoundingBox": {"width": 390, "height": 844}, "fills": [{"color": {"r": 1, "g": 0, "b": 0.5}}], "layoutMode": "VERTICAL", "itemSpacing": 8, "children": [{"type": "TEXT", "name": "t", "characters": "Hello", "style": {"fontFamily": "Inter", "fontSize": 14, "fontWeight": 600}}, {"type": "TEXT", "name": "gone", "visible": False}]}
    w = Web({"issue/SHOP-7": ISSUE, "figma.com/v1/me": {"handle": "me"}, "/nodes": {"name": "App", "nodes": {"1:2": {"document": box}}}, "search/jql": ISSUES})
    c = Connections(tmp_path, w)
    assert c.words("fix SHOP-7") == "" and w.calls == []
    c.save("jira", JIRA), c.save("figma", {"key": "f" * 10})
    s = c.words("Do SHOP-7 like https://www.figma.com/design/AbCdEfGhIjKl/App?node-id=1-2&t=x in UTF-8")
    assert "Jira task SHOP-7: Cart is empty\nAdd an item, reload." in s and 'FRAME "Home" 390x844 #ff0080 column gap 8' in s and 'Inter 14 weight 600 "Hello"' in s and "gone" not in s
    assert "ids=1%3A2" in w.calls[-1][0]


def test_only_the_owner_opens_his_accounts(go):  # noqa: F811
    asked = []
    go.m.links = SimpleNamespace(words=lambda t: asked.append(t) or "Jira task SHOP-7: x")
    j = go(task="fix SHOP-7", second=False, asked_in="Asked for in a team chat")
    assert j.status == "awaiting_approval" and asked == []
    go(task="fix SHOP-7", second=False)
    assert asked == ["fix SHOP-7"] and "Jira task SHOP-7: x" in go.runs[-1][2]


# ---- the database
def test_the_password_is_never_an_argument():
    e = pg_env("postgresql://me:p%40ss@db.example:6543/shop?sslmode=disable")
    assert (e["PGHOST"], e["PGPORT"], e["PGUSER"], e["PGPASSWORD"], e["PGDATABASE"], e["PGSSLMODE"]) == ("db.example", "6543", "me", "p@ss", "shop", "require")
    for bad in ("mysql://a:b@c/d", "postgresql://host/db", "x", "postgresql://a:b@c/d'e", "postgresql://a:b@c:99999999/d"):
        with pytest.raises(ConnectionFailed):
            pg_env(bad)


@pytest.mark.parametrize("sql", ["SELECT city FROM sales", "```sql\nSELECT 1;\n```", "with x as (select 1) select * from x", "select updated_at from t where action = 'update'"])
def test_a_select_is_fine(sql):
    assert only_select(sql).lower().startswith(("select", "with"))


@pytest.mark.parametrize("sql", ["DELETE FROM sales", r"SELECT E'\\'' ) AS a; COMMIT; DELETE FROM t; SELECT * FROM (SELECT 'x'", """SELECT "a'", pg_read_file('/etc/passwd') from t""", "select * from pg_authid", "SELECT 1; DROP TABLE sales", "with x as (delete from sales returning *) select * from x", "select pg_read_file('/etc/passwd')", "select dblink('a','b')", "select set_config('a','b',false)", "select 1 -- x", "\\! ls",
                                 "select 1 into x", "select lo_export(1,'/x')", "select pg_terminate_backend(1)", "NO", "", "select $$a$$", "explain analyze delete from sales", "copy sales to '/x'", "select nextval ('s')"])
def test_everything_else_is_not_run(sql):
    with pytest.raises(ConnectionFailed):
        only_select(sql)


@needs_db
def test_the_real_database_is_only_read(tmp_path, monkeypatch):
    c = Connections(tmp_path)
    assert "table" in c.save("database", {"key": DB}) and any(r["title"] == "public.sales" for r in c.read("database")["rows"])
    m = SimpleNamespace(budget=Budget(tmp_path))
    seen = []
    monkeypatch.setattr(ClaudeEngine, "run", lambda self, ctx: seen.append(ctx.task) or "SELECT city, amount FROM public.sales ORDER BY amount DESC")
    r = c.ask_database(m, "Which city sold most?")
    assert r["columns"] == ["city", "amount"] and r["table"][0][0] == "Goa" and r["say"] == "2 rows."
    assert "public.sales(id integer" in seen[0] and "Pune" not in seen[0]                 # names, never rows
    monkeypatch.setattr(ClaudeEngine, "run", lambda self, ctx: "SELECT count(*) AS cities FROM public.sales")
    assert c.ask_database(m, "How many cities?")["say"] == "cities: 2."
    # Even when the check of the words had a hole, the connection itself refuses
    with pytest.raises(ConnectionFailed, match="read-only"):
        c._sql(c.get("database"), "INSERT INTO public.sales VALUES (9, 'x', 1)")
    with pytest.raises(ConnectionFailed):
        c.save("database", {"key": DB.replace("postgres@", "nobody@").replace("postgres:", "nobody:")})


@needs_db
def test_a_real_backup_can_be_put_back(tmp_path):
    c = Connections(tmp_path / "home")
    c.save("database", {"key": DB})
    said = []
    b = backup.Backups(tmp_path / "home", tmp_path / "copies", c, lambda *a: said.append(a))
    b.set(True)
    assert b.due(time.time())
    v = b.make()
    f = tmp_path / "copies" / v["files"][0]["name"]
    assert v["trouble"] == "" and said[-1][2] is True and not b.due(time.time()) and b.due(time.time() + 25 * 3600) and (os.name == "nt" or f.stat().st_mode & 0o077 == 0)
    env = {**os.environ, **pg_env(DB)}
    subprocess.run(["createdb", "atlas_back"], env=env, check=True)
    try:
        subprocess.run(["pg_restore", "--no-owner", "-d", "atlas_back", str(f)], env=env, check=True, capture_output=True)
        n = subprocess.run(["psql", "-XAtc", "select sum(amount) from public.sales"], env={**env, "PGDATABASE": "atlas_back"}, capture_output=True, text=True).stdout
        assert n.strip() == "30.5"
    finally:
        subprocess.run(["dropdb", "atlas_back"], env=env)


def fake_tools(monkeypatch, rc=0, listing="TABLE DATA public sales"):
    def run(args, cwd, env, timeout, *a, **k):
        assert not any("pw-1" in x for x in args)
        if "-f" in args:
            open(args[args.index("-f") + 1], "w").write("dump")
            return rc, "pg_dump: error: server version mismatch pw-1" if rc else "", False
        return 0, listing, False
    monkeypatch.setattr(backup, "run", run)
    monkeypatch.setattr(backup, "pg_tool", lambda n: n)


def make(tmp_path):
    c = Connections(tmp_path / "home")
    c.get = lambda k: {"key": "postgresql://u:pw-1@h/d"}
    return backup.Backups(tmp_path / "home", tmp_path / "copies", c)


def test_only_the_newest_stay_and_other_files_are_left_alone(tmp_path, monkeypatch):
    fake_tools(monkeypatch)
    b = make(tmp_path)
    b.folder.mkdir()
    for i in range(20):
        (b.folder / f"atlas-20260101-0000{i:02}.dump").write_text("x")
    (b.folder / "atlas-mine.dump").write_text("mine")
    b.make()
    assert len(b.files()) == backup.KEEP and (b.folder / "atlas-mine.dump").exists() and b.files()[0].read_text() == "dump"


@pytest.mark.parametrize("kw", [{"rc": 1}, {"listing": "nothing"}])
def test_a_copy_that_is_not_whole_is_not_kept(tmp_path, monkeypatch, kw):
    fake_tools(monkeypatch, **kw)
    b = make(tmp_path)
    with pytest.raises(ConnectionFailed):
        b.make()
    v = b.view()
    assert v["files"] == [] and v["trouble"] and list(b.folder.iterdir()) == []
    b.set(True)
    assert not b.due(time.time()) and b.due(time.time() + 3700)


def test_the_setup_page_takes_a_key_and_never_shows_it(make_api):
    api = make_api()
    p, links = api.srv.setup, api.srv.links
    links._open = Web({"search/jql": ISSUES})
    from urllib.parse import urlencode
    say, bad = p.take(urlencode({"word": p.word, "do": "link-jira", **JIRA}).encode())
    assert (say, bad) == ("Jira is connected. 1 open task for you in Jira.", False)
    page = p.show().decode()
    assert "jira-key-1" not in page and "Jira: connected" in page and "Gmail: not connected" in page
    assert p.take(urlencode({"word": p.word, "do": "off-jira"}).encode())[1] is False and "Jira: not connected" in p.show().decode()
    assert p.take(urlencode({"word": p.word, "do": "link-nope"}).encode())[1] is True and connections.KINDS.keys() == {x["id"] for x in links.view()}


@needs_db
def test_nothing_ends_the_read_only_transaction(tmp_path, monkeypatch):
    c = Connections(tmp_path)
    c.save("database", {"key": DB})
    m = SimpleNamespace(budget=Budget(tmp_path))
    for evil in (r"SELECT E'\'' ) AS a; COMMIT; DELETE FROM public.sales; SELECT * FROM (SELECT 'x'", "SELECT 1) a; COMMIT; DELETE FROM public.sales; SELECT * FROM (SELECT 2", """SELECT "a'" ) x; COMMIT; DELETE FROM public.sales; SELECT * FROM (SELECT 'b'"""):
        monkeypatch.setattr(ClaudeEngine, "run", lambda self, ctx, evil=evil: evil)
        with pytest.raises(ConnectionFailed):
            c.ask_database(m, "How many sales?")
    assert c._sql(c.get("database"), "SELECT count(*) FROM public.sales")[1] == ["2"]


def test_a_warning_of_the_server_is_no_row(tmp_path, monkeypatch):
    monkeypatch.setattr(connections, "pg_tool", lambda n: n)
    monkeypatch.setattr(connections.subprocess, "run", lambda *a, **k: SimpleNamespace(returncode=0, stdout=b"t,n\npublic.a,5\n", stderr=b"WARNING: collation version mismatch"))
    assert Connections(tmp_path)._database({"key": "postgresql://u:p@h/d"})["rows"] == [{"title": "public.a", "note": "about 5 rows", "url": ""}]


def test_a_damaged_file_stops_no_work_and_can_be_mended(tmp_path):
    (tmp_path / "connections.json").write_text("{")
    c = Connections(tmp_path, Web({"search/jql": ISSUES}))
    assert c.words("fix the typo in UTF-8") == ""
    with pytest.raises(ConnectionFailed):
        c.view()
    c.save("jira", JIRA)
    assert c.get("jira")["key"] == "jira-key-1"


def test_jira_that_does_not_answer_is_said_to_the_agent(tmp_path):
    w = Web({"search/jql": ISSUES, "issue/": 500})
    c = Connections(tmp_path, w)
    c.save("jira", JIRA)
    n = len(w.calls)
    assert c.words("Read the file as UTF-8 and use SHA-256") == "" and len(w.calls) == n
    w.answers["issue/"] = 0
    real = c._json
    c._json = lambda *a: (_ for _ in ()).throw(connections.bad("Jira did not answer.", "no_answer", 502))
    assert "could not be read now" in c.words("do SHOP-7") and real
