import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useApp } from "../context";
import type { Me } from "../api";
import { useChats } from "../chat";
import type { LocalHealth } from "../api";
import { TOKEN_REFUSED } from "../lib/useLocalAgent";
import { clearLocalConfig, LOCAL_DEFAULT_URL, normalizeLocalUrl, pairUrl, savedLocalToken, savedLocalUrl, saveLocalConfig } from "../lib/localAgent";
import { motionOn, notifyOn, notifySupported, setMotion, setNotify, setSync, syncOn } from "../lib/prefs";

export type ThemeChoice = "system" | "light" | "dark";

const TABS = [
  { id: "general", label: "General" },
  { id: "notifications", label: "Notifications" },
  { id: "data", label: "Data and privacy" },
  { id: "account", label: "Account" },
  { id: "usage", label: "Usage" },
  { id: "local", label: "Local agent" },
] as const;
type Tab = (typeof TABS)[number]["id"];

const THEMES: { id: ThemeChoice; label: string }[] = [
  { id: "system", label: "System" },
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
];

/**
 * Settings, like ChatGPT's: a small dialog with a few sections. Everything here is real: choices are kept in this
 * browser, and nothing is sent to the server except signing out.
 */
export function SettingsDialog({
  me,
  roleLabel,
  initialTab,
  theme,
  onTheme,
  onSignOut,
  onClose,
}: {
  me: Me;
  roleLabel: string;
  /** Open on this section (for example "local" from the Code composer). */
  initialTab?: string;
  theme: ThemeChoice;
  onTheme: (t: ThemeChoice) => void;
  onSignOut: () => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>(() => TABS.find((t) => t.id === initialTab)?.id ?? "general");
  const [lUrl, setLUrl] = useState(() => savedLocalUrl());
  const [lToken, setLToken] = useState(() => savedLocalToken());
  const [lMsg, setLMsg] = useState<{ kind: "error" | "ok"; text: string } | null>(null);
  const [lTest, setLTest] = useState<{ state: "idle" | "testing" | "ok" | "failed"; health?: LocalHealth; text?: string }>({ state: "idle" });
  const [motion, setMotionState] = useState(motionOn);
  const [sync, setSyncState] = useState(syncOn);
  const [notify, setNotifyState] = useState(notifyOn);
  const [notifyNote, setNotifyNote] = useState<string | null>(null);
  const chats = useChats();
  const { auth, api } = useApp();
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [pwState, setPwState] = useState<{ kind: "idle" | "saving" | "ok" | "error"; text?: string }>({ kind: "idle" });

  async function savePassword(e: FormEvent) {
    e.preventDefault();
    if (pw.length < 8) return setPwState({ kind: "error", text: "Use at least 8 characters." });
    if (pw !== pw2) return setPwState({ kind: "error", text: "The two passwords are not the same." });
    setPwState({ kind: "saving" });
    try {
      await auth.setPassword(pw);
      setPw("");
      setPw2("");
      setPwState({ kind: "ok", text: "Password saved. Next time, sign in with your email and this password." });
    } catch (err) {
      setPwState({ kind: "error", text: err instanceof Error ? err.message : "Could not save the password. Try again." });
    }
  }
  const box = useRef<HTMLDivElement>(null);

  const LOCAL_BAD = `Use an address on this computer: ${LOCAL_DEFAULT_URL} or http://localhost:8787. Other addresses and ports are not allowed.`;
  function saveLocal(e?: FormEvent) {
    e?.preventDefault();
    const url = normalizeLocalUrl(lUrl);
    if (!url) return setLMsg({ kind: "error", text: LOCAL_BAD });
    if (!lToken.trim()) return setLMsg({ kind: "error", text: "Paste the token from Atlas Fixer (or use Connect this laptop)." });
    saveLocalConfig(url, lToken.trim());
    setLUrl(url);
    setLMsg({ kind: "ok", text: "Saved. The token stays in this browser tab and is never sent to Atlas." });
  }
  async function testLocal() {
    const url = normalizeLocalUrl(lUrl);
    if (!url) return setLMsg({ kind: "error", text: LOCAL_BAD });
    if (!lToken.trim()) return setLMsg({ kind: "error", text: "Paste the token from Atlas Fixer (or use Connect this laptop), then test again." });
    setLMsg(null);
    setLTest({ state: "testing" });
    try {
      const health = await api.local!.health({ url, token: lToken.trim() });
      if (health.token_ok === true) setLTest({ state: "ok", health });
      else setLTest({ state: "failed", text: `${TOKEN_REFUSED} Check that you pasted the whole token.` });
    } catch (err) {
      const code = (err as { code?: string })?.code;
      setLTest({
        state: "failed",
        text:
          code === "local_token"
            ? `${TOKEN_REFUSED} Check that you pasted the whole token.`
            : "Atlas Fixer did not answer. Start it on your laptop and check the address.",
      });
    }
  }

  const focusTab = () => box.current?.querySelector<HTMLElement>("[role=tab][aria-selected=true]")?.focus();
  useEffect(() => {
    focusTab();
  }, []);

  // Escape closes even when focus was lost (for example after a button became disabled).
  useEffect(() => {
    const onDoc = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", onDoc);
    return () => document.removeEventListener("keydown", onDoc);
  }, [onClose]);

  // Keep Tab inside the dialog; Escape closes it.
  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Tab" || !box.current) return;
    const f = [...box.current.querySelectorAll<HTMLElement>("button, input, select, a[href], [tabindex='0']")].filter(
      (el) => !el.hasAttribute("disabled") && el.tabIndex !== -1,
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
  }

  // Arrow keys move between sections (the WAI-ARIA tabs pattern).
  function onTabKey(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = TABS[(i + step + TABS.length) % TABS.length];
    setTab(next.id);
    box.current?.querySelector<HTMLElement>(`#set-tab-${next.id}`)?.focus();
  }

  async function toggleNotify(on: boolean) {
    const r = await setNotify(on);
    setNotifyState(r === "on");
    setNotifyNote(
      r === "denied"
        ? "Your browser is blocking notifications from Atlas. Allow them in the browser's site settings, then try again."
        : r === "unsupported"
          ? "This browser cannot show notifications."
          : null,
    );
  }

  const questions = chats.chats.reduce((n, c) => n + c.items.filter((it) => it.kind === "user").length, 0);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} className="modal settings" role="dialog" aria-modal="true" aria-labelledby="settings-h" onKeyDown={onKey}>
        <div className="modal-head">
          <h2 id="settings-h">Settings</h2>
          <button type="button" className="icon-btn" aria-label="Close settings" title="Close" onClick={onClose}>
            <span aria-hidden="true">✕</span>
          </button>
        </div>
        <div className="settings-body">
          <div className="settings-tabs" role="tablist" aria-label="Settings sections" aria-orientation="vertical">
            {TABS.map((t, i) => (
              <button
                key={t.id}
                id={`set-tab-${t.id}`}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                aria-controls="set-panel"
                tabIndex={tab === t.id ? 0 : -1}
                onClick={() => setTab(t.id)}
                onKeyDown={(e) => onTabKey(e, i)}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="settings-panel" id="set-panel" role="tabpanel" aria-labelledby={`set-tab-${tab}`}>
            {tab === "general" && (
              <>
                <div className="set-row">
                  <span id="set-theme">Theme</span>
                  <div className="seg" role="group" aria-labelledby="set-theme">
                    {THEMES.map((t) => (
                      <button key={t.id} type="button" aria-pressed={theme === t.id} onClick={() => onTheme(t.id)}>
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>
                <label className="set-row check">
                  <span>
                    Show answers word by word
                    <span className="set-hint">Turn off to see each answer at once.</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={motion}
                    onChange={(e) => {
                      setMotion(e.target.checked);
                      setMotionState(e.target.checked);
                    }}
                  />
                </label>
              </>
            )}

            {tab === "notifications" && (
              <>
                <label className="set-row check">
                  <span>
                    Tell me when an answer is ready
                    <span className="set-hint">Only when Atlas is in a background tab. The alert never shows the answer.</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={notify}
                    disabled={!notifySupported()}
                    onChange={(e) => void toggleNotify(e.target.checked)}
                  />
                </label>
                {notifyNote && (
                  <p className="set-hint" role="status">
                    {notifyNote}
                  </p>
                )}
              </>
            )}

            {tab === "data" && (
              <>
                <label className="set-row check">
                  <span>
                    Save chats to your account
                    <span className="set-hint">
                      Your chats follow you to other devices. Only you can see them, not even admins. Turn off to keep new
                      chats in this browser tab only (takes effect the next time you sign in).
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={sync}
                    onChange={(e) => {
                      setSync(e.target.checked);
                      setSyncState(e.target.checked);
                    }}
                  />
                </label>
                <div className="set-row">
                  <span>
                    Delete all chats
                    <span className="set-hint">Deletes them here and from your account. This cannot be undone.</span>
                  </span>
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={chats.chats.length === 0}
                    onClick={() => {
                      if (window.confirm("Delete all chats, here and in your account? This cannot be undone.")) {
                        chats.clearAll();
                        focusTab(); // the button is now disabled; keep focus inside the dialog
                      }
                    }}
                  >
                    Delete all chats
                  </button>
                </div>
                <div className="set-row">
                  <span>
                    Documents
                    <span className="set-hint">
                      Atlas answers only from documents your department can read. Remove your uploads on the Documents page.
                    </span>
                  </span>
                </div>
                <div className="set-row">
                  <span>
                    Dictation and read aloud
                    <span className="set-hint">
                      These use your browser&apos;s own speech features. In some browsers (for example Chrome), dictation sends
                      your voice to the browser maker to turn it into text. Atlas never receives the audio.
                    </span>
                  </span>
                </div>
                <div className="set-row">
                  <span>
                    Crash reports
                    <span className="set-hint">
                      If a page breaks, Atlas may send a technical report to find the bug. It never includes your questions,
                      answers, documents or email.
                    </span>
                  </span>
                </div>
              </>
            )}

            {tab === "account" && (
              <>
                <dl className="set-facts">
                  <div>
                    <dt>Name</dt>
                    <dd>{me.display_name}</dd>
                  </div>
                  <div>
                    <dt>Email</dt>
                    <dd>{me.email}</dd>
                  </div>
                  <div>
                    <dt>Role</dt>
                    <dd>{roleLabel}</dd>
                  </div>
                  <div>
                    <dt>Departments</dt>
                    <dd>{me.departments.length ? me.departments.map((d) => d.name).join(", ") : "None yet"}</dd>
                  </div>
                  <div>
                    <dt>Manager</dt>
                    <dd>{me.manager?.display_name ?? "None"}</dd>
                  </div>
                </dl>
                <p className="set-hint">Your admin changes your role, departments and manager.</p>
                <form className="set-password" onSubmit={(e) => void savePassword(e)} noValidate aria-labelledby="set-pw-h">
                  <p className="set-sub" id="set-pw-h">
                    Password
                  </p>
                  <p className="set-hint">
                    Set a password to sign in without waiting for an email link. It also signs you in to the Atlas browser
                    extension.
                  </p>
                  <div className="row row-wide">
                    <div className="field">
                      <label htmlFor="set-pw">New password</label>
                      <input id="set-pw" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
                    </div>
                    <div className="field">
                      <label htmlFor="set-pw2">Type it again</label>
                      <input id="set-pw2" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
                    </div>
                  </div>
                  <p className={pwState.kind === "error" ? "field-error" : "set-hint"} role={pwState.kind === "error" ? "alert" : "status"}>
                    {pwState.text ?? ""}
                  </p>
                  <button type="submit" className="btn btn-primary" disabled={pwState.kind === "saving"}>
                    {pwState.kind === "saving" ? "Saving…" : "Save password"}
                  </button>
                </form>
                <div className="set-row">
                  <span>Sign out of Atlas on this device</span>
                  <button type="button" className="btn" onClick={onSignOut}>
                    Sign out
                  </button>
                </div>
              </>
            )}

            {tab === "local" && (
              <form className="set-password" onSubmit={saveLocal} noValidate aria-labelledby="set-local-h">
                <p className="set-sub" id="set-local-h">
                  Atlas Fixer
                </p>
                <p className="set-hint">
                  Atlas Fixer is a small program on your own laptop that changes code for you in Code mode. It is not part of
                  Atlas and it is not your Atlas login. Its address must be on this computer. The token stays in this browser
                  tab and is never sent to Atlas.
                </p>
                <div className="job-actions">
                  <a className="btn btn-primary" href={pairUrl()}>
                    Connect this laptop
                  </a>
                </div>
                {savedLocalToken() && (
                  <p className="set-hint">
                    Your voice key, calendar, computer control, Teams and phone are set on{" "}
                    <a href={`${savedLocalUrl() || LOCAL_DEFAULT_URL}/setup`} target="_blank" rel="noreferrer">
                      a page on this computer
                    </a>
                    . What you type there never reaches Atlas on the web.
                  </p>
                )}
                <p className="set-hint">
                  Click it while Atlas Fixer is running. It brings you straight back here, connected, with nothing to copy. Or
                  fill in the address and token yourself below.
                </p>
                <div className="row row-wide">
                  <div className="field">
                    <label htmlFor="set-local-url">Address</label>
                    <input
                      id="set-local-url"
                      type="text"
                      inputMode="url"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={LOCAL_DEFAULT_URL}
                      value={lUrl}
                      aria-describedby="set-local-url-hint"
                      onChange={(e) => setLUrl(e.target.value)}
                    />
                    <p className="set-hint" id="set-local-url-hint">
                      Only port 8787 works, on 127.0.0.1 or localhost.
                    </p>
                  </div>
                  <div className="field">
                    <label htmlFor="set-local-token">Token</label>
                    <input
                      id="set-local-token"
                      type="password"
                      autoComplete="off"
                      spellCheck={false}
                      value={lToken}
                      onChange={(e) => setLToken(e.target.value)}
                    />
                  </div>
                </div>
                <p className={lMsg?.kind === "error" ? "field-error" : "set-hint"} role={lMsg?.kind === "error" ? "alert" : "status"}>
                  {lMsg?.text ?? ""}
                </p>
                <div className="job-actions">
                  <button type="submit" className="btn btn-primary">
                    Save
                  </button>
                  <button type="button" className="btn" disabled={lTest.state === "testing"} onClick={() => void testLocal()}>
                    {lTest.state === "testing" ? "Testing…" : "Test connection"}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      clearLocalConfig();
                      setLUrl("");
                      setLToken("");
                      setLTest({ state: "idle" });
                      setLMsg({ kind: "ok", text: "Removed from this browser." });
                    }}
                  >
                    Remove
                  </button>
                </div>
                <div className="local-test" role="status">
                  {lTest.state === "failed" && <p className="field-error">{lTest.text}</p>}
                  {lTest.state === "ok" && lTest.health && (
                    <>
                      <p>
                        Connected. Atlas Fixer version {lTest.health.version}. Offline mode: {lTest.health.offline ? "on" : "off"}.
                      </p>
                      <ul>
                        {lTest.health.engines.map((en) => (
                          <li key={en.id}>
                            {en.id === "ollama" ? "Laptop model (Ollama)" : "Claude"}: {en.available ? "available" : "not available"}
                            {en.available && en.model ? `, model ${en.model}` : ""}
                            {en.available && en.models && en.models.length ? `, installed: ${en.models.join(", ")}` : ""}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              </form>
            )}

            {tab === "usage" && (
              <>
                <dl className="set-facts">
                  <div>
                    <dt>Chats in this tab</dt>
                    <dd>{chats.chats.length}</dd>
                  </div>
                  <div>
                    <dt>Questions in this tab</dt>
                    <dd>{questions}</dd>
                  </div>
                </dl>
                <p className="set-sub">Limits</p>
                <ul className="set-list">
                  <li>10 questions a minute</li>
                  <li>3 answers written by the AI model a day; after that, answers quote your documents</li>
                  <li>5 uploads a minute{me.role === "admin" ? "" : " and 20 documents in total"}</li>
                  <li>Files: .txt, .md, .pdf, .docx, up to 2 MB</li>
                </ul>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
