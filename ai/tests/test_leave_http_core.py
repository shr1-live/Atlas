"""HttpCoreClient (leave workflow) against a local fake Core. No real Core, no network."""
import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from threading import Thread

import pytest

from atlas_ai.leave import CorePermanentError, CoreTransientError, HttpCoreClient


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.server.seen.append((self.path, self.headers.get("Authorization")))
        status, payload = self.server.reply
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


@pytest.fixture
def core():
    srv = HTTPServer(("127.0.0.1", 0), Handler)
    srv.seen, srv.reply = [], (200, {})
    t = Thread(target=srv.serve_forever, daemon=True)
    t.start()
    yield srv
    srv.shutdown()
    srv.server_close()
    t.join()


def client(srv, **kw):
    return HttpCoreClient(f"http://127.0.0.1:{srv.server_port}/api/v1", "tok-1", **kw)


def test_balance_maps_list_to_days_left_and_sends_token_and_year(core):
    core.reply = (200, [{"leave_type": "annual", "available_days": 22.0},
                        {"leave_type": "sick", "available_days": 10.0}])
    assert client(core, balance_year=2027).get_balance() == {"annual_days_left": 22.0, "sick_days_left": 10.0}
    assert core.seen == [("/api/v1/leave/balance?year=2027", "Bearer tok-1")]


def test_balance_year_argument_is_sent_and_beats_the_pinned_year(core):
    core.reply = (200, [{"leave_type": "annual", "available_days": 22.0}])
    client(core, balance_year=2026).get_balance(2028)
    client(core, balance_year=2026).get_balance()
    client(core).get_balance()
    assert [p for p, _ in core.seen] == ["/api/v1/leave/balance?year=2028", "/api/v1/leave/balance?year=2026",
                                          "/api/v1/leave/balance"]


def test_routes_match_the_openapi_contract_and_the_client_calls_them(core):
    # D-4: ROUTES names the real paths; drift from the contract file fails here.
    from pathlib import Path

    from atlas_ai.leave import API_PREFIX, ROUTES

    doc = json.loads((Path(__file__).parents[2] / "contracts" / "atlas-api.openapi.json").read_text("utf-8"))
    for r in ROUTES:
        method, path = r.split(" ", 1)
        assert method == "GET" and path.startswith(API_PREFIX + "/")
        assert path in doc["paths"] and "get" in doc["paths"][path], path
    core.reply = (200, [{"leave_type": "annual", "available_days": 1}])
    client(core).get_balance()
    core.reply = (200, {"working_days": 1})
    client(core).get_working_days("2027-03-01", "2027-03-01", False)
    core.reply = (200, {"entries": []})
    client(core).get_calendar("2027-03-01", "2027-03-02")
    called = {p.split("?")[0] for p, _ in core.seen}
    assert called == {r.split(" ", 1)[1] for r in ROUTES}


def test_working_days_half_day_is_half(core):
    core.reply = (200, {"working_days": 1})
    assert client(core).get_working_days("2027-03-01", "2027-03-01", True)["working_days"] == 0.5
    assert client(core).get_working_days("2027-03-01", "2027-03-01", False)["working_days"] == 1


def test_calendar_is_clipped_to_the_range(core):
    core.reply = (200, {"entries": [
        {"start_date": "2027-03-01", "end_date": "2027-03-03"},
        {"start_date": "2027-03-20", "end_date": "2027-03-22"}]})
    out = client(core).get_calendar("2027-03-02", "2027-03-04")
    assert [e["start_date"] for e in out["events"]] == ["2027-03-01"]
    assert core.seen[0][0] == "/api/v1/team/calendar?from=2027-03-02"


@pytest.mark.parametrize("status,exc", [(503, CoreTransientError), (429, CoreTransientError),
                                        (401, CorePermanentError), (404, CorePermanentError)])
def test_status_maps_to_transient_or_permanent(core, status, exc):
    core.reply = (status, {"error": {}})
    with pytest.raises(exc):
        client(core).get_balance()


def test_bad_shape_is_permanent(core):
    core.reply = (200, {"not": "a list"})
    with pytest.raises(CorePermanentError):
        client(core).get_balance()


def test_unreachable_core_is_transient():
    with pytest.raises(CoreTransientError):
        HttpCoreClient("http://127.0.0.1:9/api/v1", "tok", timeout_seconds=1).get_balance()


def test_rejects_plain_http_to_a_remote_host_and_empty_token():
    with pytest.raises(ValueError):
        HttpCoreClient("http://example.com/api/v1", "tok")
    with pytest.raises(ValueError):
        HttpCoreClient("http://127.0.0.1:1/api/v1", " ")


def test_client_has_only_three_get_methods():
    public = {n for n in dir(HttpCoreClient) if not n.startswith("_")}
    assert public == {"get_balance", "get_working_days", "get_calendar"}
