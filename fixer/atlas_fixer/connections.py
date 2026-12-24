"""Reading from the person's other accounts: Gmail, Jira, Figma, a database, and the deploys on Render and Vercel. Nothing is ever changed there.

The keys are typed into the page of this computer (setup_page.py) and stay in connections.json in the Fixer folder. Each key goes only to the
one address it belongs to, never through a redirect. What is read is shown to the person. The AI gets a Jira task or a Figma outline only when
the person names it in a task, and for a database question only the names of tables and columns, never a row.
"""
from __future__ import annotations

import base64
import csv
import email.header
import imaplib
import io
import json
import re
import shutil
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import parse_qsl, quote, unquote, urlencode, urlsplit

from . import store
from .engines import _NoRedirect, Budget, BudgetExceeded, ClaudeEngine, EngineCtx, EngineUnavailable
from .security import clean_env, redact

FILE = "connections.json"
TIMEOUT, MAX_BYTES, ROWS = 20, 8_000_000, 100
# id: (name, what the page asks for: (field, label, is it secret)), what it can do
KINDS = {
    "gmail": ("Gmail", (("user", "Your Gmail address", False), ("key", "App password (Google account, Security, App passwords)", True))),
    "jira": ("Jira", (("site", "Address, like your-team.atlassian.net", False), ("user", "Your e-mail there", False), ("key", "API token (id.atlassian.com, Security)", True))),
    "figma": ("Figma", (("key", "Personal access token, only the right to read files", True),)),
    "database": ("Database", (("key", "Connection address, postgresql://... Best is a user that may only read", True),)),
    "render": ("Render", (("key", "API key (Account settings)", True),)),
    "vercel": ("Vercel", (("key", "Access token (Account settings)", True),)),
}
_JIRA_KEY = re.compile(r"\b([A-Z][A-Z0-9]{1,9}-\d{1,6})\b")
_NO_KEY = {"UTF", "SHA", "ISO", "GPT", "CVE", "RFC", "MD", "AES", "RSA", "HTTP", "TLS", "ES", "COVID", "ASCII", "BASE", "IEEE", "UTC", "GMT", "X", "WCAG", "CP", "KB", "PY", "H", "A", "B"}
_FIGMA = re.compile(r"https://(?:www\.)?figma\.com/(?:design|file|proto)/([A-Za-z0-9]{10,64})(?:/[^\s?]*)?(?:\?[^\s]*?node-id=([\d]+[-:%][\dA-Fa-f]+))?")


class ConnectionFailed(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def bad(message: str, code: str = "bad_connection", status: int = 400) -> ConnectionFailed:
    return ConnectionFailed(status, code, message)


def pg_env(url: str) -> dict[str, str]:
    """The address as PG* variables: a password on the command line could be read by every program."""
    try:
        p = urlsplit(url.strip())
        host, port = p.hostname, p.port or 5432
    except ValueError:
        raise bad("That is not a database address.") from None
    name = unquote(p.path.lstrip("/")) or "postgres"
    more = dict(parse_qsl(p.query))
    if p.scheme not in ("postgres", "postgresql") or not host or not p.username or re.search(r"[\s=']", name):
        raise bad("The address must look like postgresql://user:password@host:5432/name")
    local = host in ("localhost", "127.0.0.1", "::1")
    mode = more.get("sslmode") if more.get("sslmode") in ("require", "verify-ca", "verify-full") else "prefer" if local else "require"
    return {"PGHOST": host, "PGPORT": str(port), "PGUSER": unquote(p.username), "PGPASSWORD": unquote(p.password or ""), "PGDATABASE": name, "PGSSLMODE": mode, "PGCONNECT_TIMEOUT": "10", "PGAPPNAME": "atlas-read"}


def pg_tool(name: str) -> str | None:
    """psql or pg_dump. On Windows the installer of PostgreSQL does not put it on the path."""
    found = shutil.which(name)
    if found:
        return found
    for root in (Path("C:/Program Files/PostgreSQL"),):
        for d in sorted(root.glob("*"), key=lambda d: int(re.sub(r"\D", "", d.name) or 0), reverse=True) if root.is_dir() else []:
            if (d / "bin" / f"{name}.exe").is_file():
                return str(d / "bin" / f"{name}.exe")
    return None


def _psql(args: list[str], cwd: str, env: dict[str, str]) -> tuple[int | None, str, str, bool]:
    """Answer and messages apart: a warning of the server must not become a row."""
    try:
        r = subprocess.run(args, cwd=cwd, env=env, capture_output=True, stdin=subprocess.DEVNULL, timeout=40, shell=False)
    except subprocess.TimeoutExpired:
        return None, "", "", True
    except OSError as e:
        return 1, "", f"ERROR: {type(e).__name__}", False
    return r.returncode, r.stdout[:4_000_000].decode("utf-8", "replace"), r.stderr.decode("utf-8", "replace"), False


class Connections:
    def __init__(self, home: Path, opener=None) -> None:
        self.home = home
        self._lock = threading.Lock()
        self._open = opener or urllib.request.build_opener(_NoRedirect).open

    # ---- the keys
    def _all(self) -> dict:
        try:
            d = store.read(self.home, FILE, lambda d: isinstance(d, dict))
        except store.Broken:
            raise bad("connections.json could not be read. Connect the account again on the page of this computer.", "broken", 500) from None
        return {k: v for k, v in (d or {}).items() if k in KINDS and isinstance(v, dict)}

    def _mend(self) -> dict:
        """Before writing: a file that cannot be read is put aside, else nobody could connect anything again."""
        try:
            return self._all()
        except ConnectionFailed:
            store.forget(self.home, FILE)
            return {}

    def get(self, kind: str) -> dict:
        c = self._all().get(kind)
        if not c:
            raise bad(f"{KINDS[kind][0]} is not connected yet. You can do that on the page of this computer.", "not_connected", 409)
        return c

    def view(self) -> list[dict]:
        have = self._all()
        return [{"id": k, "name": n, "on": k in have} for k, (n, _) in KINDS.items()]

    def save(self, kind: str, fields: dict) -> str:
        """Tried once before it is kept. Returns what it found."""
        if not isinstance(kind, str) or kind not in KINDS:
            raise bad("I do not know that account.")
        c = {f: str(fields.get(f) or "").strip() for f, _, _ in KINDS[kind][1]}
        if not all(c.values()) or any(len(v) > 600 or re.search(r"[\r\n\0]", v) for v in c.values()):
            raise bad("Fill in every field.")
        if kind == "jira":
            c["site"] = re.sub(r"^https?://", "", c["site"].lower()).split("/")[0]
            if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,62}\.atlassian\.net", c["site"]):
                raise bad("The address must end with .atlassian.net")
        if kind == "gmail":
            c["key"] = c["key"].replace(" ", "")
        got = self._read(kind, c)
        with self._lock:
            store.write(self.home, FILE, {**self._mend(), kind: c})
        return got["say"]

    def remove(self, kind: str) -> None:
        with self._lock:
            left = {k: v for k, v in self._mend().items() if k != kind}
            store.forget(self.home, FILE)              # also the good copy: it holds the key
            if left:
                store.write(self.home, FILE, left)

    # ---- reading
    def read(self, kind) -> dict:
        """{"say", "rows": [{"title", "note", "url"}]}"""
        if not isinstance(kind, str) or kind not in KINDS:
            raise bad("I do not know that account.", "not_there", 404)
        return self._read(kind, self.get(kind))

    def _read(self, kind: str, c: dict) -> dict:
        return getattr(self, "_" + kind)(c)

    def _json(self, url: str, headers: dict, name: str):
        req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "atlas-fixer", **headers})
        try:
            with self._open(req, timeout=TIMEOUT) as r:
                raw = r.read(MAX_BYTES + 1)
        except urllib.error.HTTPError as e:
            said = {401: "did not accept the key", 403: "did not accept the key, or the key may not read this", 404: "does not have that", 429: "wants me to wait a moment"}.get(e.code, f"answered with error {e.code}")
            raise bad(f"{name} {said}.", "refused", 502) from None
        except (OSError, ValueError):
            raise bad(f"{name} did not answer.", "no_answer", 502) from None
        if len(raw) > MAX_BYTES:
            raise bad(f"The answer of {name} is too large.", "too_large", 502)
        try:
            return json.loads(raw)
        except ValueError:
            raise bad(f"{name} answered with something I cannot read.", "no_answer", 502) from None

    @staticmethod
    def _basic(c: dict) -> dict:
        return {"Authorization": "Basic " + base64.b64encode(f"{c['user']}:{c['key']}".encode()).decode()}

    def _gmail(self, c: dict) -> dict:
        try:
            box = imaplib.IMAP4_SSL("imap.gmail.com", timeout=TIMEOUT)
        except OSError:
            raise bad("Gmail did not answer.", "no_answer", 502) from None
        try:
            box.login(c["user"], c["key"])
            box.select("INBOX", readonly=True)
            _, found = box.search(None, "UNSEEN")
            ids = (found[0] or b"").split()
            rows = []
            if ids:
                _, got = box.fetch(b",".join(ids[-15:]).decode(), "(BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])")
                for x in got:
                    if isinstance(x, tuple):
                        m = email.message_from_bytes(x[1])
                        rows.append({"title": _head(m["Subject"]) or "(no subject)", "note": _head(m["From"]), "url": "https://mail.google.com/mail/u/0/#inbox"})
        except imaplib.IMAP4.error:
            raise bad("Gmail did not accept the address and app password. An app password needs 2-step verification.", "refused", 502) from None
        except OSError:
            raise bad("Gmail did not answer.", "no_answer", 502) from None
        finally:
            try:
                box.logout()
            except (OSError, imaplib.IMAP4.error):
                pass
        return {"say": f"{len(ids)} unread {'mail' if len(ids) == 1 else 'mails'}.", "rows": rows[::-1]}

    def _jira(self, c: dict) -> dict:
        q = urlencode({"jql": "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC", "fields": "summary,status", "maxResults": 25})
        d = self._json(f"https://{c['site']}/rest/api/3/search/jql?{q}", self._basic(c), "Jira")
        rows = [{"title": f"{i['key']}: {(i.get('fields') or {}).get('summary') or ''}"[:200], "note": str(((i.get("fields") or {}).get("status") or {}).get("name") or ""), "url": f"https://{c['site']}/browse/{quote(str(i['key']))}"}
                for i in d.get("issues") or [] if isinstance(i, dict) and i.get("key")]
        return {"say": f"{len(rows)} open {'task' if len(rows) == 1 else 'tasks'} for you in Jira.", "rows": rows}

    def _figma(self, c: dict) -> dict:
        me = self._json("https://api.figma.com/v1/me", {"X-Figma-Token": c["key"]}, "Figma")
        return {"say": f"Connected as {me.get('handle') or me.get('email')}. Put the link of a design into a task, and Atlas reads it.", "rows": []}

    def _render(self, c: dict) -> dict:
        h = {"Authorization": f"Bearer {c['key']}"}
        rows = []
        for x in self._json("https://api.render.com/v1/services?limit=20", h, "Render"):
            s = x.get("service") or {}
            if not re.fullmatch(r"[\w-]{5,60}", str(s.get("id"))):
                continue
            last = self._json(f"https://api.render.com/v1/services/{s['id']}/deploys?limit=1", h, "Render")
            d = (last[0].get("deploy") or {}) if last else {}
            rows.append({"title": str(s.get("name")), "note": f"{_deploy(d.get('status'))}, {str(d.get('finishedAt') or d.get('createdAt') or '')[:16].replace('T', ' ')}", "url": _https(s.get("dashboardUrl")), "bad": "fail" in str(d.get("status"))})
        return self._deploys("Render", rows)

    def _vercel(self, c: dict) -> dict:
        d = self._json("https://api.vercel.com/v6/deployments?limit=20", {"Authorization": f"Bearer {c['key']}"}, "Vercel")
        rows: dict[str, dict] = {}
        for x in d.get("deployments") or []:           # newest first: one row for each project
            when = time.strftime("%Y-%m-%d %H:%M", time.localtime(float(x.get("created") or 0) / 1000))
            rows.setdefault(str(x.get("name")), {"title": str(x.get("name")), "note": f"{_deploy(x.get('state') or x.get('readyState'))}, {when}", "url": _https(x.get("inspectorUrl")), "bad": str(x.get("state") or x.get("readyState")) == "ERROR"})
        return self._deploys("Vercel", list(rows.values()))

    @staticmethod
    def _deploys(name: str, rows: list[dict]) -> dict:
        wrong = [r["title"] for r in rows if r["bad"]]
        return {"say": f"{name}: the last deploy failed for {', '.join(wrong)}." if wrong else f"{name}: {len(rows)} {'project' if len(rows) == 1 else 'projects'}, no failed deploy.", "rows": rows}

    # ---- the database
    def _sql(self, c: dict, sql: str) -> list[list[str]]:
        exe = pg_tool("psql")
        if not exe:
            raise bad("The program psql is not on this computer. It comes with PostgreSQL (postgresql.org).", "no_psql", 409)
        with tempfile.TemporaryDirectory(prefix="atlas-pg-") as d:
            env = {**clean_env(home=d), **pg_env(c["key"]), "PGCLIENTENCODING": "UTF8"}
            # One connection. The first line makes every later one unable to write, also through a pooler that ignores start options.
            rc, out, err, late = _psql([exe, "-X", "-q", "--csv", "-v", "ON_ERROR_STOP=1", "-c", "BEGIN TRANSACTION READ ONLY", "-c", "SET LOCAL statement_timeout = '15s'", "-c", sql, "-c", "ROLLBACK"], d, env)
        if rc != 0:
            why = next((x for x in err.splitlines() if "ERROR" in x or "FATAL" in x or "failed" in x), "no answer")
            raise bad("The database took too long." if late else f"The database says: {redact(why)[:200]}", "db", 502)
        csv.field_size_limit(10_000_000)
        return list(csv.reader(io.StringIO(out)))

    def _database(self, c: dict) -> dict:
        rows = self._sql(c, "SELECT n.nspname || '.' || c.relname, greatest(c.reltuples, 0)::bigint FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r', 'p') "
                            "AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg_%' ORDER BY n.nspname <> 'public', 1 LIMIT 200")[1:]
        return {"say": f"{len(rows)} {'table' if len(rows) == 1 else 'tables'} in the database.", "rows": [{"title": r[0], "note": f"about {int(r[1]):,} rows" if len(r) == 2 and r[1].isdigit() else "", "url": ""} for r in rows if r]}

    def ask_database(self, manager, question) -> dict:
        """{"say", "sql", "columns", "table"}. Claude sees the names of tables and columns and writes one SELECT; the rows go only to the person."""
        question = " ".join(question.split()) if isinstance(question, str) else ""
        if not 3 <= len(question) <= 500:
            raise bad("Ask in 3 to 500 letters.", "bad_question")
        c = self.get("database")
        if manager.budget.over():
            raise bad("The limit for today is reached.", "budget", 402)
        cols = self._sql(c, "SELECT table_schema || '.' || table_name, string_agg(column_name || ' ' || data_type, ', ' ORDER BY ordinal_position) FROM information_schema.columns "
                            "WHERE table_schema NOT IN ('pg_catalog', 'information_schema') GROUP BY 1 ORDER BY min(table_schema) <> 'public', 1 LIMIT 150")[1:]
        shape = "\n".join(f"{t}({x})"[:1500] for t, x in (r for r in cols if len(r) == 2))[:40_000]
        folder = Path(tempfile.mkdtemp(prefix="ask-db-"))
        (folder / "empty").mkdir()

        def emit(kind: str, d: dict) -> None:
            if kind == "stats":
                manager.budget.add(f"db-{folder.name}", "lookup", str(d.get("model")), d.get("tokens_in") or 0, d.get("tokens") or 0, d.get("cost"), d.get("seconds") or 0)
        try:
            said = ClaudeEngine().run(EngineCtx(folder / "empty", "Write one PostgreSQL SELECT that answers the question. Answer only with the SQL, or with NO when these tables cannot answer it.\n\n"
                                                f"Tables:\n{shape}\n\nQuestion: {question}", "", emit, None, Budget(6, time.monotonic() + 90), lambda: False, read_only=True, system="You write SQL that only reads. "))        # type: ignore[arg-type]
        except EngineUnavailable as e:
            raise bad(str(e), "claude", 503) from None
        except BudgetExceeded:
            raise bad("That took too long.", "too_long", 504) from None
        finally:
            shutil.rmtree(folder, ignore_errors=True)
        sql = only_select(said)
        got = self._sql(c, f"SELECT * FROM (\n{sql}\n) AS atlas_answer LIMIT {ROWS}")
        table = [[v[:300] for v in r] for r in got[1:]]
        one = f"{got[0][0]}: {table[0][0]}." if len(table) == 1 and len(got[0]) == 1 else f"{len(table)}{' or more' if len(table) == ROWS else ''} {'row' if len(table) == 1 else 'rows'}."
        return {"say": one, "sql": sql, "columns": got[0] if got else [], "table": table}

    # ---- for a task
    def words(self, task: str) -> str:
        """What a Jira key or a Figma link in the task stands for, for the agent. "" when it names none."""
        keys = [k for k in dict.fromkeys(_JIRA_KEY.findall(task)) if k.split("-")[0] not in _NO_KEY][:3]
        if not keys and not _FIGMA.search(task):
            return ""                                  # nothing is read for a task that names nothing
        have, out = self._all(), []
        if "jira" in have:
            c = have["jira"]
            for key in keys:
                try:
                    f = self._json(f"https://{c['site']}/rest/api/3/issue/{key}?fields=summary,description", self._basic(c), "Jira").get("fields") or {}
                except ConnectionFailed as e:
                    if e.code == "refused":
                        continue                       # something like UTF-8 looks like a key too
                    out.append(f"Jira task {key} could not be read now ({e.message}). When the work cannot be done without it, change nothing and say so.")
                    continue
                out.append(f"Jira task {key}: {f.get('summary')}\n{_adf(f.get('description'))[:5000]}")
        if "figma" in have:
            for m in list(_FIGMA.finditer(task))[:2]:
                h, key, node = {"X-Figma-Token": have["figma"]["key"]}, m.group(1), (m.group(2) or "").replace("-", ":").replace("%3A", ":").replace("%3a", ":")
                if node:
                    d = self._json(f"https://api.figma.com/v1/files/{key}/nodes?ids={quote(node)}&depth=6", h, "Figma")
                    tops = [(x or {}).get("document") or {} for x in (d.get("nodes") or {}).values()]
                else:
                    d = self._json(f"https://api.figma.com/v1/files/{key}?depth=4", h, "Figma")
                    tops = (d.get("document") or {}).get("children") or []
                out.append(f"Figma design {d.get('name')}:\n" + "\n".join(outline(tops))[:9000])
        return "\n\n".join(out)


_REACHES = re.compile(r"(?:set_config|nextval|setval|dblink|lo_|pg_(?!catalog\b)|query_to_xml|table_to_xml|cursor_to_xml|database_to_xml|schema_to_xml|\$\w*\$)", re.IGNORECASE)


def only_select(text: str) -> str:
    """The one SELECT in an answer. It runs in a read-only transaction; nothing in it may end that, or reach outside the tables."""
    m = re.search(r"```(?:sql)?\s*\n(.*?)```", text or "", re.DOTALL | re.IGNORECASE)
    sql = (m.group(1) if m else text or "").strip().rstrip(";").strip()
    if re.fullmatch(r"NO\b.*", sql, re.DOTALL) or not sql:
        raise bad("The tables of this database do not answer that.", "no_answer", 422)
    # No ";" and no "\\" anywhere, not even inside a text: they are what could end the read-only transaction. Functions are looked for in the raw
    # words, because a quote in a clever place could hide one.
    if ";" in sql or "\\" in sql or _REACHES.search(sql):
        raise bad("I wrote a question to the database that does more than read, so I did not run it. Ask it in other words.", "not_read_only", 422)
    bare = re.sub(r"'(?:[^']|'')*'", "''", sql)
    if not re.match(r"(?:select|with)\b", bare, re.IGNORECASE) or "--" in bare or "/*" in bare or "$$" in bare \
            or re.search(r"\b(?:insert|update|delete|merge|truncate|drop|alter|create|grant|revoke|copy|call|do|into)\b", bare, re.IGNORECASE):
        raise bad("I wrote a question to the database that does more than read, so I did not run it. Ask it in other words.", "not_read_only", 422)
    return sql


def _head(v) -> str:
    try:
        return str(email.header.make_header(email.header.decode_header(str(v or ""))))[:200]
    except (LookupError, ValueError, UnicodeError):
        return str(v or "")[:200]


def _https(v) -> str:
    return v if isinstance(v, str) and v.startswith("https://") else ""


def _deploy(state) -> str:
    s = str(state or "unknown").lower()
    return "Live" if s in ("live", "ready") else "Failed" if "fail" in s or s == "error" else "Building" if s in ("build_in_progress", "building", "update_in_progress", "queued", "initializing", "created") else s.replace("_", " ").capitalize()


def _adf(d) -> str:
    """The text of a Jira description."""
    if isinstance(d, dict):
        if d.get("type") == "text":
            return str(d.get("text") or "")
        inside = "".join(_adf(x) for x in d.get("content") or [])
        return inside + ("\n" if d.get("type") in ("paragraph", "heading", "listItem", "codeBlock") else "")
    return ""


def outline(nodes: list, level: int = 0) -> list[str]:
    """A design as indented lines: kind, name, size, colours, text."""
    out: list[str] = []
    for n in nodes[:60]:
        if not isinstance(n, dict) or n.get("visible") is False:
            continue
        box, say = n.get("absoluteBoundingBox") or {}, [f"{n.get('type')} \"{str(n.get('name'))[:60]}\""]
        if box.get("width"):
            say.append(f"{round(box['width'])}x{round(box.get('height') or 0)}")
        say += ["#" + "".join(f"{round(255 * float(f['color'].get(k) or 0)):02x}" for k in "rgb") for f in n.get("fills") or [] if isinstance(f, dict) and f.get("visible") is not False and isinstance(f.get("color"), dict)][:2]
        if n.get("cornerRadius"):
            say.append(f"radius {round(n['cornerRadius'])}")
        if n.get("layoutMode") in ("HORIZONTAL", "VERTICAL"):
            say.append(f"{'row' if n['layoutMode'] == 'HORIZONTAL' else 'column'} gap {round(n.get('itemSpacing') or 0)} padding {round(n.get('paddingLeft') or 0)}")
        st = n.get("style") or {}
        if st.get("fontFamily"):
            say.append(f"{st['fontFamily']} {st.get('fontSize')} weight {st.get('fontWeight')}")
        if n.get("characters"):
            say.append(json.dumps(str(n["characters"])[:120], ensure_ascii=False))
        out.append("  " * level + " ".join(say))
        out += outline(n.get("children") or [], level + 1)
        if len(out) > 400:
            break
    return out
