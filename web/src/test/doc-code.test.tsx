import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError, type Api, type BuildRequest, type LocalAgentApi } from "../api";
import { forgetDocCode } from "../components/DocCode";
import { WHAT } from "../lib/docCode";
import { clearLocalConfig, saveLocalConfig } from "../lib/localAgent";
import { renderApp } from "./utils";

const APP = { name: "travel-policy", title: "Travel and expenses policy 2026", at: "2026-12-31T09:00:00Z", checks: { tests: 9, browser: true }, problems: [], summary: "" };
const health = { ok: true, version: "t", offline: false, token_ok: true, engines: [{ id: "claude", available: true }] };
let job: Record<string, unknown>;
let done: boolean;

function local(over: Partial<LocalAgentApi> = {}) {
  const spy = {
    startBuild: vi.fn(async (_: BuildRequest) => ({ id: "b1", document: true })),
    cancel: vi.fn(async () => void (job = { status: "cancelled" })),
    openProject: vi.fn(async () => {}),
  };
  const api = (base: Api) => ({ ...base, local: { ...base.local!, health: async () => health, projects: async () => ({ folder: "D", running: null, projects: done ? [APP] : [] }), getJob: async () => job, ...spy, ...over } }) as unknown as Api;
  return { api, spy };
}
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  job = { status: "running", step: "edit", seconds: 130 };
  done = false;
  saveLocalConfig("http://127.0.0.1:8787", "test");
});
afterEach(() => {
  forgetDocCode();
  clearLocalConfig();
});
const row = async () => (await screen.findByRole("heading", { name: "Travel and expenses policy 2026" })).closest("li")!;
const open = async (over: Partial<LocalAgentApi> = {}, email = "admin@example.com") => {
  const l = local(over);
  renderApp({ email, route: "/documents", api: l.api });
  return { ...l.spy, li: await row() };
};
const click = (li: HTMLElement) => userEvent.click(within(li).getByRole("button", { name: "Turn Travel and expenses policy 2026 into code" }));

it("one click starts it, with the text of that document, and nothing else is asked", async () => {
  const s = await open();
  expect(screen.getByText(/The text of the document goes to the AI/)).toBeInTheDocument(); // said before the click
  await click(s.li);
  await waitFor(() => expect(s.startBuild).toHaveBeenCalledTimes(1));
  const body = s.startBuild.mock.calls[0][0] as Extract<BuildRequest, { title: string }>;
  expect(body).toMatchObject({ title: "Travel and expenses policy 2026", document_title: "Travel and expenses policy 2026", what: WHAT });
  expect(body.document!.length).toBeGreaterThan(20);
  expect(body.document).not.toMatch(/https?:/);
  expect(await within(s.li).findByText(/You can leave this page/)).toBeInTheDocument();
  expect(within(s.li).getByRole("button", { name: /into code/ })).toBeDisabled();
});
it("fits the limits of Atlas Fixer", () => expect(WHAT.length).toBeLessThanOrEqual(2000));
it("shows the step and the minutes, then opens the app and its files", async () => {
  const s = await open();
  await click(s.li);
  expect(await within(s.li).findByText(/Writing the app, 2 min so far/, {}, { timeout: 5000 })).toBeInTheDocument();
  done = true;
  job = { status: "done", result: { project: APP.name, title: APP.title, checks: APP.checks, problems: [] } };
  expect(await within(s.li).findByText(/The code is ready\. 9 tests passed/, {}, { timeout: 6000 })).toBeInTheDocument();
  await userEvent.click(within(s.li).getByRole("button", { name: "Show the code files" }));
  expect(s.openProject).toHaveBeenLastCalledWith("travel-policy", true);
  await userEvent.click(within(s.li).getByRole("button", { name: "Open the app" }));
  expect(s.openProject).toHaveBeenLastCalledWith("travel-policy");
}, 15_000);
it("an app that did not pass a check shows its code, not a button that opens it", async () => {
  const s = await open({ projects: async () => ({ folder: "D", running: null, projects: done ? [{ ...APP, problems: ["it calls an outside address"] }] : [] }) });
  await click(s.li);
  done = true;
  job = { status: "done", result: { project: APP.name, title: APP.title, checks: APP.checks, problems: ["it calls an outside address"] } };
  expect(await within(s.li).findByText(/Read the code before you open it/, {}, { timeout: 6000 })).toBeInTheDocument();
  expect(within(s.li).queryByRole("button", { name: "Open the app" })).toBeNull();
  expect(within(s.li).getByRole("button", { name: "Show the code files" })).toBeInTheDocument();
}, 15_000);
it("can be stopped, and says why it failed", async () => {
  const s = await open();
  await click(s.li);
  await userEvent.click(await within(s.li).findByRole("button", { name: "Stop" }));
  await waitFor(() => expect(s.cancel).toHaveBeenCalledWith("b1"));
  await waitFor(() => expect(within(s.li).getByRole("button", { name: /into code/ })).toBeEnabled());
  job = { status: "error", error: { message: "the AI stopped" } };
  await click(s.li);
  expect(await within(s.li).findByText(/was not built\. The AI stopped/, {}, { timeout: 6000 })).toBeInTheDocument();
}, 15_000);
it("without Atlas Fixer it says what to do, and starts nothing", async () => {
  const s = await open({ projects: async () => { throw new ApiError({ status: 0, code: "local_not_configured", message: "x" }); } });
  await click(s.li);
  expect(await within(s.li).findByRole("alert")).toHaveTextContent(/is not connected\. Open the Code page/);
  expect(within(s.li).getByRole("link", { name: "Open the Code page" })).toHaveAttribute("href", "/code");
  expect(s.startBuild).not.toHaveBeenCalled();
});
it("a document that cannot be read is not built from", async () => {
  const l = local();
  renderApp({ email: "admin@example.com", route: "/documents", api: (b) => { const a = l.api(b); return { ...a, ai: { ...a.ai, askContext: async () => ({ request_id: "r", refused: true, reason: "no_evidence" }) as never } }; } });
  const li = await row();
  await click(li);
  expect(await within(li).findByRole("alert")).toHaveTextContent(/could not read Travel and expenses policy 2026, so nothing was built/);
  expect(l.spy.startBuild).not.toHaveBeenCalled();
});
it("is for the admin only", async () => {
  const l = local();
  renderApp({ email: "employee@example.com", route: "/documents", api: l.api });
  await screen.findByRole("heading", { name: "Documents", level: 1 });
  await act(() => new Promise((r) => setTimeout(r, 300)));
  expect(screen.queryByRole("button", { name: /into code/ })).toBeNull();
});
it("a second build of the same document opens the new app, not the first one", async () => {
  const s = await open({ projects: async () => ({ folder: "D", running: null, projects: [{ ...APP, name: "travel-2", title: `${APP.title} 2`, checks: { tests: 3, browser: true } }, APP] }) });
  await click(s.li);
  job = { status: "done", result: { project: "travel-2", title: `${APP.title} 2`, checks: { tests: 3, browser: true }, problems: [] } };
  expect(await within(s.li).findByText(/3 tests passed/, {}, { timeout: 6000 })).toBeInTheDocument();
  await userEvent.click(within(s.li).getByRole("button", { name: "Open the app" }));
  expect(s.openProject).toHaveBeenLastCalledWith("travel-2");
}, 10_000);
it("a stopped build shows no older app as ready", async () => {
  done = true;
  const s = await open();
  await click(s.li);
  job = { status: "cancelled" }; // stopped by voice, on another page
  await waitFor(() => expect(within(s.li).getByRole("button", { name: /into code/ })).toBeEnabled(), { timeout: 6000 });
  expect(within(s.li).queryByText(/The code is ready/)).toBeNull();
}, 10_000);
