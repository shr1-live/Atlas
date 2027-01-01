import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError, createMockApi, createRealApi, type Api, type DefectFull, type QaOverview, type QaProjectFull, type TeamTask } from "../api";
import { codeLink, foundWords, pullLink, watchState } from "../lib/quality";
import { ago, dueWords, safeLink } from "../lib/work";
import { todayIso } from "../lib/format";
import { renderApp } from "./utils";

const PRIYA = "priya@example.com"; // manager, and the QA person of the demo project
const SAM = "sam@example.com"; // employee, in the project
const HANA = "admin@example.com";
const user = userEvent;

const team = (over: Partial<Api["ai"]["team"]>) => (b: Api): Api => ({ ...b, ai: { ...b.ai, team: { ...b.ai.team, ...over } } });
const quality = (over: Partial<Api["ai"]["quality"]>) => (b: Api): Api => ({ ...b, ai: { ...b.ai, quality: { ...b.ai.quality, ...over } } });
const phone = () => vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("max-width: 760px") || q.includes("reduced-motion"), media: q, addEventListener() {}, removeEventListener() {} }));
const main = () => within(screen.getByRole("main"));
/** What the demo knows, to change one part of it. */
const demo = (email: string) => createMockApi(() => email, 0).ai;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe("Words and links", () => {
  it("says what is late by whole days", () => {
    expect(dueWords("2027-01-01", false, "2027-01-03")).toEqual({ words: "Late by 2 days", late: true, soon: false });
    expect(dueWords("2027-01-02", false, "2027-01-03").words).toBe("Late by 1 day");
    expect(dueWords("2027-01-03", false, "2027-01-03")).toEqual({ words: "Due today", late: false, soon: true });
    expect(dueWords("2027-01-04", false, "2027-01-03").words).toBe("Due tomorrow");
    expect(dueWords("2027-01-20", false, "2027-01-03")).toEqual({ words: "Due 20 Jan 2027", late: false, soon: false });
    expect(dueWords("2027-01-01", true, "2027-01-03").late).toBe(false); // finished is never late
    expect(dueWords("2027-03-28", false, "2027-03-29").words).toBe("Late by 1 day"); // the clocks change that night
  });
  it("says when something happened", () => {
    const now = Date.parse("2027-01-10T12:00:00Z");
    expect(ago("2027-01-10T11:59:40Z", now)).toBe("just now");
    expect(ago("2027-01-10T11:59:00Z", now)).toBe("1 minute ago");
    expect(ago("2027-01-10T09:00:00Z", now)).toBe("3 hours ago");
    expect(ago("2027-01-08T09:00:00Z", now)).toBe("2 days ago");
    expect(ago("2026-12-01T12:00:00Z", now)).toBe("1 Dec 2026");
    expect(ago("nonsense", now)).toBe("");
  });
  it("a notice opens only pages of these two features", () => {
    for (const ok of ["/team", "/team/0b0e7c1e-1111-4222-8333-444455556666", "/quality/defect/d-1"]) expect(safeLink(ok)).toBe(ok);
    for (const bad of ["https://evil.example", "//evil.example", "/admin/users", "/team/../admin", "javascript:alert(1)", "/quality/a/b/c"]) expect(safeLink(bad)).toBeNull();
  });
  it("a place written by an AI becomes a link only when it is a plain path of the repository", () => {
    expect(codeLink("a/b", "main", "src/x y.ts")).toBeNull();
    expect(codeLink("a/b", "main", "src/x.ts", 3)).toBe("https://github.com/a/b/blob/main/src/x.ts#L3");
    expect(codeLink("a/b", "feature/x", "src/[id].tsx")).toBe("https://github.com/a/b/blob/feature/x/src/%5Bid%5D.tsx");
    for (const bad of ["../../../login", "src/../../x", "a?b", "https://evil.example/x", "", "a//b"]) expect(codeLink("a/b", "main", bad), bad).toBeNull();
    expect(pullLink("https://github.com/a/b/pull/7")).toBe("https://github.com/a/b/pull/7");
    for (const bad of ["https://github.com.evil.example/a/b/pull/7", "javascript:alert(1)", "https://github.com/a/b/pull/7?x", null]) expect(pullLink(bad)).toBeNull();
  });
  it("never says that there are no defects", () => {
    expect(foundWords({ status: "done" }, 0)).toBe("Nothing found");
    expect(foundWords({ status: "done" }, 1)).toBe("1 possible defect");
    expect(foundWords({ status: "failed" }, 0)).toBe("Could not be reviewed");
  });
});

describe("Team tasks", () => {
  it("shows what is late first, and who has how much", async () => {
    renderApp({ email: PRIYA, route: "/team" });
    const col = await screen.findByRole("region", { name: /^To do/ });
    const cards = within(col).getAllByRole("listitem");
    expect(cards[0]).toHaveTextContent("Send the travel report for December");
    expect(cards[0]).toHaveTextContent("Late by 2 days");
    expect(cards[1]).toHaveTextContent("Order a second monitor");
    expect(await screen.findByRole("button", { name: "Sam Lee: 1 open, 1 late" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Late 1" })).toBeInTheDocument();
  });

  it("gives a task to a colleague, who gets a notice and finishes it; the giver hears of it", async () => {
    let email = PRIYA;
    const shared = createMockApi(() => email, 0);
    const first = renderApp({ email: PRIYA, route: "/team", api: () => shared });
    await user.type(await screen.findByLabelText("What is to do?"), "Write the handbook");
    await user.selectOptions(await screen.findByLabelText("Who does it?"), await screen.findByRole("option", { name: "Ana Costa" }));
    await user.click(screen.getByRole("button", { name: "Give task" }));
    expect(await screen.findByText("Given to Ana Costa: Write the handbook")).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Write the handbook" })).toBeInTheDocument();
    expect(screen.getByLabelText("What is to do?")).toHaveValue("");
    first.unmount();

    email = SAM; // the demo has no sign-in for Ana: Sam is the other person here
    const made = (await shared.ai.team.list()).find((t) => t.title === "Write the handbook");
    expect(made).toBeUndefined(); // Sam is not part of it, so Sam does not see it
    renderApp({ email: SAM, route: "/ask", api: () => shared });
    await user.click(await screen.findByRole("button", { name: "Notices, 1 new" }));
    await user.click(within(screen.getByRole("dialog", { name: "Notices" })).getByRole("button", { name: /Priya Shah gave you a task/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Send the travel report for December" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Notices" })).toBeInTheDocument(); // read now
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull(); // not the giver
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByText("Set to: Done")).toBeInTheDocument();
    email = PRIYA;
    expect((await shared.ai.team.notices()).items[0].words).toBe("Sam Lee finished: Send the travel report for December");
  });

  it("filters by view and by person, and says so when nothing is late", async () => {
    renderApp({ email: PRIYA, route: "/team" });
    await screen.findByRole("region", { name: /^To do/ });
    await user.click(screen.getByRole("button", { name: /^For me/ }));
    expect(main().getByRole("link", { name: /Order a second monitor/ })).toBeInTheDocument();
    expect(main().queryByRole("link", { name: /travel report/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: /^All/ }));
    await user.click(screen.getByRole("button", { name: "Ana Costa: 1 open" }));
    expect(main().queryByRole("link", { name: /travel report/ })).toBeNull();
    expect(main().getByRole("link", { name: /Slides/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Show everybody/ }));
    await user.click(screen.getByRole("button", { name: /^Late/ }));
    expect(screen.queryByRole("region", { name: /^Done/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Start: Send the travel report for December" }));
    await screen.findByText("In work: Send the travel report for December");
    await user.click(screen.getByRole("button", { name: "Finish: Send the travel report for December" }));
    expect(await screen.findByRole("heading", { name: "Nothing is late" })).toBeInTheDocument();
  });

  it("changes a task, and shows the newest state when somebody was faster", async () => {
    const change = vi.fn<Api["ai"]["team"]["change"]>().mockRejectedValueOnce(new ApiError({ status: 409, code: "changed", message: "Somebody else changed this task a moment ago. Look at it again." }));
    let real: Api["ai"]["team"]["change"];
    renderApp({ email: PRIYA, route: "/team/t-report", api: (b) => ((real = b.ai.team.change), change.mockImplementation((...a) => real(...a)), team({ change })(b)) });
    await user.click(await screen.findByRole("button", { name: "Change" }));
    const title = screen.getByLabelText("What is to do?");
    await user.clear(title);
    await user.type(title, "Send the report now");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Somebody else changed this task");
    expect(screen.getByLabelText("What is to do?")).toHaveValue("Send the report now"); // the words are not lost
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Send the report now" })).toBeInTheDocument();
    expect(screen.getByText(/changed the text/)).toBeInTheDocument();
  });

  it("writes a comment and shows words as text, never as HTML", async () => {
    renderApp({ email: PRIYA, route: "/team/t-report" });
    await user.type(await screen.findByLabelText("Write a comment"), "<img src=x onerror=alert(1)>");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("<img src=x onerror=alert(1)>")).toBeInTheDocument();
    expect(document.querySelector("img[src=x]")).toBeNull();
    expect(screen.getByLabelText("Write a comment")).toHaveValue("");
  });

  it("asks before it deletes, then goes back to the list", async () => {
    renderApp({ email: PRIYA, route: "/team/t-slides" });
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    await user.click(screen.getByRole("button", { name: "Yes, delete" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Team tasks" })).toBeInTheDocument();
    await screen.findByRole("region", { name: /^To do/ });
    expect(screen.queryByRole("link", { name: /Slides/ })).toBeNull();
  });

  it("a task of other people looks like one that does not exist", async () => {
    renderApp({ email: SAM, route: "/team/t-slides" });
    expect(await screen.findByRole("alert")).toHaveTextContent("could not find this");
  });

  it("says when the server is not ready for it, and keeps the page when a look in the background fails", async () => {
    renderApp({ email: SAM, route: "/team", api: team({ list: async () => Promise.reject(new ApiError({ status: 503, code: "team_not_ready", message: "x" })) }) });
    expect(await screen.findByText("Team tasks is not switched on yet. Please tell an admin.")).toBeInTheDocument();
    expect(screen.queryByText("Atlas is waking up")).toBeNull();
  });

  it("one press is one request", async () => {
    let end: (t: TeamTask) => void = () => undefined;
    const change = vi.fn<Api["ai"]["team"]["change"]>(() => new Promise((r) => (end = r)));
    renderApp({ email: PRIYA, route: "/team", api: team({ change }) });
    const start = await screen.findByRole("button", { name: "Start: Send the travel report for December" });
    await user.click(start);
    await user.click(start);
    expect(change).toHaveBeenCalledTimes(1);
    expect(change.mock.calls[0]).toEqual(["t-report", { rev: 1, status: "doing" }]);
    end({} as TeamTask);
    await screen.findByText("In work: Send the travel report for December");
  });
});

describe("The bell", () => {
  it("marks all as read, and Escape closes it and gives the focus back", async () => {
    renderApp({ email: PRIYA });
    await user.click(await screen.findByRole("button", { name: "Notices, 2 new" }));
    await user.click(screen.getByRole("button", { name: "Mark all as read" }));
    expect(await screen.findByRole("button", { name: "Notices" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Notices" })).toBeNull();
    expect(screen.getByRole("button", { name: "Notices" })).toHaveFocus();
  });
  it("does not follow a link that leads somewhere else", async () => {
    renderApp({ email: SAM, api: team({ notices: async () => ({ unseen: 1, items: [{ id: "n", words: "Look here", link: "https://evil.example", seen: false, at: new Date().toISOString() }] }), seen: async () => undefined }) });
    await user.click(await screen.findByRole("button", { name: "Notices, 1 new" }));
    await user.click(screen.getByRole("button", { name: /Look here/ }));
    expect(screen.queryByRole("dialog", { name: "Notices" })).toBeNull();
    expect(screen.getByLabelText("Ask about your documents")).toBeInTheDocument();
  });
  it("is in the bar at the top of a phone, and the rest of Atlas works without it", async () => {
    phone();
    renderApp({ email: SAM, api: team({ notices: async () => Promise.reject(new ApiError({ status: 404, code: "not_found", message: "" })) }) });
    const bell = await screen.findByRole("button", { name: "Notices" });
    expect(screen.getAllByRole("button", { name: "Notices" })).toHaveLength(1);
    await user.click(bell);
    expect(screen.getByText("The notices could not be read just now.")).toBeInTheDocument();
  });
});

describe("Quality", () => {
  it("shows each project with what is found, being fixed and ready for QA", async () => {
    renderApp({ email: PRIYA, route: "/quality" });
    const counts = await screen.findByRole("list", { name: "Defects of Leave app" });
    expect(within(counts).getAllByRole("listitem").map((x) => x.textContent)).toEqual(["1 found", "0 being fixed", "1 ready for QA"]);
    expect(screen.getByText("Computer connected")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add a project" })).toBeNull(); // not an admin
    expect(screen.getByText(/It can miss a defect/)).toBeInTheDocument();
  });

  it("an admin adds a project that the computer offers", async () => {
    renderApp({ email: HANA, route: "/quality" });
    await user.click(await screen.findByRole("button", { name: "Add a project" }));
    expect(screen.getByLabelText("Repository on GitHub")).toHaveValue("example-org/customer-portal");
    await user.type(screen.getByLabelText("Name in Atlas"), "Customer portal");
    await screen.findByRole("option", { name: "Ana Costa" });
    await user.selectOptions(screen.getByLabelText(/^Who is the QA person/), "u-ana");
    expect(screen.queryByRole("checkbox", { name: "Ana Costa" })).toBeNull(); // the QA person is in it anyway
    await user.click(screen.getByRole("checkbox", { name: "Sam Lee" }));
    await user.click(screen.getByRole("button", { name: "Add project" }));
    expect(await screen.findByRole("link", { name: "Customer portal" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add a project" })).toBeNull(); // nothing more on offer
  });

  it("tells an admin what to do when no computer offers a project", async () => {
    const none: QaOverview = { computer: "off", connected: false, projects: [], offers: [], refused: [] };
    renderApp({ email: HANA, route: "/quality", api: quality({ overview: async () => none }) });
    expect(await screen.findByText("Computer not connected")).toBeInTheDocument();
    expect(screen.getByText(/Start Atlas Fixer on the computer that has the code/)).toBeInTheDocument();
    expect(screen.getByText(/ATLAS_FIXER_KEY/)).toBeInTheDocument();
  });

  it("from the merge to the defect: what changed, what to try, what was found", async () => {
    renderApp({ email: PRIYA, route: "/quality/project/p-leave" });
    await user.click(await screen.findByRole("button", { name: /^Merges/ }));
    expect(main().getByText("Could not be reviewed")).toBeInTheDocument();
    await user.click(main().getByRole("link", { name: "#41 Let managers approve from the list" }));
    expect(await screen.findByText("1 possible defect")).toBeInTheDocument();
    const box = screen.getByRole("checkbox", { name: "Approve a request from the list as a manager." });
    await user.click(box);
    expect(box).toBeChecked();
    await user.click(screen.getByRole("link", { name: "An employee can approve their own request" }));
    expect(await screen.findByText("Send the approve request with the number of your own request.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /server\/approve\.py:34/ })).toHaveAttribute("href", "https://github.com/example-org/leave-app/blob/main/server/approve.py#L34");
    expect(screen.getByRole("list", { name: "How far it is" })).toBeInTheDocument();
  });

  it("Atlas fixes it, somebody merges it, QA closes it", async () => {
    const shared = createMockApi(() => PRIYA, 0);
    const first = renderApp({ email: PRIYA, route: "/quality/defect/d-approve", api: () => shared });
    await user.click(await screen.findByRole("button", { name: "Let Atlas fix it" }));
    expect(screen.getByText(/It never merges/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Let Atlas fix it" }));
    expect(await screen.findByText("Atlas starts to write a fix.")).toBeInTheDocument();
    first.unmount();
    // In the demo the merge happens by itself. QA hears of it and opens it again from the notice.
    await waitFor(async () => expect((await shared.ai.quality.defect("d-approve")).status).toBe("ready"));
    renderApp({ email: PRIYA, route: "/ask", api: () => shared });
    await user.click(await screen.findByRole("button", { name: /^Notices, / }));
    await user.click(screen.getByRole("button", { name: /ready for your test: An employee can approve/ }));
    await user.click(await screen.findByRole("button", { name: "Tested, close it" }));
    await user.click(screen.getByRole("button", { name: "Tested, close it" }));
    expect(await screen.findByText("Closed.")).toBeInTheDocument();
    expect(screen.getByText(/^tested it and closed it/)).toBeInTheDocument(); // the history
    expect(screen.getByText(/^QA tested it and closed it/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open it again" })).toBeInTheDocument();
  });

  it("gives a defect to a person of the project, who gets a team task", async () => {
    renderApp({ email: PRIYA, route: "/quality/defect/d-approve" });
    await user.click(await screen.findByRole("button", { name: "Give it to a person" }));
    const who = screen.getByLabelText("Who fixes it?");
    await within(who).findByRole("option", { name: "Sam Lee" });
    expect(within(who).queryByRole("option", { name: "Ana Costa" })).toBeNull(); // not in the project
    await user.selectOptions(who, "u-sam");
    await user.click(screen.getByRole("button", { name: "Give it to a person" }));
    expect(await screen.findByText("Sam Lee has it.")).toBeInTheDocument();
    await user.click(within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: "Team tasks" }));
    await user.click(await screen.findByRole("link", { name: "Fix: An employee can approve their own request" }));
    expect(await screen.findByRole("link", { name: "Open the defect" })).toHaveAttribute("href", "/quality/defect/d-approve");
  });

  it("wants a reason before a finding is thrown away", async () => {
    renderApp({ email: PRIYA, route: "/quality/defect/d-approve" });
    await user.click(await screen.findByRole("button", { name: "Not a defect" }));
    expect(screen.getByRole("button", { name: "Not a defect" })).toBeDisabled();
    await user.type(screen.getByLabelText("Why? One sentence"), "The gateway checks it.");
    await user.click(screen.getByRole("button", { name: "Not a defect" }));
    expect(await screen.findByText("Marked as not a defect.")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "How far it is" })).toBeNull();
  });

  it("a member reads and comments, and cannot decide", async () => {
    renderApp({ email: SAM, route: "/quality/defect/d-approve" });
    expect(await screen.findByText(/QA decides what happens with it/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Let Atlas fix it" })).toBeNull();
    expect(screen.getByLabelText("Write a comment")).toBeInTheDocument();
  });

  it("says that a fix waits when the computer is off, and that Atlas was not sure", async () => {
    const d: DefectFull = { ...(await demo(PRIYA).quality.defect("d-approve")), sure: false, status: "fixing", fixer: "atlas", can: ["reopen"], computer: "off" };
    renderApp({ email: PRIYA, route: "/quality/defect/d-approve", api: quality({ defect: async () => d }) });
    expect(await screen.findByText(/as soon as the computer is connected again/)).toBeInTheDocument();
    expect(screen.getByText(/A second look at the code was not sure/)).toBeInTheDocument();
  });

  it("a person reports a defect", async () => {
    renderApp({ email: SAM, route: "/quality/project/p-leave" });
    await user.click(await screen.findByRole("button", { name: "Report a defect" }));
    await user.type(screen.getByLabelText("What is wrong?"), "The date is wrong in winter");
    await user.type(screen.getByLabelText(/^How can somebody see it/), "Choose 1 January{Enter}{Enter}Send it");
    await user.click(screen.getByRole("button", { name: "Report" }));
    await user.click(await screen.findByRole("link", { name: "The date is wrong in winter" }));
    expect(await screen.findByText("Choose 1 January")).toBeInTheDocument();
    expect(screen.getByText("Reported by a person")).toBeInTheDocument();
    expect(screen.queryByText(/A second look/)).toBeNull();
  });

  it("answers a question about the project with the places it comes from", async () => {
    renderApp({ email: SAM, route: "/quality/project/p-leave?show=ask" });
    expect(await screen.findByRole("link", { name: /server\/leave\.py:88/ })).toBeInTheDocument();
    await user.type(screen.getByLabelText("Ask about this project"), "How does sign-in work?");
    await user.click(screen.getByRole("button", { name: "Ask" }));
    expect(await screen.findByRole("heading", { name: "How does sign-in work?" })).toBeInTheDocument();
  });

  it("keeps the question when the computer is off", async () => {
    renderApp({ email: SAM, route: "/quality/project/p-leave?show=ask", api: quality({ ask: async () => Promise.reject(new ApiError({ status: 409, code: "offline", message: "The computer with the code is not connected. Start Atlas Fixer, then ask again." })) }) });
    await user.type(await screen.findByLabelText("Ask about this project"), "How does sign-in work?");
    await user.click(screen.getByRole("button", { name: "Ask" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Start Atlas Fixer, then ask again");
    expect(screen.getByLabelText("Ask about this project")).toHaveValue("How does sign-in work?");
  });

  it("says why a project could not be read, and only QA starts it again", async () => {
    const p: QaProjectFull = { ...(await demo(PRIYA).quality.project("p-leave")), notes: null, state: "failed", trouble: "The repository is empty." };
    const readAgain = vi.fn(async () => p);
    const view = renderApp({ email: PRIYA, route: "/quality/project/p-leave?show=about", api: quality({ project: async () => p, readAgain }) });
    expect(await screen.findByText("The repository is empty.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Read the project again" }));
    expect(readAgain).toHaveBeenCalledWith("p-leave");
    view.unmount();
    renderApp({ email: SAM, route: "/quality/project/p-leave?show=about", api: quality({ project: async () => ({ ...p, my_role: "member" }) }) });
    await screen.findByText("The repository is empty.");
    expect(screen.queryByRole("button", { name: "Read the project again" })).toBeNull();
  });
});

describe("What the reviews of 2027-01-01 found", () => {
  const defectAs = async (over: Partial<DefectFull>, email = PRIYA): Promise<DefectFull> => ({ ...(await demo(email).quality.defect("d-approve")), ...over });
  const changed = () => new ApiError({ status: 409, code: "changed", message: "Somebody else changed this defect a moment ago. Look at it again." });

  it("knows when nobody sees new merges", () => {
    const now = Date.parse("2027-01-10T12:00:00Z");
    const p = { watched: true, created_at: "2027-01-01T00:00:00Z", looked_at: "2027-01-10T11:58:00Z" };
    expect(watchState(p, "ready", now)).toBe("ok");
    expect(watchState({ ...p, looked_at: "2027-01-10T11:30:00Z" }, "ready", now)).toBe("late");
    expect(watchState({ ...p, looked_at: null }, "busy", now)).toBe("late");
    expect(watchState({ ...p, looked_at: null, created_at: "2027-01-10T11:59:00Z" }, "ready", now)).toBe("ok"); // it was added a minute ago
    expect(watchState({ ...p, watched: false }, "ready", now)).toBe("list");
    expect(watchState({ ...p, watched: false, looked_at: null }, "off", now)).toBe("ok"); // "not connected" stands there already
  });

  it("warns on the project page when merges are not seen, and when the QA person is gone", async () => {
    const p: QaProjectFull = { ...(await demo(HANA).quality.project("p-leave")), watched: false, qa_user: "u-left" };
    renderApp({ email: HANA, route: "/quality/project/p-leave", api: quality({ project: async () => p }) });
    expect(await screen.findByText(/New merges are not seen now/)).toBeInTheDocument();
    expect(await screen.findByText(/has no account any more, so nobody gets the notices/)).toBeInTheDocument();
  });

  it("lets go of a member without an account when the project is saved, and wants a new QA person", async () => {
    const p: QaProjectFull = { ...(await demo(HANA).quality.project("p-leave")), qa_user: "u-left", members: ["u-sam", "u-away"] };
    const changeProject = vi.fn<Api["ai"]["quality"]["changeProject"]>(async () => p);
    renderApp({ email: HANA, route: "/quality/project/p-leave?show=people", api: quality({ project: async () => p, changeProject }) });
    await user.click(await screen.findByRole("button", { name: "Change people or name" }));
    expect(await screen.findByText(/The QA person has no account any more/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.selectOptions(screen.getByLabelText(/^Who is the QA person/), "u-ana");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(changeProject).toHaveBeenCalledWith("p-leave", { name: "Leave app", qa_user: "u-ana", members: ["u-sam"] });
  });

  it("shows an admin why a project of the computer is missing, and where its list is", async () => {
    const o = await demo(HANA).quality.overview();
    renderApp({ email: HANA, route: "/quality", api: quality({ overview: async () => ({ ...o, refused: [{ repo: "notes", why: "This is not an address on github.com." }] }) }) });
    expect(await screen.findByText(/This is not an address on github\.com/)).toBeInTheDocument();
    expect(screen.getByText("A project is missing here?")).toBeInTheDocument(); // also while there is something on offer
    expect(document.querySelector('a[href="http://127.0.0.1:8787/setup"]')).not.toBeNull();
  });

  it("says why Atlas does not write the fix, and offers a person first", async () => {
    const no = await defectAs({ atlas_fix: "no", can: ["assign", "reject"] });
    const view = renderApp({ email: PRIYA, route: "/quality/defect/d-approve", api: quality({ defect: async () => no }) });
    expect(await screen.findByText(/Atlas may not write fixes for this project/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Give it to a person" })).toHaveClass("btn-primary");
    view.unmount();
    renderApp({ email: PRIYA, route: "/quality/defect/d-approve", api: quality({ defect: async () => ({ ...no, atlas_fix: "off", computer: "off" }) }) });
    expect(await screen.findByText(/only while the computer with the code is connected/)).toBeInTheDocument();
  });

  it("a check that waits for the computer has a way out", async () => {
    const d = await defectAs({ status: "checking", fixer: "atlas", can: ["fixed", "reopen"], computer: "claude" });
    renderApp({ email: PRIYA, route: "/quality/defect/d-approve", api: quality({ defect: async () => d }) });
    expect(await screen.findByText(/as soon as Claude gives answers again/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "It is fixed" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop this fix" })).toBeInTheDocument();
  });

  it("keeps the words and takes the newest version when somebody was faster", async () => {
    let rev = 1;
    const base = await defectAs({});
    const step = vi.fn<Api["ai"]["quality"]["step"]>(async () => base);
    step.mockImplementationOnce(async () => {
      rev = 5;
      throw changed();
    });
    renderApp({ email: PRIYA, route: "/quality/defect/d-approve", api: quality({ defect: async () => ({ ...base, rev }), step }) });
    await user.click(await screen.findByRole("button", { name: "Not a defect" }));
    await user.type(screen.getByLabelText("Why? One sentence"), "The gateway checks it.");
    await user.click(screen.getByRole("button", { name: "Not a defect" }));
    const card = screen.getByRole("region", { name: "What happens now" });
    expect(await within(card).findByRole("alert")).toHaveTextContent("Somebody else changed this defect");
    await user.click(screen.getByRole("button", { name: "Not a defect" }));
    expect(step.mock.calls.map((c) => [c[1].rev, c[1].note])).toEqual([[1, "The gateway checks it."], [5, "The gateway checks it."]]);
  });

  it("the keyboard goes into a form and back to its button", async () => {
    renderApp({ email: PRIYA, route: "/quality/defect/d-approve" });
    await user.click(await screen.findByRole("button", { name: "Give it to a person" }));
    expect(screen.getByRole("heading", { name: "Give it to a person" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Give it to a person" })).toHaveFocus();
  });

  it("a task of a defect ends on the page of the defect", async () => {
    const shared = createMockApi(() => PRIYA, 0);
    const d = await shared.ai.quality.defect("d-approve");
    await shared.ai.quality.step(d.id, { rev: d.rev, do: "assign", person: "u-sam" });
    const t = (await shared.ai.team.list()).find((x) => x.defect_id === d.id)!;
    await expect(shared.ai.team.change(t.id, { rev: t.rev, status: "done" })).rejects.toMatchObject({ code: "on_defect" });
    await shared.ai.team.change(t.id, { rev: t.rev, status: "doing" });
    const view = renderApp({ email: PRIYA, route: "/team", api: () => shared });
    expect(await screen.findByRole("link", { name: `Open the defect: ${t.title}` })).toHaveAttribute("href", "/quality/defect/d-approve");
    expect(screen.queryByRole("button", { name: `Finish: ${t.title}` })).toBeNull();
    view.unmount();
    renderApp({ email: PRIYA, route: `/team/${t.id}`, api: () => shared });
    expect(await screen.findByRole("button", { name: "In work" })).toBeInTheDocument();
    for (const name of ["Done", "Delete"]) expect(screen.queryByRole("button", { name })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Change" }));
    expect(screen.queryByLabelText("Who does it?")).toBeNull();
  });

  it("says when the names could not be loaded, and loads them again", async () => {
    let calls = 0;
    renderApp({ email: PRIYA, route: "/team", api: (b) => team({ people: async () => (calls++ === 0 ? Promise.reject(new ApiError({ status: 503, code: "x", message: "x" })) : b.ai.team.people()) })(b) });
    await user.click(await screen.findByRole("button", { name: "Load the names again" }));
    expect(await screen.findByRole("option", { name: "Ana Costa" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load the names again" })).toBeNull();
  });

  it("marks only the notices on the screen as read", async () => {
    const seen = vi.fn<Api["ai"]["team"]["seen"]>(async () => undefined);
    renderApp({ email: SAM, api: team({ notices: async () => ({ unseen: 1, items: [{ id: "n1", words: "One", link: "/team", seen: false, at: new Date().toISOString() }, { id: "n0", words: "Old", link: "/team", seen: true, at: new Date().toISOString() }] }), seen }) });
    await user.click(await screen.findByRole("button", { name: "Notices, 1 new" }));
    await user.click(screen.getByRole("button", { name: "Mark all as read" }));
    expect(seen).toHaveBeenCalledWith(["n1"]);
  });
});

describe("What goes to the server", () => {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), method: init.method ?? "GET", body: init.body ? JSON.parse(init.body as string) : undefined });
    return new Response(init.method === "DELETE" ? null : "{}", { status: init.method === "DELETE" ? 204 : 200, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
  const ai = createRealApi("https://core.example", "https://ai.example", async () => "t", fetchImpl).ai;
  beforeEach(() => void calls.splice(0));
  it("uses the addresses of the service and keeps an id inside its part of the address", async () => {
    await ai.team.change("a/b", { rev: 2, status: "done" });
    await ai.team.seen();
    await ai.team.seen(["n1"]);
    await ai.quality.step("d1", { rev: 1, do: "close" });
    await ai.quality.ask("p1", "How?");
    await ai.quality.removeProject("p1");
    expect(calls).toEqual([
      { url: "https://ai.example/v1/team/tasks/a%2Fb", method: "PATCH", body: { rev: 2, status: "done" } },
      { url: "https://ai.example/v1/notices/seen", method: "POST", body: {} },
      { url: "https://ai.example/v1/notices/seen", method: "POST", body: { ids: ["n1"] } },
      { url: "https://ai.example/v1/quality/defects/d1/step", method: "POST", body: { rev: 1, do: "close" } },
      { url: "https://ai.example/v1/quality/projects/p1/questions", method: "POST", body: { text: "How?" } },
      { url: "https://ai.example/v1/quality/projects/p1", method: "DELETE", body: undefined },
    ]);
    expect(todayIso()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
