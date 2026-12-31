/** The model the person chose writes the app too: a local choice must not send a document to Claude. */
import { vi } from "vitest";
import type { Api } from "../api";
import { startBuild, whyNotBuild } from "../lib/builds";
import { saveProvider } from "../lib/localAgent";

const WISH = { title: "Leave dashboard", what: "", data: "", extra: "" };

async function sent(provider: string) {
  sessionStorage.clear();
  saveProvider(provider);
  const start = vi.fn(async () => ({ id: "b1" }));
  await startBuild({ local: { startBuild: start } } as unknown as Api, WISH, WISH.title);
  return (start.mock.calls[0] as unknown as [{ engine?: string }])[0].engine;
}

// First: the builds that the next tests start stay "running" in the page's store
it("a local choice without Ollama is refused before any plan", async () => {
  saveProvider("llamacpp");
  const api = { local: { startBuild: vi.fn(), health: async () => ({ engines: [{ id: "claude", available: true }] }) } } as unknown as Api;
  expect(await whyNotBuild(api)).toMatch(/Start Ollama/);
});
it.each(["ollama", "llamacpp", "laptop", "extractive"])("a local choice (%s) builds with the model on this computer", async (p) => expect(await sent(p)).toBe("ollama"));
it.each(["", "gemini", "claude"])("no local choice (%s) leaves it to Atlas Fixer, which tries Claude first", async (p) => expect(await sent(p)).toBeUndefined());
