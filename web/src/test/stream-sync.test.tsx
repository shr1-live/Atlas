import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { AskResponse } from "../api";
import { createRealApi } from "../api/real";
import { saveBody, type Chat } from "../chat";
import { renderApp } from "./utils";

const ANSWER: AskResponse = {
  request_id: "req-s1",
  answer: "Hotels are capped at 150 euros a night [1].",
  refused: false,
  reason: null,
  cited: 1,
  generator: "llm",
  fallback_reason: null,
  sources: [{ n: 1, document_id: "d1", title: "Travel and expenses policy 2026", excerpt: "Hotels are capped at 150 euros a night.", similarity: 0.8 }],
};

describe("Streaming answers", () => {
  it("shows the words as they arrive, then the checked answer with its sources", async () => {
    let finish!: () => void;
    const gate = new Promise<void>((r) => (finish = r));
    renderApp({
      api: (b) => ({
        ...b,
        ai: {
          ...b.ai,
          askStream: async (_q, o) => {
            o.onEvent({ type: "status", phase: "writing" });
            o.onEvent({ type: "delta", text: "You get 25 " });
            await gate;
            return ANSWER;
          },
        },
      }),
    });
    await userEvent.type(await screen.findByLabelText("Ask about your documents"), "How many days?");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    expect(await screen.findByText("You get 25")).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Atlas answer" })).toBeNull();
    finish();
    const answer = await screen.findByRole("article", { name: "Atlas answer" });
    expect(within(answer).getByRole("button", { name: "Source 1: Travel and expenses policy 2026" })).toBeInTheDocument();
  });

  it("drops streamed text that failed the check and shows only the checked result", async () => {
    let finish!: () => void;
    const gate = new Promise<void>((r) => (finish = r));
    renderApp({
      api: (b) => ({
        ...b,
        ai: {
          ...b.ai,
          askStream: async (_q, o) => {
            o.onEvent({ type: "delta", text: "You get 99 days" });
            o.onEvent({ type: "reset" });
            o.onEvent({ type: "delta", text: "Quoted: 25 days" });
            await gate;
            return { ...ANSWER, answer: "Quoted: hotels are capped at 150 euros a night [1].", generator: "extractive" };
          },
        },
      }),
    });
    await userEvent.type(await screen.findByLabelText("Ask about your documents"), "How many days?");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    expect(await screen.findByText("Quoted: 25 days")).toBeInTheDocument();
    expect(screen.queryByText(/99 days/)).toBeNull();
    finish();
    await screen.findByRole("article", { name: "Atlas answer" });
    expect(screen.queryByText(/99 days/)).toBeNull();
  });

  it("reads server-sent events split across chunks, and falls back to /v1/ask on an older server", async () => {
    const enc = new TextEncoder();
    const sse =
      'event: status\ndata: {"phase":"searching"}\n\nevent: delta\ndata: {"text":"You get "}\n\nevent: delta\ndata: {"te' +
      'xt":"25 days"}\n\nevent: done\ndata: ' + JSON.stringify(ANSWER) + "\n\n";
    const calls: string[] = [];
    const fetchStream: typeof fetch = async (url) => {
      calls.push(String(url));
      const body = new ReadableStream({
        start(c) {
          c.enqueue(enc.encode(sse.slice(0, 70)));
          c.enqueue(enc.encode(sse.slice(70)));
          c.close();
        },
      });
      return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    };
    const api = createRealApi("https://core.test", "https://ai.test", async () => "t", fetchStream);
    const events: string[] = [];
    const out = await api.ai.askStream("q", { onEvent: (e) => events.push(e.type === "delta" ? e.text : e.type) });
    expect(events).toEqual(["status", "You get ", "25 days"]);
    expect(out.answer).toBe(ANSWER.answer);
    expect(calls).toEqual(["https://ai.test/v1/ask/stream"]);

    const old: typeof fetch = async (url) =>
      String(url).endsWith("/stream")
        ? new Response(JSON.stringify({ error: { code: "not_found", message: "Not found." } }), { status: 404 })
        : new Response(JSON.stringify(ANSWER), { status: 200, headers: { "Content-Type": "application/json" } });
    const api2 = createRealApi("https://core.test", "https://ai.test", async () => "t", old);
    expect((await api2.ai.askStream("q", { onEvent: () => {} })).answer).toBe(ANSWER.answer);
  });
});

describe("Chat history on your account", () => {
  it("lists chats saved on the server, loads one when opened, and saves new chats", async () => {
    let base!: Parameters<NonNullable<Parameters<typeof renderApp>[0]>["api"] & object>[0];
    const { api } = renderApp({
      api: (b) => {
        base = b;
        void b.core.chats.save("phone-1", {
          title: "Asked on my phone",
          doc: null,
          items: [{ kind: "user", id: "u1", text: "Asked on my phone" }],
        });
        return b;
      },
    });
    const recent = await screen.findByRole("list", { name: "Recent" });
    await userEvent.click(within(recent).getByRole("button", { name: "Asked on my phone" }));
    expect(await screen.findByText("Asked on my phone", { selector: ".bubble" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "New chat" }));
    await userEvent.type(screen.getByLabelText("Ask about your documents"), "Hotel limit in 2026?");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    await screen.findByRole("article", { name: "Atlas answer" });
    await waitFor(async () => expect((await api.core.chats.list()).map((c) => c.title)).toContain("Hotel limit in 2026?"), {
      timeout: 4000,
    });
    expect(base).toBeDefined();
  });
});

describe("Saving chats safely", () => {
  it("leaves out source excerpts and keeps the body under the size limit", () => {
    const big = { ...ANSWER, sources: [{ ...ANSWER.sources[0], excerpt: "x".repeat(5000) }] };
    const items = Array.from({ length: 100 }, (_, i) => ({ kind: "answer" as const, id: `a${i}`, resp: big }));
    const chat: Chat = { id: "c1", title: "t".repeat(300), titled: true, items };
    const body = saveBody(chat);
    expect(body.title.length).toBe(120);
    expect(JSON.stringify(body.items).length).toBeLessThan(200 * 1024);
    expect(body.items.length).toBeGreaterThan(0);
    for (const it of body.items) if (it.kind === "answer") expect(it.resp.sources[0].excerpt).toBe("");
    expect(body.items[body.items.length - 1]).toMatchObject({ id: "a99" }); // the newest lines are kept
  });

  it("does not turn a chat that failed to load into an empty one", async () => {
    renderApp({
      api: (b) => {
        void b.core.chats.save("phone-2", { title: "Saved on my phone", doc: null, items: [{ kind: "user", id: "u1", text: "Saved question" }] });
        return { ...b, core: { ...b.core, chats: { ...b.core.chats, get: async () => { throw new Error("offline"); } } } };
      },
    });
    const recent = await screen.findByRole("list", { name: "Recent" });
    await userEvent.click(within(recent).getByRole("button", { name: "Saved on my phone" }));
    // still saved on the server: nothing was replaced with an empty chat
    await new Promise((r) => setTimeout(r, 1200));
    expect(screen.queryByRole("article")).toBeNull();
  });
});
