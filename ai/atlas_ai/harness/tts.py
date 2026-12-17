"""Optional neural text-to-speech for the voice assistant.

When ATLAS_TTS_API_KEY is set, the server turns text into natural speech through any
OpenAI-compatible `/audio/speech` endpoint (ATLAS_TTS_BASE_URL, default OpenAI). Without a key the
web app uses the best natural voice the browser offers (Edge "Natural", Chrome "Google", Apple
"Premium/Enhanced" voices), so nothing breaks. The key stays on the server, never in the browser.
"""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from typing import Callable

MAX_TTS_CHARS = 4000
VOICES = ("alloy", "ash", "ballad", "coral", "echo", "fable", "nova", "onyx", "sage", "shimmer", "verse")

Fetch = Callable[[str, dict, bytes, float], tuple[int, bytes]]


def _fetch(url: str, headers: dict, body: bytes, timeout: float) -> tuple[int, bytes]:
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 configured URL
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        try:
            return e.code, b""
        finally:
            e.close()


class TTSError(Exception):
    pass


class NeuralTTS:
    def __init__(self, api_key: str, *, base_url: str = "https://api.openai.com/v1", model: str = "gpt-4o-mini-tts",
                 voice: str = "nova", fetch: Fetch = _fetch):
        self._key, self._base, self.model, self.voice, self._fetch = api_key, base_url.rstrip("/"), model, voice, fetch

    @classmethod
    def from_env(cls, env=None) -> "NeuralTTS | None":
        env = os.environ if env is None else env
        key = env.get("ATLAS_TTS_API_KEY")
        if not key:
            return None
        return cls(key, base_url=env.get("ATLAS_TTS_BASE_URL") or "https://api.openai.com/v1",
                   model=env.get("ATLAS_TTS_MODEL") or "gpt-4o-mini-tts", voice=env.get("ATLAS_TTS_VOICE") or "nova")

    def speak(self, text: str, voice: str | None = None) -> bytes:
        text = (text or "").strip()
        if not text:
            raise TTSError("no text")
        body = {"model": self.model, "voice": voice if voice in VOICES else self.voice,
                "input": text[:MAX_TTS_CHARS], "response_format": "mp3",
                "instructions": "Speak warmly and naturally, like a calm, friendly colleague. Moderate pace."}
        status, audio = self._fetch(f"{self._base}/audio/speech",
                                    {"Authorization": f"Bearer {self._key}", "Content-Type": "application/json"},
                                    json.dumps(body).encode(), 60.0)
        if status != 200 or not audio:
            raise TTSError(f"speech service answered HTTP {status}")
        return audio
