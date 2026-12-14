import { useApp } from "../context";
import { useLocalAgent, useOnline } from "../lib/useLocalAgent";

/** "Online" or "Offline". Uses the browser's network flag, and Atlas Fixer's own offline flag when it is set up. */
export function NetBadge() {
  const { api } = useApp();
  const online = useOnline();
  const agent = useLocalAgent(api);
  const offline = !online || (agent.state === "ok" && agent.health?.offline === true);
  return (
    <p className={offline ? "net-badge is-offline" : "net-badge"} role="status">
      <span className="net-dot" aria-hidden="true" />
      <span>{offline ? "Offline" : "Online"}</span>
    </p>
  );
}
