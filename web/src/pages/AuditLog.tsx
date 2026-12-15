import { useCallback, useEffect, useRef, useState } from "react";
import type { AuditRow } from "../api";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";
import "../leave.css";

/** [done, tried] phrases, lower case, read after the person's name. */
const ACTION_LABEL: Record<string, [string, string]> = {
  "leave.create": ["created a leave request", "create a leave request"],
  "leave.approve": ["approved a leave request", "approve a leave request"],
  "leave.reject": ["rejected a leave request", "reject a leave request"],
  "leave.cancel": ["cancelled a leave request", "cancel a leave request"],
  "admin.invite_create": ["created an invite", "create an invite"],
  "admin.invite_revoke": ["revoked an invite", "revoke an invite"],
  "invite.accept": ["accepted an invite", "accept an invite"],
  "admin.user_disable": ["disabled a person", "disable a person"],
  "admin.user_enable": ["enabled a person", "enable a person"],
};

const ENTITY_LABEL: Record<string, string> = { leave_request: "Leave request", invite: "Invite", user: "Person" };

/** Text that follows the person's name. A refused attempt reads "tried to ..." and carries a Refused chip. */
export function describeAction(action: string): { text: string; refused: boolean } {
  const refused = action.endsWith("_refused");
  const base = refused ? action.slice(0, -"_refused".length) : action;
  const known = ACTION_LABEL[base];
  if (!known) return { text: `did ${action}`, refused };
  return { text: refused ? `tried to ${known[1]}` : known[0], refused };
}

/** ISO time -> "3 Dec 2026, 14:05 UTC". Fixed zone so the text is the same for every admin. */
export function formatWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const m = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${d.getUTCDate()} ${m} ${d.getUTCFullYear()}, ${hh}:${mm} UTC`;
}

export function AuditLog() {
  const { api, me } = useApp();
  const isAdmin = me.role === "admin";
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [entity, setEntity] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [moreError, setMoreError] = useState<unknown>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const gen = useRef(0);
  const [exporting, setExporting] = useState(false);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const [exportError, setExportError] = useState<unknown>(null);

  const load = useCallback(async () => {
    const my = ++gen.current;
    setError(null);
    setMoreError(null);
    setRows(null);
    try {
      const page = await api.core.listAudit({ entity_type: entity || undefined });
      if (my !== gen.current) return;
      setRows(page.items);
      setNext(page.next_cursor);
    } catch (e) {
      if (my === gen.current) setError(e);
    }
  }, [api, entity]);

  useEffect(() => {
    if (isAdmin) void load();
  }, [load, isAdmin]);

  // Names are a convenience; without them the page still shows the id.
  useEffect(() => {
    if (!isAdmin) return;
    let live = true;
    api.core
      .listAdminUsers()
      .then((p) => live && setNames(Object.fromEntries(p.items.map((u) => [u.id, u.display_name]))))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [api, isAdmin]);

  if (!isAdmin) {
    return (
      <main id="main">
        <h1>Audit log</h1>
        <p className="notice notice-forbidden" role="alert">
          The audit log is for admins. You are not allowed to open this page.
        </p>
      </main>
    );
  }

  async function more() {
    if (!next) return;
    const my = gen.current;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await api.core.listAudit({ entity_type: entity || undefined, cursor: next });
      if (my !== gen.current) return;
      setRows((cur) => [...(cur ?? []), ...page.items]);
      setNext(page.next_cursor);
    } catch (e) {
      setMoreError(e);
    } finally {
      setLoadingMore(false);
    }
  }

  async function exportCsv() {
    setExporting(true);
    setExportError(null);
    setExportMsg("Preparing the CSV file.");
    try {
      const file = await api.core.exportAuditCsv({ entity_type: entity || undefined });
      // A temporary object URL (no token in it) that is revoked right after the click.
      const url = URL.createObjectURL(file.blob);
      try {
        const a = document.createElement("a");
        a.href = url;
        a.download = file.filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
      } finally {
        // Not at once: some browsers cancel the download if the address is revoked in the same tick.
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      setExportMsg(
        file.truncated
          ? "The CSV file was downloaded. It holds only the newest 10,000 entries; narrow the filter to get the rest."
          : "The CSV file was downloaded.",
      );
    } catch (e) {
      setExportMsg(null);
      setExportError(e);
    } finally {
      setExporting(false);
    }
  }

  const who = (r: AuditRow) =>
    r.actor_id ? (names[r.actor_id] ?? `User ${r.actor_id.slice(0, 8)}`) : r.actor_kind === "user" ? "Unknown" : r.actor_kind;

  return (
    <main id="main" className="lv-page">
      <h1>Audit log</h1>
      <p className="muted">Who did what and when. Read only, newest first. Times are in UTC.</p>
      <div className="lv-toolbar">
      <label className="field">
        <span>Show</span>
        <select value={entity} onChange={(e) => setEntity(e.target.value)}>
          <option value="">Everything</option>
          <option value="leave_request">Leave requests</option>
          <option value="invite">Invites</option>
          <option value="user">People</option>
        </select>
      </label>
      <button type="button" className="btn" disabled={exporting} onClick={() => void exportCsv()}>
        {exporting ? "Exporting" : "Export CSV"}
      </button>
      </div>
      {exportMsg ? (
        <p className="notice notice-info" role="status">
          {exportMsg}
        </p>
      ) : null}
      {exportError ? <ErrorNotice error={exportError} onRetry={() => void exportCsv()} /> : null}
      {error ? <ErrorNotice error={error} onRetry={() => void load()} /> : null}
      {!rows && !error && (
        <div className="skeleton" role="status" aria-label="Loading the audit log" />
      )}
      {rows && rows.length === 0 && (
        <div className="card lv-empty">
          <h3>Nothing has been recorded yet.</h3>
          <p className="muted">Leave, invite and account actions will be listed here as they happen.</p>
        </div>
      )}
      {rows && rows.length > 0 && (
        <ul className="lv-audit" aria-label="Audit entries">
          {rows.map((r) => {
            const a = describeAction(r.action);
            return (
              <li key={r.id} className="lv-audit-item">
                <p className="small muted">
                  <time dateTime={r.at}>{formatWhen(r.at)}</time>
                </p>
                <div>
                  <p>
                    <strong>{who(r)}</strong> {a.text}{" "}
                    {a.refused && <span className="chip chip-rejected">Refused</span>}
                  </p>
                  <p className="small muted">
                    {ENTITY_LABEL[r.entity_type] ?? r.entity_type} <span className="audit-id">{r.entity_id}</span>
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {moreError ? <ErrorNotice error={moreError} /> : null}
      {rows && next && (
        <p>
          <button type="button" className="btn" disabled={loadingMore} onClick={() => void more()}>
            {loadingMore ? "Loading" : "Show older entries"}
          </button>
        </p>
      )}
    </main>
  );
}
