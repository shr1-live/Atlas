import type { TeamAgent } from "../api";

const STATE = { waiting: "Waiting", working: "Working", done: "Done", stopped: "Stopped" } as const;

/** Who works on a job right now. The task manager decides who is in it. */
export function TeamList({ agents }: { agents: TeamAgent[] }) {
  if (!agents.length) return null;
  return (
    <ul className="sw-team" aria-label="The team">
      {agents.map((a) => (
        <li key={a.id} className={`sw-agent sw-${a.state}`}>
          <b>{a.name}</b>
          <span>
            {STATE[a.state]}
            {a.note && `, ${a.note}`}
            {a.seconds > 0 && `, ${a.seconds < 60 ? `${a.seconds} s` : `${Math.floor(a.seconds / 60)} min`}`}
          </span>
        </li>
      ))}
    </ul>
  );
}
