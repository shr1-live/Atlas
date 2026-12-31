import { useEffect, useState } from "react";

/** Phone widths. The same number stands in the stylesheets. */
export const NARROW = "(max-width: 760px)";

/** True on phone widths. Where matchMedia does not exist (tests) the wide layout is shown. */
export function useNarrow(): boolean {
  const get = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(NARROW).matches;
  const [narrow, setNarrow] = useState(get);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(NARROW);
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return narrow;
}
