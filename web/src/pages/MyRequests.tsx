import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  ApiError,
  type BalanceRow,
  type HalfDay,
  type LeaveRequest,
  type LeaveType,
} from "../api";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";
import { formatDays, formatRange, newKey, STATUS_LABEL, todayIso } from "../lib/format";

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

  const [draftText, setDraftText] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState<unknown>(null);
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

  async function draft(e: FormEvent) {
    e.preventDefault();
    if (draftText.trim().length < 2) return;
    setDrafting(true);
    setDraftError(null);
    try {
      const d = await api.ai.leaveDraft(draftText.trim());
      setForm({
        leaveType: d.proposal.leave_type,
        start: d.proposal.start_date,
        end: d.proposal.end_date,
        half: d.proposal.half_day,
        reason: "",
      });
      key.current = newKey();
      setErrs({});
      setDrafted(draftText.trim());
    } catch (err) {
      setDraftError(err);
    } finally {
      setDrafting(false);
    }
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
      setDraftText("");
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

  return (
    <main id="main">
      <h1>My requests</h1>

      {loadError ? <ErrorNotice error={loadError} onRetry={() => void load()} /> : null}

      <section aria-labelledby="bal-h" className="card">
        <h2 id="bal-h">Your balance</h2>
        {!balance && !loadError && <div className="skeleton" aria-hidden="true" />}
        {balance && (
          <ul className="plain">
            {balance.map((b) => (
              <li key={b.leave_type}>
                {typeName(b.leave_type)}: {formatDays(b.available_days)} left of {b.entitled_days}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="new-h" className="card stack">
        <h2 id="new-h">New request</h2>

        <form onSubmit={draft} className="stack" aria-label="Draft with the assistant">
          <label className="field">
            <span>Describe it in your own words (optional)</span>
            <input
              value={draftText}
              maxLength={500}
              placeholder="Book 3 days of leave from 12 January"
              onChange={(e) => setDraftText(e.target.value)}
            />
          </label>
          <button type="submit" className="btn" disabled={drafting}>
            {drafting ? "Drafting" : "Draft with the assistant"}
          </button>
          {draftError ? <ErrorNotice error={draftError} /> : null}
        </form>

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
        {list && list.length === 0 && <p className="muted">You have no leave requests yet.</p>}
        {list && list.length > 0 && (
          <ul className="cards">
            {list.map((r) => (
              <li key={r.id} className="card">
                <p>
                  <strong>{typeName(r.leave_type)}</strong>{" "}
                  <span className={`chip chip-${r.status}`}>{STATUS_LABEL[r.status]}</span>
                </p>
                <p>
                  {formatRange(r.start_date, r.end_date, r.half_day)} ({formatDays(r.working_days)})
                </p>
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
    </main>
  );
}
