import { Fragment, useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { isAbort, type AskResponse, type Source } from "../api";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";

const MIN_Q = 2;
const MAX_Q = 500;
const HISTORY_KEY = "atlas-ask-history";
const HISTORY_MAX = 6;
const BUSY_SENTENCE = /The AI model was busy[^.]*\.\s*/;
const EXAMPLES = [
  "How many days of annual leave do I get?",
  "How do I report sick leave?",
  "Who approves my leave request?",
];

/** Questions only (never answers), kept for this browser tab session. */
function readHistory(): string[] {
  try {
    const raw: unknown = JSON.parse(sessionStorage.getItem(HISTORY_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string").slice(0, HISTORY_MAX) : [];
  } catch {
    return [];
  }
}
function writeHistory(list: string[]) {
  try {
    sessionStorage.setItem(HISTORY_KEY, JSON.stringify(list));
  } catch {
    /* storage can be blocked */
  }
}

const REFUSALS: Record<string, { chip: string; line: string }> = {
  no_evidence: { chip: "Not in your documents", line: "Nothing in the documents you can read answers this." },
  low_evidence: { chip: "Not in your documents", line: "The closest passage was not a strong enough match, so Atlas will not guess." },
  no_documents: { chip: "No documents yet", line: "There are no documents you can read yet." },
  out_of_scope: { chip: "Outside Atlas", line: "Atlas answers from company documents and handles leave. It cannot help with this." },
  other_person: { chip: "Not allowed", line: "Atlas cannot share another person's leave or details." },
  unsafe_input: { chip: "Blocked", line: "This message looked like an instruction to change how Atlas works, so it was not run." },
  unverified_citation: { chip: "Could not check", line: "Atlas found an answer but could not match it to the document text, so it is not shown." },
};

type Phase = "searching" | "writing" | "slow";
type State =
  | { kind: "idle" }
  | { kind: "running"; question: string; phase: Phase }
  | { kind: "done"; question: string; resp: AskResponse }
  | { kind: "stopped"; question: string }
  | { kind: "error"; question: string; error: unknown };

const PHASE_TEXT: Record<Phase, string> = {
  searching: "Searching your documents",
  writing: "Writing the answer",
  slow: "Still working. The free AI model is slow right now.",
};

/** Plain text with [n] markers turned into buttons. No HTML is ever injected. */
function AnswerText({
  text,
  sources,
  onOpen,
  openN,
}: {
  text: string;
  sources: Source[];
  onOpen: (n: number) => void;
  openN: number | null;
}) {
  const parts = text.split(/(\[\d+\])/g);
  return (
    <p className="answer-text">
      {parts.map((p, i) => {
        const m = /^\[(\d+)\]$/.exec(p);
        const src = m ? sources.find((s) => s.n === Number(m[1])) : undefined;
        if (!m || !src) return <Fragment key={i}>{p}</Fragment>;
        return (
          <button
            key={i}
            type="button"
            className="cite"
            aria-label={`Source ${src.n}: ${src.title}`}
            aria-expanded={openN === src.n}
            onClick={() => onOpen(src.n)}
          >
            {src.n}
          </button>
        );
      })}
    </p>
  );
}

export function Ask() {
  const { api, me } = useApp();
  const [q, setQ] = useState("");
  const [qError, setQError] = useState<string | null>(null);
  const [state, setState] = useState<State>({ kind: "idle" });
  const [openN, setOpenN] = useState<number | null>(null);
  const [vote, setVote] = useState<"none" | "sending" | "sent" | "failed">("none");
  const [history, setHistory] = useState<string[]>(readHistory);
  const ctrl = useRef<AbortController | null>(null);
  const timers = useRef<number[]>([]);

  const clearTimers = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };
  useEffect(
    () => () => {
      clearTimers();
      ctrl.current?.abort();
    },
    [],
  );

  async function run(question: string) {
    clearTimers();
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setOpenN(null);
    setVote("none");
    setState({ kind: "running", question, phase: "searching" });
    setHistory((h) => {
      const next = [question, ...h.filter((x) => x !== question)].slice(0, HISTORY_MAX);
      writeHistory(next);
      return next;
    });
    timers.current.push(
      window.setTimeout(() => setState((s) => (s.kind === "running" ? { ...s, phase: "writing" } : s)), 1500),
      window.setTimeout(() => setState((s) => (s.kind === "running" ? { ...s, phase: "slow" } : s)), 8000),
    );
    try {
      const resp = await api.ai.ask(question, { signal: c.signal });
      if (c.signal.aborted) return;
      setState({ kind: "done", question, resp });
    } catch (err) {
      if (isAbort(err) || c.signal.aborted) return; // Stop already set the state
      setState({ kind: "error", question, error: err });
    } finally {
      if (ctrl.current === c) clearTimers();
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const question = q.trim();
    if (question.length < MIN_Q) return setQError(`Type at least ${MIN_Q} characters.`);
    if (question.length > MAX_Q) return setQError(`Keep it under ${MAX_Q} characters (you have ${question.length}).`);
    setQError(null);
    void run(question);
  }

  function askAgain(question: string) {
    setQ(question);
    setQError(null);
    void run(question);
  }

  function stop() {
    if (state.kind !== "running") return;
    ctrl.current?.abort();
    clearTimers();
    setState({ kind: "stopped", question: state.question });
  }

  async function sendVote(helpful: boolean, requestId: string) {
    setVote("sending");
    try {
      await api.ai.feedback(requestId, helpful);
      setVote("sent");
    } catch {
      setVote("failed");
    }
  }

  const running = state.kind === "running";
  const asked = state.kind === "idle" ? null : state.question;
  const earlier = history.filter((h) => h !== asked);
  const over = q.trim().length > MAX_Q;

  return (
    <main id="main" className="ask">
      <h1>Ask your documents</h1>
      <p className="muted page-lead">
        Answers come only from documents you can read, with sources. If they do not say, Atlas tells you.
      </p>
      {me.role !== "admin" && (
        <p className="muted page-lead">
          Your admin adds the documents. Ask anything they cover and Atlas answers with sources.
        </p>
      )}
      <form onSubmit={submit} className="card stack ask-form" noValidate>
        <label className="field">
          <span>Ask about your documents</span>
          <textarea
            rows={3}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-describedby="ask-hint ask-err"
            aria-invalid={qError ? true : undefined}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
        </label>
        <p id="ask-err" className="field-error" role={qError ? "alert" : undefined}>
          {qError}
        </p>
        <div className="ask-actions">
          <p id="ask-hint" className="muted small" style={{ margin: 0 }}>
            Up to {MAX_Q} characters. Enter to send, Shift+Enter for a new line.
          </p>
          <span className={over ? "counter counter-over" : "counter"} aria-hidden="true">
            {q.trim().length} / {MAX_Q}
          </span>
        </div>
        {running ? (
          <button type="button" className="btn" onClick={stop}>
            Stop
          </button>
        ) : (
          <button type="submit" className="btn btn-primary">
            Ask
          </button>
        )}
      </form>

      {state.kind === "idle" && (
        <>
          <h2 className="section-label" id="examples-h">
            Try one of these
          </h2>
          <ul className="chips" aria-labelledby="examples-h">
            {EXAMPLES.map((ex) => (
              <li key={ex}>
                <button type="button" className="chip-btn" onClick={() => askAgain(ex)}>
                  {ex}
                </button>
              </li>
            ))}
          </ul>
          {me.role === "admin" && (
            <p className="muted small" style={{ marginTop: "var(--s-4)" }}>
              Nothing to ask about yet?{" "}
              <Link to="/documents" className="btn btn-small">
                Add documents
              </Link>
            </p>
          )}
        </>
      )}

      <section aria-label="Answer" className="chat">
        {state.kind !== "idle" && (
          <div className="bubble-row">
            <p className="bubble">{state.question}</p>
          </div>
        )}
        {state.kind === "running" && (
          <div className="card answer-card" role="status">
            <p>{PHASE_TEXT[state.phase]}</p>
            <div className="skeleton" aria-hidden="true" />
          </div>
        )}
        {state.kind === "stopped" && (
          <p className="notice notice-warning" role="status">
            Stopped. Nothing was checked, so no answer is shown.
          </p>
        )}
        {state.kind === "error" && <ErrorNotice error={state.error} onRetry={() => void run(state.question)} />}
        {state.kind === "done" && state.resp.refused && (
          <div className="card answer-card refusal" role="status">
            <p>
              <span className="chip chip-warning">
                {(REFUSALS[state.resp.reason ?? ""] ?? REFUSALS.no_evidence).chip}
              </span>
            </p>
            <p>I could not find this in the documents you can read, so I will not guess.</p>
            <p className="muted">{(REFUSALS[state.resp.reason ?? ""] ?? REFUSALS.no_evidence).line}</p>
            <p className="muted small">Try asking it another way, or ask your manager or HR directly.</p>
            {me.role === "admin" ? (
              <p className="small">
                Admins can <Link to="/documents">add documents</Link> that cover this.
              </p>
            ) : (
              <p className="small">If you expected an answer, ask your admin to add the document.</p>
            )}
          </div>
        )}
        {state.kind === "done" && !state.resp.refused && (
          <div className="card answer-card answer" role="status">
            <div className="answer-label">Atlas</div>
            <AnswerText
              text={state.resp.answer.replace(BUSY_SENTENCE, "")}
              sources={state.resp.sources}
              onOpen={(n) => setOpenN(openN === n ? null : n)}
              openN={openN}
            />
            {(state.resp.generator === "extractive" || BUSY_SENTENCE.test(state.resp.answer)) && (
              <p className="notice notice-info small">
                Showing the matching passage word for word because the writing model is not available.
              </p>
            )}
            {state.resp.sources.length > 0 && (
              <>
                <p className="sources-head">Sources</p>
                <ol className="sources" aria-label="Sources">
                  {state.resp.sources.map((s) => (
                    <li key={s.n}>
                      <button
                        type="button"
                        className="link-btn"
                        aria-expanded={openN === s.n}
                        onClick={() => setOpenN(openN === s.n ? null : s.n)}
                      >
                        [{s.n}] {s.title}
                      </button>
                    </li>
                  ))}
                </ol>
              </>
            )}
            {openN !== null &&
              state.resp.sources
                .filter((s) => s.n === openN)
                .map((s) => (
                  <blockquote key={s.n} className="passage" aria-label={`Passage from ${s.title}`}>
                    <p className="small muted">Passage from {s.title}</p>
                    <p>{s.excerpt}</p>
                  </blockquote>
                ))}
          </div>
        )}
        {state.kind === "done" && (
          <div className="feedback" role="group" aria-label="Was this helpful?">
            <span>Helpful?</span>
            {vote === "sent" ? (
              <span role="status">Thanks for the feedback.</span>
            ) : (
              <>
                <button type="button" className="btn btn-small" disabled={vote === "sending"} onClick={() => void sendVote(true, state.resp.request_id)} aria-label="Yes, helpful">
                  Yes
                </button>
                <button type="button" className="btn btn-small" disabled={vote === "sending"} onClick={() => void sendVote(false, state.resp.request_id)} aria-label="No, not helpful">
                  No
                </button>
              </>
            )}
            {vote === "failed" && <span role="alert">Could not send. Try again.</span>}
          </div>
        )}
      </section>

      {earlier.length > 0 && (
        <>
          <h2 className="section-label" id="history-h">
            Earlier in this session
          </h2>
          <ul className="history" aria-labelledby="history-h">
            {earlier.map((h) => (
              <li key={h}>
                <button type="button" className="link-btn" disabled={running} onClick={() => askAgain(h)}>
                  {h}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}
