import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError, type BalanceRow, type DraftProposal, type HalfDay, type LeaveDraftResult } from "../api";
import { useApp } from "../context";
import { formatDays, formatRange } from "../lib/format";
import { ErrorNotice } from "./ErrorNotice";

export interface DraftFill {
  leaveType: string;
  start: string;
  end: string;
  half: HalfDay;
  message: string;
}

/** The service may send a boolean half day (no am or pm). Only "am" and "pm" can fill the form. */
export function normalizeHalf(h: DraftProposal["half_day"]): { half: HalfDay; unclear: boolean } {
  if (h === "am" || h === "pm") return { half: h, unclear: false };
  if (h === true) return { half: "am", unclear: true };
  return { half: null, unclear: false };
}

type View =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "done"; result: LeaveDraftResult; proposal: DraftProposal }
  | { kind: "needs_input"; question: string; key: string }
  | { kind: "refused"; message: string }
  | { kind: "error"; error: unknown };

/**
 * Asks the AI service (POST /v1/leave/draft) for a PROPOSAL. It never sends a request:
 * the button only copies the proposal into the normal form. The person still presses Send.
 */
export function DraftWithAi({
  balance,
  typeName,
  onFill,
}: {
  balance: BalanceRow[] | null;
  typeName: (code: string) => string;
  onFill: (f: DraftFill) => void;
}) {
  const { api } = useApp();
  const [text, setText] = useState("");
  const [view, setView] = useState<View>({ kind: "idle" });
  const [wait, setWait] = useState(0);
  const key = useRef<string | undefined>(undefined);
  const live = useRef(true);
  const ctl = useRef<AbortController | null>(null);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      ctl.current?.abort();
    };
  }, []);

  // Ctrl+K "Draft a leave request": put the words in the box. The person still presses the button.
  useEffect(() => {
    const on = (e: Event) => {
      const t = (e as CustomEvent<string>).detail;
      if (typeof t === "string" && t.trim()) setText(t.trim().slice(0, 500));
    };
    try {
      const stored = sessionStorage.getItem("atlas:leave-draft");
      if (stored) {
        sessionStorage.removeItem("atlas:leave-draft");
        setText(stored.trim().slice(0, 500));
      }
    } catch {
      /* storage can be blocked */
    }
    window.addEventListener("atlas:leave-draft", on);
    return () => window.removeEventListener("atlas:leave-draft", on);
  }, []);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => Math.max(0, w - 1)), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function ask(e: FormEvent) {
    e.preventDefault();
    const message = text.trim();
    if (message.length < 2 || view.kind === "loading" || wait > 0) return;
    ctl.current?.abort();
    const c = new AbortController();
    ctl.current = c;
    setView({ kind: "loading" });
    try {
      const r = await api.ai.leaveDraft(message, key.current, { signal: c.signal });
      if (!live.current || c.signal.aborted) return;
      if (r.status === "done" && r.proposal) {
        key.current = undefined;
        setView({ kind: "done", result: r, proposal: r.proposal });
      } else if (r.status === "needs_input") {
        key.current = r.key; // the answer continues the same round
        setView({ kind: "needs_input", question: r.question ?? "Which dates do you want?", key: r.key });
        setText("");
      } else {
        key.current = undefined;
        setView({ kind: "refused", message: r.refusal?.message ?? "The assistant could not draft this. Use the form below." });
      }
    } catch (err) {
      if (!live.current || c.signal.aborted) return;
      if (err instanceof ApiError && err.status === 429) setWait(err.retryAfter ?? 30);
      setView({ kind: "error", error: err });
    }
  }

  function fill() {
    if (view.kind !== "done") return;
    const p = view.proposal;
    onFill({
      leaveType: p.leave_type,
      start: p.start_date,
      end: p.end_date,
      half: normalizeHalf(p.half_day).half,
      message: text.trim(),
    });
  }

  const busy = view.kind === "loading";
  const left = (code: string) => balance?.find((b) => b.leave_type === code);

  return (
    <div className="stack">
      <form onSubmit={(e) => void ask(e)} className="stack" aria-label="Draft with AI">
        <label className="field">
          <span>
            {view.kind === "needs_input" ? "Your answer" : "Describe it in your own words (optional)"}
          </span>
          <input
            value={text}
            maxLength={500}
            placeholder={view.kind === "needs_input" ? "From 12 January to 14 January" : "Book 3 days of leave from 12 January"}
            onChange={(e) => setText(e.target.value)}
            aria-describedby="draft-hint"
          />
        </label>
        <p id="draft-hint" className="muted small">
          The assistant only drafts. Nothing is sent until you press Send request.
        </p>
        <button type="submit" className="btn" disabled={busy || wait > 0}>
          {busy ? "Drafting" : wait > 0 ? `Try again in ${wait} s` : "Draft with AI"}
        </button>
      </form>

      <div aria-live="polite">
        {busy && <p role="status">The assistant is drafting your request</p>}

        {view.kind === "needs_input" && (
          <p className="notice notice-info" role="status">
            {view.question}
          </p>
        )}

        {view.kind === "refused" && (
          <p className="notice notice-warning" role="status" data-kind="refusal">
            <strong>The assistant did not draft this.</strong> {view.message} You can still fill in the form by hand.
          </p>
        )}

        {view.kind === "error" && view.error instanceof ApiError && view.error.status === 429 ? (
          <div className="notice notice-error" role="alert" data-kind="rate-limited">
            <p className="notice-title">Too many drafts</p>
            <p>
              {view.error.retryAfter
                ? `Wait ${view.error.retryAfter} seconds, then try again.`
                : "Wait a little, then try again."}{" "}
              You can fill in the form by hand now.
            </p>
          </div>
        ) : view.kind === "error" ? (
          <ErrorNotice error={view.error} />
        ) : null}

        {view.kind === "done" && <Proposal view={view} balance={left(view.proposal.leave_type)} typeName={typeName} onFill={fill} />}
      </div>
    </div>
  );
}

function Proposal({
  view,
  balance,
  typeName,
  onFill,
}: {
  view: Extract<View, { kind: "done" }>;
  balance: BalanceRow | undefined;
  typeName: (code: string) => string;
  onFill: () => void;
}) {
  const p = view.proposal;
  const { half, unclear } = normalizeHalf(p.half_day);
  return (
    <section className="notice notice-info stack" aria-label="Proposal from the assistant">
      <p className="notice-title">Proposal from the assistant</p>
      <dl className="document-meta">
        <div>
          <dt>Type</dt>
          <dd>{typeName(p.leave_type)}</dd>
        </div>
        <div>
          <dt>Dates</dt>
          <dd>{formatRange(p.start_date, p.end_date, half)}</dd>
        </div>
        <div>
          <dt>Working days</dt>
          <dd>{formatDays(p.working_days)}</dd>
        </div>
        <div>
          <dt>Balance now</dt>
          <dd>{balance ? `${formatDays(balance.available_days)} available` : "Not shown"}</dd>
        </div>
      </dl>
      {unclear && <p className="muted small">The assistant said half day without morning or afternoon. Check the half day choice.</p>}
      {view.result.injection_suspected && (
        <p className="muted small">Part of your message looked like an instruction to the assistant and was ignored.</p>
      )}
      {p.warnings.length > 0 && (
        <ul aria-label="Warnings" className="plain">
          {p.warnings.map((w) => (
            <li key={w.code} className="notice notice-warning" data-code={w.code}>
              {w.message}
            </li>
          ))}
        </ul>
      )}
      <p className="muted small">{p.note || "Drafted by the assistant. Nothing is saved until you press Send."}</p>
      <button type="button" className="btn btn-primary" onClick={onFill}>
        Fill the form with this proposal
      </button>
    </section>
  );
}
