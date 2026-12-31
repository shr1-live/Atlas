import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { takeOver } from "../lib/handoff";
import { ApiError } from "../api";
import { useCode } from "../code/context";
import { initialView, reduce, speakable, type Item } from "../code/reducer";
import {
  MODE_HELP,
  MODE_LABEL,
  MODES,
  type Checkpoint,
  type CodeInfo,
  type FileEntry,
  type GitState,
  type Mode,
  type Project,
  type SavedSession,
  type SessionState,
  type SlashCommand,
  type Todo,
} from "../code/types";
import { ErrorNotice } from "../components/ErrorNotice";
import {
  IconArrowUp,
  IconBranch,
  IconCheck,
  IconClose,
  IconFile,
  IconFolder,
  IconMic,
  IconSpeaker,
  IconSpinner,
  IconStop,
  IconTerminal,
} from "../components/Icons";
import { Markdown } from "../components/Markdown";
import { useVoice } from "../voice/useVoice";
import { isNatural } from "../voice/voices";
import "../code.css";

const EXAMPLE_GROUPS: { title: string; hint: string; examples: string[] }[] = [
  {
    title: "Fix something",
    hint: "Atlas runs your tests and keeps going until they pass",
    examples: ["Run the tests and fix whatever fails", "Find why the sign-in page is slow and fix it"],
  },
  {
    title: "Build something",
    hint: "It writes a task list first, then asks before each change",
    examples: ["Build a dark mode toggle for the settings page", "Put a search box on the documents list"],
  },
  {
    title: "Understand the code",
    hint: "Reading only: nothing is changed",
    examples: ["Explain how this project is laid out", "Where are the tests for search?"],
  },
  {
    title: "Review",
    hint: "A second pair of eyes before you commit",
    examples: ["Review my uncommitted changes", "Check this project for secrets in the code"],
  },
];


export function Code() {
  const client = useCode();
  const [info, setInfo] = useState<CodeInfo | null>(null);
  const [session, setSession] = useState<SessionState | null>(null);
  const [view, dispatch] = useReducer(reduce, undefined, () => initialView());
  const [error, setError] = useState<unknown>(null);
  const [needsToken, setNeedsToken] = useState(client.kind === "real" && !client.hasToken());
  const [panel, setPanel] = useState<"tasks" | "files" | "changes" | "history" | "projects">("tasks");
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState<string | undefined>(undefined);
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>([]);
  const [showPanel, setShowPanel] = useState(() =>
    typeof window.matchMedia === "function" ? window.matchMedia("(min-width: 1101px)").matches : true,
  );
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const sendRef = useRef<(text: string) => void>(() => undefined);

  const voice = useVoice({
    onFinal: (t) => {
      if (voice.prefs.handsFree) sendRef.current(t);
      else setDraft((d) => (d ? d + " " : "") + t);
    },
    serverTts: client.tts,
    serverAvailable: !!info?.neural_tts,
  });
  const [draft, setDraft] = useState("");

  const connect = useCallback(async () => {
    setError(null);
    try {
      const i = await client.info();
      setInfo(i);
      setProjects(i.projects ?? []);
      const pid = i.default_project;
      const s = await client.createSession({ project: pid });
      setProjectId(s.project ?? pid);
      setSession(s);
      setCheckpoints(s.checkpoints ?? []);
      dispatch({ type: "reset", mode: s.mode });
      setNeedsToken(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        client.forget();
        setNeedsToken(true);
      }
      setError(e);
    }
  }, [client]);

  useEffect(() => {
    if (!needsToken) void connect();
  }, [connect, needsToken]);

  useEffect(() => {
    // With nothing said yet, staying at the top keeps the welcome and its heading in view.
    if (view.items.length === 0) return;
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [view.items.length, view.waiting]);

  const send = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || !session || view.running) return;
      voice.stopSpeaking();
      setDraft("");
      let prompt = text;
      if (text.startsWith("/")) {
        try {
          const res = await client.command(session.id, text);
          dispatch({ type: "note", text: `${text}\n${res.text}`, tone: "command" });
          if (res.cleared) dispatch({ type: "reset", mode: res.state.mode });
          else dispatch({ type: "mode", mode: res.state.mode });
          if (!res.prompt) return;
          prompt = res.prompt;
        } catch (e) {
          setError(e);
          return;
        }
      }
      dispatch({ type: "start", text: prompt });
      const ac = new AbortController();
      abortRef.current = ac;
      let last = "";
      try {
        await client.send(session.id, prompt, (ev) => {
          if (ev.type === "assistant_text") last = String(ev.data.text ?? "");
          dispatch({ type: "event", event: ev });
        }, ac.signal);
      } catch (e) {
        setError(e);
      } finally {
        dispatch({ type: "end" });
        abortRef.current = null;
        client
          .getSession(session.id)
          .then((st) => setCheckpoints(st.checkpoints ?? []))
          .catch(() => undefined);
      }
      if (last && voice.prefs.autoSpeak) {
        await voice.speak(speakable(last));
        if (voice.prefs.handsFree) voice.listen();
      }
    },
    [client, session, view.running, voice],
  );
  sendRef.current = (t) => void send(t);

  // A task typed in the command palette (Ctrl+K) lands in the composer, ready to send or edit.
  useEffect(() => {
    const onTask = (e: Event) => {
      const text = (e as CustomEvent<string>).detail;
      takeOver("code-task");
      if (typeof text === "string" && text.trim()) setDraft(text.trim());
    };
    const waits = window.setTimeout(() => {
      const text = takeOver("code-task"); // given on another page, before this one was open
      if (text) setDraft(text);
    });
    window.addEventListener("atlas:code-task", onTask);
    return () => {
      window.clearTimeout(waits);
      window.removeEventListener("atlas:code-task", onTask);
    };
  }, []);

  const stop = useCallback(async () => {
    if (!session) return;
    await client.interrupt(session.id).catch(() => undefined);
    abortRef.current?.abort();
  }, [client, session]);

  const changeMode = useCallback(
    async (mode: Mode) => {
      if (!session) return;
      dispatch({ type: "mode", mode });
      try {
        await client.setMode(session.id, mode);
      } catch (e) {
        setError(e);
      }
    },
    [client, session],
  );

  const answer = useCallback(
    async (rid: string, decision: "allow" | "always" | "deny") => {
      if (!session) return;
      try {
        await client.answer(session.id, rid, decision);
      } catch (e) {
        setError(e);
      }
    },
    [client, session],
  );

  const newSession = useCallback(async () => {
    voice.stopSpeaking();
    try {
      const s = await client.createSession({ mode: view.mode });
      setSession(s);
      dispatch({ type: "reset", mode: s.mode });
    } catch (e) {
      setError(e);
    }
  }, [client, view.mode, voice]);

  const openProject = useCallback(
    async (pid: string, resume?: string) => {
      if (view.running) return;
      voice.stopSpeaking();
      setError(null);
      try {
        const s = await client.createSession({ project: pid, mode: view.mode, resume });
        setProjectId(pid);
        setSession(s);
        setCheckpoints(s.checkpoints ?? []);
        if (resume) dispatch({ type: "load", transcript: s.transcript, todos: s.todos, usage: s.usage, contextTokens: s.context_tokens, mode: s.mode });
        else dispatch({ type: "reset", mode: s.mode });
        client.projects().then((r) => setProjects(r.projects)).catch(() => undefined);
      } catch (e) {
        setError(e);
      }
    },
    [client, view.running, view.mode, voice],
  );

  const rewind = useCallback(
    async (turns: number, code: boolean, conversation: boolean) => {
      if (!session || view.running) return;
      try {
        const r = await client.rewind(session.id, { turns, code, conversation });
        setCheckpoints(r.state.checkpoints ?? []);
        if (conversation) dispatch({ type: "rewind", turns: r.rewound.turns, files: r.rewound.files, prompt: r.rewound.prompt });
        else dispatch({ type: "note", text: `Files put back: ${r.rewound.files.join(", ") || "none"}. The conversation is kept.` });
      } catch (e) {
        setError(e);
      }
    },
    [client, session, view.running],
  );

  if (needsToken) return <ConnectCard onConnected={() => setNeedsToken(false)} error={error} />;

  const current = projects.find((p) => p.id === projectId);

  const done = view.todos.filter((t) => t.status === "completed").length;

  return (
    <main id="main" className={`code-shell${showPanel ? " with-panel" : ""}`}>
      <section className="code-main" aria-label="Atlas Code session">
        <header className="code-head">
          <div className="code-title">
            <span className="code-glyph" aria-hidden="true">✻</span>
            <div className="code-title-text">
              <h1>Atlas Code</h1>
              <p className="code-sub small">
                {info ? (
                  <>
                    <ProjectSwitcher
                      fallback={info.workspace}
                      projects={projects}
                      value={projectId}
                      disabled={view.running}
                      onPick={(pid) => void openProject(pid)}
                      onManage={() => {
                        setShowPanel(true);
                        setPanel("projects");
                      }}
                    />
                    {(current?.branch ?? info.branch) && (
                      <span className="code-branch">
                        <IconBranch size={14} /> {current?.branch ?? info.branch}
                      </span>
                    )}

                  </>
                ) : (
                  "Connecting…"
                )}
              </p>
            </div>
          </div>
          <div className="code-head-tools">
            <ModePicker mode={view.mode} onChange={changeMode} disabled={!session} />
            <button type="button" className="btn btn-small" onClick={() => void newSession()} disabled={view.running || !session}>
              New<span className="wide-only">&nbsp;session</span>
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-pressed={showPanel}
              aria-label={showPanel ? "Hide side panel" : "Show side panel"}
              title={showPanel ? "Hide side panel" : "Show side panel"}
              onClick={() => setShowPanel((v) => !v)}
            >
              <IconFolder />
            </button>
          </div>
        </header>

        {error != null && (
          <div className="code-error">
            <ErrorNotice error={error} onRetry={session ? undefined : () => void connect()} />
            <button type="button" className="link-btn" onClick={() => setError(null)}>
              Dismiss
            </button>
          </div>
        )}

        <div className="code-log" role="log" aria-live="polite" aria-relevant="additions" aria-busy={view.running}>
          <div className="code-col">
            {view.items.length === 0 ? (
              <Welcome name={current?.name ?? info?.workspace} onPick={(t) => setDraft(t)} />
            ) : (
              view.items.map((it) => <Entry key={it.id} item={it} onAnswer={answer} />)
            )}
            {view.running && !view.waiting && (
              <p className="code-working small" role="status">
                <IconSpinner size={16} /> {activeLabel(view.todos)}
              </p>
            )}
            <div ref={endRef} />
          </div>
        </div>

        <Composer
          draft={draft}
          setDraft={setDraft}
          running={view.running}
          disabled={!session}
          commands={info?.commands ?? []}
          mode={view.mode}
          onSend={(t) => void send(t)}
          onStop={() => void stop()}
          onCycleMode={() => void changeMode(MODES[(MODES.indexOf(view.mode) + 1) % MODES.length])}
          voice={voice}
          neural={!!info?.neural_tts}
        />
        <p className="code-foot small">
          <span>{MODE_HELP[view.mode]}</span>
          <span className="code-meter">
            {info && (
              <span className="code-model">
                {info.provider} · {info.model}
                {view.usage.input_tokens + view.usage.output_tokens > 0 ? " · " : ""}
              </span>
            )}
            {view.usage.input_tokens + view.usage.output_tokens > 0 && (
              <>
                {fmtTokens(view.usage.input_tokens + view.usage.output_tokens)} tokens · ${view.usage.cost_usd.toFixed(4)} est.
              </>
            )}
          </span>
        </p>
      </section>

      {showPanel && (
        <aside className="code-panel" aria-label="Session details">
          <button type="button" className="icon-btn panel-close" aria-label="Close side panel" title="Close side panel" onClick={() => setShowPanel(false)}>
            <IconClose />
          </button>
          <div className="seg code-tabs" role="group" aria-label="Panel">
            <button type="button" aria-pressed={panel === "tasks"} onClick={() => setPanel("tasks")}>
              Tasks{view.todos.length ? <span className="tab-count"> {done}/{view.todos.length}</span> : null}
            </button>
            <button type="button" aria-pressed={panel === "files"} onClick={() => setPanel("files")}>
              Files
            </button>
            <button type="button" aria-pressed={panel === "changes"} onClick={() => setPanel("changes")}>
              Changes
            </button>
            <button type="button" aria-pressed={panel === "history"} onClick={() => setPanel("history")}>
              History
            </button>
          </div>
          {panel === "tasks" && (
            <Tasks
              todos={view.todos}
              contextTokens={view.contextTokens}
              checkpoints={checkpoints}
              running={view.running}
              onRewind={(turns, code, chat) => void rewind(turns, code, chat)}
            />
          )}
          {panel === "files" && <Files key={projectId} project={projectId} />}
          {panel === "changes" && <Changes key={projectId} project={projectId} running={view.running} />}
          {panel === "history" && (
            <History project={projectId} current={session?.id} disabled={view.running} onResume={(id) => projectId && void openProject(projectId, id)} />
          )}
          {panel === "projects" && (
            <Projects
              projects={projects}
              current={projectId}
              canAdd={!!info?.can_add_projects}
              roots={info?.roots ?? []}
              disabled={view.running}
              onOpen={(pid) => void openProject(pid)}
              onChanged={setProjects}
            />
          )}
        </aside>
      )}
    </main>
  );
}

function fmtTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

function activeLabel(todos: Todo[]): string {
  const t = todos.find((x) => x.status === "in_progress");
  return t ? `${t.activeForm || t.content}…` : "Working…";
}

function ModePicker({ mode, onChange, disabled }: { mode: Mode; onChange: (m: Mode) => void; disabled: boolean }) {
  return (
    <label className="code-mode">
      <span className="sr-only">Permission mode</span>
      <select value={mode} onChange={(e) => onChange(e.target.value as Mode)} disabled={disabled} data-mode={mode}>
        {MODES.map((m) => (
          <option key={m} value={m}>
            {MODE_LABEL[m]}
          </option>
        ))}
      </select>
    </label>
  );
}

function Welcome({ name, onPick }: { name?: string; onPick: (t: string) => void }) {
  return (
    <div className="code-welcome">
      <span className="code-glyph code-glyph-lg" aria-hidden="true">✻</span>
      <h2>What should we build{name ? ` in ${name}` : ""}?</h2>
      <p className="muted">
        Atlas reads the code, plans with a task list, edits files, runs your tests and fixes what breaks. It asks before it
        changes anything unless you pick another mode.
      </p>
      <ul className="code-cards">
        {EXAMPLE_GROUPS.map((g) => (
          <li key={g.title} className="code-card">
            <h3>{g.title}</h3>
            <p className="small muted">{g.hint}</p>
            <ul className="chips code-examples">
              {g.examples.map((e) => (
                <li key={e}>
                  <button type="button" className="chip-btn" onClick={() => onPick(e)}>
                    {e}
                  </button>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <p className="small muted">
        Type <kbd>/</kbd> for commands · <kbd>Shift</kbd>+<kbd>Tab</kbd> changes mode · <kbd>Esc</kbd> stops a run ·
        <kbd>Ctrl</kbd>+<kbd>K</kbd> opens the command palette
      </p>
    </div>
  );
}

function Entry({ item, onAnswer }: { item: Item; onAnswer: (rid: string, d: "allow" | "always" | "deny") => void }) {
  switch (item.kind) {
    case "user":
      return (
        <div className="code-user">
          <p className="plain-text">{item.text}</p>
        </div>
      );
    case "text":
      return (
        <div className="code-text">
          <span className="code-dot" aria-hidden="true" />
          <Markdown text={item.text} />
        </div>
      );
    case "tool":
      return <ToolCard item={item} onAnswer={onAnswer} />;
    case "verify":
      return (
        <div className={`code-verify ${item.ok ? "ok" : "bad"}`}>
          <span aria-hidden="true">{item.ok ? <IconCheck size={16} /> : <IconClose size={16} />}</span>
          <span>
            Check <code>{item.command}</code> {item.ok ? "passed" : "failed"}
            {item.attempt > 1 ? ` (attempt ${item.attempt})` : ""}
          </span>
        </div>
      );
    case "note":
      return <p className={`code-note code-note-${item.tone} small plain-text`}>{item.text}</p>;
  }
}

const STATUS_WORD: Record<string, string> = { running: "Running", waiting: "Waiting for you", ok: "Done", error: "Error", denied: "Not allowed" };

function toolTitle(name: string): string {
  return { Bash: "Run", Read: "Read", Write: "Write", Edit: "Update", MultiEdit: "Update", Glob: "Find", Grep: "Search", LS: "List", TodoWrite: "Update tasks", WebFetch: "Fetch", Task: "Sub-agent" }[name] ?? name;
}

function ToolCard({ item, onAnswer }: { item: Extract<Item, { kind: "tool" }>; onAnswer: (rid: string, d: "allow" | "always" | "deny") => void }) {
  const [open, setOpen] = useState(false);
  const allowRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (item.permission) allowRef.current?.focus();
  }, [item.permission]);
  const diff = typeof item.meta?.diff === "string" ? (item.meta.diff as string) : null;
  const isTodo = item.name === "TodoWrite";
  const lines = (item.content ?? "").split("\n");
  const preview = lines.slice(0, 3).join("\n");
  const long = lines.length > 3 || (item.content ?? "").length > 300;
  const exit = item.meta?.exit_code;
  return (
    <div className={`tool tool-${item.status}`} data-tool={item.name}>
      <div className="tool-head">
        <span className={`tool-dot tool-dot-${item.status}`} aria-hidden="true">
          {item.status === "running" ? <IconSpinner size={14} /> : null}
        </span>
        <span className="tool-name">{toolTitle(item.name)}</span>
        {item.summary && !isTodo && <code className="tool-arg">{item.summary}</code>}
        {diff && (
          <span className="tool-stat small">
            <span className="add">+{String(item.meta?.added ?? 0)}</span> <span className="del">−{String(item.meta?.removed ?? 0)}</span>
          </span>
        )}
        <span className="sr-only">Status: {STATUS_WORD[item.status]}</span>
        {item.name === "Bash" && typeof exit === "number" && (
          <span className={`tool-exit small ${exit === 0 ? "ok" : "bad"}`}>exit {exit}</span>
        )}
      </div>

      {item.permission && (
        <div className="perm" role="group" aria-label={`Allow ${toolTitle(item.name)}?`}>
          <p className="perm-q">
            Allow Atlas to {item.name === "Bash" ? "run this command" : item.name === "WebFetch" ? "fetch this page" : "make this change"}?
          </p>
          {item.name === "Bash" && <pre className="term">$ {String(item.input.command ?? "")}</pre>}
          {(item.name === "Edit" || item.name === "MultiEdit") && typeof item.input.new_string === "string" && (
            <Diff text={`-${String(item.input.old_string ?? "").split("\n").join("\n-")}\n+${String(item.input.new_string).split("\n").join("\n+")}`} />
          )}
          {item.name === "Write" && typeof item.input.content === "string" && (
            <pre className="term term-light">{String(item.input.content).slice(0, 1500)}</pre>
          )}
          <div className="perm-actions">
            <button ref={allowRef} type="button" className="btn btn-primary btn-small" onClick={() => onAnswer(item.permission!.request_id, "allow")}>
              Allow once
            </button>
            <button type="button" className="btn btn-small" onClick={() => onAnswer(item.permission!.request_id, "always")} title={item.permission.always_rule}>
              Always allow <code className="small">{item.permission.always_rule}</code>
            </button>
            <button type="button" className="btn btn-small" onClick={() => onAnswer(item.permission!.request_id, "deny")}>
              No, tell Atlas what to do
            </button>
          </div>
        </div>
      )}

      {item.status !== "running" && item.status !== "waiting" && item.content !== undefined && (
        <div className="tool-body">
          {isTodo ? (
            <TodoList todos={(item.meta?.todos as Todo[]) ?? []} />
          ) : diff ? (
            <Diff text={diff} />
          ) : (
            <>
              <pre className={`term${item.name === "Bash" ? "" : " term-light"}${item.status === "error" || item.status === "denied" ? " term-error" : ""}`}>
                {open || !long ? item.content : preview}
              </pre>
              {long && (
                <button type="button" className="link-btn small" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
                  {open ? "Show less" : `Show all ${lines.length} lines`}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Diff({ text }: { text: string }) {
  const rows = text.split("\n").filter((l) => !l.startsWith("---") && !l.startsWith("+++"));
  return (
    <pre className="diff" aria-label="Changes">
      {rows.map((l, i) => {
        const cls = l.startsWith("@@") ? "hunk" : l.startsWith("+") ? "add" : l.startsWith("-") ? "del" : "ctx";
        const word = cls === "add" ? "Added: " : cls === "del" ? "Removed: " : "";
        return (
          <span key={i} className={`diff-${cls}`}>
            {word && <span className="sr-only">{word}</span>}
            {l || " "}
            {"\n"}
          </span>
        );
      })}
    </pre>
  );
}

function TodoList({ todos }: { todos: Todo[] }) {
  if (!todos.length) return <p className="small muted">No tasks yet. Atlas adds a task list for work with several steps.</p>;
  return (
    <ul className="todos">
      {todos.map((t) => (
        <li key={t.id} className={`todo todo-${t.status}`}>
          <span className="todo-box" aria-hidden="true">
            {t.status === "completed" ? <IconCheck size={14} /> : t.status === "in_progress" ? <span className="todo-pulse" /> : null}
          </span>
          <span>
            {t.content}
            <span className="sr-only"> ({t.status.replace("_", " ")})</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Tasks({
  todos,
  contextTokens,
  checkpoints,
  running,
  onRewind,
}: {
  todos: Todo[];
  contextTokens: number;
  checkpoints: Checkpoint[];
  running: boolean;
  onRewind: (turns: number, code: boolean, conversation: boolean) => void;
}) {
  const done = todos.filter((t) => t.status === "completed").length;
  const ctxPct = Math.min(100, Math.round((contextTokens / 120000) * 100));
  return (
    <div className="panel-body">
      <h2 className="panel-h">Task list</h2>
      {todos.length > 0 && (
        <p className="small muted">
          <progress max={todos.length} value={done} aria-label="Tasks done" /> {done} of {todos.length} done
        </p>
      )}
      <TodoList todos={todos} />
      <h2 className="panel-h">Context</h2>
      <p className="small muted">
        <meter min={0} max={100} low={60} high={85} optimum={20} value={ctxPct} aria-label="Context used" /> {ctxPct}% used. Run{" "}
        <code>/compact</code> to free space.
      </p>
      <h2 className="panel-h">Checkpoints</h2>
      {checkpoints.length === 0 ? (
        <p className="small muted">Before each change Atlas keeps a copy of the file, so you can undo a request.</p>
      ) : (
        <ol className="checkpoints">
          {checkpoints.map((c, i) => {
            const back = checkpoints.length - i;
            return (
              <li key={c.turn}>
                <span className="cp-prompt">{c.prompt}</span>
                <span className="small muted">{c.files.length ? c.files.join(", ") : "No file changes"}</span>
                <span className="cp-actions">
                  <button type="button" className="link-btn small" disabled={running} onClick={() => onRewind(back, true, true)}>
                    Undo{back > 1 ? ` ${back} requests` : ""}
                  </button>
                  {c.files.length > 0 && (
                    <button type="button" className="link-btn small" disabled={running} onClick={() => onRewind(back, true, false)}>
                      Undo files only
                    </button>
                  )}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function ProjectSwitcher({
  fallback,
  projects,
  value,
  disabled,
  onPick,
  onManage,
}: {
  fallback: string;
  projects: Project[];
  value?: string;
  disabled: boolean;
  onPick: (id: string) => void;
  onManage: () => void;
}) {
  if (!projects.length) return <span className="code-ws">{fallback}</span>;
  return (
    <label className="code-project">
      <span className="sr-only">Project</span>
      <select
        value={value ?? ""}
        disabled={disabled}
        onChange={(e) => {
          if (e.target.value === "__manage") onManage();
          else onPick(e.target.value);
        }}
      >
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.pinned ? "★ " : ""}
            {p.name}
          </option>
        ))}
        <option value="__manage">Manage projects…</option>
      </select>
    </label>
  );
}

function ago(ts: number): string {
  const s = Math.max(0, Date.now() / 1000 - ts);
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

function History({ project, current, disabled, onResume }: { project?: string; current?: string; disabled: boolean; onResume: (id: string) => void }) {
  const client = useCode();
  const [rows, setRows] = useState<SavedSession[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    let live = true;
    client
      .sessions(project)
      .then((r) => live && setRows(r.saved))
      .catch((e) => live && setError(e));
    return () => {
      live = false;
    };
  }, [client, project]);
  return (
    <div className="panel-body">
      <h2 className="panel-h">Earlier sessions</h2>
      {error != null && <ErrorNotice error={error} />}
      {rows === null && !error && <p className="small muted">Loading…</p>}
      {rows?.length === 0 && <p className="small muted">No earlier sessions in this project.</p>}
      <ul className="files history">
        {rows
          ?.filter((r) => r.id !== current)
          .map((r) => (
            <li key={r.id}>
              <button type="button" disabled={disabled} onClick={() => onResume(r.id)}>
                <span className="hist-title">{r.title}</span>
                <span className="small muted">
                  {r.messages} messages · {ago(r.updated)}
                </span>
              </button>
            </li>
          ))}
      </ul>
    </div>
  );
}

function Projects({
  projects,
  current,
  canAdd,
  roots,
  disabled,
  onOpen,
  onChanged,
}: {
  projects: Project[];
  current?: string;
  canAdd: boolean;
  roots: string[];
  disabled: boolean;
  onOpen: (id: string) => void;
  onChanged: (p: Project[]) => void;
}) {
  const client = useCode();
  const [path, setPath] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<unknown>(null);
  const refresh = () => client.projects().then((r) => onChanged(r.projects));
  return (
    <div className="panel-body">
      <h2 className="panel-h">Projects</h2>
      {error != null && <ErrorNotice error={error} />}
      <ul className="projects">
        {projects.map((p) => (
          <li key={p.id} aria-current={p.id === current ? "true" : undefined}>
            <button type="button" className="proj-open" disabled={disabled || p.id === current || p.exists === false} onClick={() => onOpen(p.id)}>
              <span className="proj-name">
                {p.name}
                {p.id === current && <span className="small muted"> · open</span>}
              </span>
              <span className="small muted proj-path">{p.exists === false ? "Folder not found" : p.path}</span>
            </button>
            <span className="proj-actions">
              <button
                type="button"
                className="link-btn small"
                aria-pressed={p.pinned}
                onClick={() => client.updateProject(p.id, { pinned: !p.pinned }).then(refresh).catch(setError)}
              >
                {p.pinned ? "Unpin" : "Pin"}
              </button>
              {!p.default && p.id !== current && (
                <button type="button" className="link-btn small" onClick={() => client.removeProject(p.id).then(refresh).catch(setError)}>
                  Remove
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
      <h2 className="panel-h">Add a project</h2>
      {canAdd ? (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            client
              .addProject(path, name || undefined)
              .then((p) => {
                setPath("");
                setName("");
                return refresh().then(() => onOpen(p.id));
              })
              .catch(setError);
          }}
        >
          <label className="field">
            <span>Folder (full path)</span>
            <input value={path} onChange={(e) => setPath(e.target.value)} placeholder={roots[0] ? `${roots[0]}/my-app` : "/path/to/project"} required />
          </label>
          <label className="field">
            <span>Name (optional)</span>
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <button type="submit" className="btn btn-small btn-primary" disabled={!path.trim()}>
            Add and open
          </button>
          {roots.length > 0 && <p className="small muted">Allowed folders: {roots.join(", ")}</p>}
        </form>
      ) : (
        <p className="small muted">
          Add a project in the terminal: <code>python -m atlas_ai.harness projects add &lt;folder&gt;</code>. To add from this page, start the
          server with <code>ATLAS_CODE_ROOTS</code> set to the folders that hold your projects.
        </p>
      )}
      <p className="small muted">Removing a project only takes it off this list. Its folder and history stay on disk.</p>
    </div>
  );
}

function Files({ project }: { project?: string }) {
  const client = useCode();
  const [path, setPath] = useState(".");
  const [entries, setEntries] = useState<FileEntry[] | null>(null);
  const [open, setOpen] = useState<{ path: string; content: string } | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    let live = true;
    setEntries(null);
    client
      .files(path, project)
      .then((r) => live && setEntries(r.entries))
      .catch((e) => live && setError(e));
    return () => {
      live = false;
    };
  }, [client, path, project]);
  const up = path === "." ? null : path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ".";
  return (
    <div className="panel-body">
      <h2 className="panel-h">{path === "." ? "Workspace" : path}</h2>
      {error != null && <ErrorNotice error={error} />}
      {open ? (
        <div>
          <button type="button" className="link-btn small" onClick={() => setOpen(null)}>
            ← Back to {path === "." ? "workspace" : path}
          </button>
          <p className="small"><code>{open.path}</code></p>
          <pre className="term term-light file-view">{open.content}</pre>
        </div>
      ) : (
        <ul className="files">
          {up !== null && (
            <li>
              <button type="button" onClick={() => setPath(up)}>
                <IconFolder size={16} /> ..
              </button>
            </li>
          )}
          {entries === null && <li className="small muted">Loading…</li>}
          {entries?.map((f) => (
            <li key={f.path}>
              <button
                type="button"
                onClick={() =>
                  f.dir
                    ? setPath(f.path)
                    : client.file(f.path, project).then((r) => setOpen({ path: r.path, content: r.binary ? "(binary file)" : r.content })).catch(setError)
                }
              >
                {f.dir ? <IconFolder size={16} /> : <IconFile size={16} />} {f.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Changes({ running, project }: { running: boolean; project?: string }) {
  const client = useCode();
  const [git, setGit] = useState<GitState | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    if (running) return;
    client.git(project).then(setGit).catch(setError);
  }, [client, running, project]);
  return (
    <div className="panel-body">
      <h2 className="panel-h">Uncommitted changes</h2>
      {error != null && <ErrorNotice error={error} />}
      {git && git.changes.length === 0 && <p className="small muted">No changes yet.</p>}
      {git && git.changes.length > 0 && (
        <>
          <ul className="files changes">
            {git.changes.map((c) => (
              <li key={c.path}>
                <span className={`chg chg-${c.status.replace("?", "u")}`}>{c.status}</span> <code>{c.path}</code>
              </li>
            ))}
          </ul>
          {git.stat && <pre className="term term-light">{git.stat}</pre>}
          <p className="small muted">Atlas never pushes. Review and commit these yourself.</p>
        </>
      )}
    </div>
  );
}

interface ComposerProps {
  draft: string;
  setDraft: (v: string | ((d: string) => string)) => void;
  running: boolean;
  disabled: boolean;
  commands: SlashCommand[];
  mode: Mode;
  onSend: (text: string) => void;
  onStop: () => void;
  onCycleMode: () => void;
  voice: ReturnType<typeof useVoice>;
  neural: boolean;
}

function Composer({ draft, setDraft, running, disabled, commands, mode, onSend, onStop, onCycleMode, voice, neural }: ComposerProps) {
  const [sel, setSel] = useState(0);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const matches = useMemo(() => {
    if (!draft.startsWith("/") || draft.includes(" ")) return [];
    const q = draft.slice(1).toLowerCase();
    return commands.filter((c) => c.name.startsWith(q)).slice(0, 8);
  }, [draft, commands]);

  useEffect(() => setSel(0), [matches.length]);

  function submit(e?: FormEvent) {
    e?.preventDefault();
    if (running) return;
    onSend(draft);
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Tab" && e.shiftKey) {
      e.preventDefault();
      onCycleMode();
      return;
    }
    if (e.key === "Escape" && running) {
      e.preventDefault();
      onStop();
      return;
    }
    if (matches.length) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSel((s) => (s + 1) % matches.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSel((s) => (s - 1 + matches.length) % matches.length);
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && draft.length > 1 && `/${matches[sel].name}` !== draft)) {
        e.preventDefault();
        setDraft(`/${matches[sel].name} `);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  }

  const shown = voice.listening && voice.interim ? voice.interim : draft;

  return (
    <form className="code-composer" onSubmit={submit} data-mode={mode}>
      {matches.length > 0 && (
        <ul className="slash" role="listbox" aria-label="Commands">
          {matches.map((c, i) => (
            <li key={c.name} role="option" aria-selected={i === sel}>
              <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => { setDraft(`/${c.name} `); taRef.current?.focus(); }}>
                <span className="slash-name">/{c.name}</span>
                <span className="slash-desc">{c.description}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <label className="sr-only" htmlFor="code-input">
        Message Atlas Code
      </label>
      <textarea
        id="code-input"
        ref={taRef}
        rows={2}
        value={shown}
        readOnly={voice.listening}
        placeholder={voice.listening ? "Listening…" : running ? "Atlas is working. Esc to stop." : "Ask Atlas to build, fix or explain something. / for commands"}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKey}
        disabled={disabled}
      />
      <div className="composer-row">
        <div className="composer-left">
          <span className={`mode-pill mode-${mode}`}>{MODE_LABEL[mode]}</span>
          <VoiceSettings voice={voice} neural={neural} />
        </div>
        <div className="composer-right">
          {voice.canListen && (
            <button
              type="button"
              className={`icon-btn mic${voice.listening ? " is-on" : ""}`}
              aria-pressed={voice.listening}
              aria-label={voice.listening ? "Stop listening" : "Speak your request"}
              title={voice.listening ? "Stop listening" : "Speak your request"}
              onClick={() => (voice.listening ? voice.stopListening() : voice.listen())}
              disabled={disabled || running}
            >
              <IconMic />
            </button>
          )}
          {running ? (
            <button type="button" className="send stop" aria-label="Stop" title="Stop (Esc)" onClick={onStop}>
              <IconStop />
            </button>
          ) : (
            <button type="submit" className="send" aria-label="Send" title="Send (Enter)" disabled={disabled || !draft.trim()}>
              <IconArrowUp />
            </button>
          )}
        </div>
      </div>
      {voice.error && <p className="field-error">{voice.error}</p>}
    </form>
  );
}

function VoiceSettings({ voice, neural }: { voice: ReturnType<typeof useVoice>; neural: boolean }) {
  if (!voice.canSpeak && !voice.canListen) return null;
  const natural = voice.voices.filter(isNatural);
  const list = natural.length ? natural : voice.voices.slice(0, 12);
  return (
    <details className="voice-menu">
      <summary className={`icon-btn${voice.speaking ? " is-on" : ""}`} aria-label="Voice settings" title="Voice settings">
        <IconSpeaker />
      </summary>
      <div className="voice-pop">
        <p className="voice-h">Voice assistant</p>
        <label className="check">
          <input type="checkbox" checked={voice.prefs.autoSpeak} onChange={(e) => voice.setPrefs({ autoSpeak: e.target.checked })} />
          Read Atlas's replies aloud
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={voice.prefs.handsFree}
            onChange={(e) => voice.setPrefs({ handsFree: e.target.checked, autoSpeak: e.target.checked || voice.prefs.autoSpeak })}
          />
          Hands-free conversation
        </label>
        {neural && (
          <label className="field">
            <span>Engine</span>
            <select value={voice.prefs.engine} onChange={(e) => voice.setPrefs({ engine: e.target.value as "atlas" | "browser" | "server" })}>
              <option value="atlas">Atlas voice</option>
              <option value="server">Neural voice (server)</option>
              <option value="browser">Browser voice</option>
            </select>
          </label>
        )}
        {(!neural || voice.prefs.engine === "browser") && (
          <label className="field">
            <span>Voice</span>
            {/* The Atlas voice is not loaded on this page: choosing a voice here means the browser's */}
            <select value={voice.current?.voiceURI ?? ""} onChange={(e) => voice.setPrefs({ voiceURI: e.target.value || null, engine: "browser" })}>
              {list.length === 0 && <option value="">Browser default</option>}
              {list.map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name} {isNatural(v) ? "· natural" : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="field">
          <span>Speed {voice.prefs.rate.toFixed(1)}×</span>
          <input type="range" min={0.7} max={1.4} step={0.1} value={voice.prefs.rate} onChange={(e) => voice.setPrefs({ rate: Number(e.target.value) })} />
        </label>
        <button
          type="button"
          className="btn btn-small"
          onClick={() => (voice.speaking ? voice.stopSpeaking() : void voice.speak("Hi, I'm Atlas. Tell me what you'd like to build, and I'll take it from there."))}
        >
          {voice.speaking ? "Stop" : "Test voice"}
        </button>
        {!natural.length && voice.voices.length > 0 && (
          <p className="small muted">No natural voices found. Edge has the most natural free voices; Chrome has Google voices.</p>
        )}
      </div>
    </details>
  );
}

function ConnectCard({ onConnected, error }: { onConnected: () => void; error: unknown }) {
  const client = useCode();
  const [url, setUrl] = useState(client.baseUrl);
  const [token, setToken] = useState("");
  return (
    <main id="main" className="code-connect">
      <h1>
        <span className="code-glyph" aria-hidden="true">✻</span> Connect Atlas Code
      </h1>
      <p className="muted">Atlas Code runs on your computer, in the project folder you choose. Start it in a terminal:</p>
      <pre className="term">
        <IconTerminal size={14} /> python -m atlas_ai.harness serve --workspace path/to/your/project
      </pre>
      <p className="muted small">It prints a token. Paste it here; it stays in this browser tab only.</p>
      {error != null && <ErrorNotice error={error} />}
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          client.setToken(token, url);
          onConnected();
        }}
      >
        <label className="field">
          <span>Server address</span>
          <input value={url} onChange={(e) => setUrl(e.target.value)} inputMode="url" autoComplete="off" />
        </label>
        <label className="field">
          <span>Token</span>
          <input value={token} onChange={(e) => setToken(e.target.value)} type="password" autoComplete="off" required />
        </label>
        <button type="submit" className="btn btn-primary" disabled={!token.trim()}>
          Connect
        </button>
      </form>
    </main>
  );
}
