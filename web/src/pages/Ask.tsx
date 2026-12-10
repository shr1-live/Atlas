import { Fragment, useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { isAbort, type AskResponse, type Source } from "../api";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";

const MIN_Q = 2;
const MAX_Q = 500;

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

  return (
    <main id="main" className="ask">
      <h1>Ask your documents</h1>
      <p className="muted">
        Answers come only from documents you can read, with sources. If they do not say, Atlas tells you.
      </p>
      {me.role === "admin" && (
        <p className="muted small">
          To add or remove documents, go to <Link to="/documents">Documents</Link>.
        </p>
      )}
      <form onSubmit={submit} className="card stack" noValidate>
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
        <p id="ask-hint" className="muted small">
          Up to {MAX_Q} characters. Enter to send, Shift+Enter for a new line.
        </p>
        <p id="ask-err" className="field-error" role={qError ? "alert" : undefined}>
          {qError}
        </p>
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

      <section aria-label="Answer" className="answer-area">
        {state.kind !== "idle" && <p className="question">{state.question}</p>}
        {state.kind === "running" && (
          <div className="card" role="status">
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
          <div className="card refusal" role="status">
            <p>
              <span className="chip chip-warning">
                {(REFUSALS[state.resp.reason ?? ""] ?? REFUSALS.no_evidence).chip}
              </span>
            </p>
            <p>I could not find this in the documents you can read, so I will not guess.</p>
            <p className="muted">{(REFUSALS[state.resp.reason ?? ""] ?? REFUSALS.no_evidence).line}</p>
            <p className="muted small">Try asking it another way, or ask your manager or HR directly.</p>
          </div>
        )}
        {state.kind === "done" && !state.resp.refused && (
          <div className="card answer" role="status">
            {state.resp.generator === "extractive" && (
              <p>
                <span className="chip">Quoted answer</span>
              </p>
            )}
            <AnswerText text={state.resp.answer} sources={state.resp.sources} onOpen={(n) => setOpenN(openN === n ? null : n)} openN={openN} />
            {state.resp.generator === "extractive" && (
              <p className="muted small">
                The AI model was busy, so this is the matching passage word for word.
              </p>
            )}
            {state.resp.sources.length > 0 && (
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
                <button type="button" className="btn btn-small" disabled={vote === "sending"} onClick={() => void sendVote(true, (state as { resp: AskResponse }).resp.request_id)} aria-label="Yes, helpful">
                  Yes
                </button>
                <button type="button" className="btn btn-small" disabled={vote === "sending"} onClick={() => void sendVote(false, (state as { resp: AskResponse }).resp.request_id)} aria-label="No, not helpful">
                  No
                </button>
              </>
            )}
            {vote === "failed" && <span role="alert">Could not send. Try again.</span>}
          </div>
        )}
      </section>
    </main>
  );
}
