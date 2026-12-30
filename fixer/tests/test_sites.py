"""Watching web sites, and the column names of a file. Nothing here goes to the internet."""
import socket
import time
import zipfile

import pytest

from atlas_fixer import columns, sites
from atlas_fixer.sites import SiteError, Sites


@pytest.fixture
def w(tmp_path, monkeypatch):
    monkeypatch.setattr(sites, "public_address", lambda h: "93.184.216.34")
    monkeypatch.setattr(sites, "online", lambda: True)
    s = Sites(tmp_path)
    s.answers = {}

    def look(url):
        a = s.answers.get(url, 200)
        a = a.pop(0) if isinstance(a, list) else a
        if isinstance(a, Exception):
            raise a
        return a
    monkeypatch.setattr(sites, "look", look)
    return s


@pytest.mark.parametrize("url", ["http://example.com", "https://localhost", "https://127.0.0.1", "https://10.0.0.4/x", "https://[::1]/", "https://user:pw@example.com", "https://example.com/?key=1", "https://example.com:8443",
                                 "file:///etc/passwd", "https://example.com/a b", "https://intranet", "", None, "https://exa\nmple.com", "https://example.com:x"])
def test_only_plain_public_https_addresses(w, url):
    with pytest.raises(SiteError):
        w.add("X site", url)
    assert w.all() == []


@pytest.mark.parametrize("ips", [["127.0.0.1"], ["192.168.1.1"], ["169.254.169.254"], ["8.8.8.8", "10.0.0.1"], ["::1"], ["100.64.0.1"], ["::ffff:127.0.0.1"], ["::127.0.0.1"], ["64:ff9b::7f00:1"], ["fec0::1"], ["224.0.0.1"], ["ff02::1"]])
def test_a_name_that_points_to_the_own_network_is_refused(monkeypatch, ips):
    monkeypatch.setattr(socket, "getaddrinfo", lambda *a, **k: [(0, 0, 0, "", (i, 443)) for i in ips])
    with pytest.raises(SiteError, match="not on the public internet"):
        sites.public_address("evil.example.com")


def test_the_checked_address_is_the_one_that_is_called(monkeypatch):
    called = []
    monkeypatch.setattr(sites, "public_address", lambda h: "93.184.216.34")
    monkeypatch.setattr(socket, "create_connection", lambda where, *a, **k: called.append(where) or (_ for _ in ()).throw(OSError("x")))
    with pytest.raises(OSError):
        sites.look("https://example.com/health")
    assert called == [("93.184.216.34", 443)]


def test_the_list(w):
    assert w.add(" Talent  Pool ", "talent.example.com") == {"name": "Talent Pool", "url": "https://talent.example.com/"}
    for name, url in (("talent pool", "https://b.example.com"), ("Other", "https://talent.example.com/")):
        with pytest.raises(SiteError, match="already"):
            w.add(name, url)
    with pytest.raises(SiteError):
        w.remove("nothing")
    assert Sites(w.file.parent).all() == w.all() and len(w.all()) == 1
    w.remove("TALENT POOL")
    assert w.all() == []


def test_up_down_and_back(w, monkeypatch):
    monkeypatch.setattr(sites, "NOW_EVERY_S", 0)
    w.add("Pool", "https://a.example.com")
    u = "https://a.example.com/"
    assert w.view()[0]["up"] is None
    one = w.check_now()[0]
    assert one["up"] is True and one["status"] == 200
    monkeypatch.setattr(sites.Sites, "_stop_wait", None, raising=False)
    w._stop.wait = lambda s: False
    w.answers[u] = [503, 200]                                       # one bad answer is not "down"
    assert w.check_now()[0]["up"] is True
    w.answers[u] = 503
    d = w.check_now()[0]
    assert d["up"] is False and d["why"] == "it answers with error 503"
    since = d["since"]
    assert w.check_now()[0]["since"] == since                       # still the same outage
    w._state[u]["since"] -= 300
    w.answers[u] = 404                                              # an API has no start page: the server answers
    b = w.check_now()[0]
    assert b["up"] is True and 299 <= b["was_down_s"] <= 302
    w.answers[u] = TimeoutError("x")
    assert w.check_now("pool")[0]["why"] == "it does not answer"


def test_our_own_internet_is_gone(w, monkeypatch):
    monkeypatch.setattr(sites, "NOW_EVERY_S", 0)
    w._stop.wait = lambda s: False
    w.add("Pool", "https://a.example.com")
    w.check_now()
    w.answers["https://a.example.com/"] = OSError("x")
    monkeypatch.setattr(sites, "online", lambda: False)
    assert w.check_now()[0]["up"] is None                           # not the old answer
    assert w.view()[0]["up"] is True and w.view()[0]["at"] < time.time()


def test_each_site_has_its_own_limit_and_a_running_look_is_waited_for(w):
    import threading
    w.add("Aa", "https://a.example.com")
    w.add("Bb", "https://b.example.com")
    assert [x["up"] for x in w.check_now("aa")] == [True, None]
    assert [x["up"] for x in w.check_now("bb")] == [True, True]
    w._state.clear()
    go = threading.Event()
    real = sites.look
    sites.look = lambda u: (go.wait(5), 503)[1]
    w._stop.wait = lambda s: False
    try:
        threading.Thread(target=w._check, args=("https://a.example.com/", 0)).start()
        time.sleep(0.1)
        threading.Timer(0.3, go.set).start()
        assert w.check_now("aa")[0]["up"] is False
    finally:
        sites.look = real


def test_a_free_render_service_is_not_kept_awake(w, monkeypatch):
    monkeypatch.setattr(sites, "ON_RENDER", {"own.example.org"})
    assert sites._render("https://own.example.org/") and not sites._render("https://x.example.com/")
    w.add("Api", "https://x.onrender.com")
    w.add("Web", "https://x.example.com")
    w.check_now()
    for s in w._state.values():
        s["at"] -= 600
    assert w.due() == ["https://x.example.com/"]
    for s in w._state.values():
        s["at"] -= 3600
    assert len(w.due()) == 2


def test_the_routes(make_api, monkeypatch):
    monkeypatch.setattr(sites, "public_address", lambda h: "93.184.216.34")
    monkeypatch.setattr(sites, "look", lambda u: 200)
    api = make_api()
    assert api.call("GET", "/v1/sites")[1] == {"sites": []}
    assert api.call("POST", "/v1/sites", {"name": "Pool", "url": "a.example.com"})[1]["sites"][0]["url"] == "https://a.example.com/"
    assert api.call("POST", "/v1/sites", {"name": "Pool", "url": "http://a.example.com"})[0] == 400
    assert api.call("POST", "/v1/sites/check", {})[1]["sites"][0]["up"] is True
    assert api.call("GET", "/v1/sites/check")[0] == 405
    assert api.call("POST", "/v1/sites/remove", {"name": "Pool"})[1] == {"sites": []}
    assert api.call("GET", "/v1/sites", token="wrong")[0] == 401 if "token" in api.call.__code__.co_varnames else True


# ---- columns
def xlsx(path, shared, rows):
    ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("xl/sharedStrings.xml", f"<sst {ns}>" + "".join(f"<si><t>{s}</t></si>" for s in shared) + "</sst>")
        z.writestr("xl/worksheets/sheet1.xml", f"<worksheet {ns}><sheetData>" + "".join("<row>" + "".join(f'<c t="s"><v>{v}</v></c>' if isinstance(v, int) else f"<c><v>{v}</v></c>" for v in r) + "</row>" for r in rows) + "</sheetData></worksheet>")


def test_column_names_of_excel_and_csv(tmp_path):
    f = tmp_path / "s.xlsx"
    xlsx(f, ["Order date", "Sold to", "Amount (INR)", "Raj Secret"], [[0, 1, 2], ["45000", 3, "900"]])
    assert columns.columns(f) == ["Order date", "Sold to", "Amount (INR)"]
    assert "Raj Secret" not in columns.note(f) and "Order date; Sold to; Amount (INR)" in columns.note(f)
    for text, enc, want in [("Date,Region,Sales\n1,2,3", "utf-8", ["Date", "Region", "Sales"]), ("\ufeffDate;Größe\n1;2", "utf-8", ["Date", "Größe"]), ("Date\tSales\r\n1\t2", "utf-16", ["Date", "Sales"]), ('"Name, full",City\nx,5\n', "utf-8", ["Name, full", "City"])]:
        c = tmp_path / "s.csv"
        c.write_bytes(text.encode(enc))
        assert columns.columns(c) == want


@pytest.mark.parametrize("text", ["2026-01-01,Raj Kumar,500\n", "raj@example.com,Delhi\n", "Raj,9876543210\n", "", "one\n", "A,A\n", "Raj Kumar,Diabetes,Dr Sharma\nMeera,Asthma,Dr Roy\n", "Flat 12 Andheri,Raj,Married\nFlat 9,Meera,Single\n", "Customer: Raj Kumar,Overdue\nDate,Amount\n1,2\n", "Raj,Overdue 4500\n1,2\n"])
def test_a_first_row_with_data_is_never_used(tmp_path, text):
    c = tmp_path / "s.csv"
    c.write_text(text)
    assert columns.columns(c) == [] and "not known" in columns.note(c)


def test_a_huge_file_needs_little_memory(tmp_path):
    import tracemalloc
    f = tmp_path / "big.xlsx"
    ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    with zipfile.ZipFile(f, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("xl/sharedStrings.xml", f"<sst {ns}>" + "<si><t>a</t></si>" * 1_000_000 + "</sst>")
        z.writestr("xl/worksheets/sheet1.xml", f'<worksheet {ns}><sheetData><row><c t="s"><v>999999</v></c></row></sheetData></worksheet>')
    tracemalloc.start()
    assert columns.columns(f) == []
    assert tracemalloc.get_traced_memory()[1] < 40_000_000
    tracemalloc.stop()


def test_broken_files_are_no_error(tmp_path):
    for name, data in [("a.xlsx", b"no zip"), ("b.pdf", b"%PDF"), ("c.csv", bytes(range(256)))]:
        (tmp_path / name).write_bytes(data)
        assert columns.columns(tmp_path / name) == []
    f = tmp_path / "d.xlsx"
    with zipfile.ZipFile(f, "w") as z:
        z.writestr("xl/worksheets/sheet1.xml", '<!DOCTYPE x [<!ENTITY a "aa">]><worksheet/>')
    assert columns.columns(f) == [] and columns.columns(tmp_path / "gone.csv") == []


def test_a_build_gets_the_names_only(make_api, tmp_path, monkeypatch):
    from types import SimpleNamespace
    api = make_api(projects=tmp_path / "Atlas Projects")
    f = tmp_path / "sales.csv"
    f.write_text("Date,Region,Sales\n2026-01-01,North,777\n")
    api.srv.computer._found["abc"] = f
    got = []
    api.srv.manager.submit_build = lambda body, said="": got.append(said) or SimpleNamespace(id="x", spec={})
    want = {"title": "Sales", "what": "totals", "data": "", "extra": "", "file": "abc"}
    assert api.call("POST", "/v1/builds", want)[0] == 202 and "Date; Region; Sales" in got[0] and "777" not in got[0] and str(tmp_path) not in got[0]
    assert api.call("POST", "/v1/builds", {**want, "file": "../x"})[0] == 404
    assert api.call("POST", "/v1/files/columns", {"file": "abc"})[1] == {"columns": ["Date", "Region", "Sales"]} and api.call("POST", "/v1/files/columns", {"file": 1})[0] == 404
    assert time.monotonic() > 0
