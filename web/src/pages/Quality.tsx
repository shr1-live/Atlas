import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ApiError, type Defect, type DefectFull, type DefectStatus, type DefectStep, type QaComputer, type QaOverview, type QaProject, type QaProjectFull, type QaQuestion } from "../api";
import { ErrorNotice } from "../components/ErrorNotice";
import { ComputerState, DefectCard, Place, ProjectForm, ReportForm, SetupLink, TryList, WatchState } from "../components/QualityParts";
import { Back, History, NoNames, Outcome, PersonSelect, Who } from "../components/Work";
import { useApp } from "../context";
import { bySeverity, foundWords, moves, openCount, pullLink, REVIEW, SEVERITY, STATUS, watchState, WAY } from "../lib/quality";
import { ago, notReady, useAct, useLive, usePeople, useReturn, useSeenRev, type Act, type People } from "../lib/work";
import "../pages.css";
import "../work.css";

const Loading = ({ what, error, again, back }: { what: string; error: unknown; again: () => void; back?: boolean }) => (
  <main id="main" className="lv-page">
    {back && <Back to="/quality">Quality</Back>}
    {error !== null ? (
      <ErrorNotice error={error} message={notReady(error, "Quality")} onRetry={error instanceof ApiError && error.status === 404 ? undefined : again} />
    ) : (
      <p role="status">Loading {what}</p>
    )}
  </main>
);

const LimitNote = () => <p className="muted small">An AI reads the code. It can miss a defect or report one that is none, so a person always tests and decides.</p>;

// ---------- the overview ----------
/** How a project gets onto this page, and why one of the list is not there. */
function HowToAdd({ data }: { data: QaOverview }) {
  return (
    <>
      <ol className="qa-how">
        <li>Start Atlas Fixer on the computer that has the code.</li>
        <li>
          On that computer, open the <SetupLink /> and write the project with its address on GitHub into the list “Projects for Quality and for repairs from a chat”.
        </li>
        <li>Come back to this page. The project shows up here within a minute, and you choose the QA person.</li>
      </ol>
      {!data.connected && <p className="notice notice-warning">This server has no key for a computer yet, so no computer can connect. Set ATLAS_FIXER_KEY on the server and in Atlas Fixer first.</p>}
    </>
  );
}

function ProjectCard({ p, people, computer }: { p: QaProject; people: People; computer: QaComputer }) {
  const fixing = p.counts.fixing + p.counts.fix_ready + p.counts.checking;
  return (
    <li className="card qa-project">
      <div className="wk-head">
        <h2>
          <Link to={`/quality/project/${p.id}`}>{p.name}</Link>
        </h2>
        <p className="muted small">{p.repo}</p>
      </div>
      {p.state === "reading" ? (
        <p>
          <span className="chip chip-processing">Atlas reads the project</span>
        </p>
      ) : (
        <p className="qa-about">{p.notes?.about || "Atlas could not read this project yet."}</p>
      )}
      <ul className="qa-counts" aria-label={`Defects of ${p.name}`}>
        <li className={p.counts.found ? "qa-hot" : undefined}>
          <b>{p.counts.found}</b> <span>found</span>
        </li>
        <li>
          <b>{fixing}</b> <span>being fixed</span>
        </li>
        <li className={p.counts.ready ? "qa-go" : undefined}>
          <b>{p.counts.ready}</b> <span>ready for QA</span>
        </li>
      </ul>
      <div className="wk-facts">
        {watchState(p, computer) !== "ok" && <span className="chip chip-warning">New merges are not seen</span>}
        {people.gone(p.qa_user) && <span className="chip chip-warning">No QA person</span>}
        {p.high > 0 && <span className="chip chip-failed">{p.high} high</span>}
        {p.to_review > 0 && <span className="chip chip-processing">{p.to_review === 1 ? "1 merge is being reviewed" : `${p.to_review} merges are being reviewed`}</span>}
        <span className="muted small">
          QA: {people.name(p.qa_user) === "You" ? "you" : people.name(p.qa_user)}. {p.looked_at ? `Looked for merges ${ago(p.looked_at)}.` : "Not looked for merges yet."}
        </span>
      </div>
    </li>
  );
}

/** All projects whose merges Atlas reviews. */
export function Quality() {
  const { api, me } = useApp();
  const people = usePeople();
  const { data, error, again } = useLive(
    useCallback(() => api.ai.quality.overview(), [api]),
    (d) => (d?.projects.some((p) => p.state === "reading" || p.to_review > 0) ? 10 : 30),
  );
  const a = useAct(again);
  const [adding, setAdding] = useState(false);
  const ret = useReturn();
  if (!data) return <Loading what="your projects" error={error} again={() => void again()} />;
  const admin = me.role === "admin";
  return (
    <main id="main" className="lv-page">
      <div className="page-head">
        <h1>Quality</h1>
        {admin && !adding && data.offers.length > 0 && (
          <button ref={ret.btn} type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
            Add a project
          </button>
        )}
      </div>
      <p className="muted page-lead">When a pull request is merged, Atlas reviews the change, tells the QA person what to test, and follows every defect until QA closes it.</p>
      <ComputerState state={data.computer} />
      <Outcome a={a} />
      {adding && (
        <section className="card" aria-labelledby="qa-add">
          <h2 id="qa-add">Add a project</h2>
          <ProjectForm offers={data.offers} people={people} a={a} onEnd={() => setAdding(false)} onCancel={() => (ret.back(), setAdding(false))} />
        </section>
      )}
      {data.projects.length > 0 ? (
        <ul className="qa-projects">
          {data.projects.map((p) => (
            <ProjectCard key={p.id} p={p} people={people} computer={data.computer} />
          ))}
        </ul>
      ) : (
        !adding && (
          <div className="empty-state">
            <h2>No project yet</h2>
            <p className="muted">{admin ? (data.offers.length > 0 ? "Press Add a project, and choose who tests it." : "") : "An admin adds a project and puts you in it."}</p>
          </div>
        )
      )}
      {admin && data.refused.length > 0 && (
        <section className="notice notice-warning" aria-labelledby="qa-refused">
          <h2 id="qa-refused" className="notice-title">
            The computer cannot use these projects
          </h2>
          <ul>
            {data.refused.map((r) => (
              <li key={r.repo}>
                <b>{r.repo}</b>: {r.why}
              </li>
            ))}
          </ul>
        </section>
      )}
      {admin &&
        !adding &&
        (data.offers.length === 0 ? (
          <section className="card" aria-labelledby="qa-how">
            <h2 id="qa-how">Add {data.projects.length ? "another" : "your first"} project</h2>
            <HowToAdd data={data} />
          </section>
        ) : (
          <details className="card wk-more">
            <summary>A project is missing here?</summary>
            <HowToAdd data={data} />
          </details>
        ))}
      <LimitNote />
    </main>
  );
}

// ---------- one project ----------
const BOARD: { label: string; none: string; has: DefectStatus[] }[] = [
  { label: "Found", none: "Nothing waits for a decision.", has: ["found"] },
  { label: "Being fixed", none: "No fix is under way.", has: ["fixing", "fix_ready", "checking"] },
  { label: "Ready for QA", none: "Nothing to test now.", has: ["ready"] },
  { label: "Finished", none: "Nothing finished yet.", has: ["closed", "rejected"] },
];
type Tab = "defects" | "reviews" | "ask" | "about" | "people";

function DefectBoard({ p, people }: { p: QaProjectFull; people: People }) {
  const [all, setAll] = useState(false);
  return (
    <div className="wk-board qa-board">
      {BOARD.map((c, i) => {
        const list = p.defects.filter((d) => c.has.includes(d.status)).sort(bySeverity);
        const short = c.has.includes("closed") && !all ? list.slice(0, 5) : list;
        return (
          <section key={c.label} className="wk-col" aria-labelledby={`qa-col-${i}`}>
            <h2 id={`qa-col-${i}`}>
              {c.label} <span className="wk-n">{list.length}</span>
            </h2>
            {list.length === 0 ? (
              <p className="muted small">{c.none}</p>
            ) : (
              <ul className="wk-cards">
                {short.map((d) => (
                  <DefectCard key={d.id} d={d} people={people} />
                ))}
              </ul>
            )}
            {short.length < list.length && (
              <button type="button" className="btn btn-small" onClick={() => setAll(true)}>
                Show all {list.length}
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
}

function Reviews({ p }: { p: QaProjectFull }) {
  if (p.reviews.length === 0)
    return (
      <div className="empty-state">
        <h2>No merge yet</h2>
        <p className="muted">Atlas reviews every pull request that is merged into {p.branch} from now on.</p>
      </div>
    );
  return (
    <ul className="gap-list">
      {p.reviews.map((r) => (
        <li key={r.id} className="gap">
          <div className="gap-text">
            <p className="gap-q">
              <Link to={`/quality/review/${r.id}`}>
                #{r.pr} {r.title}
              </Link>
            </p>
            <p className="muted small">
              Merged {ago(r.merged_at)}
              {r.author && ` by ${r.author}`}
            </p>
          </div>
          <span className={r.status === "done" && r.defects > 0 ? "chip chip-warning" : REVIEW[r.status].chip}>{foundWords(r, r.defects)}</span>
        </li>
      ))}
    </ul>
  );
}

function Answer({ q, p, people }: { q: QaQuestion; p: QaProject; people: People }) {
  return (
    <li className="card qa-answer">
      <h3>{q.question}</h3>
      <p className="muted small">
        {people.name(q.by_user)}, {ago(q.created_at)}
      </p>
      {q.status === "done" ? (
        <>
          <p className="wk-words">{q.answer || "There was no answer."}</p>
          {!!q.places?.length && (
            <p className="wk-facts">
              <span className="muted small">From:</span>
              {q.places.map((x, i) => (
                <Place key={i} repo={p.repo} branch={p.branch} file={x.file} line={x.line} />
              ))}
            </p>
          )}
        </>
      ) : q.status === "failed" ? (
        <p>{q.trouble || "The computer could not answer this."}</p>
      ) : (
        <p role="status">{q.status === "taken" ? "Atlas reads the code for this" : "Waits for the computer"}</p>
      )}
    </li>
  );
}

function AskProject({ p, people }: { p: QaProjectFull; people: People }) {
  const { api } = useApp();
  const { data, error, again } = useLive(
    useCallback(() => api.ai.quality.questions(p.id), [api, p.id]),
    (d) => (d?.some((q) => q.status === "waiting" || q.status === "taken") ? 5 : 0),
  );
  const a = useAct(again);
  const [text, setText] = useState("");
  const ask = (e: FormEvent) => {
    e.preventDefault();
    const words = text.trim();
    if (words.length >= 5) void a.act(() => api.ai.quality.ask(p.id, words), "Asked. The computer with the code answers in about a minute.").then((ok) => ok && setText(""));
  };
  return (
    <div className="wk-stack">
      <form className="card todo-form" onSubmit={ask}>
        <label className="field todo-title">
          <span>Ask about this project</span>
          <input value={text} maxLength={500} placeholder="What happens when a request is refused?" onChange={(e) => setText(e.target.value)} />
        </label>
        <button type="submit" className="btn btn-primary" disabled={a.busy || text.trim().length < 5}>
          Ask
        </button>
      </form>
      <Outcome a={a} />
      {error !== null && <ErrorNotice error={error} onRetry={() => void again()} />}
      {data && (
        <ul className="cards">
          {data.map((q) => (
            <Answer key={q.id} q={q} p={p} people={people} />
          ))}
        </ul>
      )}
      {data?.length === 0 && <p className="muted">Nobody asked anything yet. The answer comes from the code itself and names the files.</p>}
    </div>
  );
}

function About({ p, a }: { p: QaProjectFull; a: Act }) {
  const { api } = useApp();
  const n = p.notes;
  return (
    <section className="card wk-stack" aria-labelledby="qa-about">
      <h2 id="qa-about">What Atlas knows about this project</h2>
      {p.state === "reading" && <p role="status">Atlas reads the project now. This takes a few minutes.</p>}
      {p.state === "failed" && <p className="notice notice-warning">{p.trouble || "Atlas could not read the project."}</p>}
      {n && (
        <>
          <p className="wk-words">{n.about}</p>
          {n.areas.length > 0 && (
            <div>
              <h3>Parts</h3>
              <ul className="qa-areas">
                {n.areas.map((x) => (
                  <li key={x.name}>
                    <b>{x.name}</b>
                    <p>{x.what}</p>
                    <p className="wk-facts">
                      {x.files.map((f) => (
                        <Place key={f} repo={p.repo} branch={p.branch} file={f} />
                      ))}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {n.risks.length > 0 && (
            <div>
              <h3>Where mistakes are likely</h3>
              <ul>
                {n.risks.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </div>
          )}
          {n.tests && (
            <div>
              <h3>Tests</h3>
              <p>{n.tests}</p>
            </div>
          )}
          {n.stack.length > 0 && (
            <ul className="chips" aria-label="Made with">
              {n.stack.map((s) => (
                <li key={s} className="chip">
                  {s}
                </li>
              ))}
            </ul>
          )}
          <p className="muted small">
            Read {p.notes_at ? ago(p.notes_at) : ""}
            {n.commit && `, version ${n.commit.slice(0, 7)}`}
            {n.files !== null && `, ${n.files} files`}. Written by an AI from the code.
          </p>
        </>
      )}
      {p.my_role !== "member" && p.state !== "reading" && (
        <div className="document-actions">
          <button type="button" className="btn" disabled={a.busy} onClick={() => void a.act(() => api.ai.quality.readAgain(p.id), "Atlas reads the project again.")}>
            Read the project again
          </button>
        </div>
      )}
    </section>
  );
}

function ProjectPeople({ p, people, a }: { p: QaProjectFull; people: People; a: Act }) {
  const { api } = useApp();
  const navigate = useNavigate();
  const [mode, setMode] = useState<"show" | "edit" | "remove">("show");
  const last = useRef<"edit" | "remove">("edit");
  const ret = useReturn();
  const open = (to: "edit" | "remove") => {
    last.current = to;
    setMode(to);
  };
  const cancel = () => {
    ret.back();
    setMode("show");
  };
  return (
    <section className="card wk-stack" aria-labelledby="qa-people">
      <h2 id="qa-people">People</h2>
      {mode === "edit" ? (
        <ProjectForm project={p} people={people} a={a} onEnd={() => setMode("show")} onCancel={cancel} />
      ) : (
        <>
          <dl className="lv-facts">
            <div>
              <dt>QA person</dt>
              <dd>
                <Who id={p.qa_user} people={people} />
              </dd>
            </div>
            <div>
              <dt>Also in the project</dt>
              <dd className="wk-facts">{p.members.length ? p.members.map((m) => <Who key={m} id={m} people={people} />) : "Nobody"}</dd>
            </div>
          </dl>
          {p.my_role === "admin" &&
            (mode === "remove" ? (
              <div className="document-actions">
                <span>Take {p.name} out of Quality? Its reviews and defects are deleted here. The code on GitHub is not touched.</span>
                <button type="button" className="btn btn-danger" autoFocus disabled={a.busy} onClick={() => void a.act(() => api.ai.quality.removeProject(p.id), "Removed.").then((ok) => ok && navigate("/quality"))}>
                  Yes, remove
                </button>
                <button type="button" className="btn" onClick={cancel}>
                  Keep it
                </button>
              </div>
            ) : (
              <div className="document-actions">
                <button ref={last.current === "edit" ? ret.btn : undefined} type="button" className="btn" onClick={() => open("edit")}>
                  Change people or name
                </button>
                <button ref={last.current === "remove" ? ret.btn : undefined} type="button" className="btn" onClick={() => open("remove")}>
                  Remove project
                </button>
              </div>
            ))}
        </>
      )}
    </section>
  );
}

/** Each page starts anew for another id: an open form, or the question before something is deleted, must not move on to it. */
export function QualityProject() {
  const { id = "" } = useParams();
  return <OneProject key={id} id={id} />;
}
export function QualityReview() {
  const { id = "" } = useParams();
  return <OneReview key={id} id={id} />;
}
export function QualityDefect() {
  const { id = "" } = useParams();
  return <OneDefect key={id} id={id} />;
}

function OneProject({ id }: { id: string }) {
  const { api } = useApp();
  const people = usePeople();
  const { data: p, error, again } = useLive(
    useCallback(() => api.ai.quality.project(id), [api, id]),
    (d) => (moves(d) ? 8 : 30),
  );
  const a = useAct(again);
  const [params, setParams] = useSearchParams();
  const [reporting, setReporting] = useState(false);
  const ret = useReturn();
  if (!p) return <Loading what="the project" error={error} again={() => void again()} back />;
  const tabs: [Tab, string, number?][] = [
    ["defects", "Defects", openCount(p)],
    ["reviews", "Merges", p.reviews.length],
    ["ask", "Ask the project"],
    ["about", "About"],
    ["people", "People"],
  ];
  const tab = tabs.find(([t]) => t === params.get("show"))?.[0] ?? "defects";
  return (
    <main id="main" className="lv-page">
      <Back to="/quality">Quality</Back>
      <div className="page-head">
        <div>
          <h1>{p.name}</h1>
          <a href={`https://github.com/${p.repo}`} target="_blank" rel="noopener noreferrer">
            {p.repo}
            <span className="sr-only"> (opens GitHub)</span>
          </a>
        </div>
        {!reporting && (
          <button ref={ret.btn} type="button" className="btn" onClick={() => setReporting(true)}>
            Report a defect
          </button>
        )}
      </div>
      <ComputerState state={p.computer} />
      <WatchState p={p} computer={p.computer} people={people} />
      <Outcome a={a} />
      {reporting && <ReportForm a={a} onSend={(d) => a.act(() => api.ai.quality.report(p.id, d), `Reported: ${d.title}`)} onEnd={() => setReporting(false)} onCancel={() => (ret.back(), setReporting(false))} />}
      <div className="seg" role="group" aria-label="What to show">
        {tabs.map(([t, label, n]) => (
          <button key={t} type="button" aria-pressed={tab === t} onClick={() => setParams(t === "defects" ? {} : { show: t }, { replace: true })}>
            {label}
            {n !== undefined && <span className="wk-n"> {n}</span>}
          </button>
        ))}
      </div>
      {tab === "defects" && <DefectBoard p={p} people={people} />}
      {tab === "reviews" && <Reviews p={p} />}
      {tab === "ask" && <AskProject p={p} people={people} />}
      {tab === "about" && <About p={p} a={a} />}
      {tab === "people" && <ProjectPeople p={p} people={people} a={a} />}
      <LimitNote />
    </main>
  );
}

// ---------- one merge ----------
function OneReview({ id }: { id: string }) {
  const { api, me } = useApp();
  const people = usePeople();
  const { data: r, error, again } = useLive(
    useCallback(() => api.ai.quality.review(id), [api, id]),
    (d) => (d && (d.status === "waiting" || d.status === "reviewing") ? 6 : 0),
  );
  const a = useAct(again);
  if (!r) return <Loading what="the review" error={error} again={() => void again()} back />;
  const url = pullLink(r.url);
  return (
    <main id="main" className="lv-page">
      <Back to={`/quality/project/${r.project.id}`}>{r.project.name}</Back>
      <div className="wk-head">
        <h1>
          #{r.pr} {r.title}
        </h1>
        <div className="wk-facts">
          <span className={r.status === "done" && r.defects.length > 0 ? "chip chip-warning" : REVIEW[r.status].chip}>{foundWords(r, r.defects.length)}</span>
          <span className="muted small">
            Merged {ago(r.merged_at)}
            {r.author && ` by ${r.author}`}
          </span>
          {url && (
            <a href={url} target="_blank" rel="noopener noreferrer">
              Open the pull request<span className="sr-only"> (opens GitHub)</span>
            </a>
          )}
        </div>
      </div>
      <Outcome a={a} />
      {(r.status === "waiting" || r.status === "reviewing") && <p role="status">{r.status === "waiting" ? "This merge waits for the computer with the code." : "Atlas reads the change now. This takes a few minutes."}</p>}
      {r.status === "failed" && (
        <div className="notice notice-warning">
          <p className="notice-title">Atlas could not review this merge</p>
          <p>{r.summary || "The computer did not finish."} Please look at the change yourself.</p>
          {(me.role === "admin" || me.id === r.project.qa_user) && (
            <button type="button" className="btn" disabled={a.busy} onClick={() => void a.act(() => api.ai.quality.reviewAgain(r.id), "Atlas tries again.")}>
              Try again
            </button>
          )}
        </div>
      )}
      {r.status === "done" && (
        <>
          {r.partly && <p className="notice notice-warning">The change is large. Atlas read only a part of it.</p>}
          <div className="wk-two">
            <div className="wk-stack">
              <section className="card" aria-labelledby="qa-sum">
                <h2 id="qa-sum">What changed</h2>
                <p className="wk-words">{r.summary || "No summary."}</p>
              </section>
              <section aria-labelledby="qa-found">
                <h2 id="qa-found">Possible defects</h2>
                {r.defects.length === 0 ? (
                  <p className="muted">Atlas found nothing. That does not prove that there is nothing: please try the steps.</p>
                ) : (
                  <ul className="wk-cards">
                    {[...r.defects].sort(bySeverity).map((d) => (
                      <DefectCard key={d.id} d={d} people={people} />
                    ))}
                  </ul>
                )}
              </section>
            </div>
            <section className="card" aria-labelledby="qa-try">
              <h2 id="qa-try">What to try</h2>
              {r.try_this.length ? <TryList items={r.try_this} /> : <p className="muted">No steps were written.</p>}
            </section>
          </div>
        </>
      )}
      <LimitNote />
    </main>
  );
}

// ---------- one defect ----------
const STEP: Record<DefectStep, { button: string; title: string; help: string; done: string; note: string; must?: boolean }> = {
  fix: { button: "Let Atlas fix it", title: "Let Atlas fix it", help: "Atlas writes the fix on the computer and opens a pull request. It never merges: a person reads and merges it on GitHub.", done: "Atlas starts to write a fix.", note: "A hint for the fix (optional)" },
  assign: { button: "Give it to a person", title: "Give it to a person", help: "The person gets a team task and a notice.", done: "Given.", note: "A word for the person (optional)" },
  fixed: { button: "It is fixed", title: "It is fixed", help: "With the address of a pull request, Atlas waits for its merge and then checks again. Without one, it goes to QA at once.", done: "Saved. QA knows it.", note: "What was done (optional)" },
  close: { button: "Tested, close it", title: "Close the defect", help: "You tested it and it works.", done: "Closed.", note: "What you tested (optional)" },
  reopen: { button: "Open it again", title: "Open the defect again", help: "It goes back to Found, and a fix that is under way is stopped here.", done: "Open again.", note: "Why? One sentence", must: true },
  reject: { button: "Not a defect", title: "This is not a defect", help: "It leaves the board. The reason stays in the history.", done: "Marked as not a defect.", note: "Why? One sentence", must: true },
};
const STOP = { button: "Stop this fix", title: "Stop this fix", help: "The defect goes back to Found. A pull request that is open on GitHub stays there.", done: "Stopped. The defect is in Found again.", note: "Why? One sentence", must: true };
/** The same step has another name while a fix is under way. */
const stepWords = (step: DefectStep, d: Defect) => (step === "reopen" && (d.status === "fixing" || d.status === "fix_ready" || d.status === "checking") ? STOP : STEP[step]);
/** What a person should do first in each state. */
const FIRST: Partial<Record<DefectStatus, DefectStep[]>> = { found: ["fix", "assign"], fixing: ["fixed"], fix_ready: ["fixed"], ready: ["close"] };

function StepForm({ d, step, people, a, onEnd, onCancel }: { d: DefectFull; step: DefectStep; people: People; a: Act; onEnd: () => void; onCancel: () => void }) {
  const { api, me } = useApp();
  const s = stepWords(step, d);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  const [note, setNote] = useState("");
  const [person, setPerson] = useState("");
  const [due, setDue] = useState("");
  const [url, setUrl] = useState("");
  const rev = useSeenRev(d.rev, a.error);
  const team = people.active.filter((p) => p.id === d.project.qa_user || d.project.members.includes(p.id));
  const ready = (!s.must || !!note.trim()) && (step !== "assign" || !!person);
  return (
    <form
      className="wk-form"
      aria-label={s.title}
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        const body = { rev, do: step, ...(note.trim() ? { note: note.trim() } : {}), ...(step === "assign" ? { person, ...(due ? { due } : {}) } : {}), ...(step === "fixed" && url.trim() ? { url: url.trim() } : {}) };
        const done = step !== "fixed" ? s.done : body.url ? "Saved. Atlas waits for the merge of this pull request." : me.id === d.project.qa_user ? "Saved. It is ready for your test." : s.done;
        void a.act(() => api.ai.quality.step(d.id, body), done).then((ok) => ok && onEnd());
      }}
    >
      <h3 ref={title} tabIndex={-1}>
        {s.title}
      </h3>
      <p className="muted">{s.help}</p>
      {step === "assign" && (
        <>
          <NoNames people={people} />
          <PersonSelect label="Who fixes it?" people={team} value={person} onChange={setPerson} hint="Somebody missing? An admin adds people to the project." />
          <label className="field">
            <span>Until when (optional)</span>
            <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </label>
        </>
      )}
      {step === "fixed" && (
        <label className="field">
          <span>Address of the pull request (optional)</span>
          <input type="url" value={url} maxLength={300} placeholder={`https://github.com/${d.project.repo}/pull/12`} onChange={(e) => setUrl(e.target.value)} />
        </label>
      )}
      <label className="field">
        <span>{s.note}</span>
        <textarea rows={2} maxLength={1000} required={s.must} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="document-actions">
        <button type="submit" className={step === "reject" ? "btn btn-danger" : "btn btn-primary"} disabled={a.busy || !ready}>
          {s.button}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Way({ d }: { d: Defect }) {
  if (d.status === "rejected") return null;
  const now = WAY.findIndex((w) => w.status === d.status);
  return (
    <ol className="qa-way" aria-label="How far it is">
      {WAY.map((w, i) => (
        <li key={w.status} className={i < now || d.status === "closed" ? "qa-past" : i === now ? "qa-now" : undefined} aria-current={i === now ? "step" : undefined}>
          {w.label}
        </li>
      ))}
    </ol>
  );
}

/** When the work on the computer goes on, if it does not go on now. */
const WAITS: Partial<Record<QaComputer, string>> = {
  off: "as soon as the computer is connected again",
  limit: "when the limit of the computer for today is over",
  claude: "as soon as Claude gives answers again on the computer",
};

/** What happens now, in words: who has to do what. */
function Now({ d, people }: { d: DefectFull; people: People }) {
  const fixer = d.fixer === "atlas" ? "Atlas" : people.name(d.fixer ?? "");
  const url = pullLink(d.fix_url);
  const pr = url && (
    <a href={url} target="_blank" rel="noopener noreferrer">
      Open the pull request<span className="sr-only"> (opens GitHub)</span>
    </a>
  );
  switch (d.status) {
    case "found":
      return <p>{d.can.length ? "You decide what happens with it." : "QA decides what happens with it."}{d.note && ` Last time: ${d.note}`}</p>;
    case "fixing":
      return <p>{d.fixer === "atlas" ? `${WAITS[d.computer] ? `Atlas writes the fix ${WAITS[d.computer]}.` : "Atlas writes a fix on the computer. This takes some minutes."}` : `${fixer} ${fixer === "You" ? "have" : "has"} it.`}</p>;
    case "fix_ready":
      return <p>A fix is ready. A person must read it and merge it on GitHub. Atlas sees the merge by itself. {pr}</p>;
    case "checking":
      return <p>The fix is merged. Atlas {WAITS[d.computer] ? `reads the new code ${WAITS[d.computer]}. You do not have to wait for it: test it, then press “It is fixed”.` : "reads the new code to see if the defect is gone."} {pr}</p>;
    case "ready":
      return <p>{d.note || "It is fixed."} QA tests it now. {pr}</p>;
    case "closed":
      return <p>QA tested it and closed it. {pr}</p>;
    default:
      return <p>{d.note}</p>;
  }
}

function OneDefect({ id }: { id: string }) {
  const { api } = useApp();
  const people = usePeople();
  const { data: d, error, again } = useLive(
    useCallback(() => api.ai.quality.defect(id), [api, id]),
    (x) => (x && (x.status === "checking" || x.status === "fixing") ? 8 : 30),
  );
  const a = useAct(again);
  const [step, setStep] = useState<DefectStep | null>(null);
  const last = useRef<DefectStep | null>(null);
  const ret = useReturn();
  if (!d) return <Loading what="the defect" error={error} again={() => void again()} back />;
  const first = FIRST[d.status]?.find((s) => d.can.includes(s));
  const can = [...d.can].sort((x, y) => Number(y === first) - Number(x === first));
  const open = step && d.can.includes(step) ? step : null;
  return (
    <main id="main" className="lv-page">
      <Back to={`/quality/project/${d.project.id}`}>{d.project.name}</Back>
      <div className="wk-head">
        <h1>{d.title}</h1>
        <div className="wk-facts">
          <span className={SEVERITY[d.severity].chip}>{SEVERITY[d.severity].label}</span>
          <span className={STATUS[d.status].chip}>{STATUS[d.status].label}</span>
          {d.review ? (
            <Link to={`/quality/review/${d.review.id}`}>
              From #{d.review.pr} {d.review.title}
            </Link>
          ) : (
            <span className="muted small">Reported by a person</span>
          )}
        </div>
      </div>
      <Way d={d} />

      <div className="wk-two">
        <section className="card wk-stack" aria-labelledby="qa-why">
            <h2 id="qa-why">What is wrong</h2>
            <p className="wk-words">{d.reason || "No description."}</p>
            {d.file && (
              <p>
                <Place repo={d.project.repo} branch={d.project.branch} file={d.file} line={d.line} />
              </p>
            )}
            {d.steps.length > 0 && (
              <div>
                <h3>How to see it</h3>
                <ol>
                  {d.steps.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ol>
              </div>
            )}
            {d.review && <p className="muted small">{d.sure ? "A second look at the code came to the same result." : "A second look at the code was not sure. Please test it before somebody works on it."}</p>}
        </section>

        <section className="card wk-stack" aria-labelledby="qa-next">
          <h2 id="qa-next">What happens now</h2>
          <Now d={d} people={people} />
          <Outcome a={a} />
          {open ? (
            <StepForm key={open} d={d} step={open} people={people} a={a} onEnd={() => setStep(null)} onCancel={() => (ret.back(), setStep(null))} />
          ) : (
            can.length > 0 && (
              <div className="qa-steps">
                {can.map((s) => (
                  <button key={s} ref={s === last.current ? ret.btn : undefined} type="button" className={s === first ? "btn btn-primary" : "btn"} disabled={a.busy} onClick={() => ((last.current = s), setStep(s))}>
                    {stepWords(s, d).button}
                  </button>
                ))}
              </div>
            )
          )}
          {d.status === "found" && d.can.includes("assign") && d.atlas_fix === "off" && <p className="muted small">Atlas can write a fix only while the computer with the code is connected. Start Atlas Fixer there, or give the defect to a person.</p>}
          {d.status === "found" && d.can.includes("assign") && d.atlas_fix === "no" && (
            <p className="muted small">
              Atlas may not write fixes for this project. The owner of the computer can allow it in the <SetupLink />.
            </p>
          )}
        </section>
        <History events={d.history} people={people} again={again} onComment={(text) => api.ai.quality.comment(d.id, text)} />
      </div>
    </main>
  );
}
