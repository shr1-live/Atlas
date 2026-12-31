import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { Briefing as BriefingData, LocalProject, LocalSite } from "../api";
import { useApp } from "../context";
import { openHub, usePilot } from "../lib/pilot";
import { useAbout } from "../lib/about";
import { briefingLines, spokenBriefing } from "../lib/briefing";
import { eventTime, useDay } from "../lib/day";
import { checkedLine, refreshProjects, STEPS, stopBuild, useBuilds } from "../lib/builds";
import { linked, useLinked } from "../lib/linked";
import { formatWhen, useNotebook } from "../lib/notebook";
import { setComputer } from "../lib/order";
import { checkSites, refreshSites, takeSites, useSites } from "../lib/sites";
import { openTalk, talkSupported, tellAtlas } from "../lib/talkState";
import { dismissNews, useNews } from "../lib/news";
import { refreshAlerts, useAlerts } from "../lib/watch";
import { IconClose, IconRefresh } from "./Icons";
import { TalkOrb } from "./TalkOrb";
import { TeamList } from "./TeamList";
import { ReadAloudButton } from "./Voice";

/** Rows of "Needs you" before the rest is folded. */
const NEEDS_FIRST = 5;
const quietOrb = () => 0;
export function TalkButton() {
  return (
    <button type="button" className="home-orb" onClick={openTalk}>
      <TalkOrb level={quietOrb} big={false} />
      <span>{talkSupported() ? "Talk to Atlas" : "Tell Atlas"}</span>
    </button>
  );
}

const since = (s: number) => new Date(s * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/**
 * What matters to an admin right now, on the home screen: what needs them, their day, and what they run. There are no forms here:
 * a "+" writes the beginning of the sentence into the one question box, and the person finishes it. The same words work by voice.
 */
export function HomeBoard({ write }: { write: (start: string) => void }) {
  const { api, me } = useApp();
  const alerts = useAlerts();
  const sites = useSites();
  const builds = useBuilds();
  const book = useNotebook(me.id);
  const about = useAbout(me.id);
  const day = useDay();
  const pilot = usePilot();
  const waits = pilot?.prs ?? [];
  const asks = (useNews().filter((n) => n.id.startsWith("pilot-")) ?? []).filter((n) => !waits.some((p) => n.text.startsWith(p.title)));
  const [brief, setBrief] = useState<BriefingData | null>(null);
  /** What was really read, and what could not be. "All quiet" is only said when everything was read. */
  const [read, setRead] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const isLinked = useLinked();

  useEffect(() => {
    const c = new AbortController();
    const mark = (what: string, ok: boolean) => !c.signal.aborted && setRead((r) => ({ ...r, [what]: ok }));
    api.ai.briefing({ signal: c.signal }).then((b) => !c.signal.aborted && (setBrief(b), mark("the documents", true)), () => mark("the documents", false));
    void refreshAlerts(api).then((ok) => mark("the security alerts", ok));
    if (linked()) {
      void refreshSites(api).then(() => mark("your sites", true), () => mark("your sites", false));
      void refreshProjects(api).catch(() => {});
      api.local?.computer?.().then(setComputer, () => {});
    }
    return () => c.abort();
  }, [api, isLinked]);

  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setProblem("");
    await work().catch(() => setProblem("Atlas Fixer did not do that. Is it running on this computer?"));
    setBusy(false);
  };
  const [allNeeds, setAllNeeds] = useState(false);
  const lines = brief ? briefingLines(brief) : [];
  const down = (sites ?? []).filter((s) => s.up === false);
  const fine = (sites ?? []).filter((s) => s.up !== false);
  const now = Date.now();
  const built = useNews().filter((n) => n.id.startsWith("build-")); // an app that is ready, or was not built
  const missing = Object.keys(read).filter((k) => !read[k]);
  const nothing = read["the documents"] && read["the security alerts"] && (!isLinked || read["your sites"]) && !built.length && !waits.length && !asks.length && !alerts.length && !down.length && !lines.length;

  // Most urgent first. An alert or a site that is down is never folded away.
  const first = Math.max(NEEDS_FIRST, Math.min(alerts.length, 3) + down.length);
  const needs = [
    ...alerts.slice(0, 3).map((a) => (
      <li key={a.id} className="is-hot">
        <Link to="/admin/security">{a.text}</Link>
      </li>
    )),
    ...down.map((s) => (
      <li key={s.url} className="is-hot">
        <span>
          <b>{s.name} is down.</b> {s.why.charAt(0).toUpperCase() + s.why.slice(1)}
          {s.since ? `, since ${since(s.since)}` : ""}.
        </span>
        <button type="button" className="board-link" disabled={busy} onClick={() => void act(() => checkSites(api, s.name))}>
          Look again
        </button>
      </li>
    )),
    ...built.map((n) => (
      <li key={n.id} className={n.project ? undefined : "is-warm"}>
        <span>{n.text.charAt(0).toUpperCase() + n.text.slice(1)}</span>
        {n.project && (
          <button type="button" className="board-link" disabled={busy} onClick={() => void act(() => api.local!.openProject!(n.project!).then(() => dismissNews(n.id)))}>
            Open it
          </button>
        )}
        <button type="button" className="board-x" aria-label="Close this message" title="Close" onClick={() => dismissNews(n.id)}>
          <IconClose size={14} />
        </button>
      </li>
    )),
    ...waits.slice(0, 3).map((p) => (
      <li key={p.url}>
        <a href={p.url} target="_blank" rel="noreferrer">
          {p.title}: Atlas made a pull request for {p.repo}. Read it, then merge it.
        </a>
      </li>
    )),
    ...asks.map((n) => (
      <li key={n.id} className="is-warm">
        <span>{n.text}</span>
        <button type="button" className="board-x" aria-label="Close this message" title="Close" onClick={() => dismissNews(n.id)}>
          <IconClose size={14} />
        </button>
      </li>
    )),
    ...lines.map((l) => (
      <li key={l.text} className={l.kind === "flag" || l.kind === "late" ? "is-warm" : undefined}>
        <Link to={l.to}>{l.text}</Link>
      </li>
    )),
  ];

  return (
    <div className="board">
      <p className="board-all">
        <button type="button" onClick={() => openHub("all")}>
          Everything Atlas can do
        </button>
        <Link to="/documents">Add a document</Link>
        <button type="button" onClick={() => write("Build me a ")}>
          Build an app
        </button>
      </p>
      {builds.building && (
        <section className="board-build" aria-label="Being built">
          <h3>
            {builds.building.title}
            <span role="status">
              {STEPS[builds.building.step] ?? "Starting"}, {Math.floor(builds.building.seconds / 60)} min
            </span>
          </h3>
          <TeamList agents={builds.building.agents} />
          <button type="button" className="board-link" disabled={busy} onClick={() => void act(() => stopBuild(api))}>
            Stop building
          </button>
        </section>
      )}
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}

      <section className="board-col" aria-labelledby="b-needs">
        <h3 id="b-needs">
          Needs you {brief && <ReadAloudButton text={spokenBriefing(brief)} />}
        </h3>
        {missing.length > 0 && <p className="board-calm">I could not check {missing.join(" and ")}.</p>}
        {nothing && <p className="board-calm">Nothing. All quiet.</p>}
        <ul className="board-needs" id="b-needs-list">
          {allNeeds ? needs : needs.slice(0, first)}
        </ul>
        {needs.length > first && (
          <button type="button" className="board-link" aria-expanded={allNeeds} aria-controls="b-needs-list" onClick={() => setAllNeeds((v) => !v)}>
            {allNeeds ? "Show less" : `Show all ${needs.length}`}
          </button>
        )}
      </section>

      <section className="board-col" aria-labelledby="b-day">
        <h3 id="b-day">Your day</h3>
        {about.routines.length > 0 && (
          <ul className="board-runs" aria-label="Routines">
            {about.routines.map((r) => (
              <li key={r.id}>
                <button type="button" title={r.steps.join(", ")} onClick={() => tellAtlas(r.phrase)}>
                  {r.phrase.charAt(0).toUpperCase() + r.phrase.slice(1)}
                </button>
                <button type="button" className="board-x" aria-label={`Delete the routine ${r.phrase}`} title="Delete" onClick={() => about.remove(r.id)}>
                  <IconClose size={14} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {day?.on && !day.events.length && !day.missed && <p className="board-calm">No meetings today.</p>}
        {!!day?.missed && <p className="board-calm">{day.missed === 1 ? "One entry" : `${day.missed} entries`} of your calendar could not be read.</p>}
        <ul>
          {(day?.events ?? []).slice(0, 6).map((e, i) => (
            <li key={`${e.start}-${i}`} className={!e.all_day && (e.end ?? e.start ?? 0) * 1000 < now ? "is-past" : undefined}>
              <span>
                {e.what}
                <small>
                  {eventTime(e)}
                  {e.where && !/^https?:/.test(e.where) && `, ${e.where}`}
                </small>
              </span>
            </li>
          ))}
          {book.reminders.slice(0, 5).map((r) => (
            <Row key={r.id} label={`Delete the reminder ${r.what}`} onRemove={() => book.remove(r.id)} hot={r.at <= now}>
              {r.what}
              <small>{r.at <= now ? "Now" : formatWhen(r.at)}</small>
            </Row>
          ))}
          {book.notes.slice(-4).map((n) => (
            <Row key={n.id} label={`Delete the note ${n.text}`} onRemove={() => book.remove(n.id)}>
              {n.text}
              <small>Note</small>
            </Row>
          ))}
          {about.likes.slice(-4).map((l) => (
            <Row key={l.id} label={`Forget: ${l.text}`} onRemove={() => about.remove(l.id)}>
              {l.text}
              <small>Atlas uses this when it builds for you</small>
            </Row>
          ))}
        </ul>
        <p className="board-add">
          <button type="button" onClick={() => write("Remind me at 5 pm to ")}>Reminder</button>
          <button type="button" onClick={() => write("When I say good morning, ")}>Routine</button>
          <button type="button" onClick={() => write("I prefer ")}>Preference</button>
          <button type="button" onClick={() => write("Write a mail to ")}>Mail</button>
        </p>
      </section>

      <section className="board-col" aria-labelledby="b-yours">
        <h3 id="b-yours">
          What you run
          {fine.length + down.length > 0 && (
            <button type="button" className="icon-btn" aria-label="Look at all sites now" title="Look at all sites now" disabled={busy} onClick={() => void act(() => checkSites(api))}>
              <IconRefresh size={16} />
            </button>
          )}
        </h3>
        {isLinked ? (
          <>
            <ul>
              {[...down, ...fine].map((s) => (
                <Row key={s.url} label={`Stop watching ${s.name}`} onRemove={() => void act(async () => takeSites(await api.local!.removeSite!(s.name)))} dot={s.up}>
                  <a href={s.url} target="_blank" rel="noreferrer">
                    {s.name}
                  </a>
                  <small>{siteLine(s)}</small>
                </Row>
              ))}
              {(builds.projects ?? []).slice(0, 5).map((p) => (
                <AppRow key={p.name} p={p} write={write} act={act} locked={!!builds.building} />
              ))}
            </ul>
            {pilot && (
              <p className="board-pilot">
                <i className={`board-dot${pilot.on ? " is-up" : ""}`} aria-hidden="true" />
                <span>
                  Self-repair is {pilot.on ? "on" : "off"}
                  <small>{pilot.doing ? `Working on: ${pilot.doing}` : pilot.on ? `${pilot.projects.length} ${pilot.projects.length === 1 ? "project" : "projects"}, ${pilot.used_today} of ${pilot.per_day} jobs today` : "Atlas can look after your projects by itself"}</small>
                </span>
                <button type="button" className="board-link" onClick={() => openHub("repair")}>
                  {pilot.on ? "Open" : "Set it up"}
                </button>
              </p>
            )}
            <p className="board-add">
              <button type="button" onClick={() => write("Watch ")}>Web site</button>
              <button type="button" onClick={() => write("Build me a ")}>App</button>
            </p>
          </>
        ) : (
          <p className="board-calm small">
            Your sites and your own apps show here when this computer is connected. <Link to="/code">Connect it</Link>
          </p>
        )}
      </section>
    </div>
  );
}

const siteLine = (s: LocalSite) => (s.up === null ? "Not looked at yet" : s.up ? `Up, ${((s.ms ?? 0) / 1000).toFixed(1)} s` : "Down");

function Row({ children, label, onRemove, hot, dot }: { children: React.ReactNode; label: string; onRemove: () => void; hot?: boolean; dot?: boolean | null }) {
  return (
    <li className={hot ? "is-hot" : undefined}>
      {dot !== undefined && <i className={`board-dot${dot === null ? "" : dot ? " is-up" : " is-down"}`} aria-hidden="true" />}
      <span>{children}</span>
      <button type="button" className="board-x" aria-label={label} title="Remove" onClick={onRemove}>
        <IconClose size={14} />
      </button>
    </li>
  );
}

function AppRow({ p, write, act, locked }: { p: LocalProject; write: (s: string) => void; act: (w: () => Promise<unknown>) => Promise<void>; locked: boolean }) {
  const { api } = useApp();
  const [png, setPng] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    api.local?.projectPicture?.(p.name).then((x) => on && setPng(x), () => {});
    return () => {
      on = false;
    };
  }, [api, p.name, p.at]);
  return (
    <li className="board-app">
      <button type="button" className="board-open" aria-label={`Open ${p.title}`} onClick={() => void act(() => api.local!.openProject!(p.name))}>
        {png ? <img src={`data:image/png;base64,${png}`} alt="" /> : <span className="board-thumb" aria-hidden="true" />}
        <span>
          {p.title}
          <small>{p.problems.length ? checkedLine(p.checks, p.problems) : p.checks.tests ? `${p.checks.tests} tests passed` : "App"}</small>
        </span>
      </button>
      <details>
        <summary aria-label={`More for ${p.title}`}>More</summary>
        <div>
          <p>{checkedLine(p.checks, p.problems)}</p>
          {p.problems.map((x) => (
            <p key={x}>{x}</p>
          ))}
          <button type="button" className="board-link" disabled={locked} onClick={() => write(`In the ${p.title}, `)}>
            Change it
          </button>
          <button type="button" className="board-link" disabled={locked} onClick={() => tellAtlas(`Undo the last change in the ${p.title}`)}>
            Undo last change
          </button>
          <button type="button" className="board-link" onClick={() => void act(() => api.local!.openProject!(p.name, true))}>
            Open folder
          </button>
        </div>
      </details>
    </li>
  );
}
