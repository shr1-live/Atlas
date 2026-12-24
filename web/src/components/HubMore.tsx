import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ApiError, type AccountRead, type BackupView, type DatabaseAnswer, type LogRow, type WorkSettings } from "../api";
import { useApp } from "../context";
import { savedLocalUrl, isHttps, LOCAL_DEFAULT_URL } from "../lib/localAgent";

export const said = (e: unknown) => (e instanceof ApiError && e.message ? (e.status === 404 && !["not_there", "no_pr"].includes(e.code) ? "This Atlas Fixer is too old for that. Update it, then start it again." : e.message) : "That did not work. Try again.");
export const setupUrl = () => `${savedLocalUrl() || LOCAL_DEFAULT_URL}/setup`;
export const when = (s: number) => new Date(s * 1000).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** Reading from Gmail, Jira, Figma, a database, Render and Vercel; and the daily copy of the database. */
export function Accounts() {
  const { api } = useApp();
  const local = api.local!;
  const [list, setList] = useState<{ id: string; name: string; on: boolean }[] | null>(null);
  const [got, setGot] = useState<Record<string, AccountRead | string>>({});
  const [busy, setBusy] = useState("");
  const [bad, setBad] = useState("");
  const [q, setQ] = useState("");
  const [answer, setAnswer] = useState<DatabaseAnswer | null>(null);
  const [copies, setCopies] = useState<BackupView | null>(null);
  const load = useCallback(() => {
    if (!local.accounts || !local.backups) return setBad("This Atlas Fixer is too old for that. Update it, then start it again.");
    local.accounts().then(setList, (e) => setBad(said(e)));
    local.backups().then(setCopies, (e) => setBad(said(e)));
  }, [local]);
  useEffect(() => {
    load();
    window.addEventListener("focus", load); // back from the setup page
    return () => window.removeEventListener("focus", load);
  }, [load]);
  async function read(id: string) {
    setBusy(id);
    const r = await local.readAccount!(id).catch(said);
    setGot((g) => ({ ...g, [id]: r }));
    setBusy("");
  }
  async function ask(e: FormEvent) {
    e.preventDefault();
    setBusy("ask");
    setBad("");
    setAnswer(null);
    await local.askDatabase!(q).then(setAnswer, (x) => setBad(said(x)));
    setBusy("");
  }
  async function backup(work: () => Promise<BackupView>, id: string) {
    setBusy(id);
    setBad("");
    await work().then(setCopies, (x) => (setBad(said(x)), void local.backups!().then(setCopies, () => {})));
    setBusy("");
  }
  if (!list) return bad ? <p className="field-error" role="alert">{bad}</p> : <p role="status">Loading</p>;
  const db = list.find((a) => a.id === "database")?.on;
  return (
    <>
      <p>Atlas reads here and changes nothing. You type the keys on a page of your own computer, so this web page never sees them.</p>
      {bad && (
        <p className="field-error" role="alert">
          {bad}
        </p>
      )}
      <ul className="hub-list">
        {list.map((a) => {
          const r = got[a.id];
          return (
            <li key={a.id} className="hub-account">
              <div>
                <b>
                  {a.name}
                  <span className={`hub-state is-${a.on ? "ok" : "off"}`}>{a.on ? "Connected" : "Not connected"}</span>
                </b>
                <p>{LINES[a.id]}</p>
                {typeof r === "string" && (
                  <p className="field-error" role="alert">
                    {r}
                  </p>
                )}
                {r && typeof r !== "string" && (
                  <div className="hub-read">
                    <p role="status">{r.say}</p>
                    <ul>
                      {r.rows.map((x, i) => (
                        <li key={`${i}${x.title}`} className={x.bad ? "is-bad" : undefined}>
                          {isHttps(x.url) ? (
                            <a href={x.url} target="_blank" rel="noreferrer">
                              {x.title}
                            </a>
                          ) : (
                            x.title
                          )}
                          {x.note && <small> {x.note}</small>}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
              {a.on ? (
                <button type="button" className="btn btn-small" disabled={busy !== ""} aria-label={`Read ${a.name}`} onClick={() => void read(a.id)}>
                  {busy === a.id ? "Reading" : "Read"}
                </button>
              ) : (
                <a className="btn btn-small" href={setupUrl()} target="_blank" rel="noreferrer" aria-label={`Connect ${a.name}`}>
                  Connect
                </a>
              )}
            </li>
          );
        })}
      </ul>
      {db && (
        <>
          <h3 className="hub-group">Ask your database</h3>
          <form className="hub-add" onSubmit={(e) => void ask(e)} noValidate>
            <div className="field hub-wide">
              <label htmlFor="hub-db">Your question</label>
              <input id="hub-db" autoComplete="off" maxLength={500} placeholder="How many orders came in this week?" value={q} onChange={(e) => setQ(e.target.value)} aria-describedby="hub-db-hint" />
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy !== "" || q.trim().length < 3}>
              {busy === "ask" ? "Asking" : "Ask"}
            </button>
          </form>
          <p className="set-hint" id="hub-db-hint">
            Claude sees only the names of your tables and columns, never a row. It writes one question that can only read.
          </p>
          {answer && (
            <div className="hub-answer">
              <p role="status">{answer.say}</p>
              {answer.table.length > 0 && (
                <div className="hub-table" tabIndex={0} role="region" aria-label="Rows">
                  <table>
                    <thead>
                      <tr>
                        {answer.columns.map((c, i) => (
                          <th key={i} scope="col">
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {answer.table.map((row, i) => (
                        <tr key={i}>
                          {row.map((v, n) => (
                            <td key={n}>{v}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <details>
                <summary>How it was asked</summary>
                <pre className="job-pre">
                  <code>{answer.sql}</code>
                </pre>
              </details>
            </div>
          )}
        </>
      )}
      {copies && (
        <>
          <h3 className="hub-group">Backups of the database</h3>
          <label className="set-row check">
            <span>
              Make a copy every day
              <span className="set-hint">
                {copies.connected ? `Into ${copies.folder}. The newest ${copies.keep} stay. Each copy is opened once, to see that it is whole.` : "Connect the database first."}
              </span>
            </span>
            <input type="checkbox" checked={copies.on} disabled={busy !== "" || (!copies.connected && !copies.on)} onChange={(e) => void backup(() => local.setBackups!(e.target.checked), "copies")} />
          </label>
          {copies.trouble && <p className="field-error">{copies.trouble}</p>}
          <p className="hub-row">
            <button type="button" className="btn" disabled={busy !== "" || copies.busy || !copies.connected} onClick={() => void backup(() => local.backupNow!(), "now")}>
              {busy === "now" || copies.busy ? "Making a copy" : "Make a copy now"}
            </button>
          </p>
          {copies.files.length > 0 && (
            <ul className="hub-projects">
              {copies.files.slice(0, 14).map((f) => (
                <li key={f.name} className="hub-line">
                  <span>{when(f.at)}</span>
                  <small>
                    {f.name}, {f.size < 1e6 ? `${Math.max(1, Math.round(f.size / 1000))} KB` : `${(f.size / 1e6).toFixed(1)} MB`}
                  </small>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}
const LINES: Record<string, string> = {
  gmail: "Your unread mails: who and what about. The text stays closed and unread.",
  jira: "Your open tasks. Write \u201cdo SHOP-12\u201d in a code task, and Atlas reads that task.",
  figma: "Put the link of a design into a code task, and Atlas builds it with its sizes, colours and texts.",
  database: "Ask it in plain words, and keep a daily copy.",
  render: "The last deploy of each service.",
  vercel: "The last deploy of each project.",
};

const PR = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;
/** Undo a pull request that Atlas made. Asks once more in place, then says what happened. */
export function UndoPr({ url, name }: { url: string; name: string }) {
  const { api } = useApp();
  const [step, setStep] = useState<"idle" | "sure" | "busy">("idle");
  const [out, setOut] = useState<{ say: string; url?: string | null; bad?: boolean } | null>(null);
  if (!api.local?.undoPr || !PR.test(url)) return null;
  if (out)
    return (
      <span className={out.bad ? "field-error" : "small"} role={out.bad ? "alert" : "status"}>
        {out.say}{" "}
        {isHttps(out.url) && out.url !== url && (
          <a href={out.url} target="_blank" rel="noreferrer">
            Open it
          </a>
        )}
      </span>
    );
  if (step === "idle")
    return (
      <button type="button" className="link-btn" aria-label={`Take back: ${name}`} onClick={() => setStep("sure")}>
        Take it back
      </button>
    );
  return (
    <span className="hub-buttons" role="group" aria-label={`Take back: ${name}`}>
      <button
        type="button"
        className="btn btn-small"
        autoFocus
        disabled={step === "busy"}
        onClick={() => {
          setStep("busy");
          void api.local!.undoPr!(url).then(setOut, (e) => setOut({ say: said(e), bad: true }));
        }}
      >
        {step === "busy" ? "Taking it back" : "Yes, take it back"}
      </button>
      {step !== "busy" && (
        <button type="button" className="link-btn" onClick={() => setStep("idle")}>
          No
        </button>
      )}
    </span>
  );
}

/** Everything Atlas did on this computer. */
export function Log() {
  const { api } = useApp();
  const [rows, setRows] = useState<LogRow[] | null>(null);
  const [bad, setBad] = useState("");
  const load = useCallback(() => {
    if (!api.local?.log) return setBad("This Atlas Fixer is too old for that. Update it, then start it again.");
    api.local.log().then((r) => (setRows(r), setBad("")), (e) => setBad(said(e)));
  }, [api]);
  useEffect(load, [load]);
  return (
    <>
      <p>Everything Atlas did on this computer, the newest first. Texts you typed, questions and keys are not written down.</p>
      {bad && (
        <p className="field-error" role="alert">
          {bad}
        </p>
      )}
      {rows?.length === 0 && <p className="set-hint">Nothing yet.</p>}
      {rows && rows.length > 0 && (
        <ol className="hub-history">
          {rows.map((r, i) => (
            <li key={`${r.at}${i}`} className={r.ok ? undefined : "is-needs-you"}>
              <span>
                {r.what}
                {r.detail && `: ${r.detail}`}
                <small>
                  {when(r.at)}, {BY[r.by] ?? r.by}
                  {!r.ok && ", did not work"}
                </small>
              </span>
              {r.what === "Pull request opened" && r.url ? (
                <span className="hub-buttons">
                  <a href={r.url} target="_blank" rel="noreferrer" aria-label={`Open on GitHub: ${r.detail}`}>
                    Open
                  </a>
                  <UndoPr url={r.url} name={r.detail} />
                </span>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
const BY: Record<string, string> = { you: "asked by you", Atlas: "by itself", "self-repair": "self-repair", chat: "asked in a chat", phone: "asked from a phone" };

/** May Atlas look things up, and where do tests run. */
export function Work({ again }: { again: () => void }) {
  const { api } = useApp();
  const [w, setW] = useState<WorkSettings | null>(null);
  const [bad, setBad] = useState("");
  useEffect(() => void api.local?.work?.().then(setW, () => {}), [api]);
  if (!w) return null;
  const save = (web: boolean, sandbox: WorkSettings["sandbox"]) => void api.local!.setWork!(web, sandbox).then((x) => (setW(x), setBad(""), again()), (e) => setBad(said(e)));
  return (
    <>
      <h3 className="hub-group">How Atlas works</h3>
      <label className="set-row check">
        <span>
          Look things up on the internet while it works
          <span className="set-hint">It searches with a few words, and opens only pages of known documentation sites. Your code is not put into a search.</span>
        </span>
        <input type="checkbox" checked={w.web} onChange={(e) => save(e.target.checked, w.sandbox)} />
      </label>
      <label className="set-row">
        <span>
          Tests of your projects
          <span className="set-hint">{w.docker ? "Docker runs here, so the sandbox is ready." : "The sandbox needs Docker. It does not run on this computer now."}</span>
        </span>
        <select value={w.sandbox} onChange={(e) => save(w.web, e.target.value as WorkSettings["sandbox"])}>
          <option value="auto">In the sandbox when Docker runs</option>
          <option value="on">Only in the sandbox</option>
          <option value="off">Directly on this computer</option>
        </select>
      </label>
      {bad && (
        <p className="field-error" role="alert">
          {bad}
        </p>
      )}
    </>
  );
}
