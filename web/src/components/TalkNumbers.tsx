import { useEffect, useState } from "react";
import { useApp } from "../context";
import { useAlerts } from "../lib/watch";

interface Facts {
  documents: number | null;
  topics: number | null;
  asked: number | null;
  answered: number | null;
  prs: number | null;
}
const NONE: Facts = { documents: null, topics: null, asked: null, answered: null, prs: null };

/** The live numbers beside the rings on the full screen. A number that could not be loaded is a dash, never a zero. */
export function TalkNumbers({ reminders }: { reminders: number }) {
  const { api } = useApp();
  const alerts = useAlerts();
  const [f, setF] = useState<Facts>(NONE);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let on = true;
    const load = () => {
      if (document.visibilityState === "hidden") return;
      const put = (p: Partial<Facts>) => on && setF((x) => ({ ...x, ...p }));
      api.ai.briefing().then((b) => put({ documents: b.documents, topics: b.missing_topics?.count ?? 0 }), () => put({ documents: null, topics: null }));
      api.ai.adminStats(7).then((s) => put({ asked: s.totals.ask ?? 0, answered: s.answered }), () => put({ asked: null, answered: null }));
      api.local?.openPrs?.().then((p) => put({ prs: p.open }), () => put({ prs: null }));
    };
    load();
    const a = window.setInterval(load, 60_000);
    const b = window.setInterval(() => setNow(new Date()), 5_000);
    return () => {
      on = false;
      window.clearInterval(a);
      window.clearInterval(b);
    };
  }, [api]);
  const cells: [string, number | null, boolean?][] = [
    ["Security alerts", alerts.length, alerts.length > 0],
    ["Reminders", reminders],
    ["Open pull requests", f.prs],
    ["Questions, 7 days", f.asked],
    ["Answered, 7 days", f.answered],
    ["Documents", f.documents],
    ["Missing topics", f.topics],
  ];
  return (
    <div className="talk-numbers">
      <p className="talk-clock">
        <b>{now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</b>
        <span>{now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}</span>
      </p>
      <dl>
        {cells.map(([label, n, hot]) => (
          <div key={label} className={hot ? "is-hot" : undefined}>
            <dt>{label}</dt>
            <dd>{n ?? "–"}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
