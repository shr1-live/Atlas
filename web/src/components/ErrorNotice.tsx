import { useEffect, useState } from "react";
import { ApiError, describeError, errorTitle } from "../api";

/** Free hosting sleeps after a quiet spell; the first call then fails with 502/503/504 or no answer for up to a minute. */
const WAKE_STATUSES = new Set([0, 502, 503, 504]);
const WAKE_DELAY_S = 10;
const WAKE_MAX = 6; // automatic tries per 5 minutes, so a real outage does not loop for ever
const WAKE_WINDOW_MS = 5 * 60 * 1000;
let wakeStart = 0;
let wakeCount = 0;

/** True when one more automatic retry is allowed; counts it. Exported for tests. */
export function takeWakeRetry(now = Date.now()): boolean {
  if (now - wakeStart > WAKE_WINDOW_MS) {
    wakeStart = now;
    wakeCount = 0;
  }
  if (wakeCount >= WAKE_MAX) return false;
  wakeCount += 1;
  return true;
}

export function resetWakeRetries() {
  wakeStart = 0;
  wakeCount = 0;
}

/** One place that shows an API failure: plain message, reference id, optional retry. `message` replaces the default words. */
export function ErrorNotice({ error, onRetry, message }: { error: unknown; onRetry?: () => void; message?: string }) {
  const api = error instanceof ApiError ? error : null;
  const waking = !!onRetry && !!api && WAKE_STATUSES.has(api.status) && !message;
  const [left, setLeft] = useState<number | null>(null);

  useEffect(() => {
    if (!waking || !takeWakeRetry()) return;
    setLeft(WAKE_DELAY_S);
    const tick = window.setInterval(() => setLeft((n) => (n === null ? n : Math.max(0, n - 1))), 1000);
    const go = window.setTimeout(() => onRetry?.(), WAKE_DELAY_S * 1000);
    return () => {
      window.clearInterval(tick);
      window.clearTimeout(go);
    };
    // Run once per shown error: a new error after a retry mounts a new notice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (waking) {
    return (
      <div className="notice notice-error" role="alert" data-kind="waking">
        <p className="notice-title">Atlas is waking up</p>
        <p>{describeError(error)}</p>
        <p className="small">
          {left === null
            ? "After a quiet spell the service sleeps; starting it can take up to a minute."
            : "After a quiet spell the service sleeps; starting it can take up to a minute. Atlas tries again by itself."}
        </p>
        {left !== null && (
          <p className="muted small" aria-hidden="true">
            Trying again in {left} s
          </p>
        )}
        {api?.requestId && <p className="muted small">Reference: {api.requestId}</p>}
        <button type="button" className="btn" onClick={onRetry}>
          Try again now
        </button>
      </div>
    );
  }

  const kind = api?.status === 404 ? "notfound" : api?.status === 403 ? "forbidden" : "error";
  return (
    <div className={`notice notice-${kind}`} role="alert" data-kind={kind}>
      <p className="notice-title">
        {errorTitle(error) ??
          (kind === "notfound" ? "Not found" : kind === "forbidden" ? "Not allowed" : "Something went wrong")}
      </p>
      <p>{message ?? describeError(error)}</p>
      {api?.requestId && <p className="muted small">Reference: {api.requestId}</p>}
      {onRetry && (
        <button type="button" className="btn" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}
