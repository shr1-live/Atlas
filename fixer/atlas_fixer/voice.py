"""A real human-sounding voice for Atlas, from your own ElevenLabs account (the free plan is enough to start).

You give the key once, at this computer, and it is not shown while you type:

    python -m atlas_fixer voice add             (also: "voice try" to hear it, "voice remove")

The key stays in voice.json in the Fixer folder; the page never gets it. What Atlas says aloud goes to ElevenLabs to become sound.
That can be a sentence from a document, so the page says so before it is switched on. Only ready-made voices of ElevenLabs are offered:
no copy of a real person's voice.
"""
from __future__ import annotations

import getpass
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.request
from collections import OrderedDict
from pathlib import Path

from .security import add_live_secret

API = "https://api.elevenlabs.io"
MODEL = "eleven_flash_v2_5"                      # the fast one: half the credits, and it answers at once
MAX_TEXT = 700
KEEP = 60                                        # short sentences that come again ("Yes, sir?") cost nothing the second time
MAX_BYTES = 8_000_000


class VoiceError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):         # the key must not travel to another address
        return None


def call(key: str, path: str, body: dict | None = None) -> bytes:
    req = urllib.request.Request(API + path, json.dumps(body).encode() if body is not None else None, method="POST" if body is not None else "GET",
                                 headers={"xi-api-key": key, "Content-Type": "application/json", "User-Agent": "AtlasFixer"})
    with urllib.request.build_opener(_NoRedirect).open(req, timeout=20) as r:
        data = r.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("too large")
    return data


def good_key(k: str) -> bool:
    return re.fullmatch(r"[A-Za-z0-9_-]{20,200}", k) is not None


class Voice:
    def __init__(self, home: Path) -> None:
        self.file = home / "voice.json"
        self._lock = threading.Lock()
        self._made: OrderedDict[tuple, bytes] = OrderedDict()
        self._info: tuple[float, str, dict] | None = None

    def key(self) -> str | None:
        try:
            k = json.loads(self.file.read_text("utf-8")).get("key")
            if not isinstance(k, str) or not good_key(k):
                return None
            add_live_secret(k)                    # taken out of every log line, should it ever get there
            return k
        except (OSError, ValueError, AttributeError):
            return None

    def _ask(self, path: str, body: dict | None = None) -> bytes:
        k = self.key()
        if not k:
            raise VoiceError(409, "no_voice", "No ElevenLabs key yet. At the computer, run: python -m atlas_fixer voice add")
        try:
            return call(k, path, body)
        except urllib.error.HTTPError as e:
            text = e.read(2000).decode("utf-8", "replace").lower()
            if "quota" in text or e.code == 402:
                raise VoiceError(402, "used_up", "Your ElevenLabs credits for this month are used up.") from None
            if e.code == 401:
                raise VoiceError(409, "bad_key", "ElevenLabs did not accept the key. Add it again at the computer.") from None
            if e.code == 429:
                raise VoiceError(429, "busy", "ElevenLabs is busy. Try again in a moment.") from None
            raise VoiceError(502, "voice", f"ElevenLabs answered with error {e.code}.") from None
        except Exception:  # noqa: BLE001  no words of the error: they could hold the request
            raise VoiceError(502, "voice", "ElevenLabs could not be reached.") from None

    def info(self) -> dict:
        """{"on", "voices": [{id, name, about}], "left": credits or None}. Kept for a minute."""
        k = self.key()
        if not k:
            return {"on": False, "voices": [], "left": None}
        if self._info and self._info[1] == k and time.monotonic() - self._info[0] < 60:
            return self._info[2]
        got = json.loads(self._ask("/v1/voices"))
        voices = []
        for v in got.get("voices", []) if isinstance(got, dict) else []:
            labels = v.get("labels") or {}
            if v.get("category") != "premade" or not re.fullmatch(r"[A-Za-z0-9]{8,40}", str(v.get("voice_id"))):
                continue
            voices.append({"id": v["voice_id"], "name": str(v.get("name", ""))[:60], "about": ", ".join(str(labels[x]) for x in ("accent", "gender", "age") if labels.get(x))[:80]})
        # British men first: that is the voice the owner wants
        voices.sort(key=lambda v: (not re.search(r"\bbritish\b", v["about"], re.IGNORECASE), not re.search(r"\bmale\b", v["about"], re.IGNORECASE), v["name"]))
        left = None
        try:
            s = json.loads(self._ask("/v1/user/subscription"))
            left = max(0, int(s["character_limit"]) - int(s["character_count"]))
        except (VoiceError, KeyError, TypeError, ValueError):
            pass                                  # a key without that right: then it is not known
        out = {"on": True, "voices": voices[:40], "left": left}
        self._info = (time.monotonic(), k, out)
        return out

    def say(self, text, voice, speed=1.0) -> bytes:
        """The sound as MP3."""
        if not isinstance(text, str) or not text.strip() or len(text) > MAX_TEXT:
            raise VoiceError(400, "bad_text", f"One to {MAX_TEXT} letters at a time.")
        if not isinstance(voice, str) or not re.fullmatch(r"[A-Za-z0-9]{8,40}", voice):
            raise VoiceError(400, "bad_voice", "Choose a voice from the list.")
        speed = min(1.2, max(0.7, float(speed))) if isinstance(speed, (int, float)) and not isinstance(speed, bool) else 1.0
        key = (text.strip(), voice, round(speed, 2))
        with self._lock:
            if key in self._made:
                self._made.move_to_end(key)
                return self._made[key]
        data = self._ask(f"/v1/text-to-speech/{voice}/stream?output_format=mp3_44100_128",
                         {"text": key[0], "model_id": MODEL, "voice_settings": {"stability": 0.45, "similarity_boost": 0.8, "style": 0.15, "use_speaker_boost": True, "speed": key[2]}})
        if len(data) < 200:
            raise VoiceError(502, "voice", "ElevenLabs sent no sound.")
        if len(key[0]) <= 200:
            with self._lock:
                self._made[key] = data
                while len(self._made) > KEEP:
                    self._made.popitem(last=False)
        return data


def _play(sound: Path) -> None:
    if sys.platform == "win32":
        os.startfile(sound)  # noqa: S606  the sound file that was just made, in the own player
    else:
        print(f"The sound is here: {sound}")


def _try(v: Voice, name: str) -> int:
    """Says one sentence on this computer, so that a voice can be chosen before anything else is set up."""
    try:
        voices = v.info()["voices"]
        if not v.key() or not voices:
            print("No voice yet. First run: python -m atlas_fixer voice add", file=sys.stderr)
            return 1
        hit = next((x for x in voices if x["name"].lower().startswith(name)), None)
        if not hit:
            print("That voice is not there. These are: " + ", ".join(x["name"] for x in voices), file=sys.stderr)
            return 1
        sound = v.say("Good evening, sir. Atlas is online. Two things need your attention, and your calendar is clear after four.", hit["id"])
    except VoiceError as e:
        print(e.message, file=sys.stderr)
        return 1
    f = v.file.parent / f"voice-try-{int(time.time() * 1000)}.mp3"    # a new name: the player may still hold the last one
    for old in v.file.parent.glob("voice-try-*.mp3"):
        try:
            old.unlink()
        except OSError:
            pass
    f.write_bytes(sound)
    print(f"This is {hit['name']} ({hit['about']}). Others: " + ", ".join(x["name"] for x in voices if x is not hit))
    try:
        _play(f)
    except OSError:
        print(f"No player opened it. The sound is here: {f}")
    return 0


def command(home: Path, words: list[str], ask=getpass.getpass) -> int:
    """python -m atlas_fixer voice add | try [name] | remove"""
    f = home / "voice.json"
    if words[:1] == ["try"]:
        return _try(Voice(home), " ".join(words[1:]).strip().lower())
    if words == ["remove"]:
        f.unlink(missing_ok=True)
        print("The ElevenLabs key is removed.")
        return 0
    if words != ["add"]:
        print("Use: python -m atlas_fixer voice add     or     voice try     or     voice remove", file=sys.stderr)
        return 2
    ok, say = save(home, ask("Paste your ElevenLabs API key with the right mouse button (you will not see it), then press Enter: ").strip())
    print(say if not ok else f"{say} In Atlas open Talk, Voice and commands, and choose the real voice.", file=sys.stdout if ok else sys.stderr)
    return 0 if ok else 1


def save(home: Path, k: str) -> tuple[bool, str]:
    """Tries the key, then keeps it. (saved, what to say)"""
    if not good_key(k):
        return False, "That does not look like a key. Nothing was saved."
    try:
        n = sum(1 for v in json.loads(call(k, "/v1/voices"))["voices"] if v.get("category") == "premade")
    except urllib.error.HTTPError as e:
        return False, f"ElevenLabs did not accept it (error {e.code}). The key needs the rights Text to Speech and Voices (read). Nothing was saved."
    except Exception:  # noqa: BLE001
        return False, "ElevenLabs could not be reached. Nothing was saved."
    home.mkdir(parents=True, exist_ok=True)
    with os.fdopen(os.open(home / "voice.json", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as out:
        json.dump({"key": k}, out)
    return True, f"Saved. {n} voices are ready."
