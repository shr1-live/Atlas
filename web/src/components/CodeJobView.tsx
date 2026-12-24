import { TeamList } from "./TeamList";
import { useEffect, useState } from "react";
import { useApp } from "../context";
import { viaServer } from "../lib/linked";
import { approveCodeJob, backCodeJob, retryCodeJob, STEP_ORDER, stopCodeJob, useCodeJob, type CodeJob } from "../lib/codeJobs";
import { isHttps } from "../lib/localAgent";
import type { GithubStatus, LocalStepName } from "../api";
import { IconCheckSmall, IconClose, IconInfo, IconSpinner, IconStop } from "./Icons";
import { UndoPr } from "./HubMore";
import { LiveSpeed } from "./Speed";

const STEP_LABEL: Record<LocalStepName, string> = {
  clone: "Get the repository",
  plan: "Plan the change",
  edit: "Edit the files",
  test: "Run the tests",
  review: "Review the change",
};
const STEP_WORD = { waiting: "Waiting", running: "Running", done: "Done", failed: "Failed", stopped: "Stopped" } as const;
const PHASE: Record<LocalStepName, string> = {
  clone: "Getting the repository",
  plan: "Planning the change",
  edit: "Editing the files",
  test: "Running the tests",
  review: "Reviewing the change",
};

function announce(j: CodeJob): string {
  switch (j.status) {
    case "starting":
      return "Starting the code job";
    case "running":
      return j.reconnecting ? "Reconnecting to Atlas Fixer" : j.current ? PHASE[j.current] : "Working";
    case "awaiting":
      return "The change is ready. Choose Open pull request or Discard.";
    case "approving":
      return "Opening the pull request";
    case "done":
      return "The code job finished";
    case "failed":
      return "The code job did not finish";
    case "stopped":
      return "The code job was stopped";
    case "discarded":
      return "The change was discarded";
  }
}

/** "Reading" while it happens, "Read" after; write-like actions read as Edited. */
function actionWord(action: string, now: boolean): string {
  const a = action.toLowerCase();
  if (a === "read") return now ? "Reading" : "Read";
  if (a === "write" || a === "edit" || a === "modified" || a === "created") return now ? "Editing" : "Edited";
  return now ? "Working on" : "Worked on";
}

/** Shown when GitHub refuses the push: which account is signed in, a way to switch, or to use your own fork. */
function AccountChoice({ jobId, repo, onRetry }: { jobId: string; repo: string; onRetry: (allowFork: boolean) => void }) {
  const { api } = useApp();
  const [st, setSt] = useState<GithubStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    api.local?.githubStatus(repo).then((s) => live && setSt(s), () => live && setErr("Could not read the GitHub accounts on this laptop."));
    return () => {
      live = false;
    };
  }, [api, repo]);
  async function useAccount(login: string) {
    setBusy(true);
    setErr(null);
    try {
      await api.local?.githubSwitch(login);
      onRetry(false);
    } catch {
      setErr("Could not switch to that account.");
      setBusy(false);
    }
  }
  return (
    <div className="job-warn" role="group" aria-label="Choose the GitHub account" data-job={jobId}>
      <p>
        {st?.active ? (
          <>
            This laptop is signed in to GitHub as <strong>{st.active}</strong>, which cannot push to <code>{st.repo ?? repo}</code>
            {st.owner ? <> (owned by <strong>{st.owner}</strong>)</> : null}.
          </>
        ) : (
          "Choose which GitHub account opens the pull request."
        )}
      </p>
      <div className="job-actions">
        {(st?.accounts ?? []).filter((a) => a !== st?.active).map((a) => (
          <button key={a} type="button" className="btn btn-primary" disabled={busy} onClick={() => void useAccount(a)}>
            Use {a}
          </button>
        ))}
        <button type="button" className="btn" disabled={busy} onClick={() => onRetry(true)}>
          Open it from my fork{st?.active ? ` (${st.active})` : ""}
        </button>
      </div>
      {st && st.accounts.length < 2 && (
        <p className="muted small">
          Only one account is signed in here. To add the owner, run <code>gh auth login</code> in a terminal as {st.owner ?? "the owner"}, then come back.
        </p>
      )}
      {err && <p className="field-error" role="alert">{err}</p>}
    </div>
  );
}

const lineClass = (l: string) =>
  l.startsWith("+++") || l.startsWith("---") ? "diff-meta" : l.startsWith("+") ? "diff-add" : l.startsWith("-") ? "diff-del" : l.startsWith("@@") ? "diff-hunk" : "";

/** One Atlas Fixer code job inside the conversation. All text is rendered as text, never as HTML. */
export function CodeJobView({ jobId }: { jobId: string }) {
  const { api } = useApp();
  const j = useCodeJob(jobId);
  const [reviewed, setReviewed] = useState(false);
  const [editor, setEditor] = useState("");
  const [back, setBack] = useState("");
  if (!j) return null;
  const busy = j.status === "starting" || j.status === "running";
  const lines = j.diff ? j.diff.split("\n") : [];
  const touched = j.approval?.files.length ? j.approval.files : j.files;   // the server's list of changed files once it is known
  const diffFiles = lines.filter((l) => l.startsWith("diff --git")).length || touched.length || 1;
  const engineName = j.engine === "ollama" ? "Laptop (Ollama)" : j.engine === "claude" ? "Claude" : "Auto";
  return (
    <article className="msg msg-atlas code-job" aria-label="Code job" aria-busy={busy || undefined}>
      <p className="code-job-task">
        <span className="chip">Code</span> {j.task}
      </p>
      <p className="muted small code-job-meta">
        {j.repo} · Engine: {engineName}
      </p>
      <p className="sr-only" role="status">
        {announce(j)}
      </p>

      {(busy || j.status === "awaiting") && api.local?.openEditor && !viaServer() && (
        <p className="job-editor">
          <button type="button" className="btn btn-small" onClick={() => void api.local!.openEditor!(j.id).then(() => setEditor("VS Code opens. Press Ctrl+Shift+G there: each change shows at once, green and red."), (e: unknown) => setEditor(e instanceof Error && e.message ? e.message : "VS Code could not be opened."))}>
            Watch in VS Code
          </button>
          <span className="muted small" role="status">
            {editor}
          </span>
        </p>
      )}
      <TeamList agents={j.team ?? []} />
      <details className="job-steps-wrap">
        <summary className="job-status-line">
          {busy ? <IconSpinner size={14} /> : null}
          <span>{busy ? (j.current ? PHASE[j.current] : "Starting") : announce(j)}</span>
          <span className="job-status-count muted small">
            step {Math.max(1, STEP_ORDER.filter((x) => j.steps[x] === "done").length + (busy ? 1 : 0))} of {STEP_ORDER.length}
          </span>
        </summary>
      <ol className="job-steps" aria-label="Steps">
        {STEP_ORDER.map((s) => {
          const st = j.steps[s];
          return (
            <li key={s} className={`job-step job-step-${st}`}>
              <span className="job-step-icon" aria-hidden="true">
                {st === "running" ? <IconSpinner size={16} /> : st === "done" ? <IconCheckSmall size={16} /> : st === "failed" || st === "stopped" ? <IconClose size={16} /> : <span className="job-dot" />}
              </span>
              <span>{STEP_LABEL[s]}</span>
              <span className="job-step-state">{STEP_WORD[st]}</span>
            </li>
          );
        })}
      </ol>
      </details>

      {busy && j.activity.length > 0 && (
        <ul className="job-activity" aria-label="What Atlas Fixer did">
          {j.activity.slice(-12).map((a, i, arr) => (
            <li key={`${i}-${a.path}`} className="job-act">
              <span className="job-act-verb">{actionWord(a.action, busy && i === arr.length - 1)}</span> <code>{a.path}</code>
            </li>
          ))}
        </ul>
      )}
      {busy && j.text && (
        <div className="job-live" aria-hidden="true">
          <p className="job-live-h">Atlas Fixer</p>
          <p className="job-live-text">
            {j.text.trim()}
            <span className="job-caret" />
          </p>
        </div>
      )}
      {busy && <LiveSpeed waiting tokensPerS={j.stats?.tokens_per_s} model={j.stats?.model} engine={j.stats?.engine} />}

      {touched.length > 0 && (
        <section aria-labelledby={`files-${j.id}`}>
          <h3 className="job-h" id={`files-${j.id}`}>
            Files touched
          </h3>
          <ul className="job-files">
            {touched.map((f) => (
              <li key={f}>
                <code>{f}</code>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!!j.pages?.length && (
        <section aria-labelledby={`pages-${j.id}`}>
          <h3 className="job-h" id={`pages-${j.id}`}>
            Looked up
          </h3>
          <ul className="job-files">
            {j.pages.map((u) => (
              <li key={u}>
                <a href={u} target="_blank" rel="noopener noreferrer">
                  {u.replace(/^https:\/\//, "")}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      {j.test && (
        <section aria-labelledby={`test-${j.id}`}>
          <h3 className="job-h" id={`test-${j.id}`}>
            Test result
          </h3>
          <p>
            <span className={j.test.passed ? "chip chip-ready" : "chip chip-failed"}>{j.test.passed ? "Tests passed" : "Tests failed"}</span>{" "}
            <code>{j.test.command}</code>
            {j.boxed && <span className="muted small"> in a sandbox without internet</span>}
          </p>
          {j.test.output_tail && (
            <pre className="job-pre" tabIndex={0} aria-label="Test output">
              <code>{j.test.output_tail}</code>
            </pre>
          )}
        </section>
      )}

      {lines.length > 0 && (
        <section aria-labelledby={`diff-${j.id}`}>
          <h3 className="job-h" id={`diff-${j.id}`}>
            Changes
          </h3>
          <p className="muted small">
            {diffFiles} file{diffFiles === 1 ? "" : "s"} · <span className="diff-count-add">+{lines.filter((l) => l.startsWith("+") && !l.startsWith("+++")).length}</span>{" "}
            <span className="diff-count-del">−{lines.filter((l) => l.startsWith("-") && !l.startsWith("---")).length}</span>
          </p>
          <pre className="job-pre job-diff" tabIndex={0} aria-label="Diff of the changes">
            <code>
              {lines.map((l, i) => (
                <span key={i} className={`diff-line ${lineClass(l)}`}>
                  {l || " "}
                </span>
              ))}
            </code>
          </pre>
        </section>
      )}

      {j.status === "awaiting" && j.approval && (
        <div className="job-approve" role="group" aria-label="Approve the change">
          <p>
            Atlas Fixer made branch <code>{j.approval.branch}</code> with {j.approval.files.length} changed file
            {j.approval.files.length === 1 ? "" : "s"}; Open pull request pushes it to GitHub and opens a pull request
            {j.updateTask ? " and marks your task" : ""}, and Discard throws the changes away and pushes nothing.
          </p>
          {j.test && !j.test.passed && <p className="job-warn">The tests failed. Read the test output before you open a pull request.</p>}
          {j.approval.diffTruncated && <p className="job-warn">This change is too large to review here. Discard it, or split the task.</p>}
          {j.approval.riskyFiles.length > 0 && (
            <div className="job-warn">
              <p>These files decide what runs (build and test settings):</p>
              <ul>
                {j.approval.riskyFiles.map((f) => (
                  <li key={f}>
                    <code>{f}</code>
                  </li>
                ))}
              </ul>
              <label>
                <input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} /> I reviewed these files
              </label>
            </div>
          )}
          {j.error?.code === "no_write_access" && (
            <AccountChoice jobId={j.id} repo={j.repo} onRetry={(fork) => void approveCodeJob(api, j.id, true, j.approval!.riskyFiles.length > 0 && reviewed, fork)} />
          )}
          <div className="job-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={j.approval.diffTruncated || (j.approval.riskyFiles.length > 0 && !reviewed)}
              onClick={() => void approveCodeJob(api, j.id, true, j.approval!.riskyFiles.length > 0 && reviewed)}
            >
              Open pull request
            </button>
            <button type="button" className="btn" onClick={() => void stopCodeJob(api, j.id, "discarded")}>
              Discard
            </button>
            {j.approval.back && !viaServer() && (
              <button type="button" className="btn" onClick={() => void backCodeJob(j.id).then((name) => setBack(`This is the change from before: ${name}.`), (e: unknown) => setBack(e instanceof Error && e.message ? e.message : "That did not work."))}>
                One step back
              </button>
            )}
          </div>
          <p className="muted small" role="status">
            {back}
          </p>
        </div>
      )}
      {j.status === "approving" && (
        <p className="msg-system">
          <IconSpinner size={14} />
          <span>Opening the pull request…</span>
        </p>
      )}

      {j.status === "done" && j.result && (
        <div className="job-done">
          {j.result.branch ? <p>{j.result.summary}</p> : <div className="job-report" aria-label="Report">{j.result.summary}</div>}
          {!j.result.branch ? null : isHttps(j.result.pr_url) ? (
            <p>
              <a href={j.result.pr_url} target="_blank" rel="noopener noreferrer">
                Open the pull request
              </a>{" "}
              {!viaServer() && <UndoPr url={j.result.pr_url!} name={j.task} />}
            </p>
          ) : (
            <p className="muted">
              No pull request was opened. The branch is <code>{j.result.branch}</code>.
            </p>
          )}
          {j.result.task_updated && (
            <p className="msg-quiet">
              <IconCheckSmall size={14} />
              <span>Task list updated</span>
            </p>
          )}
        </div>
      )}
      {j.status === "stopped" && (
        <p className="msg-system">
          <IconStop size={14} />
          <span>Stopped. Nothing was pushed.</span>
        </p>
      )}
      {j.status === "discarded" && (
        <p className="msg-system">
          <IconInfo size={14} />
          <span>Discarded. Nothing was pushed.</span>
        </p>
      )}
      {j.error && (
        <p className="field-error" role="alert">
          {j.error.message}
        </p>
      )}
      {j.status === "failed" && j.error?.code === "stream_lost" && (
        <div className="job-actions">
          <button type="button" className="btn" onClick={() => retryCodeJob(api, j.id)}>
            Retry
          </button>
        </div>
      )}
      {j.reconnecting && (j.status === "running" || j.status === "awaiting" || j.status === "approving") && (
        <p className="msg-system">
          <IconSpinner size={14} />
          <span>Lost touch with Atlas Fixer. Reconnecting…</span>
        </p>
      )}

      {busy && (
        <div className="job-actions">
          <button type="button" className="btn" onClick={() => void stopCodeJob(api, j.id, "stopped")}>
            <IconStop size={14} /> Stop code job
          </button>
        </div>
      )}
    </article>
  );
}
