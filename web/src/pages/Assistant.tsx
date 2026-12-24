import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { LocalSite } from "../api";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";
import { useAbout } from "../lib/about";
import { readLocalConfig } from "../lib/localAgent";
import { checkSites, refreshSites, takeSites, useSites } from "../lib/sites";
import "../pages.css";

const time = (s: number) => new Date(s * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
function line(s: LocalSite): string {
  if (s.up === null) return "Not looked at yet.";
  const at = s.at ? `, looked at ${time(s.at)}` : "";
  return s.up ? `Answered in ${((s.ms ?? 0) / 1000).toFixed(1)} s${at}` : `${s.why.charAt(0).toUpperCase()}${s.why.slice(1)}, since ${time(s.since ?? 0)}${at}`;
}

/** What Jarvis does for this admin: routines, web sites it watches, and what it knows about them. All of it also works by voice. */
export function Assistant() {
  const { api, me } = useApp();
  const about = useAbout(me.id);
  const sites = useSites();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState("");
  const [phrase, setPhrase] = useState("");
  const [steps, setSteps] = useState("");
  const siteForm = useRef<HTMLFormElement>(null);
  const isAdmin = me.role === "admin";
  const ready = !!api.local?.sites && !!readLocalConfig();

  useEffect(() => {
    if (isAdmin && ready) void refreshSites(api).catch(setError);
  }, [api, isAdmin, ready]);

  if (!isAdmin)
    return (
      <main id="main">
        <h1>Assistant</h1>
        <p className="notice notice-forbidden" role="alert">
          The assistant is for admins. You are not allowed to open this page.
        </p>
      </main>
    );

  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main id="main" className="lv-page">
      <h1>Assistant</h1>
      <p className="muted page-lead">Your routines, the web sites Atlas watches for you, and what it knows about you. You can say all of this too.</p>
      {error !== null && <ErrorNotice error={error} />}

      <section className="as-section" aria-labelledby="as-routines">
        <h2 id="as-routines">Routines</h2>
        <p className="muted">A few words that start several things. Say: “When I say good night, lock my computer and pause the music.” Things that could lose your work still ask first.</p>
        {about.routines.length > 0 && (
          <ul className="as-rows">
            {about.routines.map((r) => (
              <li key={r.id}>
                <div>
                  <b>“{r.phrase}”</b>
                  <ol className="as-steps">
                    {r.steps.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ol>
                </div>
                <button type="button" className="btn btn-small" onClick={() => (setPhrase(r.phrase), setSteps(r.steps.join("\n")))} aria-label={`Change the routine ${r.phrase}`}>
                  Change
                </button>
                <button type="button" className="link-btn" onClick={() => about.remove(r.id)} aria-label={`Delete the routine ${r.phrase}`}>
                  Delete
                </button>
              </li>
            ))}
          </ul>
        )}
        <form
          className="card as-form"
          onSubmit={(e) => {
            e.preventDefault();
            const no = about.saveRoutine(phrase, steps.split("\n"));
            setWhy(no);
            if (!no) {
              setPhrase("");
              setSteps("");
            }
          }}
        >
          <div className="field">
            <label htmlFor="as-phrase">When I say</label>
            <input id="as-phrase" required maxLength={60} placeholder="good morning" value={phrase} onChange={(e) => setPhrase(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="as-steps">Atlas does this, one thing per line</label>
            <textarea id="as-steps" required rows={5} maxLength={2000} placeholder={"what's new\nare my sites up\nmy reminders today\nopen Outlook"} value={steps} onChange={(e) => setSteps(e.target.value)} aria-describedby="as-steps-hint" />
            <p id="as-steps-hint" className="hint">Write each line the way you would say it.</p>
          </div>
          {why && (
            <p className="field-error" role="alert">
              {why}
            </p>
          )}
          <button type="submit" className="btn btn-primary">
            Save routine
          </button>
        </form>
      </section>

      <section className="as-section" aria-labelledby="as-sites">
        <h2 id="as-sites">Web sites</h2>
        <p className="muted">Atlas Fixer looks at them from this computer and Atlas tells you when one goes down or comes back. Ask: “Are my sites up?” It works while Atlas Fixer runs.</p>
        {!ready ? (
          <p className="notice notice-warning">
            Atlas Fixer is not connected on this computer. <Link to="/code">Open Code</Link>
          </p>
        ) : (
          <>
            {sites && sites.length > 0 && (
              <>
                <ul className="as-rows">
                  {sites.map((s) => (
                    <li key={s.url}>
                      <span className={`as-state${s.up === null ? "" : s.up ? " as-up" : " as-down"}`}>{s.up === null ? "Not known" : s.up ? "Up" : "Down"}</span>
                      <div>
                        <b>{s.name}</b>
                        <p>{s.url}</p>
                        <p>{line(s)}</p>
                      </div>
                      <button type="button" className="link-btn" disabled={busy} aria-label={`Stop watching ${s.name}`} onClick={() => void act(async () => takeSites(await api.local!.removeSite!(s.name)))}>
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
                <p>
                  <button type="button" className="btn" disabled={busy} onClick={() => void act(() => checkSites(api))}>
                    {busy ? "Looking…" : "Look now"}
                  </button>
                </p>
              </>
            )}
            <form
              ref={siteForm}
              className="card as-form"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void act(async () => {
                  takeSites(await api.local!.addSite!(String(f.get("name") ?? "").trim(), String(f.get("url") ?? "").trim()));
                  siteForm.current?.reset();
                  await checkSites(api);
                });
              }}
            >
              <div className="field">
                <label htmlFor="as-name">Name</label>
                <input id="as-name" name="name" required minLength={2} maxLength={40} placeholder="Talent Pool" />
              </div>
              <div className="field">
                <label htmlFor="as-url">Address</label>
                <input id="as-url" name="url" required maxLength={200} inputMode="url" autoCapitalize="none" placeholder="https://my-site.vercel.app" />
              </div>
              <p className="muted small">Every 5 minutes. A Render service only once an hour, because every look wakes a free one up and uses its free hours.</p>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                Watch it
              </button>
            </form>
          </>
        )}
      </section>

      <section className="as-section" aria-labelledby="as-likes">
        <h2 id="as-likes">What Atlas knows about you</h2>
        <p className="muted">Say: “I prefer charts in rupees.” It is kept in this browser and given to the AI on this computer when Atlas builds an app for you. Write nothing private here; for that, use notes.</p>
        {about.likes.length > 0 && (
          <ul className="as-rows">
            {about.likes.map((l) => (
              <li key={l.id}>
                <div>{l.text}</div>
                <button type="button" className="link-btn" aria-label={`Forget: ${l.text}`} onClick={() => about.remove(l.id)}>
                  Forget
                </button>
              </li>
            ))}
          </ul>
        )}
        <form
          className="card as-form"
          onSubmit={(e) => {
            e.preventDefault();
            const f = e.currentTarget;
            const t = String(new FormData(f).get("like") ?? "").trim();
            if (t && about.addLike(t)) f.reset();
          }}
        >
          <div className="field">
            <label htmlFor="as-like">A preference</label>
            <input id="as-like" name="like" required maxLength={200} placeholder="I prefer charts in rupees" />
          </div>
          <button type="submit" className="btn btn-primary">
            Remember it
          </button>
        </form>
      </section>
    </main>
  );
}
