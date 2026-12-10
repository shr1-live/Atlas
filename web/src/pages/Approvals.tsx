import { useCallback, useEffect, useRef, useState } from "react";
import type { LeaveRequest } from "../api";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";
import { formatDays, formatRange } from "../lib/format";

export const REJECT_MIN = 5;
export const REJECT_MAX = 500;

export function Approvals() {
  const { api, me } = useApp();
  const [items, setItems] = useState<LeaveRequest[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [reasonErr, setReasonErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      // Core answers scope=team with the manager's own requests too; she can never decide those (403 self_approval).
      setItems((await api.core.listRequests("team", "pending")).items.filter((r) => r.requester?.id !== me.id));
    } catch (e) {
      setError(e);
    }
  }, [api, me.id]);

  useEffect(() => {
    if (me.role === "manager" || me.role === "admin") void load();
  }, [load, me.role]);

  // Keyboard users: the button that was pressed disappears when the form swaps, so focus is moved on purpose.
  const lastRejecting = useRef<string | null>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (rejecting) {
      lastRejecting.current = rejecting;
      document.getElementById(`reject-reason-${rejecting}`)?.focus();
    } else if (lastRejecting.current) {
      document.getElementById(`reject-btn-${lastRejecting.current}`)?.focus();
      lastRejecting.current = null;
    }
  }, [rejecting]);
  useEffect(() => {
    if (done) noticeRef.current?.focus();
  }, [done]);

  if (me.role !== "manager" && me.role !== "admin") {
    return (
      <main id="main">
        <h1>Approvals</h1>
        <p className="notice notice-forbidden" role="alert">
          Approvals are for managers and admins. You are not allowed to open this page.
        </p>
      </main>
    );
  }

  async function approve(r: LeaveRequest) {
    setBusy(r.id);
    setActionError(null);
    setDone(null);
    try {
      await api.core.approve(r.id, r.row_version);
      setDone(`Approved ${r.requester?.display_name ?? "request"}.`);
      await load();
    } catch (e) {
      setActionError(e);
    } finally {
      setBusy(null);
    }
  }

  async function reject(r: LeaveRequest) {
    const note = reason.trim();
    if (note.length < REJECT_MIN || note.length > REJECT_MAX) {
      setReasonErr(`Give a reason of ${REJECT_MIN} to ${REJECT_MAX} characters.`);
      return;
    }
    setReasonErr(null);
    setBusy(r.id);
    setActionError(null);
    setDone(null);
    try {
      await api.core.reject(r.id, r.row_version, note);
      setDone(`Rejected ${r.requester?.display_name ?? "request"}.`);
      setRejecting(null);
      setReason("");
      await load();
    } catch (e) {
      setActionError(e);
    } finally {
      setBusy(null);
    }
  }

  return (
    <main id="main">
      <h1>Approvals</h1>
      {error ? <ErrorNotice error={error} onRetry={() => void load()} /> : null}
      {actionError ? <ErrorNotice error={actionError} /> : null}
      {done && (
        <p className="notice notice-success" role="status" tabIndex={-1} ref={noticeRef}>
          {done}
        </p>
      )}
      {!items && !error && <div className="skeleton" aria-hidden="true" />}
      {items && items.length === 0 && <p className="muted">Nothing waiting for you.</p>}
      {items && items.length > 0 && (
        <ul className="cards">
          {items.map((r) => (
            <li key={r.id} className="card stack">
              <p>
                <strong>{r.requester?.display_name ?? "Someone"}</strong> asks for {r.leave_type} leave
              </p>
              <p>
                {formatRange(r.start_date, r.end_date, r.half_day)} ({formatDays(r.working_days)})
              </p>
              {r.reason && <p className="muted">Note: {r.reason}</p>}
              {rejecting === r.id ? (
                <div className="stack">
                  <label className="field">
                    <span>Reason for rejecting (required)</span>
                    <textarea
                      id={`reject-reason-${r.id}`}
                      rows={2}
                      value={reason}
                      maxLength={REJECT_MAX}
                      onChange={(e) => setReason(e.target.value)}
                      aria-invalid={reasonErr ? true : undefined}
                      aria-describedby="reject-err"
                    />
                  </label>
                  <p id="reject-err" className="field-error" role={reasonErr ? "alert" : undefined}>
                    {reasonErr}
                  </p>
                  <div className="row">
                    <button type="button" className="btn btn-danger" disabled={busy === r.id} onClick={() => void reject(r)}>
                      Confirm reject
                    </button>
                    <button type="button" className="btn" onClick={() => { setRejecting(null); setReasonErr(null); }}>
                      Back
                    </button>
                  </div>
                </div>
              ) : (
                <div className="row">
                  <button type="button" className="btn btn-primary" disabled={busy === r.id} onClick={() => void approve(r)}>
                    Approve
                  </button>
                  <button
                    type="button"
                    id={`reject-btn-${r.id}`}
                    className="btn"
                    onClick={() => {
                      setRejecting(r.id);
                      setReason("");
                      setReasonErr(null);
                    }}
                  >
                    Reject
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
