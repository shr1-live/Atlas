"""Watches the owner's web sites from this computer, so that Jarvis can say "Talent Pool is down".

The list is sites.json in the Fixer folder; the page can add and remove an entry. One look is one GET. Only the status code and the time
are kept, never what the page says. Because a web page can add an address, only public https addresses are allowed: nothing on this
computer or in the home or office network, no name and password, nothing after a "?". The address is looked up once and exactly that
address is called, so a name cannot point somewhere else a moment later. A redirect is not followed.
"""
from __future__ import annotations

import http.client
import ipaddress
import json
import os
import re
import socket
import ssl
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlsplit

from . import store

MAX = 20
TIMEOUT = 75                    # a free Render service needs up to a minute to wake up
EVERY_S = 5 * 60
EVERY_RENDER_S = 60 * 60        # every look wakes a free Render service for 15 minutes, and the free hours of a month are limited
RETRY_S = 20
NOW_EVERY_S = 10
ON_RENDER: set[str] = set()


class SiteError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def clean(name, url) -> tuple[str, str]:
    if not isinstance(name, str) or not re.fullmatch(r"[^\x00-\x1f<>]{2,40}", name.strip()):
        raise SiteError(400, "bad_name", "Give it a name of 2 to 40 characters.")
    if not isinstance(url, str) or len(url) > 200 or re.search(r"[\x00-\x1f]", url.strip()):
        raise SiteError(400, "bad_url", "That is no web address.")
    url = url.strip()
    if "://" not in url:
        url = "https://" + url
    try:
        u = urlsplit(url)
        port = u.port
    except ValueError:
        raise SiteError(400, "bad_url", "That is no web address.") from None
    if u.scheme != "https" or u.username or u.password or u.query or u.fragment or port not in (None, 443):
        raise SiteError(400, "bad_url", "Only a plain https address works, without a password and without a question mark.")
    host = (u.hostname or "").lower()
    if not re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}", host) or not re.fullmatch(r"[\x21-\x7e]*", u.path):
        raise SiteError(400, "bad_url", "That is no public web address.")
    return " ".join(name.split()), f"https://{host}{u.path or '/'}"


def _public(ip) -> bool:
    # inside IPv6 an IPv4 address can hide: ::127.0.0.1, or 64:ff9b:: for a network that translates
    hidden = ip.version == 6 and (int(ip) >> 32 == 0 or ip in ipaddress.ip_network("64:ff9b::/96") or ip.is_site_local or ip.ipv4_mapped or ip.sixtofour)
    return ip.is_global and not ip.is_multicast and not hidden


def public_address(host: str) -> str:
    """The first address of this name. Every one of them must be on the public internet."""
    found = [a[4][0] for a in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)]
    if not found or not all(_public(ipaddress.ip_address(a.split("%")[0])) for a in found):
        raise SiteError(400, "not_public", "That address is not on the public internet.")
    return next((a for a in found if ":" not in a), found[0])


def look(url: str) -> int:
    """The status code. OSError: no answer."""
    u = urlsplit(url)
    c = http.client.HTTPSConnection(u.hostname, 443, timeout=TIMEOUT, context=ssl.create_default_context())
    c._create_connection = lambda _where, *a, **k: socket.create_connection((address, 443), *a, **k)          # type: ignore[attr-defined]
    address = public_address(u.hostname or "")
    try:
        c.request("GET", u.path or "/", headers={"User-Agent": "AtlasFixer-site-check", "Accept": "*/*"})
        r = c.getresponse()
        if r.getheader("rndr-id") or "render" in (r.getheader("x-render-origin-server") or "").lower():
            ON_RENDER.add(u.hostname or "")           # also a service with its own domain
        return r.status
    except http.client.HTTPException as e:
        raise OSError(str(e)) from None
    finally:
        c.close()


def online() -> bool:
    """Is it perhaps our own internet that is gone?"""
    for a in ("1.1.1.1", "8.8.8.8"):
        try:
            socket.create_connection((a, 443), timeout=5).close()
            return True
        except OSError:
            continue
    return False


def _render(url: str) -> bool:
    host = urlsplit(url).hostname or ""
    return host.endswith(".onrender.com") or host in ON_RENDER


class Sites:
    def __init__(self, home: Path) -> None:
        self.file = home / "sites.json"
        self._lock = threading.Lock()
        self._done = threading.Condition(self._lock)
        self._state: dict[str, dict] = {}            # by url
        self._busy: set[str] = set()
        self._stop = threading.Event()
        self.thread: threading.Thread | None = None

    # ---- the list
    def all(self) -> list[dict]:
        try:
            data = json.loads(self.file.read_text("utf-8-sig"))
        except FileNotFoundError:
            return []
        except (OSError, ValueError):
            raise SiteError(500, "sites_broken", "sites.json could not be read. Check its commas and quotes.") from None
        out = []
        for x in data if isinstance(data, list) else []:
            try:
                name, url = clean(x.get("name"), x.get("url"))
                out.append({"name": name, "url": url})
            except (SiteError, AttributeError):
                continue                              # written by hand and wrong: not looked at
        return out[:MAX]

    def _write(self, rows: list[dict]) -> None:
        self.file.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.file.with_suffix(".new")
        tmp.write_text(json.dumps(rows, ensure_ascii=False, indent=1), "utf-8")
        store.replace(tmp, self.file)

    def add(self, name, url) -> dict:
        name, url = clean(name, url)
        try:
            public_address(urlsplit(url).hostname or "")
        except OSError:
            raise SiteError(400, "unknown_address", "I cannot find that address. Is it spelled right?") from None
        with self._lock:
            rows = self.all()
            if any(r["name"].casefold() == name.casefold() or r["url"] == url for r in rows):
                raise SiteError(409, "there_already", "It is on the list already.")
            if len(rows) >= MAX:
                raise SiteError(409, "full", f"I can watch {MAX} sites. Remove one first.")
            self._write([*rows, {"name": name, "url": url}])
        return {"name": name, "url": url}

    def remove(self, name) -> None:
        with self._lock:
            rows = self.all()
            left = [r for r in rows if not isinstance(name, str) or r["name"].casefold() != name.casefold()]
            if len(left) == len(rows):
                raise SiteError(404, "not_there", "That site is not on the list.")
            self._write(left)

    # ---- looking
    def _check(self, url: str, retry: float) -> None:
        with self._lock:
            if url in self._busy:
                return
            self._busy.add(url)
        try:
            why, code, t0 = "", None, time.monotonic()
            for again in (False, True):
                if again and self._stop.wait(retry):
                    return
                t0 = time.monotonic()
                try:
                    code = look(url)
                    why = f"it answers with error {code}" if code >= 500 else ""
                except ssl.SSLCertVerificationError:
                    code, why = None, "its certificate is not valid"
                except socket.gaierror:
                    code, why = None, "its address is not found"
                except SiteError as e:
                    code, why = None, e.message[0].lower() + e.message[1:].rstrip(".")
                except OSError:
                    code, why = None, "it does not answer"
                if not why:
                    break
            ms = int((time.monotonic() - t0) * 1000)
            if why and code is None and not online():
                return                                  # our own internet is gone: nothing is known about the site
            with self._lock:
                was, now = self._state.get(url), time.time()
                up = not why
                changed = was is None or was["up"] != up
                self._state[url] = {"up": up, "why": why, "status": code, "ms": ms if up else None, "at": now, "since": now if changed else was["since"],       # type: ignore[index]
                                    "was_down_s": int(now - was["since"]) if changed and was and not was["up"] and up else None if changed else was["was_down_s"]}  # type: ignore[index]
        finally:
            with self._lock:
                self._busy.discard(url)
                self._done.notify_all()

    def view(self) -> list[dict]:
        rows = self.all()
        with self._lock:
            return [{**r, **(self._state.get(r["url"]) or {"up": None, "why": "", "status": None, "ms": None, "at": None, "since": None, "was_down_s": None})} for r in rows]

    def check_now(self, name=None) -> list[dict]:
        """Looks now. A site that could not be looked at (our own internet is gone) comes back with up = None, never with an old answer."""
        since = time.time() - NOW_EVERY_S              # looked at a moment ago is good enough
        rows = [r["url"] for r in self.all() if not name or r["name"].casefold() == str(name).casefold()]
        old = [u for u in rows if (self._state.get(u) or {"at": 0})["at"] < since]
        if old:
            with ThreadPoolExecutor(max_workers=len(old)) as pool:
                list(pool.map(lambda u: self._check(u, 2), old))
            with self._done:                           # the look that was running already
                self._done.wait_for(lambda: not self._busy.intersection(old), timeout=TIMEOUT * 2 + RETRY_S)
        return [{**r, "up": None} if r["url"] in rows and (r["at"] or 0) < since else r for r in self.view()]

    def due(self) -> list[str]:
        now, out = time.time(), []
        for r in self.view():
            every = EVERY_RENDER_S if _render(r["url"]) and r["up"] is not False else EVERY_S    # type: ignore[union-attr]
            if r["at"] is None or now - r["at"] >= every:
                out.append(r["url"])
        return out

    def run(self) -> None:
        while not self._stop.wait(15):
            try:
                for url in self.due():
                    threading.Thread(target=self._check, args=(url, RETRY_S), daemon=True).start()
            except SiteError:
                continue

    def start(self) -> None:
        self.thread = threading.Thread(target=self.run, daemon=True, name="sites")
        self.thread.start()

    def stop(self) -> None:
        self._stop.set()
