import "@testing-library/jest-dom/vitest";
import { configure } from "@testing-library/react";

// Slow machines: give async queries more time before they fail.
configure({ asyncUtilTimeout: 10000 });

// jsdom has no matchMedia. Tests behave like a wide screen with reduced motion, so answers show at once
// (answertext.test.tsx turns motion back on to test the word-by-word reveal).
if (typeof window !== "undefined" && typeof window.matchMedia !== "function") {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: query.includes("prefers-reduced-motion") && !(window as { __motion?: boolean }).__motion,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}
