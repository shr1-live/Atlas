import { useState, useSyncExternalStore } from "react";
import { Link } from "react-router-dom";
import { ApiError, type DocumentRecord } from "../api";
import { useApp } from "../context";
import { checkedLine, STEPS, stopBuild, useBuilds } from "../lib/builds";
import { documentToCode, type Started } from "../lib/docCode";
import { dismissNews } from "../lib/news";

/** One document at a time. Kept here, so that the row still shows it when the person comes back to the page. */
let last: { doc: string; user: string; at: Started } | null = null;
export const forgetDocCode = () => {
  last = null;
  setReading(null);
};

/** The document being read right now, shared by all rows and kept while the person is on another page: two clicks never start two builds. */
let reading: string | null = null;
const watchers = new Set<() => void>();
function setReading(doc: string | null) {
  reading = doc;
  watchers.forEach((w) => w());
}
const useReading = () =>
  useSyncExternalStore(
    (w) => (watchers.add(w), () => void watchers.delete(w)),
    () => reading,
  );

/** One click: the document becomes a small app with code and tests, built by Atlas Fixer on this computer. */
export function useDocCode(doc: DocumentRecord) {
  const { api, me } = useApp();
  const { building, projects, ended } = useBuilds();
  const starting = useReading();
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState("");
  const [, again] = useState(0);
  const mine = last?.doc === doc.id && last.user === me.id ? last.at : null;
  const running = !!mine && building?.id === mine.id;
  const end = mine && ended?.id === mine.id ? ended : null;
  const app = end?.project ? projects?.find((p) => p.name === end.project) : undefined;

  async function start() {
    if (reading) return;
    setError("");
    setReading(doc.id);
    try {
      last = { doc: doc.id, user: me.id, at: await documentToCode(api, doc) };
    } catch (e) {
      setError(e instanceof ApiError && e.message ? e.message : "That did not work, so nothing was built. Try again.");
    } finally {
      setReading(null);
    }
  }
  const act = async (work: () => Promise<unknown>, sorry: string) => {
    setError("");
    try {
      await work();
    } catch (e) {
      setError(e instanceof ApiError && e.message ? e.message : sorry);
    }
  };
  async function stop() {
    setStopping(true);
    await act(async () => {
      const r = await stopBuild(api);
      if (r === "stopped") last = null;
      else setError(r === "finished" ? "It had already ended before it could be stopped." : "Your computer was asked to stop. It has not confirmed that yet.");
    }, "Your computer did not confirm the stop.");
    setStopping(false);
    again((n) => n + 1);
  }

  const button = (
    <button type="button" className="btn btn-small" disabled={!!starting || !!building} onClick={() => void start()} aria-label={`Turn ${doc.title} into code`}>
      {starting === doc.id ? "Reading it" : running ? "Writing code" : "Turn into code"}
    </button>
  );
  const line = (
    <>
      {running && (
        <div className="doc-code">
          <p className="small" role="status">
            {STEPS[building!.step] ?? "Starting"}
            {building!.seconds >= 60 ? `, ${Math.round(building!.seconds / 60)} min so far` : ""}. You can leave this page. Atlas tells you when it is ready.
            {mine!.part ? " It is made from the first part of the document, because the document is long." : ""}
          </p>
          <button type="button" className="btn btn-small" disabled={stopping} onClick={() => void stop()}>
            {stopping ? "Stopping" : "Stop"}
          </button>
        </div>
      )}
      {app && (
        <div className="doc-code">
          <p className="small" role="status">
            The code is ready. {checkedLine(app.checks, app.problems)}
            {app.problems.length > 0 ? " Read the code before you open it." : ""}
          </p>
          {/* A document can carry hidden orders: an app that failed a check is not one click away */}
          {app.problems.length === 0 && (
            <button type="button" className="btn btn-primary btn-small" onClick={() => void act(async () => (await api.local!.openProject!(app.name), dismissNews(`build-${mine!.id}`)), "It could not be opened.")}>
              Open the app
            </button>
          )}
          <button type="button" className="btn btn-small" onClick={() => void act(() => api.local!.openProject!(app.name, true), "The folder could not be opened.")}>
            Show the code files
          </button>
        </div>
      )}
      {end?.failed && (
        <p className="field-error" role="alert">
          {end.failed}
        </p>
      )}
      {error && (
        <p className="field-error" role="alert">
          {error} {/Code page/.test(error) && <Link to="/code">Open the Code page</Link>}
        </p>
      )}
    </>
  );
  return { button, line };
}

/** The buttons of a row and what is said below them, for the documents list. */
export function DocCode({ doc, children }: { doc: DocumentRecord; children: (button: JSX.Element) => JSX.Element }) {
  const { button, line } = useDocCode(doc);
  return (
    <>
      {children(button)}
      {line}
    </>
  );
}
