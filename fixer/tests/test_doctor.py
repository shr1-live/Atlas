"""Atlas Fixer heals itself: parts, settings, folders, and the whole program."""
import json
import os
import subprocess
import time

import pytest

from atlas_fixer import keep
from atlas_fixer.jobs import JOB_MARKER


@pytest.fixture
def d(make_api):
    api = make_api()
    api.d = api.srv.doctor
    return api


def old(f):
    os.utime(f, (time.time() - 20_000,) * 2)


def test_a_broken_settings_file_is_put_back_and_the_broken_one_kept(d):
    f = d.srv.cfg.home / "sites.json"
    f.write_text('[{"name": "Shop"}]')
    d.d.heal()
    f.write_text('[{"name": ')
    d.d.heal()
    assert f.read_text() == '[{"name": '                      # somebody may be writing in it right now
    old(f)
    d.d.heal()
    assert json.loads(f.read_text()) == [{"name": "Shop"}] and (f.parent / "sites.json.broken").read_text() == '[{"name": '
    assert "sites.json" in d.call("GET", "/v1/doctor")[1]["healed"][0]["text"]


def test_a_file_that_was_removed_stays_removed(d):
    f = d.srv.cfg.home / "voice.json"
    f.write_text("{}")
    d.d.heal()
    f.unlink()
    d.d.heal()
    assert not f.exists()
    if os.name != "nt":
        assert oct((f.parent / "good" / "voice.json").stat().st_mode & 0o777) == "0o600"


def test_a_part_that_stopped_is_started_again(d):
    class Part:
        starts = 0

        def __init__(self):
            self.start()

        def start(self):
            import threading
            self.starts += 1
            self.thread = threading.Thread(target=lambda: None)
            self.thread.start()
            self.thread.join()
    d.srv.sites = p = Part()
    d.d.heal()
    assert p.starts == 2 and "watching your sites" in d.d.healed[-1]["text"]


def test_only_old_folders_of_its_own_are_deleted(d):
    w = d.srv.cfg.workdir
    for n, mark in (("0123456789ab", True), ("aaaaaaaaaaaa", True), ("bbbbbbbbbbbb", False), ("my-folder", True)):
        (w / n).mkdir()
        if mark:
            (w / n / JOB_MARKER).touch()
        if n != "aaaaaaaaaaaa":
            old(w / n)
    d.d.heal()
    assert sorted(x.name for x in w.iterdir() if x.is_dir()) == ["aaaaaaaaaaaa", "bbbbbbbbbbbb", "my-folder"]


def test_the_list_is_in_plain_words_and_shows_no_secret(d):
    (d.srv.cfg.home / "voice.json").write_text(json.dumps({"key": "k" * 32}))
    st, body, _ = d.call("POST", "/v1/doctor/heal", {})
    rows = {r["id"]: r for r in body["items"]}
    assert st == 200 and rows["git"]["ok"] is True and rows["voice"]["ok"] is True and rows["calendar"] == {"id": "calendar", "name": "Your calendar", "ok": None, "say": "Not connected yet.", "fix": "setup"}
    assert "k" * 32 not in json.dumps(body) and d.call("GET", "/v1/doctor", token=None)[0] == 401


class P:
    def __init__(self, ends):
        self.ends, self.killed = ends, False

    def wait(self, timeout=None):
        if self.killed:
            return -9
        e = self.ends.pop(0)
        if e == "wait":
            raise subprocess.TimeoutExpired("x", 1)
        return e

    def kill(self):
        self.killed = True


def go(tmp_path, programs, look=lambda p: True, **kw):
    made, waits = [], []

    def start():
        made.append(programs.pop(0))
        return made[-1]
    code = keep.keep(tmp_path, 1, start=start, look=look, sleep=waits.append, clock=lambda: 0, rounds=kw.get("rounds", 9))
    return code, made, waits


def test_after_a_crash_it_starts_again_with_longer_and_longer_waits(tmp_path):
    code, made, waits = go(tmp_path, [P([1]), P([1]), P([1]), P([1]), P([1]), P([0])])
    assert code == 0 and len(made) == 6 and waits == [2, 5, 15, 60, 60] and "it ended with number 1" in (tmp_path / "keep.log").read_text()


def test_no_new_start_when_it_was_stopped_or_refuses(tmp_path):
    for n in (0, 2):
        code, made, _ = go(tmp_path, [P([n])])
        assert code == n and len(made) == 1


def test_one_that_hangs_is_stopped_and_started_again(tmp_path):
    code, made, _ = go(tmp_path, [P(["wait"] * 10), P([0])], look=lambda p: False)
    assert code == 0 and made[0].killed and len(made) == 2 and "did not answer" in (tmp_path / "keep.log").read_text()
