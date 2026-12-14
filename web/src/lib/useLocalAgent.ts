import { useCallback, useEffect, useState } from "react";
import type { Api, LocalHealth } from "../api";
import { readLocalConfig } from "./localAgent";

export interface LocalAgentState {
  /** "none": not set up. "checking": asking /health. "ok": it answered. "down": it did not (or refused the token). */
  state: "none" | "checking" | "ok" | "down";
  health: LocalHealth | null;
  message: string;
  /** The agent answered but did not accept the token. */
  tokenRefused: boolean;
  recheck: () => void;
}

/** Whether this browser is online (the browser's own flag; it only knows about the network, not about Atlas). */
export function useOnline(): boolean {
  const [on, setOn] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine !== false));
  useEffect(() => {
    const up = () => setOn(true);
    const down = () => setOn(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  return on;
}

export const TOKEN_REFUSED = "The agent is running but did not accept the token.";
const POLL_MS = 45_000;

/**
 * Asks Atlas Fixer's /health when it is set up (and `enabled`). Never calls anything when it is not set up.
 * "ok" needs token_ok === true. It asks again when the network comes or goes, when the tab is shown again,
 * and every 45 s while the tab is visible.
 */
export function useLocalAgent(api: Api, enabled = true): LocalAgentState {
  const [tick, setTick] = useState(0);
  const [s, setS] = useState<Omit<LocalAgentState, "recheck">>({ state: "none", health: null, message: "", tokenRefused: false });
  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    window.addEventListener("atlas:local-config", bump);
    return () => window.removeEventListener("atlas:local-config", bump);
  }, []);
  useEffect(() => {
    if (!enabled || !api.local) return;
    if (!readLocalConfig()) {
      setS({ state: "none", health: null, message: "", tokenRefused: false });
      return;
    }
    let c = new AbortController();
    const check = (quiet: boolean) => {
      c.abort();
      const mine = (c = new AbortController());
      if (!readLocalConfig()) return;
      if (!quiet) setS((p) => ({ ...p, state: "checking" }));
      api.local!.health({ signal: mine.signal }).then(
        (h) => {
          if (mine.signal.aborted) return;
          if (h && h.ok !== false && h.token_ok === true) setS({ state: "ok", health: h, message: "", tokenRefused: false });
          else if (h && h.ok !== false) setS({ state: "down", health: h, message: TOKEN_REFUSED, tokenRefused: true });
          else setS({ state: "down", health: null, message: "Atlas Fixer did not answer.", tokenRefused: false });
        },
        (e: unknown) => {
          if (mine.signal.aborted) return;
          const refused = (e as { code?: string })?.code === "local_token";
          setS({ state: "down", health: null, message: refused ? TOKEN_REFUSED : "Atlas Fixer did not answer.", tokenRefused: refused });
        },
      );
    };
    check(false);
    const again = () => check(true);
    const visible = () => {
      if (document.visibilityState !== "hidden") again();
    };
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "hidden") again();
    }, POLL_MS);
    window.addEventListener("online", again);
    window.addEventListener("offline", again);
    document.addEventListener("visibilitychange", visible);
    return () => {
      c.abort();
      window.clearInterval(timer);
      window.removeEventListener("online", again);
      window.removeEventListener("offline", again);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [api, enabled, tick]);
  const recheck = useCallback(() => setTick((n) => n + 1), []);
  return { ...s, recheck };
}
