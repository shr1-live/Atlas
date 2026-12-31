import { useEffect, useState } from "react";
import { STEPS, teamLine, useBuilds } from "../lib/builds";
import { IconCheckSmall, IconSpinner } from "./Icons";

/** What Atlas does right now for a spoken order: every step it took, the one it is at, and the app that is being built. */
export function LiveWork({ steps, busy }: { steps: string[]; busy: boolean }) {
  const { building } = useBuilds();
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    setSeconds(0);
    if (!busy) return;
    const t = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [busy, steps]);
  if (!steps.length && !building) return null;
  return (
    <div className="talk-work talk-more">
      {steps.length > 0 && (
        <ol aria-label="What Atlas is doing">
          {steps.map((s, i) => {
            const now = busy && i === steps.length - 1;
            return (
              <li key={`${i}-${s}`} aria-current={now ? "step" : undefined}>
                {/* The last step gets no check mark: it can have failed or been stopped, and Atlas says that in words */}
                {now ? <IconSpinner size={16} /> : i < steps.length - 1 ? <IconCheckSmall size={16} /> : <span className="talk-dot" aria-hidden="true" />}
                <span>{s}</span>
                {now && seconds > 2 && <small aria-hidden="true">{seconds} s</small>}
              </li>
            );
          })}
        </ol>
      )}
      {building && (
        <section aria-label="App being built">
          <p>
            <IconSpinner size={16} /> <b>{building.title}</b>
            <small>
              {STEPS[building.step] ?? "Starting"}, {Math.floor(building.seconds / 60)} min
            </small>
          </p>
          {teamLine(building.agents) && <p>{teamLine(building.agents)}</p>}
        </section>
      )}
    </div>
  );
}
