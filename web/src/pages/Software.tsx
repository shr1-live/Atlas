import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { LocalProject } from "../api";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";
import { checkedLine, refreshProjects, startBuild, STEPS, stopBuild, useBuilds, whyNotBuild } from "../lib/builds";
import "../pages.css";

const STATE = { waiting: "Waiting", working: "Working", done: "Done", stopped: "Stopped" } as const;
const ORDER = ["plan", "edit", "test", "review"];

/** Small apps that Atlas Fixer builds on this computer. The same thing by voice: "build me a sales dashboard". */
export function Software() {
  const { api, me } = useApp();
  const b = useBuilds();
  const isAdmin = me.role === "admin";
  const [why, setWhy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (isAdmin) void whyNotBuild(api).then((w) => setWhy(w.startsWith("I am still") ? "" : w));
  }, [api, isAdmin]);

  if (!isAdmin)
    return (
      <main id="main">
        <h1>Software</h1>
        <p className="notice notice-forbidden" role="alert">
          Building software is for admins. You are not allowed to open this page.
        </p>
      </main>
    );

  async function act(work: () => Promise<unknown>, done = "") {
    setBusy(true);
    setError(null);
    setNotice("");
    try {
      await work();
      setNotice(done);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main id="main" className="lv-page">
      <h1>Software</h1>
      <p className="muted page-lead">Say what you need, and Atlas builds a small app on this computer: a dashboard, a tracker, a calculator. It opens in your browser and works without internet.</p>
      {error !== null && <ErrorNotice error={error} />}
      {notice && (
        <p className="notice notice-success" role="status">
          {notice}
        </p>
      )}
      {why && (
        <p className="notice notice-warning">
          {why} <Link to="/code">Open Code</Link>
        </p>
      )}
      {b.failed && !b.building && (
        <p className="notice notice-warning" role="status">
          {b.failed}
        </p>
      )}
      {b.building ? (
        <section className="sw-now" aria-label="Being built">
          <h2>{b.building.title}</h2>
          <ol>
            {ORDER.map((s) => (
              <li key={s} aria-current={b.building!.step === s ? "step" : undefined}>
                {STEPS[s]}
              </li>
            ))}
          </ol>
          <p role="status">
            {STEPS[b.building.step] ?? "Starting"}, {Math.floor(b.building.seconds / 60)} min. It stops by itself after about 25 minutes. You can leave this page.
          </p>
          {b.building.agents.length > 0 && (
            <ul className="sw-team" aria-label="The team">
              {b.building.agents.map((a) => (
                <li key={a.id} className={`sw-agent sw-${a.state}`}>
                  <b>{a.name}</b>
                  <span>
                    {STATE[a.state]}
                    {a.note && `, ${a.note}`}
                    {a.state !== "waiting" && `, ${a.seconds < 60 ? `${a.seconds} s` : `${Math.floor(a.seconds / 60)} min`}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <button type="button" className="btn" disabled={busy} onClick={() => void act(() => stopBuild(api), "Stopping. Nothing is saved.")}>
            Stop
          </button>
        </section>
      ) : (
        <form
          ref={form}
          className="card sw-form"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const get = (k: string) => String(f.get(k) ?? "").trim();
            void act(() => startBuild(api, { title: get("title"), what: get("what"), data: get("data"), extra: get("extra") }, get("title")).then(() => form.current?.reset()));
          }}
        >
          <h2>Build something new</h2>
          <div className="field">
            <label htmlFor="sw-title">Name</label>
            <input id="sw-title" name="title" required maxLength={60} placeholder="Sales dashboard" />
          </div>
          <div className="field">
            <label htmlFor="sw-what">What should it show or do?</label>
            <textarea id="sw-what" name="what" required maxLength={2000} rows={3} placeholder="Total sales, sales by month, best customers, a filter by region" />
          </div>
          <div className="field">
            <label htmlFor="sw-data">Which data?</label>
            <select id="sw-data" name="data" defaultValue="The person opens an own Excel or CSV file. Start with example data.">
              <option value="The person opens an own Excel or CSV file. Start with example data.">My own Excel or CSV file</option>
              <option value="The person types it in, and it is kept in the browser.">I type it in</option>
              <option value="example data">Example data only</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="sw-extra">Anything else? (optional)</label>
            <input id="sw-extra" name="extra" maxLength={1000} />
          </div>
          <p className="muted small">Your words go to the AI on this computer (Claude or your local model). Write no passwords or customer data here. With Claude a team works at the same time: planner, UI/UX designer, two developers and a tester, then three reviewers. That is faster, and it uses more of your Claude limit.</p>
          <button type="submit" className="btn btn-primary" disabled={busy || !!why}>
            Build it
          </button>
        </form>
      )}
      <section aria-labelledby="sw-list">
        <h2 id="sw-list">Your apps</h2>
        {!b.projects?.length ? (
          <p className="muted">{b.projects ? "None yet." : "They show here when Atlas Fixer is connected."}</p>
        ) : (
          <ul className="sw-list" aria-label="Your apps">
            {b.projects.map((p) => (
              <App key={p.name} p={p} busy={busy} locked={!!b.building} act={act} />
            ))}
          </ul>
        )}
        {b.folder && <p className="muted small">Folder: {b.folder}</p>}
      </section>
    </main>
  );
}

function App({ p, busy, locked, act }: { p: LocalProject; busy: boolean; locked: boolean; act: (w: () => Promise<unknown>, done?: string) => Promise<void> }) {
  const { api } = useApp();
  const [png, setPng] = useState<string | null>(null);
  const [change, setChange] = useState("");
  useEffect(() => {
    let on = true;
    api.local?.projectPicture?.(p.name).then((x) => on && setPng(x), () => {});
    return () => {
      on = false;
    };
  }, [api, p.name, p.at]);
  return (
    <li>
      {png ? <img src={`data:image/png;base64,${png}`} alt={`The first screen of ${p.title}`} /> : <div className="sw-blank" aria-hidden="true" />}
      <div className="sw-body">
        <h3>{p.title}</h3>
        <p className="small">
          {new Date(p.at).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}. {checkedLine(p.checks, p.problems)}
        </p>
        {p.problems.length > 0 && (
          <details className="small">
            <summary>What did not pass</summary>
            <ul>
              {p.problems.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </details>
        )}
        {p.summary && <p>{p.summary}</p>}
        <div className="document-actions">
          <button type="button" className="btn btn-primary" disabled={busy} aria-label={`Open ${p.title}`} onClick={() => void act(() => api.local!.openProject!(p.name), `${p.title} opens in your browser.`)}>
            Open
          </button>
          <button type="button" className="btn" disabled={busy} aria-label={`Open the folder of ${p.title}`} onClick={() => void act(() => api.local!.openProject!(p.name, true))}>
            Open folder
          </button>
          <button type="button" className="btn" disabled={busy || locked} aria-label={`Undo the last change of ${p.title}`} onClick={() => window.confirm(`Go back to the version of ${p.title} before the last change?`) && void act(() => api.local!.undoProject!(p.name).then(() => refreshProjects(api)), `${p.title} is as it was before.`)}>
            Undo last change
          </button>
        </div>
        <details>
          <summary>Change it</summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void act(() => startBuild(api, { project: p.name, change }, p.title).then(() => (setChange(""), refreshProjects(api))));
            }}
          >
            <div className="field">
              <label htmlFor={`sw-c-${p.name}`}>What should be different in {p.title}?</label>
              <textarea id={`sw-c-${p.name}`} required rows={2} maxLength={2000} value={change} onChange={(e) => setChange(e.target.value)} />
            </div>
            <button type="submit" className="btn" disabled={busy || locked}>
              Change it
            </button>
          </form>
        </details>
      </div>
    </li>
  );
}
