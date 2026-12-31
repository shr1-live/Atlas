/** The owner's own sentences (2026-12-31): the server's AI key was refused, Atlas Fixer was connected, and they were searched in the documents. */
import { vi } from "vitest";
import type { Api, Work } from "../api";
import { forgetUnderstood, understand, worthAsking } from "../lib/understand";

const SAID = ["Work on casual leave dashboard, the document that I have attached.", "Want you to work on the leave dashboard from my policy document", "put my casual leave document into a dashboard"];

beforeEach(() => {
  forgetUnderstood();
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem("atlas.local.url", "http://127.0.0.1:8787");
  sessionStorage.setItem("atlas.local.url", "http://127.0.0.1:8787");
  sessionStorage.setItem("atlas.local.token", "t".repeat(20));
});

it.each(SAID)("goes to the AI of Atlas Fixer when the server's AI cannot decide, also a second time: %s", async (said) => {
  const fixer = vi.fn(async (): Promise<Work> => ({ do: "build", title: "Casual leave dashboard", what: "", from: "casual leave" }));
  const api = { ai: { understand: async () => ({ do: null, reason: "key_rejected" }) }, local: { understand: fixer } } as unknown as Api;
  expect(await understand(api, said)).toMatchObject({ do: "build" });
  expect(worthAsking(api, said)).toBe(true); // the server is not asked again for a while: Atlas Fixer is
  expect(await understand(api, `${said} Now.`)).toMatchObject({ do: "build" });
});
