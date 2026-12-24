"""python -m atlas_fixer keep: starts Atlas Fixer and keeps it running. When it crashes, or does not answer any more, it is started again.

What happened is written into keep.log in the Fixer folder: a time and a number, no text from a job.
"""
from __future__ import annotations

import subprocess
import sys
import time
import urllib.request
from pathlib import Path

WAITS = (2, 5, 15, 60)
CALM_S = 10 * 60                 # after ten good minutes the waiting starts from the beginning
LOOK_S, MISSES = 60, 4


def answers(port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/health?quick=1", timeout=10) as r:
            return r.status == 200
    except OSError:
        return False


def note(home: Path, text: str) -> None:
    try:
        home.mkdir(parents=True, exist_ok=True)
        f = home / "keep.log"
        old = f.read_text("utf-8").splitlines()[-199:] if f.is_file() else []
        f.write_text("\n".join([*old, f"{time.strftime('%Y-%m-%d %H:%M:%S')} {text}"]) + "\n", "utf-8")
    except OSError:
        pass


def keep(home: Path, port: int, start=None, look=answers, sleep=time.sleep, clock=time.monotonic, rounds: int | None = None) -> int:
    start = start or (lambda: subprocess.Popen([sys.executable, "-m", "atlas_fixer"]))
    n = 0
    while rounds is None or rounds > 0:
        rounds = None if rounds is None else rounds - 1
        began, misses = clock(), 0
        p = start()
        try:
            while True:
                try:
                    code = p.wait(timeout=LOOK_S)
                    break
                except subprocess.TimeoutExpired:
                    misses = 0 if look(port) else misses + 1
                    if misses >= MISSES:
                        note(home, "it did not answer for some minutes, so I stopped it")
                        p.kill()
                        code = p.wait()
                        break
        except KeyboardInterrupt:
            p.kill()
            return 0
        if code in (0, 2) and misses < MISSES:         # stopped by the person, or it refuses these settings: starting again changes nothing
            return code
        n = 0 if clock() - began > CALM_S else n
        note(home, f"it ended with number {code}, start again in {WAITS[min(n, len(WAITS) - 1)]} seconds")
        sleep(WAITS[min(n, len(WAITS) - 1)])
        n += 1
    return 0
