"""The real voice. Nothing here goes to the internet: ElevenLabs is a small stand-in."""
import io
import json
import urllib.error

import pytest

from atlas_fixer import voice
from atlas_fixer.voice import Voice, VoiceError

KEY = "x" * 32
VOICES = {"voices": [
    {"voice_id": "aaaaaaaaaa", "name": "Anna", "category": "premade", "labels": {"accent": "american", "gender": "female"}},
    {"voice_id": "bbbbbbbbbb", "name": "Bill", "category": "premade", "labels": {"accent": "british", "gender": "male"}},
    {"voice_id": "eeeeeeeeee", "name": "Eve", "category": "premade", "labels": {"accent": "British", "gender": "female"}},
    {"voice_id": "cccccccccc", "name": "Somebody", "category": "cloned", "labels": {}},
    {"voice_id": "../user", "name": "Bad", "category": "premade", "labels": {}}]}


@pytest.fixture
def v(tmp_path, monkeypatch):
    x = Voice(tmp_path)
    x.calls = []

    def call(key, path, body=None):
        x.calls.append((key, path, body))
        a = x.answers.get(path.split("?")[0].split("/")[2])
        if isinstance(a, Exception):
            raise a
        return a if isinstance(a, bytes) else json.dumps(a).encode()
    x.answers = {"voices": VOICES, "user": {"character_limit": 10000, "character_count": 1200}, "text-to-speech": b"m" * 500}
    monkeypatch.setattr(voice, "call", call)
    return x


def http(code, text="{}"):
    return urllib.error.HTTPError("https://x", code, "no", {}, io.BytesIO(text.encode()))


def test_without_a_key_nothing_is_called(v):
    assert v.info() == {"on": False, "voices": [], "left": None}
    with pytest.raises(VoiceError, match="voice add"):
        v.say("Hello", "bbbbbbbbbb")
    assert v.calls == []


def test_the_key_is_checked_saved_and_never_shown(v, tmp_path, capsys):
    assert voice.command(tmp_path, ["add"], ask=lambda _: KEY) == 0
    out = capsys.readouterr()
    assert KEY not in out.out + out.err and "3 voices" not in out.err
    assert v.key() == KEY
    assert KEY not in json.dumps(v.info())
    assert voice.command(tmp_path, ["remove"]) == 0 and v.key() is None


@pytest.mark.parametrize("bad", ["", "short", "has space " * 4, "x" * 30 + "\nX-Evil: 1"])
def test_a_bad_key_is_not_saved(v, tmp_path, bad):
    assert voice.command(tmp_path, ["add"], ask=lambda _: bad) == 1
    assert v.calls == [] and v.key() is None


def test_a_refused_key_is_not_saved(v, tmp_path):
    v.answers["voices"] = http(401)
    assert voice.command(tmp_path, ["add"], ask=lambda _: KEY) == 1
    assert v.key() is None
    assert voice.command(tmp_path, []) == 2


@pytest.fixture
def ready(v, tmp_path):
    (tmp_path / "voice.json").write_text(json.dumps({"key": KEY}))
    return v


def test_only_ready_made_voices_british_man_first(ready):
    i = ready.info()
    assert [x["name"] for x in i["voices"]] == ["Bill", "Eve", "Anna"] and i["left"] == 8800
    n = len(ready.calls)
    ready.info()
    assert len(ready.calls) == n


def test_credits_unknown_is_not_an_error(ready):
    ready.answers["user"] = http(401)
    assert ready.info()["left"] is None


def test_the_same_short_sentence_costs_once(ready):
    assert ready.say("Yes, sir?", "bbbbbbbbbb") == ready.say("Yes, sir?", "bbbbbbbbbb")
    assert len(ready.calls) == 1
    ready.say("Yes, sir?", "bbbbbbbbbb", 1.6)
    assert ready.calls[-1][2]["voice_settings"]["speed"] == 1.2


@pytest.mark.parametrize("text,who", [("", "bbbbbbbbbb"), ("x" * 701, "bbbbbbbbbb"), (None, "bbbbbbbbbb"), ("Hi", "../../v1/user"), ("Hi", None), ("Hi", "a/b?c=dddd")])
def test_bad_input_is_refused_before_a_call(ready, text, who):
    with pytest.raises(VoiceError):
        ready.say(text, who)
    assert ready.calls == []


@pytest.mark.parametrize("answer,code", [(http(401, '{"detail":{"status":"quota_exceeded"}}'), "used_up"), (http(402), "used_up"), (http(401), "bad_key"), (http(429), "busy"), (http(500), "voice"), (OSError(KEY), "voice"), (b"", "voice")])
def test_every_failure_has_a_plain_reason_without_the_key(ready, answer, code):
    ready.answers["text-to-speech"] = answer
    with pytest.raises(VoiceError) as e:
        ready.say("Hello", "bbbbbbbbbb")
    assert e.value.code == code and KEY not in e.value.message


def test_over_the_wire_sound_comes_as_mp3_and_only_with_the_token(make_api, monkeypatch):
    import urllib.request
    api = make_api()
    assert api.call("GET", "/v1/voice", token=None)[0] == 401
    assert api.call("GET", "/v1/voice")[1] == {"on": False, "voices": [], "left": None}
    st, body, _ = api.call("POST", "/v1/voice", {"text": "Hi", "voice": "bbbbbbbbbb"})
    assert st == 409 and body["error"]["code"] == "no_voice"
    (api.srv.voice.file).write_text(json.dumps({"key": KEY}))
    monkeypatch.setattr(voice, "call", lambda *a: b"m" * 500)
    req = urllib.request.Request(api.base + "/v1/voice", json.dumps({"text": "Hi", "voice": "bbbbbbbbbb"}).encode(), {"Content-Type": "application/json", "X-Atlas-Local-Token": api.token})
    with urllib.request.urlopen(req, timeout=20) as r:
        assert r.headers["Content-Type"] == "audio/mpeg" and r.read() == b"m" * 500


def test_try_plays_a_voice_by_name_and_says_what_is_missing(ready, tmp_path, monkeypatch, capsys):
    played = []
    monkeypatch.setattr(voice, "_play", played.append)
    assert voice.command(tmp_path, ["try", "eve"]) == 0
    assert played[0].read_bytes() == b"m" * 500 and "This is Eve" in capsys.readouterr().out
    assert voice.command(tmp_path, ["try", "nobody"]) == 1 and "Bill" in capsys.readouterr().err
    ready.answers["text-to-speech"] = http(402)
    assert voice.command(tmp_path, ["try"]) == 1 and "used up" in capsys.readouterr().err
    voice.command(tmp_path, ["remove"])
    assert voice.command(tmp_path, ["try"]) == 1 and len(played) == 1
