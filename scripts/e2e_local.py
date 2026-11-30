"""Local end-to-end wiring check (B-140, partial, local only).

Starts the real .NET API (on a THROWAWAY Postgres) and the real Python AI service (in-memory
store, extractive answers, no model, no Gemini), both trusting a test signing key that this
script generates at run time. No Supabase is used. Then it calls through HTTP:

  token -> /me -> balance -> request -> approve -> team calendar          (Core API)
  ask with a cited answer and refusals, department filter, admin upload   (AI service)
  leave-draft proposal (saved false) using the AI Core client on the API  (workflow in process)
  POST /v1/leave/draft over HTTP with the caller's own token (saved false)  (AI service)
  role and departments of the AI service come from Core (GET /me)          (D-11)
  MCP check_leave_balance reads the real balance reply                      (D-5)
  no approve route in the AI service

Usage (repo root):
  set ATLAS_TEST_DB=Host=127.0.0.1;Port=64085;Database=postgres;Username=postgres
  D:/Temp/atlas-venv/Scripts/python.exe scripts/e2e_local.py

The script creates its own database atlas_e2e_<random> on that server (loopback only) and drops it at the end. The
key is generated in memory and never written to disk. Synthetic data only. Exit code 0 only
if every step passes. A step marked KNOWN-DEFECT would assert a mismatch recorded in
docs/evidence/w5-wiring.md (none is left: D-5 is fixed and asserts the real reply).
"""
from __future__ import annotations

import base64
import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "ai"))

ISSUER = "http://127.0.0.1/e2e-local/auth/v1"   # a label only; nothing listens here
AUDIENCE = "authenticated"
KID = "e2e-local-1"
WEB_ORIGIN = "http://localhost:5173"
NAMESPACE = uuid.UUID("6f1a2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b")  # same as api Seeder.Namespace
SEED = ROOT / "api" / "Atlas.Api" / "Seed"

RESULTS: list[tuple[str, bool, str]] = []


def step(name: str, ok: bool, detail: str = "") -> bool:
    RESULTS.append((name, bool(ok), detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}" + (f"  [{detail}]" if detail else ""), flush=True)
    return bool(ok)


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def person_id(key: str) -> str:
    """Same UUIDv5 as Seeder.IdFor('person', key)."""
    return str(uuid.uuid5(NAMESPACE, "person:" + key))


# ---------------------------------------------------------------- test signing key and JWKS
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


def _b64(n: int) -> str:
    raw = n.to_bytes((n.bit_length() + 7) // 8, "big")
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def jwks_json() -> str:
    pub = KEY.public_key().public_numbers()
    return json.dumps({"keys": [{"kty": "RSA", "use": "sig", "alg": "RS256", "kid": KID,
                                 "n": _b64(pub.n), "e": _b64(pub.e)}]})


def token(sub: str, *, key=None, lifetime: int = 3600, aud: str = AUDIENCE) -> str:
    now = datetime.now(timezone.utc)
    claims = {"sub": sub, "iss": ISSUER, "aud": aud, "iat": now - timedelta(minutes=1),
              "nbf": now - timedelta(minutes=1), "exp": now + timedelta(seconds=lifetime)}
    return jwt.encode(claims, key or KEY, algorithm="RS256", headers={"kid": KID})


class _Jwks(BaseHTTPRequestHandler):
    def do_GET(self):
        body = self.server.body.encode()  # type: ignore[attr-defined]
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


# ---------------------------------------------------------------- HTTP helper
def call(method: str, url: str, tok: str | None = None, body: dict | None = None,
         headers: dict | None = None, raw: bytes | None = None):
    h = dict(headers or {})
    if tok:
        h["Authorization"] = "Bearer " + tok
    data = raw
    if body is not None:
        data = json.dumps(body).encode()
        h["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=h, method=method)
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            txt = r.read().decode()
            try:
                parsed = json.loads(txt) if txt else None
            except ValueError:
                parsed = txt
            return r.status, parsed, dict(r.headers)
    except urllib.error.HTTPError as e:
        txt = e.read().decode()
        try:
            parsed = json.loads(txt) if txt else None
        except ValueError:
            parsed = txt
        return e.code, parsed, dict(e.headers)


def wait_for(url: str, proc: subprocess.Popen, what: str, seconds: float = 90) -> bool:
    end = time.time() + seconds
    while time.time() < end:
        if proc.poll() is not None:
            return False
        try:
            with urllib.request.urlopen(url, timeout=2) as r:
                if r.status == 200:
                    return True
        except Exception:
            time.sleep(0.5)
    return False


def pg_conninfo(dotnet_cs: str) -> dict:
    m = {"host": "host", "port": "port", "database": "dbname", "username": "user", "password": "password"}
    out = {}
    for part in dotnet_cs.split(";"):
        if "=" in part:
            k, v = part.split("=", 1)
            if k.strip().lower() in m:
                out[m[k.strip().lower()]] = v.strip()
    return out


# ---------------------------------------------------------------- main
def main() -> int:
    cs = os.environ.get("ATLAS_TEST_DB", "").strip()
    if not cs:
        print("Set ATLAS_TEST_DB to a THROWAWAY Postgres connection string (loopback only).")
        return 2
    info = pg_conninfo(cs)
    if info.get("host", "") not in ("127.0.0.1", "localhost"):
        print("Refusing: ATLAS_TEST_DB host must be 127.0.0.1 or localhost.")
        return 2

    people = {p["id"]: p for p in json.loads((SEED / "people.json").read_text("utf-8"))}
    ids = {name.replace("person-", ""): person_id(name) for name in people}
    eva, max_, omar, ada = ids["eva"], ids["max"], ids["omar"], ids["ada"]
    EVA_NAME = people["person-eva"]["name"]  # the calendar shows names, not ids (W4 privacy fix)

    procs: list[subprocess.Popen] = []
    created_db = None
    tmp = tempfile.TemporaryDirectory(prefix="atlas-e2e-")
    jwks_srv = HTTPServer(("127.0.0.1", 0), _Jwks)
    jwks_srv.body = jwks_json()  # type: ignore[attr-defined]
    threading.Thread(target=jwks_srv.serve_forever, daemon=True).start()
    jwks_url = f"http://127.0.0.1:{jwks_srv.server_port}/jwks.json"

    try:
        # ---- database: drop, migrate, seed (throwaway only)
        # A private database on the scratch server, so another run that drops schema core in the
        # shared database (the .NET Postgres tests do) cannot break this run.
        import psycopg
        db_name = "atlas_e2e_" + uuid.uuid4().hex[:8]
        with psycopg.connect(**info, autocommit=True) as c:
            c.execute(f'CREATE DATABASE "{db_name}"')
        created_db = db_name
        cs = ";".join(f"Database={db_name}" if part.strip().lower().startswith("database=") else part
                      for part in cs.split(";"))
        env_core = {**os.environ, "ConnectionStrings__Core": cs}
        b = subprocess.run(["dotnet", "build", str(ROOT / "api" / "Atlas.Api"), "-nologo", "-v", "q"],
                           capture_output=True, text=True)
        if not step("api builds", b.returncode == 0, "" if b.returncode == 0 else b.stdout[-400:]):
            return 1
        dll = next((ROOT / "api" / "Atlas.Api" / "bin").rglob("Atlas.Api.dll"))
        for cmd in ("migrate", "seed"):
            r = subprocess.run(["dotnet", str(dll), cmd], capture_output=True, text=True, env=env_core)
            if not step(f"api {cmd}", r.returncode == 0, r.stdout.strip().splitlines()[-1] if r.stdout.strip() else r.stderr[-300:]):
                return 1

        # ---- start the API
        api_port, ai_port = free_port(), free_port()
        api = f"http://127.0.0.1:{api_port}"
        ai = f"http://127.0.0.1:{ai_port}"
        api_env = {**env_core, "ASPNETCORE_URLS": api, "Auth__Issuer": ISSUER, "Auth__Audience": AUDIENCE,
                   "Auth__JwksUrl": jwks_url, "Cors__Origins__0": WEB_ORIGIN,
                   "Ai__HealthUrl": f"{ai}/health/live"}
        api_log = open(Path(tmp.name) / "api.log", "wb")
        procs.append(subprocess.Popen(["dotnet", str(dll)], env=api_env, stdout=api_log, stderr=subprocess.STDOUT))

        # ---- start the AI service: role and departments come from Core (GET /me with the caller's token)
        ai_env = {**os.environ, "SUPABASE_JWKS_URL": jwks_url, "SUPABASE_JWT_ISSUER": ISSUER,
                  "SUPABASE_JWT_AUDIENCE": AUDIENCE, "ATLAS_CORE_URL": f"{api}/api/v1",
                  "ATLAS_ACCESS_SOURCE": "core", "ATLAS_WEB_ORIGIN": WEB_ORIGIN,
                  "PYTHONPATH": str(ROOT / "ai")}
        ai_env.pop("ATLAS_DEV_USERS", None)
        ai_log = open(Path(tmp.name) / "ai.log", "wb")
        procs.append(subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "--factory", "atlas_ai.service.main:create_app_from_env",
             "--host", "127.0.0.1", "--port", str(ai_port), "--log-level", "warning"],
            env=ai_env, stdout=ai_log, stderr=subprocess.STDOUT, cwd=str(ROOT / "ai")))

        if not step("ai service starts", wait_for(f"{ai}/health/live", procs[1], "ai")):
            print((Path(tmp.name) / "ai.log").read_text(errors="replace")[-1500:])
            return 1
        if not step("api starts", wait_for(f"{api}/health/live", procs[0], "api")):
            print((Path(tmp.name) / "api.log").read_text(errors="replace")[-1500:])
            return 1

        for _ in range(5):  # the first database connection can be slow (cold start)
            s, j, _ = call("GET", f"{api}/health/ready")
            if s == 200:
                break
            time.sleep(2)
        step("api ready: db up, ai reachable", s == 200 and j.get("db") == "up" and j.get("ai") == "up", json.dumps(j))
        s, j, _ = call("GET", f"{ai}/health/ready")
        step("ai ready", s == 200, json.dumps(j))

        # ---- CORS preflight on both
        for name, base, hdr in (("api", f"{api}/api/v1/me", "authorization"),
                                ("ai", f"{ai}/v1/ask", "authorization,content-type")):
            s, _, h = call("OPTIONS", base, headers={"Origin": WEB_ORIGIN, "Access-Control-Request-Method": "POST" if name == "ai" else "GET",
                                                     "Access-Control-Request-Headers": hdr})
            lh = {k.lower(): v for k, v in h.items()}
            step(f"{name} CORS preflight allows the web origin", s in (200, 204) and lh.get("access-control-allow-origin") == WEB_ORIGIN,
                 f"status {s}, allow-origin {lh.get('access-control-allow-origin')}")

        # ---- sign-in token -> /me on the API and a valid token on the AI service
        t_eva, t_max, t_omar, t_ada = (token(x) for x in (eva, max_, omar, ada))
        s, me, _ = call("GET", f"{api}/api/v1/me", t_eva)
        step("sign-in token accepted by API: /me is Eva, employee, engineering",
             s == 200 and me["role"] == "employee" and [d["slug"] for d in me["departments"]] == ["engineering"]
             and me["id"] == eva, f"status {s}, role {me and me.get('role')}")
        s, j, _ = call("GET", f"{api}/api/v1/me", token(eva, key=rsa.generate_private_key(65537, 2048)))
        step("API refuses a token signed by another key (401)", s == 401, f"status {s}")
        s, j, _ = call("GET", f"{api}/api/v1/me", token(eva, aud="other"))
        step("API refuses a wrong audience (401)", s == 401, f"status {s}")
        s, j, _ = call("POST", f"{ai}/v1/ask", token(eva, key=rsa.generate_private_key(65537, 2048)), {"question": "hello there"})
        step("AI service refuses a token signed by another key (401)", s == 401, f"status {s}")
        s, j, _ = call("GET", f"{api}/api/v1/me")
        step("API refuses no token (401)", s == 401, f"status {s}")

        # ---- Core flow: balance -> request -> approve -> calendar
        s, bal, _ = call("GET", f"{api}/api/v1/leave/balance?year=2027", t_eva)
        annual = next((b for b in bal if b["leave_type"] == "annual"), None) if s == 200 else None
        step("balance 2027 (Eva annual)", annual is not None and annual["entitled_days"] == 25, json.dumps(annual))
        before_used = annual["used_days"]
        key = "e2e-" + uuid.uuid4().hex[:12]
        req_body = {"leave_type": "annual", "start_date": "2027-03-01", "end_date": "2027-03-03", "reason": "e2e test"}
        s, r1, _ = call("POST", f"{api}/api/v1/leave/requests", t_eva, req_body, {"Idempotency-Key": key})
        step("create leave request (201, pending, 3 working days)",
             s == 201 and r1["status"] == "pending" and r1["working_days"] == 3, f"status {s}, {r1 and r1.get('status')}")
        rid = r1["id"]
        s, r2, h2 = call("POST", f"{api}/api/v1/leave/requests", t_eva, req_body, {"Idempotency-Key": key})
        step("same idempotency key replays the first answer (stored 201, same id, Idempotent-Replay header)",
             s == 201 and r2["id"] == rid and {k.lower(): v for k, v in h2.items()}.get("idempotent-replay") == "true", f"status {s}")
        s, j, _ = call("POST", f"{api}/api/v1/leave/requests/{rid}/approve", t_eva)
        step("employee cannot approve own request (403)", s == 403, f"status {s}, code {j and j.get('error', {}).get('code')}")
        s, j, _ = call("POST", f"{api}/api/v1/leave/requests/{rid}/approve", t_omar)
        step("another department's employee cannot see or approve it (404 or 403)", s in (403, 404), f"status {s}")
        s, ap, _ = call("POST", f"{api}/api/v1/leave/requests/{rid}/approve", t_max)
        step("manager approves (200, approved)", s == 200 and ap["status"] == "approved", f"status {s}, {ap and ap.get('status')}")
        s, bal2, _ = call("GET", f"{api}/api/v1/leave/balance?year=2027", t_eva)
        a2 = next(b for b in bal2 if b["leave_type"] == "annual")
        step("balance moved: used +3, pending 0", a2["used_days"] == before_used + 3 and a2["pending_days"] == 0,
             f"used {before_used} -> {a2['used_days']}, pending {a2['pending_days']}")
        s, cal, _ = call("GET", f"{api}/api/v1/team/calendar?from=2027-03-01", t_max)
        step("team calendar (Max) shows Eva's approved leave", s == 200 and any(e["display_name"] == EVA_NAME and e["start_date"] == "2027-03-01" for e in cal["entries"]),
             f"{len(cal['entries'])} entries")
        s, cal_o, _ = call("GET", f"{api}/api/v1/team/calendar?from=2027-03-01", t_omar)
        step("team calendar (Omar, Sales) does not show Eva (department scope)",
             s == 200 and not any(e["display_name"] == EVA_NAME for e in cal_o["entries"]), f"{len(cal_o['entries'])} entries")

        # ---- AI service: ask
        s, j, _ = call("POST", f"{ai}/v1/ask", t_eva, {"question": "Can I carry over unused annual leave to next year?"})
        step("ask: cited answer (not refused, sources present)", s == 200 and not j["refused"] and j["cited"] >= 1,
             f"status {s}, generator {j and j.get('generator')}, cited {j and j.get('cited')}")
        s, j, _ = call("POST", f"{ai}/v1/ask", t_eva, {"question": "What is the favourite colour of the moon rabbit?"})
        step("ask: off-topic question is refused", s == 200 and j["refused"] and j["cited"] == 0, f"status {s}, reason {j and j.get('reason')}")
        s, j, _ = call("POST", f"{ai}/v1/ask", t_eva, {"question": "What are the salary bands?"})
        step("ask: HR-only document is not used for an Engineering employee",
             s == 200 and (j["refused"] or all("salary" not in (x.get("title") or "").lower() for x in j["sources"])),
             f"refused {j and j.get('refused')}")
        s, j, _ = call("POST", f"{ai}/v1/ask", t_ada, {"question": "What are the salary bands?"})
        step("ask: the same question works for the HR admin", s == 200 and not j["refused"] and j["cited"] >= 1, f"refused {j and j.get('refused')}")
        # admin upload of a synthetic document, then ask
        boundary = "e2eboundary" + uuid.uuid4().hex[:8]
        text = b"Office plants are watered every Thursday by the facilities team. Report a dry plant to facilities."
        parts = []
        for k, v in (("department", "engineering"), ("visibility", "org"), ("title", "Office plant care")):
            parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
        parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="plants.md"\r\n'
                     f'Content-Type: text/markdown\r\n\r\n'.encode() + text + b"\r\n")
        parts.append(f"--{boundary}--\r\n".encode())
        up_raw = b"".join(parts)
        up_h = {"Content-Type": f"multipart/form-data; boundary={boundary}"}
        s, j, _ = call("POST", f"{ai}/v1/documents", t_eva, headers=up_h, raw=up_raw)
        step("upload by an employee is refused (403)", s == 403, f"status {s}")
        s, j, _ = call("POST", f"{ai}/v1/documents", t_ada, headers=up_h, raw=up_raw)
        step("upload by the admin works (201)", s == 201 and j["status"] == "ready", f"status {s}, {j and j.get('status')}")
        s, j, _ = call("POST", f"{ai}/v1/ask", t_eva, {"question": "When are the office plants watered?"})
        step("ask about the uploaded document: cited answer", s == 200 and not j["refused"] and any("plant" in (x.get("title") or "").lower() for x in j["sources"]),
             f"refused {j and j.get('refused')}, sources {[x.get('title') for x in (j or {}).get('sources', [])]}")

        # ---- leave draft: AI Core client on the REAL API, nothing saved
        from atlas_ai.leave import HttpCoreClient, LeaveWorkflow, MemoryStore
        from atlas_ai.llm import FakeModel
        form = json.dumps({"leave_type": "annual", "start_date": "2027-03-02", "end_date": "2027-03-04",
                           "half_day": False, "reason": "family visit"})
        s, before, _ = call("GET", f"{api}/api/v1/leave/requests", t_eva)
        n_before = len(before["items"])
        # No pinned balance year: the workflow itself asks for the start date's year (D-6).
        wf = LeaveWorkflow(FakeModel([form]), HttpCoreClient(f"{api}/api/v1", t_eva), MemoryStore())
        st = wf.run("e2e-draft-1", "I want leave 2 to 4 March 2027")
        prop = st.get("proposal") or {}
        step("leave draft: status done, saved false, 3 working days",
             st["status"] == "done" and prop.get("saved") is False and prop.get("working_days") == 3,
             f"status {st['status']}, saved {prop.get('saved')}, days {prop.get('working_days')}, error {st.get('error')}")
        step("leave draft: team overlap warning from the real calendar route",
             any(w["code"] == "team_overlap" for w in prop.get("warnings", [])), json.dumps(prop.get("warnings")))
        s, after, _ = call("GET", f"{api}/api/v1/leave/requests", t_eva)
        step("leave draft saved nothing in Core (request count unchanged)", len(after["items"]) == n_before, f"{n_before} -> {len(after['items'])}")
        wf2 = LeaveWorkflow(FakeModel([form]), HttpCoreClient(f"{api}/api/v1", token(eva, lifetime=-3600)), MemoryStore(),
                            sleep=lambda _s: None)
        st2 = wf2.run("e2e-draft-2", "leave 2 to 4 March 2027")
        step("leave draft with an expired token ends in a refused Core call, not a proposal",
             st2["status"] == "error" and st2["error"]["code"] == "core_refused", f"status {st2['status']}, error {st2.get('error')}")

        # ---- leave draft over HTTP: the AI service route, caller's own token, nothing saved (D-7)
        draft_text = "annual leave from 2027-03-02 to 2027-03-04"
        s, d1, _ = call("POST", f"{ai}/v1/leave/draft", t_eva, {"text": draft_text})
        prop1 = (d1 or {}).get("proposal") or {}
        step("leave draft over HTTP: 200, done, saved false, 3 working days (balance of 2027 read via Core)",
             s == 200 and d1["status"] == "done" and prop1.get("saved") is False and prop1.get("working_days") == 3,
             f"status {s}, {json.dumps(d1)[:200]}")
        step("leave draft over HTTP: team overlap warning from the real calendar route",
             any(w["code"] == "team_overlap" for w in prop1.get("warnings", [])), json.dumps(prop1.get("warnings")))
        s, d2, _ = call("POST", f"{ai}/v1/leave/draft", t_eva, {"text": draft_text, "role": "admin", "saved": True})
        step("leave draft over HTTP: a role or saved flag in the body changes nothing",
             s == 200 and d2["proposal"]["saved"] is False, f"status {s}")
        s, after2, _ = call("GET", f"{api}/api/v1/leave/requests", t_eva)
        step("leave draft over HTTP saved nothing in Core (request count unchanged)", len(after2["items"]) == n_before,
             f"{n_before} -> {len(after2['items'])}")
        s, j, _ = call("POST", f"{ai}/v1/leave/draft", token(eva, lifetime=-3600), {"text": draft_text})
        step("leave draft over HTTP: an expired token is 401", s == 401, f"status {s}")
        s, j, _ = call("POST", f"{ai}/v1/leave/draft", None, {"text": draft_text})
        step("leave draft over HTTP: no token is 401", s == 401, f"status {s}")
        s, j, _ = call("POST", f"{ai}/v1/leave/draft", t_eva, {"text": "annual leave from 2020-03-02 to 2020-03-04"})
        step("leave draft over HTTP: a date in the past is refused, no proposal",
             s == 200 and j["status"] == "refused" and j["proposal"] is None, f"status {s}, {j and j.get('status')}")

        # ---- D-11: the AI service takes the role from Core (Max is a manager, Ada an admin)
        s, j, _ = call("GET", f"{ai}/v1/documents", t_eva)
        step("AI access from Core: employee Eva lists only org-wide or engineering documents",
             s == 200 and all(d["visibility"] == "org" or d["department"] == "engineering" for d in j),
             f"{len(j or [])} documents")
        s, j, _ = call("POST", f"{ai}/v1/documents", t_max, headers=up_h, raw=up_raw)
        step("AI access from Core: a manager is not an admin, upload 403", s == 403, f"status {s}")
        s, j, _ = call("GET", f"{ai}/v1/documents", token(uuid.uuid4().hex[:12]))
        step("AI access from Core: a valid token for a person Core does not know is 403", s == 403, f"status {s}")

        # ---- the AI service has no approve route
        guesses = [("POST", f"/v1/leave/requests/{rid}/approve"), ("POST", f"/v1/leave/{rid}/approve"),
                   ("POST", f"/v1/approve/{rid}"), ("POST", f"/api/v1/leave/requests/{rid}/approve"),
                   ("POST", f"/v1/leave/requests/{rid}/reject"), ("POST", "/v1/leave/requests"),
                   ("POST", "/v1/leave-draft"), ("POST", "/v1/leave/draft/approve"),
                   ("POST", "/v1/leave/approve"), ("GET", "/v1/leave/draft")]
        codes = [call(m, ai + p, t_ada, body={})[0] for m, p in guesses]
        step("AI service: approve, reject and create paths all answer 404 or 405", all(c in (404, 405) for c in codes), f"codes {codes}")
        from atlas_ai.service.app import Services, create_app
        from atlas_ai.service.auth import Authenticator, FakeUserAccess
        from atlas_ai.service.config import Settings
        from atlas_ai.service.store import InMemoryStore
        app = create_app(Services(settings=Settings(), auth=Authenticator(None, FakeUserAccess(), ISSUER, AUDIENCE), store=InMemoryStore()))
        paths = sorted({f"{sorted(getattr(r, 'methods', []) or [])} {r.path}" for r in app.routes})
        bad = [p for p in paths if any(w in p.lower() for w in ("approve", "reject"))]
        leave_routes = [p for p in paths if "leave" in p.lower()]
        step("AI service route table has no approve or reject route, and its only leave route is POST /v1/leave/draft",
             not bad and leave_routes == ["['POST'] /v1/leave/draft"], f"{len(paths)} routes, flagged {bad}, leave {leave_routes}")

        # ---- D-5 (fixed): the MCP balance tool reads the REAL Core reply (a list, one row per leave type)
        import asyncio
        from mcp.shared.memory import create_connected_server_and_client_session
        from atlas_ai.mcp_server import BALANCE_FIELDS, HttpCoreClient as McpCore, create_server
        mcp = McpCore(f"{api}/api/v1")

        async def mcp_balance(tok: str, year: int):
            os.environ["ATLAS_MCP_USER_TOKEN"] = tok
            try:
                server = create_server(None, mcp, environment="test")  # the search backend is unused by this tool
                async with create_connected_server_and_client_session(server) as client:
                    return await client.call_tool("check_leave_balance", {"year": year})
            finally:
                os.environ.pop("ATLAS_MCP_USER_TOKEN", None)

        res = asyncio.run(mcp_balance(t_eva, 2027))
        rows = (res.structuredContent or {}).get("balances", [])
        annual_mcp = next((r for r in rows if r["leave_type"] == "annual"), {})
        step("D-5 fixed: MCP check_leave_balance reads the real reply (annual 25 entitled, used 6 after the approval, only the 5 fields)",
             not res.isError and annual_mcp.get("entitled_days") == 25 and annual_mcp.get("used_days") == before_used + 3
             and all(set(r) == set(BALANCE_FIELDS) for r in rows), f"isError {res.isError}, rows {rows}")
        cal_mcp = mcp.get_team_calendar(t_max)
        step("MCP get_team_calendar reads the real calendar reply (from, to, entries)",
             {"from", "to", "entries"} <= set(cal_mcp), ",".join(sorted(cal_mcp)))

    finally:
        for p in procs:
            p.terminate()
        for p in procs:
            try:
                p.wait(timeout=10)
            except Exception:
                p.kill()
        jwks_srv.shutdown()
        if created_db:
            try:
                import psycopg
                with psycopg.connect(**info, autocommit=True) as c:
                    c.execute(f'DROP DATABASE IF EXISTS "{created_db}" WITH (FORCE)')
            except Exception as exc:
                print("could not drop", created_db, type(exc).__name__)
        try:
            tmp.cleanup()
        except Exception:
            pass

    failed = [n for n, ok, _ in RESULTS if not ok]
    print(f"\n{len(RESULTS) - len(failed)} of {len(RESULTS)} steps passed")
    for n in failed:
        print("FAILED:", n)
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
