import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { AdminActions, SecurityReport } from "../api";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";
import { refreshAlerts } from "../lib/watch";
import "../pages.css";

const KIND: Record<string, string> = {
  token_refused: "Refused sign-in",
  forbidden: "Not allowed",
  limited: "Over a limit",
  blocked: "Blocked address tried",
  chat_signature: "Wrong Slack or Teams signature",
  "document.flagged": "File with hidden orders",
  "document.upload": "Document added",
  "document.delete": "Document deleted",
  "document.flag": "Document flagged",
  "document.clear": "Document cleared",
  "document.review": "Document reviewed",
  "app.create": "App added",
  "app.rotate_key": "New app key",
  "app.update": "App changed",
  "app.delete": "App deleted",
  "security.block": "Address blocked",
  "security.unblock": "Address unblocked",
  "fix.start": "Fix started from a chat",
  "remote.computer": "Order from a phone",
  "remote.build": "App started from a phone",
  "remote.cancel": "Work stopped from a phone",
  "assist.document.put": "Document added by an app",
  "assist.document.delete": "Document deleted by an app",
};
const LEVEL = { high: "Act now", medium: "Look at this", info: "For your information" } as const;
const TILES: [string, string][] = [["token_refused", "Refused sign-ins"], ["forbidden", "Not allowed"], ["limited", "Over a limit"], ["blocked", "Stopped by a block"]];
const when = (iso: string) => new Date(iso).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** What was refused or changed on the AI service, and what to do about it. Rules are fixed numbers; nothing is blocked without a click. */
export function Security() {
  const { api, me } = useApp();
  const isAdmin = me.role === "admin";
  const [data, setData] = useState<SecurityReport | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [actions, setActions] = useState<AdminActions | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      setData(await api.ai.security(24));
      setError(null);
    } catch (e) {
      setError(e);
    }
    await api.ai.adminActions?.().then(setActions, () => setActions(null)); // an older service has no such list
  }, [api]);
  useEffect(() => {
    if (!isAdmin) return;
    void load();
    api.core.listAdminUsers().then(
      (p) => setNames(Object.fromEntries(p.items.map((u) => [u.id, u.display_name]))),
      () => {}, // ids are shown instead
    );
    const t = window.setInterval(() => document.visibilityState !== "hidden" && void load(), 30_000);
    return () => window.clearInterval(t);
  }, [load, api, isAdmin]);

  if (!isAdmin)
    return (
      <main id="main">
        <h1>Security</h1>
        <p className="notice notice-forbidden" role="alert">
          Security is for admins. You are not allowed to open this page.
        </p>
      </main>
    );

  async function act(work: () => Promise<void>, done: string) {
    setBusy(true);
    setNotice("");
    try {
      await work();
      await load();
      void refreshAlerts(api);
      setNotice(done);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  const block = (ip: string) => {
    if (window.confirm(`Block ${ip} for 24 hours? Everyone behind this address is blocked too, for example a whole office.`)) void act(() => api.ai.blockAddress(ip, 24), `${ip} is blocked for 24 hours.`);
  };
  const who = (id: string) => names[id] ?? id;
  const isBlocked = (ip: string) => !!data?.blocks.some((b) => b.ip === ip);

  return (
    <main id="main" className="lv-page">
      <h1>Security</h1>
      <p className="muted page-lead">
        Refused and changed things on the AI service in the last 24 hours. No question or document text is kept here. For changes to people, see the <Link to="/admin/audit">log of changes</Link>.
      </p>
      {error !== null && <ErrorNotice error={error} onRetry={() => void load()} />}
      {notice && (
        <p className="notice notice-success" role="status">
          {notice}
        </p>
      )}
      {!data && error === null && <p role="status">Loading security</p>}
      {data && (
        <>
          {data.source === "memory" && (
            <p className="notice notice-warning">These events are kept in memory and are lost when the service restarts. Run sql/006_security.sql on the database to keep them.</p>
          )}
          {!data.can_block && (
            <p className="notice notice-warning">
              Blocking is off. Atlas sees you at the address <b>{data.your_address}</b>. Compare it with your real address (search the web for "what is my IP"), then set ATLAS_PROXY_HOPS. The steps are in docs/SECURITY-WATCH.md.
            </p>
          )}
          <section aria-labelledby="sec-alerts">
            <h2 id="sec-alerts">Alerts</h2>
            {data.alerts.length === 0 ? (
              <div className="sec-calm">
                <p>No rule was broken in the last 24 hours.</p>
              </div>
            ) : (
              <ul className="sec-alerts" aria-label="Alerts">
                {data.alerts.map((a) => (
                  <li key={a.id} className={`sec-alert sec-${a.level}`}>
                    <div>
                      <p className="sec-level">{LEVEL[a.level]}</p>
                      <p className="sec-text">{a.text}</p>
                      <p className="small">
                        {a.user_id && <>{who(a.user_id)}, </>}last at {when(a.last_at)}
                      </p>
                    </div>
                    <div className="document-actions">
                      {a.ip && (isBlocked(a.ip) ? (
                        <span className="chip">Blocked</span>
                      ) : data.can_block && (
                        <button type="button" className="btn btn-danger" disabled={busy} onClick={() => block(a.ip!)}>
                          Block this address
                        </button>
                      ))}
                      {a.user_id && (
                        <Link className="btn" to="/admin/users">
                          Open Users
                        </Link>
                      )}
                      <button type="button" className="btn" disabled={busy} aria-label={`I have seen it: ${a.text}`} onClick={() => void act(() => api.ai.alertSeen(a.id, a.last_at), "Marked as seen.")}>
                        I have seen it
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <ul className="sec-tiles" aria-label="Counts">
            {TILES.map(([k, label]) => (
              <li key={k}>
                <b>{data.totals[k] ?? 0}</b>
                <span>{label}</span>
              </li>
            ))}
          </ul>
          {data.blocks.length > 0 && (
            <section aria-labelledby="sec-blocks">
              <h2 id="sec-blocks">Blocked addresses</h2>
              <ul className="gap-list" aria-label="Blocked addresses">
                {data.blocks.map((b) => (
                  <li key={b.ip} className="gap">
                    <div className="gap-text">
                      <p className="gap-q">{b.ip}</p>
                      <p className="muted small">
                        Until {when(b.until)}, by {who(b.by)}
                      </p>
                    </div>
                    <button type="button" className="btn btn-small" disabled={busy} aria-label={`Unblock ${b.ip}`} onClick={() => void act(() => api.ai.unblockAddress(b.ip), `${b.ip} can use Atlas again.`)}>
                      Unblock
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section aria-labelledby="sec-events" className="card">
            <h2 id="sec-events">What happened</h2>
            {data.events.length === 0 ? (
              <p className="muted">Nothing yet.</p>
            ) : (
              <div className="sec-scroll" tabIndex={0} role="region" aria-label="Events table">
                <table className="sec-table">
                  <thead>
                    <tr>
                      <th scope="col">Time</th>
                      <th scope="col">Event</th>
                      <th scope="col">Times</th>
                      <th scope="col">Address</th>
                      <th scope="col">Person</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.events.map((e) => (
                      <tr key={[e.at, e.kind, e.ip, e.user_id, e.detail].join("|")}>
                        <td>{when(e.at)}</td>
                        <td>
                          {KIND[e.kind] ?? e.kind}
                          {e.detail && <span className="muted small"> {e.detail}</span>}
                        </td>
                        <td>{e.count}</td>
                        <td>{e.ip === "many" ? "many addresses" : e.ip}</td>
                        <td>{e.user_id && who(e.user_id)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          {actions && (
            <section aria-labelledby="sec-actions" className="card">
              <h2 id="sec-actions">Who changed what</h2>
              {actions.source === "memory" && <p className="muted small">Kept in memory: a restart empties this list. Run sql/007_audit.sql on the database to keep it for a year.</p>}
              {actions.items.length === 0 ? (
                <p className="muted">Nothing was changed yet.</p>
              ) : (
                <div className="sec-scroll" tabIndex={0} role="region" aria-label="Changes table">
                  <table className="sec-table">
                    <thead>
                      <tr>
                        <th scope="col">Time</th>
                        <th scope="col">Change</th>
                        <th scope="col">On</th>
                        <th scope="col">Person</th>
                      </tr>
                    </thead>
                    <tbody>
                      {actions.items.map((a, i) => (
                        <tr key={`${a.at}|${i}`}>
                          <td>{when(a.at)}</td>
                          <td>{KIND[a.action] ?? a.action}</td>
                          <td>{a.target}</td>
                          <td>{who(a.actor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
          <section aria-labelledby="sec-limits" className="card">
            <h2 id="sec-limits">What this page cannot see</h2>
            <ul>
              <li>Password guesses. Supabase handles sign-in: look at its Auth logs, and turn on two-step sign-in for admins.</li>
              <li>Requests to the Core API (people, invites, chats). A block here stops only the AI service.</li>
              <li>Other systems. This page is not a firewall.</li>
            </ul>
          </section>
        </>
      )}
    </main>
  );
}
