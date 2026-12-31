/** The owner, 2026-12-31: "cannot see what it is working on", "key refused", "add sample data for all scenarios". */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError, type Api, type AskResponse, type DocumentRecord } from "../api";
import { keyReason } from "../components/KeyHelp";
import { addSamples, missingSamples, SAMPLES } from "../lib/samples";
import { act } from "@testing-library/react";
import { closeTalk, tellAtlas } from "../lib/talkState";
import { forgetUnderstood } from "../lib/understand";
import { renderApp } from "./utils";

const REFUSED: AskResponse = { request_id: "k1", answer: "", refused: true, reason: "no_evidence", cited: 0, generator: "extractive", fallback_reason: "key_rejected", sources: [] };
afterEach(() => {
  act(() => closeTalk());
  forgetUnderstood();
  localStorage.clear();
  sessionStorage.clear();
});

describe("the AI key is refused", () => {
  const ask = async (email: string, available = false) => {
    renderApp({
      email,
      api: (b) => ({ ...b, local: undefined, ai: { ...b.ai, understand: undefined, ask: async () => REFUSED, llmStatus: async () => ({ default: "gemini", providers: [available ? { id: "gemini", available, model: "m", reason: null } : { id: "gemini", available, model: "m", reason: "key_rejected", why: "PERMISSION_DENIED/SERVICE_DISABLED" }] }) } }) as unknown as Api,
    });
    await userEvent.type(await screen.findByRole("textbox", { name: /question|ask/i }), "Who owns the moon?{Enter}");
  };
  it("an admin reads the reason of Google and what to do", async () => {
    await ask("admin@example.com");
    expect(await screen.findByText(/Gemini is not switched on/)).toBeInTheDocument();
    expect(screen.getByText(/GEMINI_API_KEY/)).toBeInTheDocument();
    expect(screen.queryByText(/tell an admin/)).toBeNull();
  });
  it("an old answer does not send the admin to repair a key that works again", async () => {
    await ask("admin@example.com", true);
    expect(await screen.findByText(/but not since then. Ask again/)).toBeInTheDocument();
    expect(screen.queryByText(/GEMINI_API_KEY/)).toBeNull();
  });
  it("everybody else is told to ask an admin", async () => {
    await ask("sam@example.com");
    expect(await screen.findByText(/Please tell an admin/)).toBeInTheDocument();
    expect(screen.queryByText(/GEMINI_API_KEY/)).toBeNull();
  });
  it("an unknown reason gives no invented explanation", () => {
    expect(keyReason("SOMETHING_NEW")).toBe("");
    expect(keyReason("INVALID_ARGUMENT/API_KEY_INVALID")).toMatch(/does not know this key/);
  });
});

describe("sample documents", () => {
  const doc = (title: string) => ({ title }) as DocumentRecord;
  it("go through the normal upload, each only once, and the private one only to its own department", async () => {
    const uploadDocument = vi.fn(async (_: { title?: string; department: string; visibility: string }) => ({}));
    const api = { ai: { uploadDocument } } as unknown as Api;
    expect(await addSamples(api, [doc("sample: leave policy 2027")], [{ slug: "engineering" }], () => {})).toEqual({ added: SAMPLES.length - 2, flagged: 0, already: 0 });
    const sent = uploadDocument.mock.calls.map((c) => c[0]);
    expect(sent.every((s) => s.department === "engineering" && s.visibility === "org")).toBe(true);
    expect(sent.map((s) => s.title)).not.toContain("Sample: Salary bands 2027");
    expect(sent.map((s) => s.title)).not.toContain("Sample: Leave policy 2027");
  });
  it("one that is there under another title does not stop the others; any other error does", async () => {
    let n = 0;
    const fails = (code: string) => ({ ai: { uploadDocument: async () => (n++ === 0 ? Promise.reject(new ApiError({ status: 409, code, message: "x" })) : { status: n === 3 ? "flagged" : "indexed" }) } }) as unknown as Api;
    expect(await addSamples(fails("duplicate_document"), [], [{ slug: "hr" }], () => {})).toEqual({ added: SAMPLES.length - 2, flagged: 1, already: 1 });
    n = 0;
    await expect(addSamples(fails("quota"), [], [{ slug: "hr" }], () => {})).rejects.toThrow();
  });
  it("each one says in its title and its first lines that it is invented", () => {
    for (const s of SAMPLES) {
      expect(s.title).toMatch(/^Sample: /);
      expect(s.text).toMatch(/^# Sample: .+\n\nThis is an invented example/);
    }
  });
  it("the button is for the admin, and goes away when they are all in", async () => {
    renderApp({ email: "admin@example.com", route: "/documents" });
    await userEvent.click(await screen.findByRole("button", { name: /Add \d+ sample documents/ }));
    expect(await screen.findByText(/Uploaded \d+ sample documents/, {}, { timeout: 10_000 })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Sample: Holiday calendar 2027" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("button", { name: /sample documents/ })).toBeNull());
    expect(missingSamples([], [{ slug: "finance" }]).map((s) => s.title)).not.toContain("Sample: Salary bands 2027");
  });
  it("an employee does not see it", async () => {
    renderApp({ email: "sam@example.com", route: "/documents" });
    await screen.findByRole("heading", { name: "Documents", level: 1 });
    await waitFor(() => expect(screen.queryByText("Loading documents")).toBeNull());
    expect(screen.queryByRole("button", { name: /sample documents/ })).toBeNull();
  });
});

it("Talk shows each step while Atlas works, inside the page", async () => {
  let answer: (r: unknown) => void = () => {};
  renderApp({
    email: "admin@example.com",
    api: (b) => ({ ...b, local: undefined, ai: { ...b.ai, understand: () => new Promise((r) => (answer = r)), command: async () => ({ command: null, text: null }) } }) as unknown as Api,
  });
  await screen.findByRole("heading", { level: 1 });
  act(() => tellAtlas("make the thing with the numbers nicer"));
  const box = await screen.findByRole("region", { name: "Talk with Atlas" });
  const list = await within(box).findByRole("list", { name: "What Atlas is doing" });
  expect(within(list).getByText("Working out what you want").closest("li")).toHaveAttribute("aria-current", "step");
  expect(box.closest(".app-main")).not.toBeNull();
  await act(async () => answer({ do: "question", question: "Which numbers?" }));
  await waitFor(() => expect(within(list).getByText("Working out what you want").closest("li")).not.toHaveAttribute("aria-current"));
});
