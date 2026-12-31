import { useRef, useState } from "react";
import type { TopicCheckRun } from "../api";
import { useApp } from "../context";
import { ErrorNotice } from "./ErrorNotice";

const ENDED: Record<string, string> = {
  still_missing: "Still not answered. No document covers it yet.",
  rejected: "Left open.",
  gone: "This topic is no longer in the list.",
};

/** Asks a missing topic again. When the documents answer it now, the admin reads the answer and decides. Atlas never closes a topic itself. */
export function TopicCheck({ topicKey, question, primary, onCovered }: { topicKey: string; question: string; primary?: boolean; onCovered: () => void }) {
  const { api } = useApp();
  const [run, setRun] = useState<TopicCheckRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const result = useRef<HTMLDivElement>(null);

  async function go(work: () => Promise<TopicCheckRun>) {
    setBusy(true);
    setError(null);
    try {
      const r = await work();
      setRun(r);
      if (r.result === "covered") onCovered();
      else window.setTimeout(() => result.current?.focus()); // the pressed button is gone: go on at the result
    } catch (e) {
      setRun(null);
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  const waits = run?.status === "waiting";
  return (
    <div className="topic-check">
      {!waits && (
        <button type="button" className={`btn btn-small${primary ? " btn-primary" : ""}`} disabled={busy} aria-label={`Check now: ${question}`} onClick={() => void go(() => api.ai.checkGap(topicKey))}>
          {busy ? "Checking" : "Check now"}
        </button>
      )}
      <div role="status" ref={result} tabIndex={-1}>
        {waits && (
          <div className="topic-answer">
            <p>{run.answer}</p>
            <p className="muted small">From: {run.titles.join(", ")}</p>
          </div>
        )}
        {run?.status === "failed" && <p className="muted small">The check stopped half-way. Press Check now to go on.</p>}
        {run?.result && run.result in ENDED && <p className="muted small">{ENDED[run.result]}</p>}
      </div>
      {waits && (
        <div className="document-actions">
          <button type="button" className="btn btn-small btn-primary" disabled={busy} aria-label={`Yes, this answers it: ${question}`} onClick={() => void go(() => api.ai.decideGap(run.id, true))}>
            Yes, this answers it
          </button>
          <button type="button" className="btn btn-small" disabled={busy} aria-label={`No, leave it open: ${question}`} onClick={() => void go(() => api.ai.decideGap(run.id, false))}>
            No, leave it open
          </button>
        </div>
      )}
      {error !== null && <ErrorNotice error={error} />}
    </div>
  );
}
