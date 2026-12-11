"""Error tracking with Sentry. Off unless SENTRY_DSN is set.

Without SENTRY_DSN nothing is imported or initialised and no network call is made. With it, only
errors are sent (no tracing, no breadcrumbs, no log records), and every event goes through
`scrub_event` first. The repo rule (D-021) holds: question text, answers, document text, tokens and
e-mails never leave the service. So the scrubber keeps the method and the URL path only, drops
headers, cookies, bodies, query strings, the user, local variables and exception message text,
and keeps the server-generated request id and the route template as tags.

Env: SENTRY_DSN, SENTRY_ENVIRONMENT (default "production" on Render, else "development"),
SENTRY_RELEASE (default RENDER_GIT_COMMIT, the git SHA Render sets).
"""
from __future__ import annotations

import os
from typing import Any, Mapping

_enabled = False

# Contexts that hold no user data (Python version, OS, trace ids). Everything else is dropped.
_SAFE_CONTEXTS = frozenset({"runtime", "os", "trace"})
_REDACTED = "[redacted]"


def enabled() -> bool:
    return _enabled


def _strip_url(url: Any) -> str | None:
    """Path only: no query string, no fragment (tokens and search text can live there)."""
    if not isinstance(url, str):
        return None
    return url.split("#", 1)[0].split("?", 1)[0]


def _scrub_frames(holder: Any) -> None:
    frames = ((holder or {}).get("stacktrace") or {}).get("frames") if isinstance(holder, dict) else None
    for fr in frames or []:
        if isinstance(fr, dict):
            fr.pop("vars", None)          # local variables can hold question or document text


def scrub_event(event: dict, hint: Any = None) -> dict:
    """before_send: keep only what helps find the bug and holds no user data."""
    req = event.get("request")
    if isinstance(req, dict):
        kept = {"method": req.get("method"), "url": _strip_url(req.get("url"))}
        event["request"] = {k: v for k, v in kept.items() if v}   # no headers, cookies, data, query_string, env
    for key in ("breadcrumbs", "user", "extra", "server_name", "modules"):
        event.pop(key, None)
    ctx = event.get("contexts")
    if isinstance(ctx, dict):
        event["contexts"] = {k: v for k, v in ctx.items() if k in _SAFE_CONTEXTS}
    exc = event.get("exception")
    for value in (exc.get("values") if isinstance(exc, dict) else None) or []:
        if isinstance(value, dict):
            if value.get("value"):
                value["value"] = _REDACTED   # the type and the stack stay; the message text does not
            _scrub_frames(value)
    threads = event.get("threads")
    for th in (threads.get("values") if isinstance(threads, dict) else None) or []:
        _scrub_frames(th)
    entry = event.get("logentry")
    if isinstance(entry, dict):
        entry.pop("params", None)
        entry.pop("formatted", None)
    return event


def _environment(env: Mapping[str, str]) -> str:
    name = (env.get("SENTRY_ENVIRONMENT") or "").strip()
    if name:
        return name
    return "production" if env.get("RENDER") else "development"


def init_from_env(env: Mapping[str, str] | None = None, **extra: Any) -> bool:
    """Start Sentry when SENTRY_DSN is set. Returns True when it started. `extra` is for tests (transport)."""
    global _enabled
    env = os.environ if env is None else env
    dsn = (env.get("SENTRY_DSN") or "").strip()
    if not dsn:
        return False
    import sentry_sdk   # lazy: without a DSN the package is never imported
    from sentry_sdk.integrations.fastapi import FastApiIntegration
    from sentry_sdk.integrations.logging import LoggingIntegration
    from sentry_sdk.integrations.starlette import StarletteIntegration

    release = (env.get("SENTRY_RELEASE") or env.get("RENDER_GIT_COMMIT") or "").strip() or None
    sentry_sdk.init(
        dsn=dsn,
        environment=_environment(env),
        release=release,
        send_default_pii=False,
        max_request_body_size="never",
        include_local_variables=False,
        traces_sample_rate=None,          # no tracing: errors only
        trace_propagation_targets=[],     # no sentry-trace or baggage headers on calls to Core or Gemini
        before_send=scrub_event,
        before_breadcrumb=lambda crumb, hint: None,
        integrations=[
            # Log records never become events or breadcrumbs (a log line could carry text).
            LoggingIntegration(level=None, event_level=None),
            # The app's own middleware turns errors into the standard body; it reports them itself
            # (capture_exception / capture_server_error), so the integrations do not report status codes.
            StarletteIntegration(failed_request_status_codes=set()),
            FastApiIntegration(failed_request_status_codes=set()),
        ],
        **extra,
    )
    _enabled = True
    return True


def _report(send, request_id: str | None, route: str | None, **tags: str) -> None:
    import sentry_sdk
    with sentry_sdk.new_scope() as scope:
        for k, v in {"request_id": request_id, "route": route, **tags}.items():
            if v:
                scope.set_tag(k, v)
        send(sentry_sdk)


def capture_exception(exc: BaseException, *, request_id: str | None = None, route: str | None = None) -> None:
    """Report an unhandled error. No-op when Sentry is off."""
    if _enabled:
        _report(lambda sdk: sdk.capture_exception(exc), request_id, route)


def capture_server_error(status: int, *, request_id: str | None = None, route: str | None = None) -> None:
    """Report a 5xx answer that was not an unhandled exception (for example a typed 502 or 503). No-op when off."""
    if _enabled:
        _report(lambda sdk: sdk.capture_message(f"HTTP {status}", level="error"), request_id, route,
                status=str(status))


def reset_for_tests() -> None:
    """Close the client and turn reporting off again."""
    global _enabled
    _enabled = False
    try:
        import sentry_sdk
    except ImportError:
        return
    client = sentry_sdk.get_client()
    client.close()
    sentry_sdk.get_global_scope().set_client(None)
