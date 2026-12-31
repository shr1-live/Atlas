import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/errors";
import type { Api, TopicCheckRun } from "../api";
import { handOver, takeOver } from "../lib/handoff";
import { clearNews } from "../lib/news";
import { renderApp } from "./utils";

const admin = "admin@example.com";
const DOG = "Can I bring my dog to the office?";
const phone = () => vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("max-width: 760px") || q.includes("reduced-motion"), media: q, addEventListener() {}, removeEventListener() {} }));
const withAi = (over: Partial<Api["ai"]>) => (b: Api) => ({ ...b, ai: { ...b.ai, ...over } });

afterEach(() => {
  vi.unstubAllGlobals();
  clearNews();
  sessionStorage.clear();
  localStorage.clear();
});

describe("Phone: four places at the bottom", () => {
  it("shows an employee Home, Documents, Code and More, and no Manage", async () => {
    phone();
    renderApp();
    const bar = await screen.findByRole("navigation", { name: "Places" });
    expect(within(bar).getAllByRole("listitem").map((x) => x.textContent)).toEqual(["Home", "Documents", "Code", "More"]);
    expect(within(bar).getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
    await userEvent.click(within(bar).getByRole("link", { name: "Documents" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Documents" })).toBeInTheDocument();
  });
  it("More opens the drawer, Escape closes it, and the focus comes back", async () => {
    phone();
    renderApp();
    const more = await screen.findByRole("button", { name: "More" });
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
    await userEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Close menu" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(more).toHaveFocus();
  });
  it("goes from Manage to a page and back, without a row of tabs", async () => {
    phone();
    renderApp({ email: admin, route: "/manage" });
    await userEvent.click(await screen.findByRole("link", { name: /^Audit log/ }));
    const back = await screen.findByRole("navigation", { name: "Manage" });
    expect(within(back).getAllByRole("link")).toHaveLength(1);
    await userEvent.click(within(back).getByRole("link", { name: "Manage" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Manage" })).toBeInTheDocument();
  });
  it("puts the choices of the question box behind one button that says what is searched", async () => {
    phone();
    renderApp();
    const opts = await screen.findByRole("button", { name: /^Options\. Search in: All documents/ });
    expect(opts).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(opts);
    expect(opts).toHaveAttribute("aria-expanded", "true");
    await screen.findByRole("option", { name: "Travel and expenses policy 2026" });
    await userEvent.selectOptions(screen.getByLabelText("Search in"), "Travel and expenses policy 2026");
    expect(screen.getByRole("button", { name: /^Options\. Search in: Travel and expenses/ })).toBeInTheDocument();
  });
});

describe("Manage overview", () => {
  it("lists every admin page and what waits there", async () => {
    renderApp({ email: admin, route: "/manage" });
    expect(await screen.findByRole("link", { name: /^Users .* 1 waiting$/ })).toHaveAttribute("href", "/admin/users");
    expect(await screen.findByRole("link", { name: /^Missing topics .* 2 open$/ })).toHaveAttribute("href", "/admin/gaps");
    expect(await screen.findByRole("link", { name: /^Security .* 2 alerts$/ })).toBeInTheDocument();
  });
  it("says so when a count could not be loaded, and the links still work", async () => {
    renderApp({ email: admin, route: "/manage", api: withAi({ briefing: async () => Promise.reject(new Error("x")) }) });
    expect(await screen.findByText(/Some counts could not be loaded/)).toBeInTheDocument();
    expect(within(screen.getByRole("main")).getByRole("link", { name: /^Missing topics/ })).toHaveTextContent(/^Missing topicsQuestions no document answered$/);
  });
  it("is closed for an employee", async () => {
    renderApp({ route: "/manage" });
    expect(await screen.findByRole("alert")).toHaveTextContent("not allowed");
  });
});

describe("The loop: a missing topic, a document, the answer, the admin's yes", () => {
  it("walks through all of it", async () => {
    renderApp({ email: admin, route: "/admin/gaps" });
    await userEvent.click(await screen.findByRole("button", { name: `Check now: ${DOG}` }));
    expect(await screen.findByText("Still not answered. No document covers it yet.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: `Add a document for: ${DOG}` }));
    const card = await screen.findByRole("region", { name: "Missing topic" });
    expect(card).toHaveTextContent(DOG);
    expect(within(card).queryByRole("button", { name: /Check now/ })).toBeNull(); // nothing to check before the document is in
    await screen.findByRole("list", { name: "Documents" });
    await userEvent.selectOptions(screen.getByLabelText("Department"), "people");
    await userEvent.upload(screen.getByLabelText("File"), new File(["Dogs may come on Fridays."], "dogs.txt", { type: "text/plain" }));
    await userEvent.click(screen.getByRole("button", { name: "Upload document" }));
    await userEvent.click(await within(card).findByRole("button", { name: `Check now: ${DOG}` }));
    expect(await within(card).findByText(/From: dogs/)).toBeInTheDocument();
    await userEvent.click(within(card).getByRole("button", { name: `Yes, this answers it: ${DOG}` }));
    expect(await screen.findByText(/^Covered\./)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Missing topic" })).toBeNull();
  });
  const WAITS: TopicCheckRun = { id: "r1", status: "waiting", step: "approve", result: null, titles: ["Handbook"], answer: "Dogs on Fridays. [1]" };
  it("closes nothing without the yes, and a no leaves it open", async () => {
    const decideGap = vi.fn(async () => ({ ...WAITS, status: "done" as const, result: "rejected" as const, answer: undefined }));
    renderApp({ email: admin, route: "/admin/gaps", api: withAi({ checkGap: async () => WAITS, decideGap }) });
    await userEvent.click(await screen.findByRole("button", { name: `Check now: ${DOG}` }));
    expect(await screen.findByText("Dogs on Fridays. [1]")).toBeInTheDocument();
    expect(decideGap).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: `No, leave it open: ${DOG}` }));
    expect(decideGap).toHaveBeenCalledWith("r1", false);
    expect(await screen.findByText("Left open.")).toBeInTheDocument();
    expect(screen.queryByText("Dogs on Fridays. [1]")).toBeNull();
  });
  it("shows a refused check in words, and can try again", async () => {
    const checkGap = vi.fn().mockRejectedValueOnce(new ApiError({ status: 503, code: "workflow_not_ready", message: "Checking a topic is not set up yet." })).mockResolvedValue(WAITS);
    renderApp({ email: admin, route: "/admin/gaps", api: withAi({ checkGap }) });
    const button = await screen.findByRole("button", { name: `Check now: ${DOG}` });
    await userEvent.click(button);
    expect((await screen.findAllByRole("alert")).length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole("button", { name: `Check now: ${DOG}` }));
    expect(await screen.findByText("Dogs on Fridays. [1]")).toBeInTheDocument();
  });
});

describe("The topic belongs to the admin who came with it", () => {
  it("moves the focus to the result", async () => {
    renderApp({ email: admin, route: "/admin/gaps" });
    await userEvent.click(await screen.findByRole("button", { name: `Check now: ${DOG}` }));
    await waitFor(() => expect(document.activeElement).toHaveTextContent("Still not answered"));
  });
  it("is not there for the next person in this tab", async () => {
    renderApp({ email: admin, route: "/admin/gaps" });
    await userEvent.click(await screen.findByRole("link", { name: `Add a document for: ${DOG}` }));
    await screen.findByRole("region", { name: "Missing topic" });
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await userEvent.type(await screen.findByLabelText("Email"), "sam@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "x");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByRole("heading", { level: 1, name: "Documents" });
    await screen.findByRole("list", { name: "Documents" });
    expect(screen.queryByText(DOG)).toBeNull();
    expect(screen.queryByRole("button", { name: /Needs review/ })).toBeNull();
  });
});

describe("Words given on another page are not lost", () => {
  it("asks a question that was typed in Quick actions on the Documents page", async () => {
    renderApp({ route: "/documents" });
    await screen.findByRole("heading", { level: 1, name: "Documents" });
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.type(screen.getByRole("combobox", { name: "What do you want to do?" }), "Who approves expenses?{Enter}");
    expect(await screen.findByRole("article", { name: "Atlas answer" })).toBeInTheDocument();
  });
  it("asks it once only", async () => {
    const askStream = vi.fn(async () => ({ request_id: "r", answer: "Yes.", refused: false, reason: null, sources: [] }) as never);
    renderApp({ api: withAi({ askStream }) });
    await screen.findByLabelText("Ask about your documents");
    handOver("ask", "Who approves expenses?"); // the page is open: the event is enough
    await waitFor(() => expect(askStream).toHaveBeenCalledTimes(1));
    expect(takeOver("ask")).toBeNull();
  });
  it("forgets them when the person signs out", async () => {
    const view = renderApp({ route: "/documents" });
    await screen.findByRole("heading", { level: 1, name: "Documents" });
    handOver("write", "my secret plan");
    view.unmount();
    expect(takeOver("write")).toBeNull();
  });
});

describe("Lists", () => {
  it("shows only the documents that need a review, and all again", async () => {
    renderApp({ email: admin, route: "/documents?show=review" });
    const list = await screen.findByRole("list", { name: "Documents" });
    expect(within(list).getAllByRole("heading").map((h) => h.textContent)).toEqual(["Expenses guide", "Contractor handbook"]);
    await userEvent.click(screen.getByRole("button", { name: "All" }));
    expect(within(screen.getByRole("list", { name: "Documents" })).getAllByRole("heading")).toHaveLength(3);
  });
  it("shows the newest alert and counts the rest, never on the Security page", async () => {
    const view = renderApp({ email: admin, route: "/documents" });
    expect(await screen.findByRole("button", { name: "Close this message" })).toBeInTheDocument();
    expect(screen.getByText("1 more after this")).toBeInTheDocument();
    view.unmount();
    renderApp({ email: admin, route: "/admin/security" });
    await screen.findByText("Act now");
    expect(screen.queryByRole("button", { name: "Close this message" })).toBeNull();
  });
});
