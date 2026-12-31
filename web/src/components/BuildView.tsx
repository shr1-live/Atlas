import { useEffect, useState } from "react";
import { ApiError, isAbort, type LocalJobEvent, type TeamAgent } from "../api";
import { useApp } from "../context";
import { checkedLine, notBuilt, recordEnd, STEPS, useBuilds, type BuildEnd } from "../lib/builds";
import { linked, useLinked, viaServer } from "../lib/linked";
import { dismissNews } from "../lib/news";
import { IconCheckSmall, IconSpinner } from "./Icons";
import { TeamList } from "./TeamList";

/** What Atlas Fixer told about one build so far. It tells everything again from the start to whoever asks. */
interface Feed {
  steps: { name: string; status: string }[];
  team: TeamAgent[];
  files: string[];
  text: string;
  check: { passed: boolean; output_tail: string } | null;
}
const EMPTY: Feed = { steps: [], team: [], files: [], text: "", check: null };
const TEXT_MAX = 2000;
const RETRIES = 5;

function apply(f: Feed, e: LocalJobEvent): Feed {
  switch (e.type) {
    case "step": {
      const step = { name: String(e.name), status: e.status };
      return { ...f, steps: f.steps.some((s) => s.name === step.name) ? f.steps.map((s) => (s.name === step.name ? step : s)) : [...f.steps, step] };
    }
    case "team":
      return { ...f, team: Array.isArray(e.agents) ? e.agents : f.team };
    case "file":
      return e.action === "read" || f.files.includes(e.path) ? f : { ...f, files: [...f.files, e.path].slice(-60) };
    case "token":
      return { ...f, text: (f.text + e.text).slice(-TEXT_MAX) };
    case "test":
      return { ...f, check: { passed: e.passed, output_tail: e.output_tail } };
    default:
      return f;
  }
}

/** The end of a build, from the events that close its job. */
function ending(e: LocalJobEvent, title: string): BuildEnd | null {
  if (e.type === "error") return { failed: e.code === "cancelled" ? `${title} was stopped.` : notBuilt(title, e.message) };
  if (e.type !== "done") return null;
  const d = e as unknown as Partial<Extract<BuildEnd, { project: string }>>; // a build's "done" carries its result
  return d.project ? { title: d.title || title, project: d.project, checks: d.checks ?? { tests: null, browser: null }, problems: d.problems ?? [] } : null;
}

function useFeed(buildId: string, title: string): { feed: Feed; gone: boolean } {
  const { api } = useApp();
  const isLinked = useLinked();
  const [feed, setFeed] = useState(EMPTY);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    const local = api.local;
    if (!local?.streamEvents || !linked() || viaServer()) return; // a phone has no live stream: the polled status shows
    const c = new AbortController();
    let wait: number | undefined;
    setFeed(EMPTY);
    setGone(false);
    void (async () => {
      let applied = 0;
      for (let tries = 0; tries <= RETRIES && !c.signal.aborted; tries++) {
        let seen = 0;
        let over = false;
        const before = applied;
        try {
          await local.streamEvents(
            buildId,
            (e) => {
              if (++seen <= applied || c.signal.aborted) return; // after a reconnect the same ones come again
              applied = seen;
              const end = ending(e, title);
              if (end) {
                over = true;
                recordEnd(buildId, end);
              }
              setFeed((f) => apply(f, e));
            },
            { signal: c.signal },
          );
        } catch (err) {
          if (isAbort(err)) return;
          if (err instanceof ApiError && err.status === 404) return setGone(true);
        }
        if (over) return;
        if (applied > before) tries = 0;
        await new Promise((r) => (wait = window.setTimeout(r, 1000 * (tries + 1))));
      }
    })();
    return () => {
      c.abort();
      window.clearTimeout(wait);
    };
  }, [api, buildId, title, isLinked]);
  return { feed, gone };
}

/** One build inside its own chat: each step, each agent and each file while it is made, then the result. */
export function BuildView({ buildId, title }: { buildId: string; title: string }) {
  const { api } = useApp();
  const builds = useBuilds();
  const { feed, gone } = useFeed(buildId, title);
  const [problem, setProblem] = useState("");
  const end = builds.ends[buildId];
  const live = !end && builds.building?.id === buildId ? builds.building : null;
  const step = live?.step || [...feed.steps].reverse().find((s) => s.status === "running")?.name || "";
  const status = end
    ? "failed" in end
      ? end.failed
      : `${end.title} is ready. ${checkedLine(end.checks, end.problems)}`
    : gone
      ? "Atlas Fixer no longer has this job. It may have been restarted. Say: my apps."
      : live
        ? `${STEPS[step] ?? "Starting"}, ${Math.floor(live.seconds / 60)} min`
        : (STEPS[step] ?? "Waiting for news from Atlas Fixer");
  const team = live?.agents.length ? live.agents : feed.team;
  return (
    <article className="msg msg-atlas code-job" aria-label="App being built" aria-busy={!end && !gone ? true : undefined}>
      <p className="code-job-task">
        <span className="chip">App</span> {title}
      </p>
      <p role="status">{status}</p>
      {end && "project" in end && !viaServer() && (
        <button
          type="button"
          className="btn btn-small"
          onClick={() =>
            void api.local!.openProject!(end.project).then(
              () => (setProblem(""), dismissNews(`build-${buildId}`)),
              (e: unknown) => setProblem(e instanceof ApiError && e.message ? e.message : "Atlas Fixer did not open it. Is it running on this computer?"),
            )
          }
        >
          Open it
        </button>
      )}
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
      {!end && <TeamList agents={team} />}
      {feed.steps.length > 0 && (
        <ol className="job-steps" aria-label="Steps">
          {feed.steps.map((s) => (
            <li key={s.name} className={`job-step job-step-${s.status}`}>
              <span className="job-step-icon" aria-hidden="true">
                {s.status === "running" && !end ? <IconSpinner size={16} /> : s.status === "done" ? <IconCheckSmall size={16} /> : <span className="job-dot" />}
              </span>
              <span>{STEPS[s.name] ?? s.name}</span>
              <span className="job-step-state">{s.status === "running" ? (end ? "Stopped" : "Now") : s.status === "done" ? "Done" : "Did not pass"}</span>
            </li>
          ))}
        </ol>
      )}
      {feed.files.length > 0 && (
        <>
          <h3 className="job-h">Files written</h3>
          <ul className="job-activity" aria-label="Files written">
            {feed.files.map((f) => (
              <li key={f} className="job-act">
                <code>{f}</code>
              </li>
            ))}
          </ul>
        </>
      )}
      {!end && feed.text.trim() && (
        <div className="job-live" aria-hidden="true">
          <p className="job-live-h">Atlas Fixer</p>
          <p className="job-live-text">{feed.text.trim()}</p>
        </div>
      )}
      {feed.check && !feed.check.passed && (
        <details>
          <summary>What did not pass</summary>
          <p className="small">{feed.check.output_tail}</p>
        </details>
      )}
    </article>
  );
}
