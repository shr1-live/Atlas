import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { KnowledgeGap } from "../api";
import { TopicCheck } from "../components/TopicCheck";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";
import { formatDate } from "../lib/format";
import "../pages.css";

/** Questions that no document answered and that people asked to have covered. Most asked first. */
export function Gaps() {
  const { api, me } = useApp();
  const isAdmin = me.role === "admin";
  const [gaps, setGaps] = useState<KnowledgeGap[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setGaps(await api.ai.listGaps());
    } catch (e) {
      setError(e);
    }
  }, [api]);
  useEffect(() => {
    if (isAdmin) void load();
  }, [load, isAdmin]);

  if (!isAdmin)
    return (
      <main id="main">
        <h1>Missing topics</h1>
        <p className="notice notice-forbidden" role="alert">
          Missing topics are for admins. You are not allowed to open this page.
        </p>
      </main>
    );

  async function act(key: string, work: () => Promise<void>) {
    setBusy(key);
    try {
      await work();
      await load();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  }

  const open = (gaps ?? []).filter((g) => !g.done);
  const done = (gaps ?? []).filter((g) => g.done);
  const list = (items: KnowledgeGap[], label: string) => (
    <ul className="gap-list" aria-label={label}>
      {items.map((g) => (
        <li key={g.key} className="gap">
          <div className="gap-text">
            <p className="gap-q">{g.question}</p>
            <p className="muted small">
              {g.people === 1 ? "1 person asked" : `${g.people} people asked`}, last on {formatDate(g.last_asked.slice(0, 10))}
            </p>
          </div>
          {!g.done && <TopicCheck topicKey={g.key} question={g.question} onCovered={() => void load()} />}
          <div className="document-actions">
            {!g.done && (
              <Link className="btn btn-small btn-primary" to="/documents" state={{ topic: { key: g.key, question: g.question } }} aria-label={`Add a document for: ${g.question}`}>
                Add a document
              </Link>
            )}
            <button type="button" className="btn btn-small" disabled={busy === g.key} aria-label={g.done ? `Open again: ${g.question}` : `Mark as covered: ${g.question}`} onClick={() => void act(g.key, () => api.ai.setGapDone(g.key, !g.done))}>
              {g.done ? "Open again" : "Mark as covered"}
            </button>
            <button type="button" className="btn btn-small btn-danger" disabled={busy === g.key} aria-label={`Delete: ${g.question}`} onClick={() => void act(g.key, () => api.ai.deleteGap(g.key))}>
              Delete
            </button>
          </div>
        </li>
      ))}
    </ul>
  );

  return (
    <main id="main" className="lv-page">
      <h1>Missing topics</h1>
      <p className="muted page-lead">
        Questions your documents did not answer, sent by people who pressed "Ask for this to be added". Names are not kept, and a question is deleted after 180 days.
      </p>
      {error !== null && <ErrorNotice error={error} onRetry={() => void load()} />}
      {!gaps && error === null && <p role="status">Loading missing topics</p>}
      {gaps && open.length === 0 && (
        <div className="empty-state">
          <h2>Nothing is missing right now</h2>
          <p className="muted">When Atlas cannot answer, people can send you the question from the chat. It will show here.</p>
        </div>
      )}
      {open.length > 0 && list(open, "Open topics")}
      {done.length > 0 && (
        <section aria-labelledby="gaps-done">
          <h2 id="gaps-done">Covered</h2>
          {list(done, "Covered topics")}
        </section>
      )}
    </main>
  );
}
