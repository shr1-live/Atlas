import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  ApiError,
  type BalanceRow,
  type HalfDay,
  type LeaveRequest,
  type LeaveType,
} from "../api";
import { DraftWithAi, type DraftFill } from "../components/DraftWithAi";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";
import { formatDays, formatRange, newKey, STATUS_LABEL, todayIso } from "../lib/format";
import "../leave.css";

const MAX_REASON = 500;

interface FormState {
  leaveType: string;
  start: string;
  end: string;
  half: HalfDay;
  reason: string;
}
const EMPTY: FormState = { leaveType: "", start: "", end: "", half: null, reason: "" };

export function validateRequest(f: FormState, today: string): Record<string, string> {
  const errs: Record<string, string> = {};
  if (!f.leaveType) errs.leaveType = "Choose a leave type.";
  if (!f.start) errs.start = "Choose a start date.";
  else if (f.start < today) errs.start = "These dates are in the past.";
  if (!f.end) errs.end = "Choose an end date.";
  else if (f.start && f.end < f.start) errs.end = "The end date must be on or after the start date.";
  if (f.half && f.start && f.end && f.start !== f.end) errs.half = "A half day needs the same start and end date.";
  if (f.reason.length > MAX_REASON) errs.reason = `Keep the note under ${MAX_REASON} characters.`;
  return errs;
}

/** Monday to Friday between two dates, inclusive. A preview only: the server counts the real days and holidays. */
export function previewWorkingDays(start: string, end: string, half: HalfDay): number | null {
  if (!start || !end || end < start) return null;
  const a = new Date(`${start}T00:00:00Z`);
  const b = new Date(`${end}T00:00:00Z`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return null;
  let n = 0;
  for (let d = a; d <= b; d = new Date(d.getTime() + 86400000)) {
    const w = d.getUTCDay();
    if (w !== 0 && w !== 6) n += 1;
  }
  if (n === 0) return 0;
  return half && start === end ? 0.5 : n;
}

function Timeline({ r, manager }: { r: LeaveRequest; manager: string | null }) {
  const who = manager ?? "your manager";
  const decision =
    r.status === "approved"
      ? { cls: "lv-step lv-step-done", title: "Approved", text: `${who} approved this request.` }
      : r.status === "rejected"
        ? { cls: "lv-step lv-step-bad", title: "Rejected", text: `${who} rejected this request.` }
        : r.status === "cancelled"
          ? { cls: "lv-step lv-step-bad", title: "Withdrawn", text: "You cancelled this request." }
          : { cls: "lv-step lv-step-wait", title: "Waiting for a decision", text: `${who} has not decided yet.` };
  return (
    <ol className="lv-timeline" aria-label="Progress of this request">
      <li className="lv-step lv-step-done">
        <span className="lv-step-title">Sent</span> <span className="small muted">to {who}</span>
      </li>
      <li className={decision.cls}>
        <span className="lv-step-title">{decision.title}</span> <span className="small muted">{decision.text}</span>
      </li>
    </ol>
  );
}

export function MyRequests() {
  const { api, me } = useApp();
  const [types, setTypes] = useState<LeaveType[]>([]);
  const [balance, setBalance] = useState<BalanceRow[] | null>(null);
  const [list, setList] = useState<LeaveRequest[] | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [form, setForm] = useState<FormState>(EMPTY);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [drafted, setDrafted] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<unknown>(null);
  const key = useRef(newKey());

  const [cancelling, setCancelling] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const [t, b, l] = await Promise.all([
        api.core.leaveTypes(),
        api.core.balance(),
        api.core.listRequests("mine"),
      ]);
      setTypes(t);
      setBalance(b);
      setList(l.items);
    } catch (e) {
      setLoadError(e);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const typeName = (code: string) => types.find((t) => t.code === code)?.name ?? code;

  function setField<K extends keyof FormState>(k: K, v: FormState[K]) {
    setForm((f) => ({ ...f, [k]: v }));
    key.current = newKey(); // new content, new idempotency key
  }

  function fillFromDraft(d: DraftFill) {
    setForm({ leaveType: d.leaveType, start: d.start, end: d.end, half: d.half, reason: "" });
    key.current = newKey();
    setErrs({});
    setDrafted(d.message || "your message");
  }

  async function send(e: FormEvent) {
    e.preventDefault();
    setSendError(null);
    setNotice(null);
    const v = validateRequest(form, todayIso());
    setErrs(v);
    if (Object.keys(v).length > 0) return;
    setSending(true);
    try {
      await api.core.createRequest(
        {
          leave_type: form.leaveType,
          start_date: form.start,
          end_date: form.end,
          half_day: form.half,
          reason: form.reason.trim() || undefined,
          source: drafted ? "agent" : "form",
        },
        key.current,
      );
      setNotice(
        me.manager
          ? `Request sent to ${me.manager.display_name}. You will see the decision here.`
          : "Request sent.",
      );
      setForm(EMPTY);
      setDrafted(null);
      key.current = newKey();
      await load();
    } catch (err) {
      // 409 overlap and 422 balance are shown on the form; keep the key so a retry is safe.
      if (err instanceof ApiError && err.code === "overlapping_request")
        setErrs({ start: "You already have a request for these dates." });
      else setSendError(err);
    } finally {
      setSending(false);
    }
  }

  async function cancel(r: LeaveRequest) {
    setCancelling(r.id);
    setActionError(null);
    try {
      await api.core.cancel(r.id, r.row_version);
      await load();
    } catch (err) {
      setActionError(err);
    } finally {
      setCancelling(null);
    }
  }

  const errCount = Object.keys(errs).length;
  const noManager = !me.manager;
  const err = (k: string) => (errs[k] ? { "aria-invalid": true as const, "aria-describedby": `err-${k}` } : {});
  const preview = previewWorkingDays(form.start, form.end, form.half);
  const selected = balance?.find((b) => b.leave_type === form.leaveType);
  const managerName = me.manager?.display_name ?? null;

  return (
    <main id="main" className="lv-page">
      <h1>My requests</h1>

      {loadError ? <ErrorNotice error={loadError} onRetry={() => void load()} /> : null}

      <section aria-labelledby="bal-h">
        <h2 id="bal-h">Your balance</h2>
        {!balance && !loadError && <div className="skeleton" aria-hidden="true" />}
        {balance && balance.length === 0 && (
          <p className="muted">No leave balance is set up for you yet. Ask your admin.</p>
        )}
        {balance && balance.length > 0 && (
          <ul className="lv-balances">
            {balance.map((b) => {
              const total = b.entitled_days || 1;
              const pct = (n: number) => `${Math.max(0, Math.min(100, (n / total) * 100))}%`;
              return (
                <li key={b.leave_type} className="lv-balance">
                  <p className="lv-balance-big">{formatDays(b.available_days)}</p>
                  <p>
                    {typeName(b.leave_type)}: {formatDays(b.available_days)} left of {b.entitled_days}
                  </p>
                  <div className="lv-bar" aria-hidden="true">
                    <span className="lv-bar-used" style={{ width: pct(b.used_days) }} />
                    <span className="lv-bar-pending" style={{ width: pct(b.pending_days) }} />
                    <span className="lv-bar-free" style={{ width: pct(b.available_days) }} />
                  </div>
                  <p className="muted small">
                    Used {b.used_days}. Waiting for a decision {b.pending_days}.
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <div className="lv-split">
        <section aria-labelledby="new-h" className="card stack">
          <h2 id="new-h">New request</h2>

          <DraftWithAi balance={balance} typeName={typeName} onFill={fillFromDraft} />

          {drafted && (
            <p className="notice notice-info" role="status">
              <strong>Drafted by the assistant</strong> from your message: &quot;{drafted}&quot;. Check every field
              before you send. Nothing is saved until you press Send request.
            </p>
          )}
          {noManager && (
            <p className="notice notice-warning" role="status">
              You have no manager in Atlas yet, so requests cannot be approved. Ask your admin.
            </p>
          )}

          <form onSubmit={send} noValidate className="stack" aria-label="New leave request">
            {errCount > 0 && (
              <div className="notice notice-error" role="alert" tabIndex={-1}>
                <p className="notice-title">
                  Fix {errCount} {errCount === 1 ? "problem" : "problems"} before sending
                </p>
                <ul>
                  {Object.entries(errs).map(([k, m]) => (
                    <li key={k}>{m}</li>
                  ))}
                </ul>
              </div>
            )}
            <label className="field">
              <span>Type</span>
              <select value={form.leaveType} onChange={(e) => setField("leaveType", e.target.value)} {...err("leaveType")}>
                <option value="">Choose a type</option>
                {types.map((t) => (
                  <option key={t.code} value={t.code}>
                    {t.name}
                  </option>
                ))}
              </select>
              {errs.leaveType && <span id="err-leaveType" className="field-error">{errs.leaveType}</span>}
            </label>
            <div className="row">
              <label className="field">
                <span>From</span>
                <input type="date" value={form.start} onChange={(e) => setField("start", e.target.value)} {...err("start")} />
                {errs.start && <span id="err-start" className="field-error">{errs.start}</span>}
              </label>
              <label className="field">
                <span>To</span>
                <input type="date" value={form.end} onChange={(e) => setField("end", e.target.value)} {...err("end")} />
                {errs.end && <span id="err-end" className="field-error">{errs.end}</span>}
              </label>
            </div>
            <fieldset className="field">
              <legend>Half day</legend>
              <div className="row">
                {([[null, "Full day"], ["am", "Morning"], ["pm", "Afternoon"]] as [HalfDay, string][]).map(([v, label]) => (
                  <label key={label} className="radio">
                    <input
                      type="radio"
                      name="half"
                      checked={form.half === v}
                      onChange={() => setField("half", v)}
                    />
                    {label}
                  </label>
                ))}
              </div>
              {errs.half && <span id="err-half" className="field-error">{errs.half}</span>}
            </fieldset>
            {preview !== null && (
              <p className="lv-preview" role="status">
                {preview === 0 ? (
                  <>These dates are all weekend, so no leave days are used.</>
                ) : (
                  <>
                    About <strong>{formatDays(preview)}</strong> of leave (weekends are not counted).
                    {selected ? ` You have ${formatDays(selected.available_days)} left.` : ""}
                    {selected && preview > selected.available_days ? " That is more than you have left." : ""} The
                    final count is confirmed when you send.
                  </>
                )}
              </p>
            )}
            <label className="field">
              <span>Note (optional)</span>
              <textarea rows={2} value={form.reason} onChange={(e) => setField("reason", e.target.value)} {...err("reason")} />
              <span className="muted small">
                {form.reason.length} of {MAX_REASON}
              </span>
              {errs.reason && <span id="err-reason" className="field-error">{errs.reason}</span>}
            </label>
            {me.manager && <p className="muted">Goes to: {me.manager.display_name}</p>}
            {sendError ? <ErrorNotice error={sendError} /> : null}
            <button type="submit" className="btn btn-primary" disabled={sending || noManager}>
              {sending ? "Sending" : "Send request"}
            </button>
          </form>
          {notice && (
            <p className="notice notice-success" role="status">
              {notice}
            </p>
          )}
        </section>

        <section aria-labelledby="list-h">
          <h2 id="list-h">Your requests</h2>
          {actionError ? <ErrorNotice error={actionError} /> : null}
          {!list && !loadError && <div className="skeleton" aria-hidden="true" />}
          {list && list.length === 0 && (
            <div className="card lv-empty">
              <h3>No leave requests yet</h3>
              <p className="muted">Pick a leave type and dates in the form to send your first request.</p>
            </div>
          )}
          {list && list.length > 0 && (
            <ul className="cards">
              {list.map((r) => (
                <li key={r.id} className="card">
                  <div className="lv-req-head">
                    <p className="lv-req-title">{typeName(r.leave_type)}</p>
                    <span className={`chip chip-${r.status}`}>{STATUS_LABEL[r.status]}</span>
                  </div>
                  <dl className="lv-facts">
                    <div>
                      <dt>Dates</dt>
                      <dd>
                        {formatRange(r.start_date, r.end_date, r.half_day)} ({formatDays(r.working_days)})
                      </dd>
                    </div>
                    <div>
                      <dt>Manager</dt>
                      <dd>{managerName ?? "Not set"}</dd>
                    </div>
                    {r.reason && (
                      <div>
                        <dt>Your note</dt>
                        <dd>{r.reason}</dd>
                      </div>
                    )}
                  </dl>
                  <Timeline r={r} manager={managerName} />
                  {r.source === "agent" && <p className="muted small">Drafted by the assistant</p>}
                  {r.decision_note && <p className="muted">Note: {r.decision_note}</p>}
                  {r.status === "pending" && (
                    <button
                      type="button"
                      className="btn btn-small"
                      disabled={cancelling === r.id}
                      onClick={() => void cancel(r)}
                      aria-label={`Cancel request for ${formatRange(r.start_date, r.end_date, r.half_day)}`}
                    >
                      {cancelling === r.id ? "Cancelling" : "Cancel request"}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}
