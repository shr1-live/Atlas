"""Voice control of the computer: off by default, a fixed list, serious things only after a yes, nothing for good."""
import json
import time

import pytest

from atlas_fixer import computer
from atlas_fixer.computer import Computer, ComputerError


class Fake:
    works = True

    def __init__(self):
        self.did = []
        self.open = [(1, "Report - Word"), (2, "Atlas - Google Chrome"), (3, "News - Google Chrome"), (4, "Password Manager")]

    def __getattr__(self, name):
        def f(*a):
            self.did.append((name, *a))
            return True
        return f

    def windows(self):
        return self.open

    def memory(self):
        return 100, 25

    def battery(self):
        return 80, False


@pytest.fixture
def pc(tmp_path, monkeypatch):
    menu = tmp_path / "menu" / "Tools"
    menu.mkdir(parents=True)
    for n in ("Google Chrome", "Word", "Notepad", "Notepad++", "Uninstall Word", "Visual Studio Code", "Visual Studio 2022", "Paint 3D", "Paint"):
        (menu / f"{n}.lnk").write_text("x")
    user = tmp_path / "me"
    for f in ("Documents/Budget 2026.xlsx", "Documents/old/budget notes.docx", "Downloads/budget.exe", "Downloads/.hidden/budget.pdf", "Desktop/Leave.pdf"):
        (user / f).parent.mkdir(parents=True, exist_ok=True)
        (user / f).write_text("x")
    sites = []
    monkeypatch.setattr(computer.webbrowser, "open", sites.append)
    monkeypatch.setattr(computer, "EVERY_S", 0)
    c = Computer(tmp_path / "home", system=Fake(), user=user, menus=[tmp_path / "menu"])
    c.sites = sites
    computer.switch(c.home, True)
    return c


def code(pc, *a, **k):
    with pytest.raises(ComputerError) as e:
        pc.do(*a, **k)
    return e.value.code


def test_it_is_off_until_switched_on_at_the_computer(tmp_path, make_api, capsys):
    api = make_api()
    assert api.call("GET", "/v1/computer")[1]["on"] is False
    c, r, _ = api.call("POST", "/v1/computer", {"action": "lock", "on": True})
    assert c == 403 and r["error"]["code"] == "computer_off"
    assert api.call("GET", "/v1/computer", token=None)[0] == 401
    for bad in ("", "yes", '{"on": "true"}', "[]"):
        computer.switch_file(api.srv.cfg.home).write_text(bad)
        assert not computer.is_on(api.srv.cfg.home)
    assert computer.command(tmp_path / "h", ["on"]) == 0 and computer.is_on(tmp_path / "h")
    assert computer.command(tmp_path / "h", ["off"]) == 0 and not computer.is_on(tmp_path / "h")
    assert computer.command(tmp_path / "h", ["maybe"]) == 2


def test_programs_come_from_the_start_menu(pc):
    assert "uninstall word" not in pc.programs()
    for said, file in (("chrome", "Google Chrome"), ("Word", "Word"), ("notepad", "Notepad"), ("paint", "Paint"), ("visual studio code", "Visual Studio Code")):
        pc.sys.did.clear()
        pc.do("open-program", said)
        assert pc.sys.did[0][1].endswith(f"{file}.lnk")
    assert code(pc, "open-program", "visual studio") in ("several", "no_program") or pc.sys.did[-1][1].endswith("2022.lnk")
    for bad in ("cmd /c del", "../../x", "", "C:\\Windows\\notepad.exe", "uninstall word"):
        assert code(pc, "open-program", bad) == "no_program"


@pytest.mark.parametrize("action", sorted(computer.SERIOUS))
def test_serious_things_need_a_yes(pc, action):
    assert code(pc, action, "word") == "needs_yes" and code(pc, action, "word", yes="true") == "needs_yes" and pc.sys.did == []


@pytest.mark.parametrize("action", ["run", "type", "", None, 5, [], {}, "empty-bin", "delete-file"])
def test_there_is_no_other_action(pc, action):
    assert code(pc, action, "x", yes=True) == "bad_action"


def test_close_is_a_request_and_takes_whole_words(pc):
    pc.sys.open += [(5, "Change your password"), (6, "MongoDB Atlas - Compass")]
    pc.do("close-program", "word", yes=True)
    assert pc.sys.did == [("close", 1)]                                    # not the password window
    assert "2 windows" in pc.do("close-program", "Google Chrome", yes=True)["say"]
    pc.do("close-program", "compass", yes=True)
    assert pc.sys.did[1:] == [("close", 2), ("close", 3), ("close", 6)]
    assert code(pc, "close-program", "excel", yes=True) == "not_open" and code(pc, "close-program", "e", yes=True) == "not_open"


def test_files_are_found_by_name_and_only_harmless_kinds(pc):
    got = pc.do("find-file", "the budget")["files"]
    assert {f["name"] for f in got} == {"Budget 2026.xlsx", "budget notes.docx"}
    assert [f["name"] for f in pc.do("find-file", "my excel budget")["files"]] == ["Budget 2026.xlsx"]
    f = pc.do("find-file", "excel budget")["files"][0]
    pc.do("open-file", f["id"])
    assert pc.sys.did[-1][0] == "start" and pc.sys.did[-1][1].endswith("Budget 2026.xlsx")
    pc.do("recycle-file", f["id"], yes=True)
    assert pc.sys.did[-1][0] == "recycle" and code(pc, "open-file", f["id"]) == "no_file"
    for bad in ("../../etc/passwd", "C:\\x", "", f["id"][:-1]):
        assert code(pc, "open-file", bad) == "no_file"
    assert code(pc, "find-file", "the file") == "no_name"
    assert "no file" in pc.do("find-file", "zebra")["say"]


def test_websites(pc):
    for said, url in (("youtube", "https://www.youtube.com"), ("example.com", "https://example.com"), ("Google Drive", "https://drive.google.com")):
        pc.do("open-site", said)
        assert pc.sites[-1] == url
    for bad in ("file:///c:/x", "javascript:alert(1)", "127.0.0.1:8787", "localhost", "user@evil.com", "a.com?x=1", "", "http://a.com"):
        assert code(pc, "open-site", bad) == "bad_site"
    pc.do("search-web", "best & cheap phones")
    assert pc.sites[-1] == "https://www.google.com/search?q=best%20%26%20cheap%20phones"


def test_keys_health_and_power(pc, monkeypatch):
    pc.do("volume-up")
    assert pc.sys.did == [("press", (0xAF,))] * 5
    assert "75 percent of the memory" in pc.do("health")["say"] and "battery is at 80 percent." in pc.do("health")["say"]
    pc.do("shutdown", yes=True)
    assert not any(d[0] == "power" for d in pc.sys.did)                    # we wait ourselves, so Windows forces nothing
    pc.sys.power = lambda a: pc.sys.did.append(("power", a)) or a != ["/a"]
    assert "cancelled" in pc.do("cancel-shutdown")["say"] and "No shutdown" in pc.do("cancel-shutdown")["say"]
    monkeypatch.setattr(computer, "DELAY_S", 0.05)
    pc.do("restart", yes=True)
    time.sleep(0.3)
    assert pc.sys.did[-1] == ("power", ["/r", "/t", "0"])
    pc.do("open-folder", "downloads folder")
    assert pc.sys.did[-1][1].endswith("Downloads") and code(pc, "open-folder", "C:\\Windows") == "no_folder"


def test_one_file_that_is_found_opens_at_once(pc, monkeypatch):
    monkeypatch.setattr(computer, "EVERY_S", 5)                            # the real page sends both within a moment
    pc.do("lock")
    f = pc.do("find-file", "leave")["files"]
    assert len(f) == 1 and pc.do("open-file", f[0]["id"])["say"] == "Opening Leave.pdf."


def test_store_apps_and_names_that_fit_two(pc):
    pc.sys.start_apps = lambda: [("Calculator", "Microsoft.Calc_x!App"), ("OBS Studio", "obs!a"), ("Android Studio", "as!a"), ("Chrome Remote Desktop", "crd!a")]
    pc.do("open-program", "calculator")
    assert pc.sys.did[-1] == ("start_app", "Microsoft.Calc_x!App")
    assert code(pc, "open-program", "studio") == "several"
    pc.do("open-program", "chrome")
    assert pc.sys.did[-1][1].endswith("Google Chrome.lnk")


def test_no_success_is_claimed_when_windows_refuses(pc):
    pc.sys.lock = pc.sys.sleep = lambda: False
    assert code(pc, "lock") == "did_not_work" and code(pc, "sleep", yes=True) == "did_not_work"


def test_only_windows_and_not_too_fast(pc, monkeypatch):
    monkeypatch.setattr(computer, "EVERY_S", 5)
    pc.do("lock")
    assert code(pc, "lock") == "rate_limited"
    pc.sys.works = False
    assert code(pc, "lock") == "windows_only"


def test_every_action_has_a_way(pc):
    for a in computer.LIGHT | computer.SERIOUS:
        try:
            pc.do(a, "word", yes=True)
        except ComputerError as e:
            assert e.code != "did_not_work", a
