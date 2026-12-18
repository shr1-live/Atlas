import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { AppSnippet, RegisteredApp } from "../api";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";
import "../pages.css";
import "../apps.css";

const SLUG_SHAPE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
export const DEFAULT_DAILY = 200;
export const MAX_DAILY = 100000;
const MAX_ORIGINS = 10;

export interface AppForm {
  name: string;
  slug: string;
  sites: string;
  daily: string;
}

/** "HR Portal 2" -> "hr-portal-2". */
export function slugFromName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
}

/** One site per line (commas also work). Returns clean origins, or an error in plain words. */
export function parseOrigins(text: string): { origins: string[]; error: string | null } {
  const parts = text
    .split(/[\s,]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return { origins: [], error: "Enter at least one website, for example https://hr.example.com." };
  if (parts.length > MAX_ORIGINS) return { origins: [], error: `Enter at most ${MAX_ORIGINS} websites.` };
  const out: string[] = [];
  for (const p of parts) {
    let u: URL;
    try {
      u = new URL(p);
    } catch {
      return { origins: [], error: `"${p}" is not a web address. Use the form https://example.com.` };
    }
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    if (u.protocol !== "https:" && !(u.protocol === "http:" && local))
      return { origins: [], error: `"${p}" must start with https:// (http:// is allowed only for localhost).` };
    if (u.username || u.password || u.search || u.hash || (u.pathname !== "/" && u.pathname !== ""))
      return { origins: [], error: `"${p}" must be the site address only, with no path. Example: https://example.com.` };
    if (!out.includes(u.origin)) out.push(u.origin);
  }
  return { origins: out, error: null };
}

export function validateApp(f: AppForm): Record<string, string> {
  const errs: Record<string, string> = {};
  if (!f.name.trim()) errs.name = "Enter a name for the app.";
  else if (f.name.trim().length > 80) errs.name = "Use 80 characters or fewer.";
  const slug = f.slug.trim();
  if (!slug) errs.slug = "Enter an id (letters, numbers and dashes).";
  else if (!SLUG_SHAPE.test(slug)) errs.slug = "Use 3 to 40 lowercase letters, numbers or dashes. Start and end with a letter or number.";
  const o = parseOrigins(f.sites);
  if (o.error) errs.sites = o.error;
  const d = Number(f.daily);
  if (f.daily.trim() === "" || !Number.isInteger(d) || d < 1 || d > MAX_DAILY)
    errs.daily = `Enter a whole number from 1 to ${MAX_DAILY.toLocaleString("en-US")}.`;
  return errs;
}

/** What the page holds about a private key. It lives in state only and is dropped when the panel closes. */
interface Reveal {
  appId: string;
  appName: string;
  key: string;
  snippet: AppSnippet | null;
}

type Pending = { kind: "delete" | "rotate"; app: RegisteredApp };

function useCopy() {
  const [state, setState] = useState<{ id: string; ok: boolean } | null>(null);
  const copy = useCallback(async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setState({ id, ok: true });
    } catch {
      setState({ id, ok: false });
    }
  }, []);
  return { state, copy, reset: () => setState(null) };
}

function ConfirmDialog(props: {
  title: string;
  confirmLabel: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children: React.ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const { onCancel } = props;
  useEffect(() => {
    cancelRef.current?.focus();
    const onDoc = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      }
    };
    document.addEventListener("keydown", onDoc);
    return () => document.removeEventListener("keydown", onDoc);
  }, [onCancel]);

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Tab" || !box.current) return;
    const f = [...box.current.querySelectorAll<HTMLElement>("button")].filter((el) => !el.hasAttribute("disabled"));
    if (!f.length) return;
    const first = f[0];
    const last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div
        ref={box}
        className="modal modal-small"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="app-confirm-h"
        aria-describedby="app-confirm-d"
        onKeyDown={onKey}
      >
        <div className="modal-head">
          <h2 id="app-confirm-h">{props.title}</h2>
        </div>
        <div className="app-confirm-body stack">
          <div id="app-confirm-d">{props.children}</div>
          <div className="row">
            <button type="button" className="btn btn-danger" disabled={props.busy} onClick={props.onConfirm}>
              {props.busy ? "Working" : props.confirmLabel}
            </button>
            <button type="button" className="btn" ref={cancelRef} disabled={props.busy} onClick={props.onCancel}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function CopyButton({ id, text, label, copier }: { id: string; text: string; label: string; copier: ReturnType<typeof useCopy> }) {
  const mine = copier.state?.id === id ? copier.state : null;
  return (
    <>
      <button type="button" className="btn btn-small" onClick={() => void copier.copy(id, text)} aria-label={label}>
        {mine?.ok ? "Copied" : "Copy"}
      </button>
      {mine && !mine.ok && <span className="small field-error">Could not copy. Select the text and copy it by hand.</span>}
    </>
  );
}

function KeyPanel({ reveal, onClose, panelRef }: { reveal: Reveal; onClose: () => void; panelRef: React.RefObject<HTMLDivElement> }) {
  const copier = useCopy();
  const isNew = reveal.snippet !== null;
  const demo = reveal.key.includes("DEMO ONLY");

  function download() {
    const blob = new Blob([reveal.key], { type: "application/x-pem-file" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `atlas-${reveal.appId}-private-key.pem`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="card app-result stack" aria-labelledby="app-result-h" ref={panelRef} tabIndex={-1}>
      <h2 id="app-result-h">{isNew ? `${reveal.appName} is added` : `New key for ${reveal.appName}`}</h2>

      <div className="stack">
        <h3>{isNew ? "Step 1: save the private key" : "Save the new private key"}</h3>
        <p className="notice notice-warning" role="note">
          <strong>Shown once.</strong> Atlas does not keep it. Put it in your app&apos;s server settings, never in the browser.
        </p>
        {demo && (
          <p className="notice notice-info small" role="note">
            Demo mode: this is a fake key for the screen only. It will not work with a real app.
          </p>
        )}
        <label htmlFor="app-key" className="sr-only">
          Private key
        </label>
        <textarea id="app-key" className="app-key" readOnly rows={6} value={reveal.key} spellCheck={false} autoComplete="off" />
        <div className="row">
          <CopyButton id="key" text={reveal.key} label="Copy private key" copier={copier} />
          <button type="button" className="btn btn-small" onClick={download}>
            Download key file
          </button>
        </div>
        {!isNew && <p className="muted small">The old key stops working now. Put the new key in your app&apos;s server settings.</p>}
      </div>

      {reveal.snippet && (
        <>
          <div className="stack">
            <h3>Step 2: add the assistant to your app</h3>
            <p className="muted small">Paste this into your app&apos;s page where the assistant should appear.</p>
            <pre className="app-code" tabIndex={0} aria-label="Assistant snippet">
              <code data-testid="app-snippet">{reveal.snippet.widget_html}</code>
            </pre>
            <div className="row">
              <CopyButton id="snippet" text={reveal.snippet.widget_html} label="Copy snippet" copier={copier} />
            </div>
            <p className="muted small">Set these names in your app&apos;s server settings. The key from step 1 goes with the private key name.</p>
            <ul className="app-env" aria-label="Setting names">
              {reveal.snippet.env_names.map((n) => (
                <li key={n}>
                  <code>{n}</code>
                  <CopyButton id={`env:${n}`} text={n} label={`Copy ${n}`} copier={copier} />
                </li>
              ))}
            </ul>
          </div>
          <div className="stack">
            <h3>Step 3: test</h3>
            <p className="muted">
              Open your app on one of the allowed websites and ask the assistant a question. The count under Questions today in the list below goes up by one.
            </p>
          </div>
        </>
      )}

      <div className="row">
        <button type="button" className="btn btn-primary" onClick={onClose}>
          I have saved the key
        </button>
      </div>
    </section>
  );
}

export function AppsPage() {
  const { api, me } = useApp();
  const isAdmin = me.role === "admin";
  const [apps, setApps] = useState<RegisteredApp[] | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [sites, setSites] = useState("");
  const [daily, setDaily] = useState(String(DEFAULT_DAILY));
  const [showErrors, setShowErrors] = useState(false);
  const [sending, setSending] = useState(false);
  const [createError, setCreateError] = useState<unknown>(null);

  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const panelRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  const load = useCallback(async () => {
    if (!isAdmin) return;
    setLoadError(null);
    try {
      setApps(await api.ai.listApps());
    } catch (e) {
      setLoadError(e);
    }
  }, [api, isAdmin]);
  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (reveal) panelRef.current?.focus();
  }, [reveal]);
  useEffect(() => {
    if (adding) nameRef.current?.focus();
  }, [adding]);

  if (!isAdmin) {
    return (
      <main id="main">
        <h1>Apps</h1>
        <p className="notice notice-forbidden" role="alert">
          Managing apps is for admins. You are not allowed to open this page.
        </p>
      </main>
    );
  }

  const form: AppForm = { name, slug, sites, daily };
  const errs = showErrors ? validateApp(form) : {};
  const errList = Object.entries(errs);

  function onName(v: string) {
    setName(v);
    if (!slugEdited) setSlug(slugFromName(v));
  }

  function openForm() {
    setAdding(true);
    setCreateError(null);
    setNotice(null);
  }

  function closeForm() {
    setAdding(false);
    setShowErrors(false);
    setCreateError(null);
    window.setTimeout(() => addBtnRef.current?.focus(), 0);
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    setShowErrors(true);
    if (Object.keys(validateApp(form)).length > 0) return;
    setSending(true);
    setCreateError(null);
    setNotice(null);
    try {
      const made = await api.ai.createApp({
        name: name.trim(),
        id: slug.trim(),
        origins: parseOrigins(sites).origins,
        daily_questions: Number(daily),
      });
      setReveal({ appId: made.app.id, appName: made.app.name, key: made.private_key_pem, snippet: made.snippet });
      setAdding(false);
      setName("");
      setSlug("");
      setSlugEdited(false);
      setSites("");
      setDaily(String(DEFAULT_DAILY));
      setShowErrors(false);
      await load();
    } catch (err) {
      setCreateError(err);
    } finally {
      setSending(false);
    }
  }

  function closeReveal() {
    setReveal(null);
    window.setTimeout(() => (addBtnRef.current ?? headingRef.current)?.focus(), 0);
  }

  async function toggle(a: RegisteredApp) {
    setBusy(a.id);
    setActionError(null);
    setNotice(null);
    try {
      await api.ai.updateApp(a.id, { enabled: !a.enabled });
      setNotice(`${a.name} is now ${a.enabled ? "disabled" : "active"}.`);
      await load();
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(null);
    }
  }

  function ask(kind: Pending["kind"], app: RegisteredApp, opener: HTMLElement) {
    openerRef.current = opener;
    setActionError(null);
    setNotice(null);
    setPending({ kind, app });
  }

  function closeDialog() {
    setPending(null);
    const el = openerRef.current;
    window.setTimeout(() => {
      if (el && el.isConnected) el.focus();
      else headingRef.current?.focus();
    }, 0);
  }

  async function confirm() {
    if (!pending) return;
    const { kind, app } = pending;
    setConfirmBusy(true);
    setActionError(null);
    try {
      if (kind === "delete") {
        await api.ai.deleteApp(app.id);
        if (reveal?.appId === app.id) setReveal(null);
        setNotice(`${app.name} was deleted.`);
      } else {
        const r = await api.ai.rotateAppKey(app.id);
        setReveal({ appId: app.id, appName: app.name, key: r.private_key_pem, snippet: null });
      }
      setPending(null);
      openerRef.current = null;
      if (kind === "delete") window.setTimeout(() => headingRef.current?.focus(), 0);
      await load();
    } catch (err) {
      setPending(null);
      setActionError(err);
      window.setTimeout(() => openerRef.current?.focus(), 0);
    } finally {
      setConfirmBusy(false);
    }
  }

  return (
    <main id="main" className="lv-page">
      <div className="apps-head">
        <h1 ref={headingRef} tabIndex={-1}>
          Apps
        </h1>
        {!adding && apps && apps.length > 0 && (
          <button type="button" className="btn btn-primary" ref={addBtnRef} onClick={openForm}>
            Add app
          </button>
        )}
      </div>
      <p className="muted page-lead">
        An app is another dashboard that uses the Atlas assistant. Each app gets its own documents, its own question limit and its own private key.
      </p>

      {reveal && <KeyPanel reveal={reveal} onClose={closeReveal} panelRef={panelRef} />}

      {adding && (
        <section aria-labelledby="app-add-h" className="card">
          <h2 id="app-add-h">Add an app</h2>
          <form onSubmit={(e) => void create(e)} aria-label="Add an app" className="stack" noValidate>
            {errList.length > 0 && (
              <div className="notice notice-error" role="alert">
                <p className="notice-title">Fix the form</p>
                <ul>
                  {errList.map(([k, m]) => (
                    <li key={k}>{m}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="field">
              <label htmlFor="app-name">Name</label>
              <input
                id="app-name"
                ref={nameRef}
                value={name}
                maxLength={80}
                autoComplete="off"
                onChange={(e) => onName(e.target.value)}
                aria-required="true"
                aria-invalid={errs.name ? true : undefined}
                aria-describedby={errs.name ? "app-name-err" : "app-name-hint"}
              />
              <span id="app-name-hint" className="muted small">
                What people call your app, for example HR portal.
              </span>
              {errs.name && (
                <span id="app-name-err" className="field-error">
                  {errs.name}
                </span>
              )}
            </div>
            <div className="field">
              <label htmlFor="app-sites">Allowed websites</label>
              <textarea
                id="app-sites"
                rows={3}
                value={sites}
                placeholder="https://hr.example.com"
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => setSites(e.target.value)}
                aria-required="true"
                aria-invalid={errs.sites ? true : undefined}
                aria-describedby={errs.sites ? "app-sites-err" : "app-sites-hint"}
              />
              <span id="app-sites-hint" className="muted small">
                One address per line. Only these websites can use the assistant. Use https://. For testing, http://localhost is allowed.
              </span>
              {errs.sites && (
                <span id="app-sites-err" className="field-error">
                  {errs.sites}
                </span>
              )}
            </div>
            <div className="field app-narrow">
              <label htmlFor="app-daily">Daily question limit</label>
              <input
                id="app-daily"
                inputMode="numeric"
                value={daily}
                onChange={(e) => setDaily(e.target.value)}
                aria-invalid={errs.daily ? true : undefined}
                aria-describedby={errs.daily ? "app-daily-err" : "app-daily-hint"}
              />
              <span id="app-daily-hint" className="muted small">
                Most questions this app can ask Atlas each day.
              </span>
              {errs.daily && (
                <span id="app-daily-err" className="field-error">
                  {errs.daily}
                </span>
              )}
            </div>
            <details className="app-advanced">
              <summary>Advanced</summary>
              <div className="field app-narrow">
                <label htmlFor="app-slug">App id</label>
                <input
                  id="app-slug"
                  value={slug}
                  maxLength={40}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(e) => {
                    setSlug(e.target.value);
                    setSlugEdited(true);
                  }}
                  aria-invalid={errs.slug ? true : undefined}
                  aria-describedby={errs.slug ? "app-slug-err" : "app-slug-hint"}
                />
                <span id="app-slug-hint" className="muted small">
                  Made from the name. It cannot be changed later.
                </span>
                {errs.slug && (
                  <span id="app-slug-err" className="field-error">
                    {errs.slug}
                  </span>
                )}
              </div>
            </details>
            {createError !== null && <ErrorNotice error={createError} />}
            <div className="row">
              <button type="submit" className="btn btn-primary" disabled={sending}>
                {sending ? "Adding" : "Add app"}
              </button>
              <button type="button" className="btn" onClick={closeForm} disabled={sending}>
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      {notice && (
        <p className="notice notice-success" role="status">
          {notice}
        </p>
      )}
      {actionError !== null && <ErrorNotice error={actionError} />}
      {loadError !== null && <ErrorNotice error={loadError} onRetry={() => void load()} />}

      <section aria-labelledby="apps-h">
        <h2 id="apps-h">Registered apps</h2>
        {!apps && !loadError && (
          <>
            <p role="status">Loading apps</p>
            <div className="skeleton" aria-hidden="true" />
          </>
        )}
        {apps && apps.length === 0 && !adding && (
          <div className="card lv-empty stack">
            <h3>No apps yet</h3>
            <p className="muted">
              An app is another dashboard or website that you want to give the Atlas assistant. Atlas gives it a private key and a snippet to paste, and keeps its documents apart from everyone else&apos;s.
            </p>
            <div>
              <button type="button" className="btn btn-primary" ref={addBtnRef} onClick={openForm}>
                Add app
              </button>
            </div>
          </div>
        )}
        {apps && apps.length > 0 && (
          <div className="apps-table-wrap">
            <table className="apps-table">
              <caption className="sr-only">Registered apps</caption>
              <thead>
                <tr>
                  <th scope="col">App</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="num">Documents</th>
                  <th scope="col" className="num">Questions today</th>
                  <th scope="col">Key</th>
                  <th scope="col">Allowed websites</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {apps.map((a) => (
                  <tr key={a.id}>
                    <th scope="row" data-label="App">
                      <span className="apps-name">{a.name}</span>
                      <code className="apps-id">{a.id}</code>
                    </th>
                    <td data-label="Status">
                      <span className={`chip ${a.enabled ? "chip-active" : "chip-disabled"}`}>
                        {a.enabled ? "Active" : "Disabled"}
                      </span>
                    </td>
                    <td data-label="Documents" className="num">
                      {a.documents}
                    </td>
                    <td data-label="Questions today" className="num">
                      {a.questions_today} of {a.daily_questions}
                    </td>
                    <td data-label="Key">
                      <code title="Short fingerprint of the key">{a.key_fingerprint.slice(0, 12)}</code>
                    </td>
                    <td data-label="Allowed websites">
                      <ul className="apps-origins">
                        {a.origins.map((o) => (
                          <li key={o}>{o}</li>
                        ))}
                      </ul>
                    </td>
                    <td data-label="Actions">
                      <div className="document-actions apps-actions">
                        <button
                          type="button"
                          className="btn btn-small"
                          disabled={busy === a.id}
                          onClick={() => void toggle(a)}
                          aria-label={`${a.enabled ? "Disable" : "Enable"} ${a.name}`}
                        >
                          {busy === a.id ? "Saving" : a.enabled ? "Disable" : "Enable"}
                        </button>
                        <button
                          type="button"
                          className="btn btn-small"
                          onClick={(e) => ask("rotate", a, e.currentTarget)}
                          aria-label={`Rotate key for ${a.name}`}
                        >
                          Rotate key
                        </button>
                        <button
                          type="button"
                          className="btn btn-small btn-danger"
                          onClick={(e) => ask("delete", a, e.currentTarget)}
                          aria-label={`Delete ${a.name}`}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {pending && pending.kind === "delete" && (
        <ConfirmDialog
          title={`Delete ${pending.app.name}?`}
          confirmLabel="Delete app"
          busy={confirmBusy}
          onConfirm={() => void confirm()}
          onCancel={closeDialog}
        >
          <p>
            This deletes the app and its {pending.app.documents} {pending.app.documents === 1 ? "document" : "documents"}. The app&apos;s key stops working. This cannot be undone.
          </p>
        </ConfirmDialog>
      )}
      {pending && pending.kind === "rotate" && (
        <ConfirmDialog
          title={`Rotate the key for ${pending.app.name}?`}
          confirmLabel="Rotate key"
          busy={confirmBusy}
          onConfirm={() => void confirm()}
          onCancel={closeDialog}
        >
          <p>Atlas makes a new private key and shows it once. The old key stops working right away, so the app needs the new key.</p>
        </ConfirmDialog>
      )}
    </main>
  );
}
