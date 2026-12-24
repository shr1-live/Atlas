import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError, type BudgetView, type FixerReport, type MemoryLine, type Pilot, type PilotProject, type PilotSettings } from "../api";
import { useApp } from "../context";
import { ABILITIES, missing, search, type Ability } from "../lib/abilities";
import { useLinked, viaServer } from "../lib/linked";
import { normalizeRepo, openLocalSettings, savedLocalUrl, LOCAL_DEFAULT_URL } from "../lib/localAgent";
import { takePilot, usePilot, writeInBox, type HubTab } from "../lib/pilot";
import { useSites } from "../lib/sites";
import { openTalk, talkSupported, tellAtlas } from "../lib/talkState";
import { IconClose } from "./Icons";

const TABS: { id: HubTab; label: string }[] = [
  { id: "all", label: "What Atlas can do" },
  { id: "repair", label: "Self-repair" },
  { id: "memory", label: "Memory" },
  { id: "cost", label: "Cost" },
  { id: "health", label: "Health" },
];
const said = (e: unknown) => (e instanceof ApiError && e.message ? (e.status === 404 && e.code !== "not_there" ? "This Atlas Fixer is too old for that. Update it, then start it again." : e.message) : "That did not work. Try again.");
const setupUrl = () => `${savedLocalUrl() || LOCAL_DEFAULT_URL}/setup`;
const when = (s: number) => new Date(s * 1000).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** Everything Atlas can do, and how it works for you, in one window. Admins only: it rules the program on the own computer. */
export function Hub({ start, onClose }: { start: HubTab; onClose: () => void }) {
  const { api } = useApp();
  const [tab, setTab] = useState<HubTab>(start);
  const box = useRef<HTMLDivElement>(null);
  const isLinked = useLinked();
  const here = isLinked && !viaServer() && !!api.local?.report;
  const [report, setReport] = useState<FixerReport | null>(null);
  const [trouble, setTrouble] = useState("");
  const load = useCallback(
    async (heal = false) => {
      if (!here) return;
      try {
        setReport(await (heal ? api.local!.heal!() : api.local!.report!()));
        setTrouble("");
      } catch (e) {
        setTrouble(said(e));
      }
    },
    [api, here],
  );
  useEffect(() => void load(), [load]);

  const closing = useRef(onClose);
  closing.current = onClose;
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>("[role=tab][aria-selected=true]")?.focus();
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      closing.current();
    };
    document.addEventListener("keydown", key);
    // Coming back from the setup page: show what is ready now
    const back = () => void load();
    window.addEventListener("focus", back);
    return () => {
      document.removeEventListener("keydown", key);
      window.removeEventListener("focus", back);
      if (opener?.isConnected) opener.focus();
    };
  }, [load]);
  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Tab" || !box.current) return;
    const f = [...box.current.querySelectorAll<HTMLElement>("button, input, select, textarea, summary, a[href]")].filter((el) => !el.hasAttribute("disabled") && el.tabIndex !== -1 && el.offsetParent !== null);
    if (!f.length) return;
    const edge = e.shiftKey ? f[0] : f[f.length - 1];
    if (document.activeElement !== edge) return;
    e.preventDefault();
    (e.shiftKey ? f[f.length - 1] : f[0]).focus();
  }
  function onTabKey(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = TABS[(i + step + TABS.length) % TABS.length];
    setTab(next.id);
    box.current?.querySelector<HTMLElement>(`#hub-tab-${next.id}`)?.focus();
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} className="modal settings hub" role="dialog" aria-modal="true" aria-labelledby="hub-h" onKeyDown={onKey}>
        <div className="modal-head">
          <h2 id="hub-h">Everything Atlas can do</h2>
          <button type="button" className="icon-btn" aria-label="Close" title="Close" onClick={onClose}>
            <IconClose />
          </button>
        </div>
        <div className="settings-body">
          <div className="settings-tabs" role="tablist" aria-label="Parts" aria-orientation="vertical">
            {TABS.map((t, i) => (
              <button key={t.id} id={`hub-tab-${t.id}`} type="button" role="tab" aria-selected={tab === t.id} aria-controls="hub-panel" tabIndex={tab === t.id ? 0 : -1} onClick={() => setTab(t.id)} onKeyDown={(e) => onTabKey(e, i)}>
                {t.label}
              </button>
            ))}
          </div>
          <div className="settings-panel" id="hub-panel" role="tabpanel" aria-labelledby={`hub-tab-${tab}`}>
            {trouble && (
              <p className="field-error" role="alert">
                {trouble}
              </p>
            )}
            {tab === "all" ? (
              <All linked={isLinked} report={report} go={setTab} onClose={onClose} />
            ) : !here ? (
              <NotHere far={viaServer()} connect={() => (onClose(), openLocalSettings())} />
            ) : tab === "repair" ? (
              <Repair />
            ) : tab === "memory" ? (
              <Memory />
            ) : tab === "cost" ? (
              <Cost />
            ) : (
              <Health report={report} trouble={!!trouble} heal={() => load(true)} again={() => void load()} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function NotHere({ far, connect }: { far: boolean; connect: () => void }) {
  return (
    <div className="hub-none">
      <p>{far ? "You can change this only at the computer where Atlas Fixer runs." : "This needs Atlas Fixer, the part of Atlas that works on your computer."}</p>
      {!far && (
        <button type="button" className="btn btn-primary" onClick={connect}>
          Connect this computer
        </button>
      )}
    </div>
  );
}

function All({ linked, report, go, onClose }: { linked: boolean; report: FixerReport | null; go: (t: HubTab) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const navigate = useNavigate();
  const found = q.trim() ? search(q) : ABILITIES;
  const run = (a: Ability) => {
    if (a.tab) return go(a.tab);
    onClose();
    if (a.go) navigate(a.go);
    else if (a.talk && talkSupported()) openTalk();
    else if (a.say) tellAtlas(a.say);
    else if (a.write) {
      navigate("/ask");
      window.setTimeout(() => writeInBox(a.write!), 50); // the page with the box may open first
    }
  };
  return (
    <>
      <div className="field hub-search">
        <label htmlFor="hub-q">Search</label>
        <input id="hub-q" type="search" autoComplete="off" placeholder="For example: calendar" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {!found.length && <p role="status">Nothing with these words.</p>}
      {found.map((g) => (
        <section key={g.title} aria-label={g.title}>
          <h3 className="hub-group">{g.title}</h3>
          <ul className="hub-list">
            {g.items.map((a) => {
              const need = missing(a, linked, report?.items ?? null);
              return (
                <li key={a.name}>
                  <div>
                    <b>{a.name}</b>
                    <p>{a.line}</p>
                    {need.length > 0 && <p className="hub-need">Needs: {need.map((n) => n.name).join(", ")}</p>}
                  </div>
                  {need[0]?.fix === "connect" ? (
                    <button type="button" className="btn btn-small" aria-label={`Connect this computer for: ${a.name}`} onClick={() => (onClose(), openLocalSettings())}>
                      Connect
                    </button>
                  ) : need.some((n) => n.fix === "setup") && !viaServer() ? (
                    <a className="btn btn-small" href={setupUrl()} target="_blank" rel="noreferrer" aria-label={`Set up: ${a.name}`}>
                      Set up
                    </a>
                  ) : need.length ? (
                    <button type="button" className="btn btn-small" aria-label={`What is missing for: ${a.name}`} onClick={() => go("health")}>
                      See why
                    </button>
                  ) : a.go || a.say || a.write || a.tab ? (
                    <button type="button" className="btn btn-small" aria-label={`${a.write ? "Start" : a.say ? "Try" : "Open"}: ${a.name}`} onClick={() => run(a)}>
                      {a.write ? "Start" : a.say ? "Try" : "Open"}
                    </button>
                  ) : (
                    <span className="hub-ready">{report ? "Ready" : "Not known here"}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </>
  );
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const plain = (p: Pilot): PilotSettings => ({ on: p.on, trust: p.trust, per_day: p.per_day, projects: p.projects, tasks: p.tasks });

function Repair() {
  const { api } = useApp();
  const pilot = usePilot();
  const sites = useSites();
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState("");
  const [repo, setRepo] = useState("");
  const [branch, setBranch] = useState("");
  const [task, setTask] = useState({ words: "", repo: "", at: "09:00", days: [0] as number[] });
  useEffect(() => void api.local!.pilot!().then(takePilot, (e) => setBad(said(e))), [api]);
  if (!pilot) return bad ? <p className="field-error" role="alert">{bad}</p> : <p role="status">Loading</p>;

  const save = async (change: Partial<PilotSettings>) => {
    setBusy(true);
    setBad("");
    try {
      takePilot(await api.local!.savePilot!({ ...plain(pilot), ...change }));
      return true;
    } catch (e) {
      setBad(said(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const change = (r: string, x: Partial<PilotProject>) => save({ projects: pilot.projects.map((p) => (p.repo === r ? { ...p, ...x } : p)) });
  async function add(e: FormEvent) {
    e.preventDefault();
    const clean = normalizeRepo(repo);
    if (!clean) return setBad("Write the address of the project, like https://github.com/you/shop.");
    if (await save({ projects: [...pilot!.projects, { repo: clean.slice("https://github.com/".length), branch: branch.trim() || null, site: null, checks: true, issues: true, reviews: true }] })) {
      setRepo("");
      setBranch("");
    }
  }
  async function addTask(e: FormEvent) {
    e.preventDefault();
    if (await save({ tasks: [...pilot!.tasks, { ...task, repo: task.repo || pilot!.projects[0].repo }] })) setTask({ ...task, words: "" });
  }
  return (
    <>
      <p>Atlas looks after your projects by itself. It opens pull requests; it never merges one, and it never takes a test away. Another model reads each change first.</p>
      {pilot.broken && <p className="field-error">The settings could not be read, so self-repair is off. Set it up again here.</p>}
      <div className="set-row">
        <span>
          {pilot.on ? "Self-repair is on" : "Self-repair is off"}
          <span className="set-hint" role="status">
            {pilot.doing
              ? `Working on: ${pilot.doing}`
              : pilot.paused
                ? `Claude is not available now. It goes on in ${Math.ceil(pilot.paused / 60)} minutes.`
                : pilot.on
                  ? `${pilot.used_today} of ${pilot.per_day} jobs used today. You merged ${pilot.done} of its repairs.`
                  : "Add a project, say that you trust it, then switch it on."}
          </span>
        </span>
        <button type="button" className={pilot.on ? "btn" : "btn btn-primary"} disabled={busy || (!pilot.on && (!pilot.projects.length || !pilot.trust))} onClick={() => void save({ on: !pilot.on })}>
          {pilot.on ? "Switch off" : "Switch on"}
        </button>
      </div>
      <label className="set-row check">
        <span>
          I trust these projects
          <span className="set-hint">Atlas runs their tests on this computer, without asking each time. That runs their code as you.</span>
        </span>
        <input type="checkbox" checked={pilot.trust} disabled={busy} onChange={(e) => void save(e.target.checked ? { trust: true } : { trust: false, on: false })} />
      </label>
      <label className="set-row">
        <span>
          Jobs a day, at most
          <span className="set-hint">Each job uses your Claude plan.</span>
        </span>
        <select value={pilot.per_day} disabled={busy} onChange={(e) => void save({ per_day: Number(e.target.value) })}>
          {[1, 2, 3, 5, 10, 20].concat([1, 2, 3, 5, 10, 20].includes(pilot.per_day) ? [] : [pilot.per_day]).map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      {bad && (
        <p className="field-error" role="alert">
          {bad}
        </p>
      )}

      <h3 className="hub-group">Projects</h3>
      <ul className="hub-projects">
        {pilot.projects.map((p) => (
          <li key={p.repo}>
            <div className="hub-line">
              <b>
                {p.repo}
                {p.branch && <small> on {p.branch}</small>}
              </b>
              <button type="button" className="link-btn" disabled={busy} aria-label={`Remove ${p.repo}`} onClick={() => void save({ projects: pilot.projects.filter((x) => x.repo !== p.repo), tasks: pilot.tasks.filter((t) => t.repo !== p.repo), ...(pilot.projects.length === 1 ? { on: false } : {}) })}>
                Remove
              </button>
            </div>
            {pilot.trouble[p.repo] && <p className="field-error">{pilot.trouble[p.repo]}</p>}
            <fieldset disabled={busy}>
              <legend className="sr-only">What Atlas does for {p.repo}</legend>
              {(
                [
                  ["checks", "Repair red checks"],
                  ["issues", "Do issues with the label “atlas”"],
                  ["reviews", "Answer my review comments"],
                ] as const
              ).map(([k, label]) => (
                <label key={k} className="check">
                  <input type="checkbox" checked={p[k]} onChange={(e) => void change(p.repo, { [k]: e.target.checked })} />
                  {label}
                </label>
              ))}
              {(sites?.length ?? 0) > 0 && (
                <label className="hub-site">
                  Its web site
                  <select value={p.site ?? ""} onChange={(e) => void change(p.repo, { site: e.target.value || null })}>
                    <option value="">None</option>
                    {sites!.map((s) => (
                      <option key={s.url}>{s.name}</option>
                    ))}
                  </select>
                </label>
              )}
            </fieldset>
          </li>
        ))}
      </ul>
      <form className="hub-add" onSubmit={(e) => void add(e)} noValidate>
        <div className="field">
          <label htmlFor="hub-repo">Add a project</label>
          <input id="hub-repo" inputMode="url" autoComplete="off" placeholder="https://github.com/you/shop" value={repo} onChange={(e) => setRepo(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="hub-branch">Branch (empty: the main one)</label>
          <input id="hub-branch" autoComplete="off" value={branch} onChange={(e) => setBranch(e.target.value)} />
        </div>
        <button type="submit" className="btn" disabled={busy}>
          Add
        </button>
      </form>

      {pilot.projects.length > 0 && (
        <>
          <h3 className="hub-group">Tasks at a fixed time</h3>
          <ul className="hub-projects">
            {pilot.tasks.map((t, i) => (
              <li key={`${t.repo}${t.at}${t.words}`} className="hub-line">
                <span>
                  {t.words}
                  <small>
                    {" "}
                    {t.repo}, {t.days.length === 7 ? "every day" : t.days.map((d) => DAYS[d]).join(", ")} at {t.at}
                  </small>
                </span>
                <button type="button" className="link-btn" disabled={busy} aria-label={`Remove the task ${t.words}`} onClick={() => void save({ tasks: pilot.tasks.filter((_, n) => n !== i) })}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
          <form className="hub-add" onSubmit={(e) => void addTask(e)} noValidate>
            <div className="field hub-wide">
              <label htmlFor="hub-task">What should Atlas do</label>
              <input id="hub-task" autoComplete="off" maxLength={600} placeholder="Look for old packages and tell me" value={task.words} onChange={(e) => setTask({ ...task, words: e.target.value })} />
            </div>
            {pilot.projects.length > 1 && (
              <div className="field">
                <label htmlFor="hub-task-repo">Project</label>
                <select id="hub-task-repo" value={task.repo} onChange={(e) => setTask({ ...task, repo: e.target.value })}>
                  {pilot.projects.map((p) => (
                    <option key={p.repo}>{p.repo}</option>
                  ))}
                </select>
              </div>
            )}
            <div className="field">
              <label htmlFor="hub-at">Time</label>
              <input id="hub-at" type="time" value={task.at} onChange={(e) => setTask({ ...task, at: e.target.value })} />
            </div>
            <fieldset className="hub-days">
              <legend>Days</legend>
              {DAYS.map((d, n) => (
                <label key={d} className="check">
                  <input type="checkbox" checked={task.days.includes(n)} onChange={(e) => setTask({ ...task, days: e.target.checked ? [...task.days, n].sort() : task.days.filter((x) => x !== n) })} />
                  {d}
                </label>
              ))}
            </fieldset>
            <button type="submit" className="btn" disabled={busy || task.words.trim().length < 4 || !task.days.length}>
              Add the task
            </button>
          </form>
        </>
      )}

      {pilot.on && (
        <button type="button" className="btn btn-small" disabled={busy} onClick={() => void api.local!.lookPilot!().then(takePilot, (e) => setBad(said(e)))}>
          Look now
        </button>
      )}
      <h3 className="hub-group">What it did</h3>
      {pilot.history.length === 0 ? (
        <p className="set-hint">Nothing yet.</p>
      ) : (
        <ol className="hub-history">
          {pilot.history.map((h) => (
            <li key={h.id} className={`is-${h.kind}`}>
              <span>
                {h.text}
                <small>
                  {when(h.at)}, {h.repo}
                </small>
              </span>
              {h.url && (
                <a href={h.url} target="_blank" rel="noreferrer" aria-label={`Open on GitHub: ${h.text.slice(0, 60)}`}>
                  Open
                </a>
              )}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

const KIND = { rule: "Rules", fact: "Facts", decision: "Decisions" } as const;
function Memory() {
  const { api } = useApp();
  const pilot = usePilot();
  const [lines, setLines] = useState<MemoryLine[] | null>(null);
  const [bad, setBad] = useState("");
  const [text, setText] = useState("");
  const [scope, setScope] = useState("all");
  const [edit, setEdit] = useState<{ id: string; text: string } | null>(null);
  const [gone, setGone] = useState("");
  const take = useCallback((work: Promise<MemoryLine[]>) => work.then((x) => (setLines(x), setBad(""), true), (e) => (setBad(said(e)), false)), []);
  useEffect(() => void take(api.local!.memory!()), [api, take]);
  const scopes = [...new Set(["all", ...(pilot?.projects.map((p) => p.repo) ?? []), ...(lines ?? []).map((l) => l.scope)])];
  const name = (s: string) => (s === "all" ? "All projects" : s);
  return (
    <>
      <p>Atlas uses these lines each time it works for you. It adds some itself: rules from your review comments, and what you merged or closed. The file stays on this computer; the lines go to Claude with a task.</p>
      <form className="hub-add" onSubmit={(e) => (e.preventDefault(), void take(api.local!.addMemory!(text, scope)).then((ok) => ok && setText("")))} noValidate>
        <div className="field hub-wide">
          <label htmlFor="hub-mem">Remember this</label>
          <input id="hub-mem" autoComplete="off" maxLength={300} placeholder="Always show money in rupees" value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="hub-scope">For</label>
          <select id="hub-scope" value={scope} onChange={(e) => setScope(e.target.value)}>
            {scopes.map((s) => (
              <option key={s} value={s}>
                {name(s)}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="btn btn-primary" disabled={text.trim().length < 3}>
          Remember
        </button>
      </form>
      {bad && (
        <p className="field-error" role="alert">
          {bad}
        </p>
      )}
      {lines?.length === 0 && <p className="set-hint">Nothing yet.</p>}
      {(["rule", "fact", "decision"] as const).map((k) => {
        const rows = (lines ?? []).filter((l) => l.kind === k);
        return rows.length ? (
          <section key={k} aria-label={KIND[k]}>
            <h3 className="hub-group">{KIND[k]}</h3>
            <ul className="hub-projects">
              {rows.map((l) => (
                <li key={l.id} className="hub-line">
                  {edit?.id === l.id ? (
                    <form className="hub-edit" onSubmit={(e) => (e.preventDefault(), void take(api.local!.changeMemory!(l.id, edit.text)).then((ok) => ok && setEdit(null)))}>
                      <input aria-label="Change this line" autoFocus maxLength={300} value={edit.text} onChange={(e) => setEdit({ id: l.id, text: e.target.value })} />
                      <button type="submit" className="btn btn-small">
                        Save
                      </button>
                      <button type="button" className="link-btn" onClick={() => setEdit(null)}>
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <>
                      <span>
                        {l.text}
                        <small>
                          {" "}
                          {name(l.scope)}, from {l.from}, {new Date(l.at * 1000).toLocaleDateString()}
                        </small>
                      </span>
                      <span className="hub-buttons">
                        <button type="button" className="link-btn" aria-label={`Change: ${l.text}`} onClick={() => setEdit({ id: l.id, text: l.text })}>
                          Change
                        </button>
                        <button type="button" className="link-btn" aria-label={`Forget: ${l.text}`} disabled={gone === l.id} onClick={() => (setGone(l.id), void take(api.local!.removeMemory!(l.id)).then((ok) => ok || setGone("")))}>
                          Forget
                        </button>
                      </span>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ) : null;
      })}
    </>
  );
}

const money = (n: number) => `$${n < 10 ? n.toFixed(2) : Math.round(n)}`;
const short = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : n >= 1000 ? `${Math.round(n / 1000).toLocaleString("en-US")},000` : String(n));
function Cost() {
  const { api } = useApp();
  const [b, setB] = useState<BudgetView | null>(null);
  const [bad, setBad] = useState("");
  const [limit, setLimit] = useState("");
  const [ok, setOk] = useState("");
  const take = useCallback((work: Promise<BudgetView>, say = "") => work.then((x) => (setB(x), setLimit(x.limit === null ? "" : String(x.limit)), setBad(""), setOk(say)), (e) => (setOk(""), setBad(said(e)))), []);
  useEffect(() => void take(api.local!.budget!()), [api, take]);
  if (!b) return bad ? <p className="field-error" role="alert">{bad}</p> : <p role="status">Loading</p>;
  function saveLimit(e: FormEvent) {
    e.preventDefault();
    const words = limit.replace(/dollars?|usd|\$|\s/gi, "").replace(/^(\d+),(\d{1,2})$/, "$1.$2");
    if (words && !/^\d+(?:\.\d+)?$/.test(words)) return setOk(""), setBad("Write only a number, like 5. The limit was not changed.");
    void take(api.local!.setBudget!(words ? Number(words) : null, b!.route), words ? "Saved." : "Saved: there is no limit now.");
  }
  const most = Math.max(1, ...b.days.map((d) => d.tokens));
  const g = b.guess.code;
  return (
    <>
      <p>What the AI work on this computer uses. With a Claude plan you do not pay these dollars; they show how much of your plan a job takes. A model on this computer costs nothing.</p>
      <dl className="set-facts">
        <div>
          <dt>Today</dt>
          <dd>
            {b.today.jobs} {b.today.jobs === 1 ? "job" : "jobs"}, {short(b.today.tokens)} tokens, {money(b.today.cost)}
          </dd>
        </div>
        <div>
          <dt>A usual code job</dt>
          <dd>{g ? `about ${Math.max(1, Math.round(g.s / 60))} minutes of AI time, ${short(g.tokens)} tokens, ${money(g.cost)} (from the last ${g.jobs})` : "not known yet: there was none"}</dd>
        </div>
      </dl>
      <div className="hub-bars" role="img" aria-label={`Tokens in the last 14 days. The most on one day: ${short(most === 1 ? 0 : most)}.`}>
        {b.days.map((d) => (
          <i key={d.day} style={{ height: `${Math.max(3, (d.tokens / most) * 100)}%` }} title={`${d.day}: ${short(d.tokens)} tokens, ${money(d.cost)}`} />
        ))}
      </div>
      <p className="set-hint">The last 14 days</p>
      <form className="hub-add" onSubmit={saveLimit} noValidate>
        <div className="field">
          <label htmlFor="hub-limit">Limit for a day in dollars (empty: none)</label>
          <input id="hub-limit" inputMode="decimal" autoComplete="off" value={limit} onChange={(e) => setLimit(e.target.value)} />
        </div>
        <button type="submit" className="btn">
          Save the limit
        </button>
      </form>
      <p className={bad ? "field-error" : "set-hint"} role={bad ? "alert" : "status"}>
        {bad || ok || "When it is reached, nothing new starts until tomorrow, and running work stops at its next step."}
      </p>
      <label className="set-row check">
        <span>
          Small tasks go to the small model first
          <span className="set-hint">For example a typo or a colour. When the tests do not pass, the normal model does it again.</span>
        </span>
        <input type="checkbox" checked={b.route} onChange={(e) => void take(api.local!.setBudget!(b.limit, e.target.checked))} />
      </label>
      {b.models.length > 0 && (
        <>
          <h3 className="hub-group">Models in the last 30 days</h3>
          <ul className="hub-projects">
            {b.models.map((m) => (
              <li key={m.model} className="hub-line">
                <span>{m.model}</span>
                <small>
                  {m.jobs} {m.jobs === 1 ? "job" : "jobs"}, {short(m.tokens)} tokens, {money(m.cost)}
                </small>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function Health({ report, trouble, heal, again }: { report: FixerReport | null; trouble: boolean; heal: () => Promise<void>; again: () => void }) {
  const { api } = useApp();
  const [busy, setBusy] = useState(false);
  if (!report)
    return trouble ? (
      <button type="button" className="btn" onClick={again}>
        Try again
      </button>
    ) : (
      <p role="status">Looking</p>
    );
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    await work().catch(() => {});
    setBusy(false);
  };
  const order = (ok: boolean | null) => (ok === false ? 0 : ok === null ? 2 : 1);
  return (
    <>
      <p>Atlas Fixer checks itself every five minutes and repairs what it can: parts that stopped, settings files that broke, old folders. After a crash it starts again by itself.</p>
      <ul className="hub-list">
        {[...report.items].sort((a, b) => order(a.ok) - order(b.ok)).map((h) => (
          <li key={h.id}>
            <div>
              <b>
                {h.name}
                <span className={`hub-state is-${h.ok === null ? "off" : h.ok ? "ok" : "bad"}`}>{h.ok === null ? "Not set up" : h.ok ? "Works" : "Needs you"}</span>
              </b>
              <p>{h.say}</p>
            </div>
            {h.fix === "setup" && (
              <a className="btn btn-small" href={setupUrl()} target="_blank" rel="noreferrer" aria-label={`Set up: ${h.name}`}>
                Set up
              </a>
            )}
            {h.fix === "ollama" && (
              <button type="button" className="btn btn-small" disabled={busy} onClick={() => void act(() => api.local!.ollamaStart().then(again))}>
                Start it
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="hub-row">
        <button type="button" className="btn" disabled={busy} onClick={() => void act(heal)}>
          {busy ? "Checking" : "Check and repair now"}
        </button>
        <a className="btn" href={setupUrl()} target="_blank" rel="noreferrer">
          Keys and switches
        </a>
      </p>
      {report.healed.length > 0 && (
        <>
          <h3 className="hub-group">What it repaired on itself</h3>
          <ul className="hub-projects">
            {report.healed.map((h) => (
              <li key={`${h.at}${h.text}`}>
                {h.text} <small>{when(h.at)}</small>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
