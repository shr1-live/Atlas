import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { AppCreateInput, AppSnippet, RegisteredApp } from "../api";
import { IconCheckSmall, IconClose, IconCopy, IconMore, IconSpinner } from "../components/Icons";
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

/** Read the Atlas address out of the snippet: the api-url attribute, else the origin of the script address. Only http(s). */
export function atlasUrlFromSnippet(html: string | undefined | null): string | null {
  if (!html) return null;
  const fromAttr = /\bapi-url\s*=\s*"([^"]*)"/.exec(html)?.[1];
  const attr = fromAttr ?? /\bsrc\s*=\s*"([^"]*)"/.exec(html)?.[1];
  if (!attr) return null;
  const raw = attr.replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&");
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return fromAttr ? u.href.replace(/\/$/, "") : u.origin;
  } catch {
    return null;
  }
}

/** Plain words for "is this app really talking to Atlas". There is no last-seen field, so it uses the counts. */
export function connectionLine(a: Pick<RegisteredApp, "documents" | "questions_today">): { connected: boolean; text: string } {
  if (a.documents > 0 || a.questions_today > 0) {
    const d = `${a.documents} ${a.documents === 1 ? "document" : "documents"}`;
    const q = `${a.questions_today} ${a.questions_today === 1 ? "question" : "questions"} today`;
    return { connected: true, text: `Connected: ${d}, ${q}` };
  }
  return { connected: false, text: "Not connected yet: no documents or questions so far" };
}

/** What the page holds about a private key. It lives in state only and is dropped when the panel closes. */
interface Reveal {
  appId: string;
  appName: string;
  key: string;
  snippet: AppSnippet | null;
  atlasUrl: string | null;
}

type Pending = { kind: "delete" | "rotate"; app: RegisteredApp };

function useCopy() {
  const [state, setState] = useState<{ id: string; ok: boolean } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = useCallback(async (id: string, text: string) => {
    window.clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(text);
      setState({ id, ok: true });
    } catch {
      setState({ id, ok: false });
    }
    timer.current = window.setTimeout(() => setState(null), 4000);
  }, []);
  return { state, copy };
}

const FOCUSABLE = "button, input, textarea, summary, a[href], [tabindex]:not([tabindex='-1'])";

/** Escape closes, Tab stays inside. Hidden (collapsed) and disabled controls are skipped. */
function useDialogKeys(box: React.RefObject<HTMLElement>, onCancel: () => void) {
  useEffect(() => {
    const onDoc = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      }
    };
    document.addEventListener("keydown", onDoc);
    return () => document.removeEventListener("keydown", onDoc);
  }, [onCancel]);
  return (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Tab" || !box.current) return;
    const f = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (el) => !el.hasAttribute("disabled") && (el.tagName === "SUMMARY" || !el.closest("details:not([open])")),
    );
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
  };
}

function ConfirmDialog(props: {
  title: string;
  confirmLabel: string;
  danger: boolean;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children: React.ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const onKey = useDialogKeys(box, props.onCancel);
  useEffect(() => cancelRef.current?.focus(), []);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && props.onCancel()}>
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
        <div className="app-dialog-body stack">
          <div id="app-confirm-d">{props.children}</div>
          <div className="app-dialog-actions">
            <button type="button" className="btn" ref={cancelRef} disabled={props.busy} onClick={props.onCancel}>
              Cancel
            </button>
            <button type="button" className={`btn ${props.danger ? "btn-danger" : "btn-primary"}`} disabled={props.busy} onClick={props.onConfirm}>
              {props.busy ? "Working" : props.confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function AddDialog({ onClose, onCreate }: { onClose: () => void; onCreate: (input: AppCreateInput) => Promise<void> }) {
  const box = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const siteRefs = useRef<(HTMLInputElement | null)[]>([]);
  const onKey = useDialogKeys(box, onClose);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [sites, setSites] = useState<string[]>([""]);
  const [daily, setDaily] = useState(String(DEFAULT_DAILY));
  const [advanced, setAdvanced] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [sending, setSending] = useState(false);
  const [createError, setCreateError] = useState<unknown>(null);
  const focusSite = useRef<number | null>(null);

  useEffect(() => nameRef.current?.focus(), []);
  useEffect(() => {
    if (focusSite.current !== null) {
      siteRefs.current[focusSite.current]?.focus();
      focusSite.current = null;
    }
  }, [sites.length]);

  const form: AppForm = { name, slug, sites: sites.join("\n"), daily };
  const errs = showErrors ? validateApp(form) : {};

  /** Mark only the field that is wrong: a bad address, or the first field when all are empty. */
  const siteBad = (v: string, i: number) => (v.trim() ? parseOrigins(v).error !== null : i === 0 && sites.every((x) => !x.trim()));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setShowErrors(true);
    const found = validateApp(form);
    if (Object.keys(found).length > 0) {
      if (found.slug || found.daily) setAdvanced(true);
      window.setTimeout(() => {
        const id = found.name ? "app-name" : found.sites ? "app-site-0" : found.daily ? "app-daily" : "app-slug";
        document.getElementById(id)?.focus();
      }, 0);
      return;
    }
    setSending(true);
    setCreateError(null);
    try {
      await onCreate({ name: name.trim(), id: slug.trim(), origins: parseOrigins(form.sites).origins, daily_questions: Number(daily) });
    } catch (err) {
      setCreateError(err);
      setSending(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !sending && onClose()}>
      <div ref={box} className="modal modal-small" role="dialog" aria-modal="true" aria-labelledby="app-add-h" onKeyDown={onKey}>
        <div className="modal-head">
          <h2 id="app-add-h">Add an app</h2>
        </div>
        <form onSubmit={(e) => void submit(e)} aria-label="Add an app" className="app-dialog-body stack" noValidate>
          <div className="field">
            <label htmlFor="app-name">Name</label>
            <input
              id="app-name"
              ref={nameRef}
              value={name}
              maxLength={80}
              autoComplete="off"
              placeholder="HR portal"
              onChange={(e) => {
                setName(e.target.value);
                if (!slugEdited) setSlug(slugFromName(e.target.value));
              }}
              aria-required="true"
              aria-invalid={errs.name ? true : undefined}
              aria-describedby={errs.name ? "app-name-err" : undefined}
            />
            {errs.name && (
              <span id="app-name-err" className="field-error">
                {errs.name}
              </span>
            )}
          </div>

          <div className="field">
            <label htmlFor="app-site-0">Website</label>
            <div className="app-sites">
              {sites.map((s, i) => (
                <div className="app-site" key={i}>
                  <input
                    id={`app-site-${i}`}
                    ref={(el) => (siteRefs.current[i] = el)}
                    value={s}
                    inputMode="url"
                    placeholder="https://hr.example.com"
                    spellCheck={false}
                    autoComplete="off"
                    aria-label={i === 0 ? undefined : `Website ${i + 1}`}
                    aria-required={i === 0 ? "true" : undefined}
                    aria-invalid={errs.sites && siteBad(s, i) ? true : undefined}
                    aria-describedby={errs.sites ? "app-sites-err" : "app-sites-hint"}
                    onChange={(e) => setSites(sites.map((x, j) => (j === i ? e.target.value : x)))}
                  />
                  {i > 0 && (
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Remove website ${i + 1}`}
                      onClick={() => {
                        focusSite.current = Math.max(0, i - 1);
                        setSites(sites.filter((_, j) => j !== i));
                      }}
                    >
                      <IconClose size={16} />
                    </button>
                  )}
                </div>
              ))}
            </div>
            {errs.sites ? (
              <span id="app-sites-err" className="field-error">
                {errs.sites}
              </span>
            ) : (
              <span id="app-sites-hint" className="muted small app-hint">
                Only these websites can use the assistant.
              </span>
            )}
            {sites.length < MAX_ORIGINS && (
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  focusSite.current = sites.length;
                  setSites([...sites, ""]);
                }}
              >
                Add another website
              </button>
            )}
          </div>

          <details className="app-advanced" open={advanced} onToggle={(e) => setAdvanced(e.currentTarget.open)}>
            <summary>Advanced</summary>
            <div className="app-advanced-body">
              <div className="field">
                <label htmlFor="app-daily">Daily question limit</label>
                <input
                  id="app-daily"
                  inputMode="numeric"
                  value={daily}
                  onChange={(e) => setDaily(e.target.value)}
                  aria-invalid={errs.daily ? true : undefined}
                  aria-describedby={errs.daily ? "app-daily-err" : undefined}
                />
                {errs.daily && (
                  <span id="app-daily-err" className="field-error">
                    {errs.daily}
                  </span>
                )}
              </div>
              <div className="field">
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
                {errs.slug ? (
                  <span id="app-slug-err" className="field-error">
                    {errs.slug}
                  </span>
                ) : (
                  <span id="app-slug-hint" className="muted small app-hint">
                    Made from the name. It cannot be changed later.
                  </span>
                )}
              </div>
            </div>
          </details>

          {createError !== null && <ErrorNotice error={createError} />}
          <div className="app-dialog-actions">
            <button type="button" className="btn" onClick={onClose} disabled={sending}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={sending}>
              {sending && <IconSpinner size={16} />}
              {sending ? "Adding" : "Add app"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function CopyButton(props: { id: string; text: string; label: string; copier: ReturnType<typeof useCopy>; icon?: boolean }) {
  const { id, text, label, copier, icon } = props;
  const mine = copier.state?.id === id ? copier.state : null;
  return (
    <>
      <button
        type="button"
        className={icon ? "icon-btn app-copy" : "btn btn-small"}
        onClick={() => void copier.copy(id, text)}
        aria-label={label}
        title={label}
      >
        {icon ? mine?.ok ? <IconCheckSmall size={16} /> : <IconCopy size={16} /> : mine?.ok ? "Copied" : "Copy"}
      </button>
      {mine && !mine.ok && (
        <span className="small field-error" role="status">
          Could not copy. Select the text and copy it by hand.
        </span>
      )}
    </>
  );
}

function KeyPanel({ reveal, onClose, panelRef }: { reveal: Reveal; onClose: () => void; panelRef: React.RefObject<HTMLDivElement> }) {
  const copier = useCopy();
  const [shown, setShown] = useState(false);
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
    <section className="card app-result" aria-labelledby="app-result-h" ref={panelRef} tabIndex={-1}>
      <h2 id="app-result-h">{isNew ? `${reveal.appName} is added` : `New key for ${reveal.appName}`}</h2>
      <p className="muted app-result-lead">
        {isNew ? "Copy these three values into your app's server settings." : "The old key stops working now. Put the new key in your app's server settings."}
      </p>

      <div className="app-cd" role="group" aria-label="Connection details">
        <div className="app-cd-row">
          <span className="app-cd-label" id="cd-id">
            App ID
          </span>
          <code className="app-cd-value">
            {reveal.appId}
          </code>
          <div className="app-cd-btns">
            <CopyButton id="appid" text={reveal.appId} label="Copy App ID" copier={copier} />
          </div>
        </div>
        <div className="app-cd-row">
          <span className="app-cd-label" id="cd-url">
            Atlas URL
          </span>
          {reveal.atlasUrl ? (
            <code className="app-cd-value">
              {reveal.atlasUrl}
            </code>
          ) : (
            <span className="app-cd-value muted">Not shown here. Use the address of your Atlas API.</span>
          )}
          <div className="app-cd-btns">{reveal.atlasUrl && <CopyButton id="url" text={reveal.atlasUrl} label="Copy Atlas URL" copier={copier} />}</div>
        </div>
        <div className="app-cd-row">
          <span className="app-cd-label" id="cd-key">
            Private key
          </span>
          {shown ? (
            <textarea className="app-cd-value app-key" readOnly rows={4} value={reveal.key} spellCheck={false} autoComplete="off" aria-label="Private key" />
          ) : (
            <span className="app-cd-value app-mask">
              <span aria-hidden="true">{"•".repeat(24)}</span>
              <span className="sr-only">Hidden</span>
            </span>
          )}
          <div className="app-cd-btns">
            <button type="button" className="btn btn-small" aria-pressed={shown} aria-label={shown ? "Hide private key" : "Show private key"} onClick={() => setShown(!shown)}>
              {shown ? "Hide" : "Show"}
            </button>
            <CopyButton id="key" text={reveal.key} label="Copy private key" copier={copier} />
            <button type="button" className="btn btn-small" onClick={download} aria-label="Download key file">
              Download
            </button>
          </div>
        </div>
      </div>

      <p className="notice notice-warning app-warning" role="note">
        <strong>Shown once.</strong> Atlas does not keep it. Put it in your app&apos;s server settings, never in the browser.
      </p>
      {demo && (
        <p className="muted small" role="note">
          Demo mode: this is a fake key for the screen only. It will not work with a real app.
        </p>
      )}
      {isNew && (
        <p className="muted small app-hint">
          Use the names your app expects, for example <code>Assist__TenantId</code>, <code>Assist__BaseUrl</code> and <code>Assist__PrivateKeyPem</code> for a .NET app (Talent Pool).
        </p>
      )}

      {reveal.snippet && (
        <details className="app-snippet">
          <summary>Add the chat button to your website</summary>
          <div className="app-snippet-body">
            <pre className="app-code" tabIndex={0} aria-label="Chat button snippet">
              <code data-testid="app-snippet">{reveal.snippet.widget_html}</code>
            </pre>
            <div>
              <CopyButton id="snippet" text={reveal.snippet.widget_html} label="Copy snippet" copier={copier} />
            </div>
          </div>
        </details>
      )}

      <div className="app-result-foot">
        <button type="button" className="btn btn-primary" onClick={onClose}>
          I have saved the key
        </button>
      </div>
    </section>
  );
}

/** The "More" menu: a button that opens a short list. Arrow keys move, Esc closes, focus comes back to the button. */
function MoreMenu({ app, onRotate, onDelete }: { app: RegisteredApp; onRotate: (el: HTMLElement) => void; onDelete: (el: HTMLElement) => void }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const first = useRef<"first" | "last">("first");
  const menuId = `more-${app.id}`;

  useEffect(() => {
    if (!open) return;
    const list = items.current.filter(Boolean) as HTMLButtonElement[];
    (first.current === "last" ? list[list.length - 1] : list[0])?.focus();
    const onDown = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  function close(refocus: boolean) {
    setOpen(false);
    if (refocus) btn.current?.focus();
  }

  function onButtonKey(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      first.current = e.key === "ArrowUp" ? "last" : "first";
      setOpen(true);
    }
  }

  function onMenuKey(e: KeyboardEvent<HTMLDivElement>) {
    const list = items.current.filter(Boolean) as HTMLButtonElement[];
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      list[(i + 1) % list.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      list[(i - 1 + list.length) % list.length]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      list[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      list[list.length - 1]?.focus();
    } else if (e.key === "Tab") {
      close(false);
    }
  }

  function pick(fn: (el: HTMLElement) => void) {
    setOpen(false);
    if (btn.current) fn(btn.current);
  }

  return (
    <div className="app-more" ref={wrap}>
      <button
        type="button"
        ref={btn}
        className="icon-btn app-more-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`More actions for ${app.name}`}
        onClick={() => {
          first.current = "first";
          setOpen(!open);
        }}
        onKeyDown={onButtonKey}
      >
        <IconMore />
      </button>
      {open && (
        <div id={menuId} className="app-menu" role="menu" aria-label={`Actions for ${app.name}`} onKeyDown={onMenuKey}>
          <button type="button" role="menuitem" ref={(el) => (items.current[0] = el)} tabIndex={-1} className="app-menu-item" onClick={() => pick(onRotate)}>
            Rotate key
          </button>
          <button type="button" role="menuitem" ref={(el) => (items.current[1] = el)} tabIndex={-1} className="app-menu-item" onClick={() => pick(onDelete)}>
            Delete app...
          </button>
        </div>
      )}
    </div>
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
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const idCopier = useCopy();

  const panelRef = useRef<HTMLDivElement>(null);
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const atlasUrlRef = useRef<string | null>(null);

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

  function openForm(el: HTMLElement | null) {
    openerRef.current = el;
    setNotice(null);
    setAdding(true);
  }

  function closeForm() {
    setAdding(false);
    const el = openerRef.current;
    window.setTimeout(() => (el && el.isConnected ? el : headingRef.current)?.focus(), 0);
  }

  async function create(input: AppCreateInput) {
    const made = await api.ai.createApp(input);
    atlasUrlRef.current = atlasUrlFromSnippet(made.snippet.widget_html);
    setReveal({ appId: made.app.id, appName: made.app.name, key: made.private_key_pem, snippet: made.snippet, atlasUrl: atlasUrlRef.current });
    setAdding(false);
    await load();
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

  async function toggleAi(a: RegisteredApp) {
    setBusy(a.id);
    setActionError(null);
    setNotice(null);
    try {
      await api.ai.updateApp(a.id, { ai_model: !a.ai_model });
      setNotice(a.ai_model ? `${a.name}: AI-written answers are off. Its text stays inside Atlas.` : `${a.name}: AI-written answers are on.`);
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
        setReveal({ appId: app.id, appName: app.name, key: r.private_key_pem, snippet: null, atlasUrl: atlasUrlRef.current });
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
        {apps && apps.length > 0 && (
          <button type="button" className="btn btn-primary" ref={addBtnRef} onClick={(e) => openForm(e.currentTarget)}>
            Add app
          </button>
        )}
      </div>
      <p className="muted page-lead">Apps are other websites and dashboards that use the Atlas assistant, each with its own documents and private key.</p>

      {reveal && <KeyPanel reveal={reveal} onClose={closeReveal} panelRef={panelRef} />}

      {notice && (
        <p className="notice notice-success" role="status">
          {notice}
        </p>
      )}
      {actionError !== null && <ErrorNotice error={actionError} />}
      {loadError !== null && <ErrorNotice error={loadError} onRetry={() => void load()} />}

      {!apps && !loadError && (
        <>
          <p role="status">Loading apps</p>
          <div className="skeleton" aria-hidden="true" />
        </>
      )}
      {apps && apps.length === 0 && (
        <div className="card lv-empty stack">
          <h2>No apps yet</h2>
          <p className="muted">Add your first app to give its users the Atlas assistant.</p>
          <div>
            <button type="button" className="btn btn-primary" ref={addBtnRef} onClick={(e) => openForm(e.currentTarget)}>
              Add app
            </button>
          </div>
        </div>
      )}
      {apps && apps.length > 0 && (
        <ul className="apps-list" aria-label="Registered apps">
          {apps.map((a) => {
            const conn = connectionLine(a);
            return (
              <li key={a.id} className="app-card" aria-label={a.name}>
                <div className="app-card-main">
                  <div className="app-card-title">
                    <h2>{a.name}</h2>
                    <span className={`chip ${a.enabled ? "chip-active" : "chip-disabled"}`}>{a.enabled ? "Active" : "Disabled"}</span>
                  </div>
                  <div className="app-card-id">
                    <code>{a.id}</code>
                    <CopyButton id={`id:${a.id}`} text={a.id} label={`Copy app id ${a.id}`} copier={idCopier} icon />
                  </div>
                  <p className={`app-conn ${conn.connected ? "app-conn-ok" : ""}`}>
                    {conn.connected ? <IconCheckSmall size={16} /> : <span className="app-conn-dot" aria-hidden="true" />}
                    <span>{conn.text}</span>
                  </p>
                  <ul className="app-sites-chips" aria-label={`Allowed websites for ${a.name}`}>
                    {a.origins.map((o) => (
                      <li key={o} className="chip">
                        {o}
                      </li>
                    ))}
                  </ul>
                  {a.ai_model !== undefined && (
                    <label className="app-ai">
                      <input type="checkbox" checked={a.ai_model} disabled={busy === a.id} onChange={() => void toggleAi(a)} aria-label={`AI-written answers for ${a.name}`} />
                      <span>
                        AI-written answers
                        <span className="set-hint">
                          {a.ai_model
                            ? "This app's text is sent to the AI model. Do not use this for personal data on a free model plan."
                            : "Off. Answers quote the documents, and this app's text stays inside Atlas."}
                        </span>
                      </span>
                    </label>
                  )}
                </div>
                <div className="app-card-actions">
                  <button type="button" className="btn btn-small" disabled={busy === a.id} onClick={() => void toggle(a)} aria-label={`${a.enabled ? "Disable" : "Enable"} ${a.name}`}>
                    {busy === a.id ? "Saving" : a.enabled ? "Disable" : "Enable"}
                  </button>
                  <MoreMenu app={a} onRotate={(el) => ask("rotate", a, el)} onDelete={(el) => ask("delete", a, el)} />
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {adding && <AddDialog onClose={closeForm} onCreate={create} />}
      {pending && pending.kind === "delete" && (
        <ConfirmDialog title={`Delete ${pending.app.name}?`} confirmLabel="Delete app" danger busy={confirmBusy} onConfirm={() => void confirm()} onCancel={closeDialog}>
          <p>
            This deletes the app and its {pending.app.documents} {pending.app.documents === 1 ? "document" : "documents"}. The app&apos;s key stops working. This cannot be undone.
          </p>
        </ConfirmDialog>
      )}
      {pending && pending.kind === "rotate" && (
        <ConfirmDialog title={`Rotate the key for ${pending.app.name}?`} confirmLabel="Rotate key" danger={false} busy={confirmBusy} onConfirm={() => void confirm()} onCancel={closeDialog}>
          <p>Atlas makes a new private key and shows it once. The old key stops working right away, so the app needs the new key.</p>
        </ConfirmDialog>
      )}
    </main>
  );
}
