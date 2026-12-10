import { useCallback, useEffect, useRef, useState } from "react";
import type { LeaveRequest } from "../api";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";
import { formatDays, formatRange, STATUS_LABEL } from "../lib/format";
import "../leave.css";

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
  const [view, setView] = useState<"pending" | "decided">("pending");

  const latest = useRef(0);
  const load = useCallback(async () => {
    const token = ++latest.current; // only the newest request may change the screen
    setError(null);
    try {
      // Core answers scope=team with the manager's own requests too; she can never decide those (403 self_approval).
      const pages =
        view === "pending"
          ? [await api.core.listRequests("team", "pending")]
          : await Promise.all([api.core.listRequests("team", "approved"), api.core.listRequests("team", "rejected")]);
      if (token !== latest.current) return;
      const rows = pages.flatMap((p) => p.items).filter((r) => r.requester?.id !== me.id);
      if (view === "decided") rows.sort((a, b) => b.start_date.localeCompare(a.start_date));
      setItems(rows);
    } catch (e) {
      if (token === latest.current) setError(e);
    }
  }, [api, me.id, view]);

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
    <main id="main" className="lv-page">
      <h1>Approvals</h1>
      <div className="seg" role="group" aria-label="Show requests">
        {(["pending", "decided"] as const).map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => {
              if (v === view) return;
              setItems(null);
              setError(null);
              setRejecting(null);
              setView(v);
            }}
          >
            {v === "pending" ? "Waiting for you" : "Decided"}
          </button>
        ))}
      </div>
      {error ? <ErrorNotice error={error} onRetry={() => void load()} /> : null}
      {actionError ? <ErrorNotice error={actionError} /> : null}
      {done && (
        <p className="notice notice-success" role="status" tabIndex={-1} ref={noticeRef}>
          {done}
        </p>
      )}
      {!items && !error && <div className="skeleton" aria-hidden="true" />}
      {items && items.length === 0 && view === "pending" && (
        <div className="card lv-empty">
          <h3>Nothing waiting for you.</h3>
          <p className="muted">New requests from your team will appear here. Check Decided to see past answers.</p>
        </div>
      )}
      {items && items.length === 0 && view === "decided" && (
        <div className="card lv-empty">
          <h3>No decided requests yet.</h3>
          <p className="muted">Requests you approve or reject will be listed here.</p>
        </div>
      )}
      {items && items.length > 0 && (
        <ul className="cards">
          {items.map((r) => (
            <li key={r.id} className="card stack">
              <div className="lv-req-head">
                <p className="lv-req-title">
                  <strong>{r.requester?.display_name ?? "Someone"}</strong> asks for {r.leave_type} leave
                </p>
                {view === "decided" && <span className={`chip chip-${r.status}`}>{STATUS_LABEL[r.status]}</span>}
              </div>
              <p>
                {formatRange(r.start_date, r.end_date, r.half_day)} ({formatDays(r.working_days)})
              </p>
              {view === "pending" && r.can_decide !== false && (
                <p className="lv-impact">
                  If you approve, {formatDays(r.working_days)} of {r.leave_type} leave will be taken from their balance.
                </p>
              )}
              {r.reason && <p className="muted">Note: {r.reason}</p>}
              {r.decision_note && <p className="muted">Reason: {r.decision_note}</p>}
              {view === "decided" ? null : r.can_decide === false ? (
                // Older servers leave can_decide out: undefined still shows the buttons. The API is the real guard.
                <p className="muted">Waiting for their manager to decide.</p>
              ) : rejecting === r.id ? (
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
                  <div className="lv-actions">
                    <button type="button" className="btn btn-danger" disabled={busy === r.id} onClick={() => void reject(r)}>
                      Confirm reject
                    </button>
                    <button type="button" className="btn" onClick={() => { setRejecting(null); setReasonErr(null); }}>
                      Back
                    </button>
                  </div>
                </div>
              ) : (
                <div className="lv-actions">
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
