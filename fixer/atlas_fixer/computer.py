"""Control this computer by voice ("Talk with Atlas"). Off until YOU switch it on here, at the computer:

    python -m atlas_fixer computer on        (and "computer off")

The web page cannot switch it on. It can only name one of the ACTIONS below; there is no action that runs a command, types text, reads
what is in a file, or sees a password. Programs come from your own Start menu, files from your own usual folders.

- LIGHT actions happen at once. SERIOUS ones (they can lose unsaved work) need `yes`: Atlas asks, and the person answers.
- Closing a program asks it to close, like the X button: it can still ask you to save. Nothing is killed. A shutdown waits 30 seconds
  here first, and then does not force programs: one with unsaved work can hold it up.
- A file goes to the Recycle Bin, never away for good. Program and script files are never opened from a search.
"""
from __future__ import annotations

import ctypes
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import threading
import time
import webbrowser
from pathlib import Path
from urllib.parse import quote, urlsplit

LIGHT = {"open-program", "open-site", "search-web", "find-file", "open-file", "open-folder", "volume-up", "volume-down", "mute", "play-pause", "next-track", "previous-track",
         "screenshot", "show-desktop", "health", "lock", "cancel-shutdown"}
SERIOUS = {"close-program", "recycle-file", "shutdown", "restart", "sleep"}
DELAY_S = 30                                  # we wait ourselves: "shutdown /t 30" would silently force programs to close
EVERY_S = 0.4
KEYS = {"volume-up": (0xAF,), "volume-down": (0xAE,), "mute": (0xAD,), "play-pause": (0xB3,), "next-track": (0xB0,), "previous-track": (0xB1,), "screenshot": (0x5B, 0x2C), "show-desktop": (0x5B, 0x44)}
SITES = {"google": "www.google.com", "youtube": "www.youtube.com", "gmail": "mail.google.com", "github": "github.com", "whatsapp": "web.whatsapp.com", "linkedin": "www.linkedin.com", "outlook": "outlook.office.com",
         "teams": "teams.microsoft.com", "google drive": "drive.google.com", "google maps": "maps.google.com", "maps": "maps.google.com", "chatgpt": "chatgpt.com", "claude": "claude.ai", "supabase": "supabase.com/dashboard",
         "vercel": "vercel.com/dashboard", "render": "dashboard.render.com", "facebook": "www.facebook.com", "instagram": "www.instagram.com", "amazon": "www.amazon.in", "wikipedia": "www.wikipedia.org"}
FOLDERS = {"downloads": "Downloads", "documents": "Documents", "desktop": "Desktop", "pictures": "Pictures", "videos": "Videos", "music": "Music"}
# What a search may open: things to look at or listen to. A program, a script or a shortcut is never opened this way.
OPENABLE = {".pdf", ".txt", ".md", ".csv", ".tsv", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".odt", ".ods", ".odp", ".rtf", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".heic",
            ".mp3", ".wav", ".m4a", ".mp4", ".mov", ".mkv", ".avi", ".webm", ".zip"}
_NOT_A_PROGRAM = re.compile(r"uninstall|\bremove\b|readme|release notes|website|\bhelp\b|\bmanual\b|documentation", re.IGNORECASE)


class ComputerError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def switch_file(home: Path) -> Path:
    return home / "computer.json"


def is_on(home: Path) -> bool:
    try:
        return json.loads(switch_file(home).read_text("utf-8-sig")).get("on") is True
    except (OSError, ValueError, AttributeError):
        return False


def switch(home: Path, on: bool) -> None:
    home.mkdir(parents=True, exist_ok=True)
    switch_file(home).write_text(json.dumps({"on": on}), "utf-8")


def key(t: str) -> str:
    return " ".join(re.sub(r"[^\w+#]+", " ", t.lower()).split())


class Windows:
    """Everything that touches Windows, in one small place, so the rest can be tested without it."""
    works = os.name == "nt"

    def start(self, path: str) -> None:
        os.startfile(path)  # type: ignore[attr-defined]  # noqa: S606  a path from our own list

    def press(self, codes: tuple[int, ...]) -> None:
        u = ctypes.windll.user32                                                     # type: ignore[attr-defined]
        for c in codes:
            u.keybd_event(c, 0, 1, 0)
        for c in reversed(codes):
            u.keybd_event(c, 0, 3, 0)

    def lock(self) -> bool:
        return bool(ctypes.windll.user32.LockWorkStation())                          # type: ignore[attr-defined]

    def start_apps(self) -> list[tuple[str, str]]:
        """Name and id of the Store apps in the Start menu (Calculator, Settings, Photos have no shortcut file). A fixed command."""
        exe = str(Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32/WindowsPowerShell/v1.0/powershell.exe")
        r = subprocess.run([exe, "-NoProfile", "-NonInteractive", "-Command", "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-StartApps | ConvertTo-Json -Compress"],
                           capture_output=True, timeout=20, shell=False, creationflags=0x08000000)
        got = json.loads(r.stdout.decode("utf-8", "replace") or "[]")
        return [(str(x["Name"]), str(x["AppID"])) for x in (got if isinstance(got, list) else [got]) if "!" in str(x.get("AppID"))]

    def start_app(self, app_id: str) -> None:
        subprocess.Popen([str(Path(os.environ.get("SystemRoot", r"C:\Windows")) / "explorer.exe"), "shell:AppsFolder\\" + app_id], shell=False)

    def power(self, args: list[str]) -> bool:
        exe = str(Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "shutdown.exe")
        return subprocess.run([exe, *args], capture_output=True, timeout=15, shell=False).returncode == 0

    def sleep(self) -> bool:
        return bool(ctypes.windll.powrprof.SetSuspendState(0, 0, 0))                 # type: ignore[attr-defined]

    def windows(self) -> list[tuple[int, str]]:
        """Open windows that a person can see: (handle, title)."""
        u, out = ctypes.windll.user32, []                                            # type: ignore[attr-defined]
        u.GetWindowTextW.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_int]
        u.IsWindowVisible.argtypes = u.GetWindowTextLengthW.argtypes = [ctypes.c_void_p]

        @ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)         # type: ignore[attr-defined]
        def each(h, _):
            n = u.GetWindowTextLengthW(h)
            if n and u.IsWindowVisible(h):
                b = ctypes.create_unicode_buffer(n + 1)
                u.GetWindowTextW(h, b, n + 1)
                out.append((h, b.value))
            return True
        u.EnumWindows(each, 0)
        return out

    def close(self, handle: int) -> None:
        u = ctypes.windll.user32                                                     # type: ignore[attr-defined]
        u.PostMessageW.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_void_p, ctypes.c_void_p]
        u.PostMessageW(handle, 0x0010, None, None)                                   # WM_CLOSE: the same as the X button

    def recycle(self, path: str) -> bool:
        class Op(ctypes.Structure):
            _fields_ = [("hwnd", ctypes.c_void_p), ("func", ctypes.c_uint), ("src", ctypes.c_wchar_p), ("dst", ctypes.c_wchar_p), ("flags", ctypes.c_ushort),
                        ("aborted", ctypes.c_int), ("names", ctypes.c_void_p), ("title", ctypes.c_wchar_p)]
        src = ctypes.create_unicode_buffer(path + "\0\0")                            # the list of names ends with two zeros
        op = Op(None, 3, ctypes.cast(src, ctypes.c_wchar_p), None, 0x40 | 0x10 | 0x4 | 0x400 | 0x4000, 0, None, None)   # to the bin; warns when it would be for good
        return ctypes.windll.shell32.SHFileOperationW(ctypes.byref(op)) == 0 and not op.aborted   # type: ignore[attr-defined]

    def memory(self) -> tuple[int, int]:
        class M(ctypes.Structure):
            _fields_ = [("n", ctypes.c_uint32), ("load", ctypes.c_uint32), *((x, ctypes.c_uint64) for x in ("total", "free", "a", "b", "c", "d", "e"))]
        m = M(n=ctypes.sizeof(M))
        ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m))                 # type: ignore[attr-defined]
        return m.total, m.free

    def battery(self) -> tuple[int | None, bool]:
        class B(ctypes.Structure):
            _fields_ = [("ac", ctypes.c_ubyte), ("flag", ctypes.c_ubyte), ("percent", ctypes.c_ubyte), ("x", ctypes.c_ubyte), ("a", ctypes.c_uint32), ("b", ctypes.c_uint32)]
        b = B()
        ctypes.windll.kernel32.GetSystemPowerStatus(ctypes.byref(b))                 # type: ignore[attr-defined]
        return (b.percent if b.percent <= 100 else None), b.ac == 1


class Computer:
    def __init__(self, home: Path, system=None, user: Path | None = None, menus: list[Path] | None = None) -> None:
        self.home, self.sys = home, system or Windows()
        self.user = user or Path.home()
        self.menus = menus if menus is not None else [Path(os.environ[k]) / "Microsoft/Windows/Start Menu/Programs" for k in ("ProgramData", "APPDATA") if os.environ.get(k)]
        self._lock, self._last = threading.Lock(), float("-inf")
        self._programs: tuple[float, dict[str, str]] = (float("-inf"), {})
        self._found: dict[str, Path] = {}
        self._off: threading.Timer | None = None        # a shutdown that waits

    # ---- what is there
    def programs(self) -> dict[str, str]:
        """Name -> shortcut, from the Start menu. Looked at again after five minutes."""
        at, known = self._programs
        if time.monotonic() - at < 300:
            return known
        known = {}
        for m in self.menus:
            for f in m.rglob("*.lnk") if m.is_dir() else ():
                if not _NOT_A_PROGRAM.search(f.stem) and len(known) < 1000:
                    known.setdefault(key(f.stem), str(f))
        try:
            for name, app in self.sys.start_apps() if self.sys.works else ():
                if not _NOT_A_PROGRAM.search(name):
                    known.setdefault(key(name), "app:" + app)
        except (OSError, ValueError, KeyError, TypeError, AttributeError, subprocess.SubprocessError):
            pass                                       # only the shortcuts, then
        self._programs = (time.monotonic(), known)
        return known

    def program(self, name: str) -> tuple[str, str]:
        """The one program with this name. Several that fit equally well are an error, not a guess."""
        want, known = key(name), self.programs()
        if want in known:
            return want, known[want]
        fit = [n for n in known if want and f" {want} " in f" {n} "]
        best = [n for n in fit if n.endswith(" " + want)] or [n for n in fit if n.startswith(want + " ")] or fit      # "chrome" is Google Chrome, not Chrome Remote Desktop
        if len(best) == 1:
            return best[0], known[best[0]]
        if fit:
            raise ComputerError(409, "several", "More than one program fits: " + ", ".join(sorted(best)[:4]) + ".")
        raise ComputerError(404, "no_program", f"I found no program called {name[:40]} in the Start menu.")

    def folder(self, name: str) -> Path | None:
        real = FOLDERS.get(key(name).removesuffix(" folder"))
        if not real:
            return None
        return next((p for p in (self.user / "OneDrive" / real, self.user / real) if p.is_dir()), None)

    def find(self, words: str) -> list[dict]:
        """Newest first. Only names are looked at, never what is in a file. Hidden folders and links are left out."""
        want = [w for w in key(words).split() if w not in ("the", "my", "a", "an", "file", "document", "called", "named", "from", "in", "excel", "word", "pdf", "sheet")]
        kinds = {k for w, k in (("excel", ".xlsx"), ("sheet", ".xlsx"), ("word", ".docx"), ("pdf", ".pdf")) if w in key(words).split()}
        if not want:
            raise ComputerError(400, "no_name", "Say a part of the name of the file.")
        end, hits = time.monotonic() + 6, []
        for f in filter(None, (self.folder(n) for n in FOLDERS)):
            for base, dirs, names in os.walk(f):
                if time.monotonic() > end or len(hits) > 500:
                    break
                dirs[:] = [d for d in dirs if not d.startswith((".", "$")) and d != "node_modules" and not (Path(base) / d).is_symlink()][:300]
                for i, n in enumerate(names):
                    if i % 500 == 499 and time.monotonic() > end:
                        break
                    p = Path(base) / n
                    if p.suffix.lower() in OPENABLE and (not kinds or p.suffix.lower() in kinds) and all(w in key(p.stem) for w in want) and not p.is_symlink():
                        try:
                            hits.append((p.stat().st_mtime, p))
                        except OSError:
                            continue
        self._found = {}
        out = []
        for _, p in sorted(hits, key=lambda x: x[0], reverse=True)[:5]:
            i = secrets.token_hex(6)
            self._found[i] = p
            out.append({"id": i, "name": p.name, "folder": p.parent.name})
        return out

    def _file(self, i) -> Path:
        p = self._found.get(i) if isinstance(i, str) else None
        if p is None or not p.is_file():
            raise ComputerError(404, "no_file", "Search for the file again first.")
        return p

    def health(self) -> str:
        gb = 1024 ** 3
        d = shutil.disk_usage(self.user)
        total, free = self.sys.memory()
        percent, plugged = self.sys.battery()
        out = [f"{d.free / gb:.1f} of {d.total / gb:.0f} gigabytes are free on the main disk", f"{100 - round(100 * free / max(1, total))} percent of the memory is in use"]
        if percent is not None:
            out.append(f"the battery is at {percent} percent" + (" and charging" if plugged else ""))
        return ", ".join(out) + "." + (" The disk is nearly full." if d.free < 5 * gb else "")

    def open_windows(self, name: str) -> list[tuple[int, str]]:
        """Windows of that program: most programs put their name at the end of the title. Whole words only: "word" is not in "password"."""
        want = key(name)
        return [(h, t) for h, t in self.sys.windows() if f" {key(t)}".endswith(f" {want}")] if len(want) > 2 else []

    # ---- do it
    def do(self, action, name="", yes=False) -> dict:
        """{"say": text} and, for a search, {"files": [...]}."""
        if not is_on(self.home):
            raise ComputerError(403, "computer_off", "Control of this computer is off. At the computer, run: python -m atlas_fixer computer on")
        if not isinstance(action, str) or action not in LIGHT | SERIOUS:
            raise ComputerError(400, "bad_action", "I do not know this action.")
        if not isinstance(name, str) or len(name) > 200:
            raise ComputerError(400, "bad_name", "The name is too long.")
        if action in SERIOUS and yes is not True:
            raise ComputerError(409, "needs_yes", "This needs a yes first.")
        if not self.sys.works:
            raise ComputerError(501, "windows_only", "This works on Windows only.")
        with self._lock:
            if action not in ("find-file", "open-file", "recycle-file"):          # these follow each other at once
                if time.monotonic() - self._last < EVERY_S:
                    raise ComputerError(429, "rate_limited", "One at a time.")
                self._last = time.monotonic()
        try:
            return self._do(action, name.strip())
        except (OSError, ValueError, subprocess.SubprocessError):
            raise ComputerError(500, "did_not_work", "Windows could not do that.") from None

    def _do(self, action: str, name: str) -> dict:
        s = self.sys
        if action in KEYS:
            for _ in range(5 if action.startswith("volume-") else 1):               # one press is only two percent
                s.press(KEYS[action])
            return {"say": {"screenshot": "The screenshot is in your Pictures folder, under Screenshots.", "show-desktop": "Here is your desktop.",
                            "mute": "I pressed the mute key.", "play-pause": "I pressed play and pause."}.get(action, "Done.")}
        if action == "open-program":
            n, path = self.program(name)
            s.start_app(path[4:]) if path.startswith("app:") else s.start(path)
            return {"say": f"Opening {n}."}
        if action in ("open-site", "search-web"):
            if action == "search-web":
                if not name:
                    raise ComputerError(400, "no_name", "Say what to search for.")
                webbrowser.open("https://www.google.com/search?q=" + quote(name))
                return {"say": f"Searching the web for {name}."}
            where = SITES.get(key(name)) or re.sub(r"\s+", "", name.lower().removeprefix("https://"))
            host = urlsplit("https://" + where).hostname or ""
            if not re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}", host) or not re.fullmatch(r"[a-z0-9.-]+(?:/[\w./-]*)?", where):
                raise ComputerError(400, "bad_site", "That is not an address of a website.")
            webbrowser.open("https://" + where)
            return {"say": f"Opening {name}."}
        if action == "open-folder":
            f = self.folder(name)
            if f is None:
                raise ComputerError(404, "no_folder", "I can open: " + ", ".join(FOLDERS) + ".")
            s.start(str(f))
            return {"say": f"Opening {f.name}."}
        if action == "find-file":
            files = self.find(name)
            return {"say": "" if files else f"I found no file with {name} in its name in your usual folders.", "files": files}
        if action == "open-file":
            p = self._file(name)
            s.start(str(p))
            return {"say": f"Opening {p.name}."}
        if action == "recycle-file":
            p = self._file(name)
            if not s.recycle(str(p)):
                raise ComputerError(500, "did_not_work", "Windows did not move it. Is the file open?")
            self._found.pop(name, None)
            return {"say": f"{p.name} is in the Recycle Bin."}
        if action == "health":
            return {"say": self.health()}
        if action == "lock":
            if not s.lock():
                raise ComputerError(500, "did_not_work", "Windows did not lock the computer.")
            return {"say": "Locked."}
        if action == "close-program":
            found = self.open_windows(name)
            if not found:
                raise ComputerError(404, "not_open", f"I see no open window of {name[:40]}.")
            for h, _ in found[:20]:
                s.close(h)
            return {"say": f"I asked {name} to close{f', {len(found)} windows' if len(found) > 1 else ''}. It may ask you to save."}
        if action == "sleep":
            if not s.sleep():
                raise ComputerError(500, "did_not_work", "Windows did not go to sleep.")
            return {"say": "Good night."}
        if action == "cancel-shutdown":
            waiting, self._off = self._off, None
            stopped = waiting is not None and waiting.is_alive()
            if waiting is not None:
                waiting.cancel()
            stopped = s.power(["/a"]) or stopped
            return {"say": "The shutdown is cancelled." if stopped else "No shutdown was waiting."}
        if self._off is not None:
            self._off.cancel()
        self._off = threading.Timer(DELAY_S, lambda: s.power(["/s" if action == "shutdown" else "/r", "/t", "0"]))      # no /f: nothing is forced to close
        self._off.daemon = True
        self._off.start()
        return {"say": f"The computer {'shuts down' if action == 'shutdown' else 'restarts'} in {DELAY_S} seconds. Say cancel to stop it."}


def command(home: Path, words: list[str]) -> int:
    """python -m atlas_fixer computer on | off"""
    if words not in (["on"], ["off"]):
        print("Use: python -m atlas_fixer computer on     or     computer off", file=sys.stderr)
        return 2
    switch(home, words == ["on"])
    print("Voice control of this computer is ON. Anyone who can talk to your open Atlas page can use it. Switch it off with: computer off" if words == ["on"]
          else "Voice control of this computer is off.")
    return 0
