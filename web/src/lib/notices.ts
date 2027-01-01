import { useCallback, useEffect, useRef, useState } from "react";
import type { Notice } from "../api";
import { useApp } from "../context";
import { NOTICES_CHANGED } from "./work";

const EVERY_S = 60;

export interface Notices {
  unseen: number;
  items: Notice[];
  /** false: nothing could be read yet (an older server, or it is waking up). */
  known: boolean;
  look: () => void;
  seen: (ids?: string[]) => void;
}

/** What happened while the person did something else. Asked once a minute while the page is visible. */
export function useNotices(): Notices {
  const { api } = useApp();
  const [state, setState] = useState<{ unseen: number; items: Notice[] } | null>(null);
  const turn = useRef(0);
  const look = useCallback(() => {
    const mine = ++turn.current;
    api.ai.team.notices().then((n) => mine === turn.current && setState(n), () => undefined);
  }, [api]);
  useEffect(() => {
    look();
    const visible = () => document.visibilityState !== "hidden" && look();
    const t = window.setInterval(visible, EVERY_S * 1000);
    window.addEventListener(NOTICES_CHANGED, look);
    document.addEventListener("visibilitychange", visible);
    return () => {
      turn.current++;
      window.clearInterval(t);
      window.removeEventListener(NOTICES_CHANGED, look);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [look]);
  const seen = useCallback(
    (ids?: string[]) => {
      // at once on the screen; the server's own list follows
      setState((s) => {
        if (!s) return s;
        const items = s.items.map((n) => (!ids || ids.includes(n.id) ? { ...n, seen: true } : n));
        return { items, unseen: ids ? Math.max(0, s.unseen - s.items.filter((n) => !n.seen && ids.includes(n.id)).length) : 0 };
      });
      api.ai.team.seen(ids).then(look, look);
    },
    [api, look],
  );
  return { unseen: state?.unseen ?? 0, items: state?.items ?? [], known: state !== null, look, seen };
}
