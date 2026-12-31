import { useCallback, useEffect, useRef, useState } from "react";
import type { AiLatency, AiStats } from "../api";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";
import { aiName, noAi, useLlmStatus } from "../lib/whichAi";
import "../pages.css";
import "../stats.css";

const DAYS = [7, 14, 30] as const;
const KIND_LABEL: Record<string, string> = {
  ask: "Ask",
  upload: "Upload",
  feedback: "Feedback",
};
const REASON_LABEL: Record<string, string> = {
  no_evidence: "No evidence in the documents",
  pick_document: "Asked to pick one document",
  unsafe_content: "Unsafe content in a passage",
  model_refused: "The model refused",
  unknown: "No reason recorded",
};

/** "no_evidence" -> a plain label; an unknown code is shown as it is (it is a code, not user text). */
export function reasonLabel(code: string): string {
  return REASON_LABEL[code] ?? code;
}

function ms(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${Math.round(n)} ms`;
}

function Stat({ label, value, note }: { label: string; value: string | number; note?: string }) {
  return (
    <li className="card st-card">
      <p className="small muted">{label}</p>
      <p className="st-big">{value}</p>
      {note && <p className="small muted">{note}</p>}
    </li>
  );
}

/** Which AI answers, and which one takes over when it fails. Nothing is shown for a server that does not say it. */
function WhoAnswers() {
  const s = useLlmStatus();
  if (!s?.backup) return null;
  if (noAi(s)) return <p className="muted">No AI writes the answers now: Atlas quotes the documents.</p>;
  return (
    <p className="muted">
      {aiName(s.default)} answers when nobody chose another model. {s.backup.length ? `When it fails, the same text goes to ${s.backup.map(aiName).join(", then ")}.` : "No backup is active: when it fails, Atlas quotes the documents."}
    </p>
  );
}

export function AiStatsPage() {
  const { api, me } = useApp();
  const isAdmin = me.role === "admin";
  const [days, setDays] = useState<number>(7);
  const [data, setData] = useState<AiStats | null>(null);
  const [error, setError] = useState<unknown>(null);
  const gen = useRef(0);

  const load = useCallback(async () => {
    const my = ++gen.current;
    setError(null);
    setData(null);
    try {
      const s = await api.ai.adminStats(days);
      if (my === gen.current) setData(s);
    } catch (e) {
      if (my === gen.current) setError(e);
    }
  }, [api, days]);

  useEffect(() => {
    if (isAdmin) void load();
  }, [load, isAdmin]);

  if (!isAdmin) {
    return (
      <main id="main">
        <h1>AI quality</h1>
        <p className="notice notice-forbidden" role="alert">
          AI quality is for admins. You are not allowed to open this page.
        </p>
      </main>
    );
  }

  const empty = data !== null && Object.values(data.totals).every((n) => n === 0);
  const lat = (k: string): AiLatency | undefined => data?.latency_ms[k as keyof AiStats["latency_ms"]];

  return (
    <main id="main" className="lv-page">
      <h1>AI quality</h1>
      <p className="muted">
        Counts and timings of AI requests. No question, answer or file name is ever stored here.
      </p>
      <WhoAnswers />
      <div className="lv-toolbar">
        <label className="field">
          <span>Period</span>
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {DAYS.map((d) => (
              <option key={d} value={d}>
                Last {d} days
              </option>
            ))}
          </select>
        </label>
      </div>
      {error ? <ErrorNotice error={error} onRetry={() => void load()} /> : null}
      {!data && !error && <div className="skeleton" role="status" aria-label="Loading AI quality" />}
      {data && (
        <>
          {data.source === "memory" && (
            <p className="notice" role="note">
              These numbers are kept in memory. They reset when the AI service restarts.
            </p>
          )}
          {empty ? (
            <div className="card lv-empty">
              <h3>No AI requests in this period yet.</h3>
              <p className="muted">Numbers appear here after people ask, upload or draft.</p>
            </div>
          ) : null}
          <ul className="st-grid" aria-label="Summary">
            <Stat label="Answered" value={data.answered} note="Questions answered with sources" />
            <Stat label="Refused" value={data.refused} note="Questions the AI would not answer" />
            <Stat label="Errors" value={data.errors} note="Requests that failed" />
            <Stat
              label="Model use today"
              value={data.model_use.calls_today}
              note={
                data.model_use.model_enabled
                  ? `Limit: ${data.model_use.daily_cap_per_user} model answers per person per day`
                  : "No language model is switched on"
              }
            />
            {data.votes && <Stat label="Helpful" value={data.votes.helpful} note={`${data.votes.not_helpful} votes said the answer did not help`} />}
            <Stat
              label="Flagged documents"
              value={data.documents.flagged}
              note={`of ${data.documents.total} documents`}
            />
          </ul>

          <section className="card" aria-labelledby="st-reasons">
            <h2 id="st-reasons">Refusals by reason</h2>
            {data.refusals_by_reason.length === 0 ? (
              <p className="muted">No refusals in this period.</p>
            ) : (
              <div className="st-scroll">
                <table className="st-table">
                  <thead>
                    <tr>
                      <th scope="col">Reason</th>
                      <th scope="col" className="num">
                        Count
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.refusals_by_reason.map((r) => (
                      <tr key={r.reason}>
                        <th scope="row">{reasonLabel(r.reason)}</th>
                        <td className="num">{r.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card" aria-labelledby="st-latency">
            <h2 id="st-latency">Speed</h2>
            <div className="st-scroll">
              <table className="st-table">
                <thead>
                  <tr>
                    <th scope="col">Request</th>
                    <th scope="col" className="num">Requests</th>
                    <th scope="col" className="num">Median (p50)</th>
                    <th scope="col" className="num">Slow (p95)</th>
                    <th scope="col" className="num">Slowest</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.keys(KIND_LABEL).map((k) => {
                    const l = lat(k);
                    return (
                      <tr key={k}>
                        <th scope="row">{KIND_LABEL[k]}</th>
                        <td className="num">{data.totals[k as keyof AiStats["totals"]]}</td>
                        <td className="num">{l && l.count > 0 ? ms(l.p50) : "-"}</td>
                        <td className="num">{l && l.count > 0 ? ms(l.p95) : "-"}</td>
                        <td className="num">{l && l.count > 0 ? ms(l.max) : "-"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="small muted">
              Kept for {data.retention_days} days. p95 means 95 out of 100 requests were faster than this.
            </p>
          </section>
        </>
      )}
    </main>
  );
}
