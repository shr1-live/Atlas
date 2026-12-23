import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { Briefing as BriefingData } from "../api";
import { useApp } from "../context";
import { briefingLines, greeting, spokenBriefing } from "../lib/briefing";
import { ReadAloudButton } from "./Voice";

/** What needs this person's attention, on the empty home screen. Nothing to say, or no such route on this server: nothing is shown. */
export function Briefing() {
  const { api, me } = useApp();
  const [data, setData] = useState<BriefingData | null>(null);
  useEffect(() => {
    const c = new AbortController();
    api.ai.briefing({ signal: c.signal }).then(
      (b) => !c.signal.aborted && setData(b),
      () => {},
    );
    return () => c.abort();
  }, [api]);
  const lines = data ? briefingLines(data) : [];
  if (!data || lines.length === 0) return null;
  return (
    <section className="briefing" aria-labelledby="briefing-h">
      <div className="briefing-head">
        <h2 id="briefing-h">{greeting(me.display_name)}</h2>
        <ReadAloudButton text={spokenBriefing(data)} />
      </div>
      <ul>
        {lines.map((l) => (
          <li key={l.text} className={`brief brief-${l.kind}`}>
            <b aria-hidden="true">{l.count}</b>
            <span>{l.text}</span> <Link to={l.to}>{l.link}</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
