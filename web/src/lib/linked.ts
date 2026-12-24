import { useSyncExternalStore } from "react";
import { readLocalConfig } from "./localAgent";

/** Is a computer with Atlas Fixer within reach: this one, or (from a phone) the own one through the server? */
let remote = false;
const listeners = new Set<() => void>();
export function setRemote(on: boolean) {
  if (remote === on) return;
  remote = on;
  listeners.forEach((l) => l());
}
export const viaServer = () => remote && !readLocalConfig();
export const linked = () => remote || !!readLocalConfig();
export const useLinked = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      window.addEventListener("atlas:local-config", l);
      return () => {
        listeners.delete(l);
        window.removeEventListener("atlas:local-config", l);
      };
    },
    linked,
    () => false,
  );
