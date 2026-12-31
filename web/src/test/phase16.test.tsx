import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError, type Api, type CompareResult, type TaskReply, type TodoTask } from "../api";
import { todayIso } from "../lib/format";
import { closeTalk, tellAtlas } from "../lib/talkState";
import { inOrder, replyLines } from "../lib/tasks";
import { fromAi } from "../lib/talk";
import { saveProvider } from "../lib/localAgent";
import { forgetUnderstood } from "../lib/understand";
import { renderApp } from "./utils";

vi.mock("../lib/picture", async (orig) => ({
  ...(await orig<typeof import("../lib/picture")>()),
  // the test browser has no canvas
  preparePicture: vi.fn(async (f: File) => {
    if (f.name === "broken.png") throw new Error("This picture could not be opened. Try a PNG or JPEG file.");
    return { name: f.name, file: f, preview: "data:image/jpeg;base64,AAAA" };
  }),
}));

const task = (over: Partial<TodoTask> = {}): TodoTask => ({ id: "t1", title: "Send the report", due: null, done: false, created_at: "2026-12-30T10:00:00Z", ...over });
const reply = (over: Partial<TaskReply> = {}): TaskReply => ({ say: null, actions: [], tasks: null, confirm: [], trouble: null, ...over });
/** The demo has no AI. Here one is connected, unless a test says something else. */
const gemini: Api["ai"]["llmStatus"] = async () => ({ providers: [{ id: "gemini", available: true, model: "g", reason: null }], default: "gemini", backup: [] });
const withAi = (ai: Partial<Api["ai"]>) => (b: Api): Api => ({ ...b, ai: { ...b.ai, llmStatus: gemini, ...ai } });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  forgetUnderstood();
});
afterEach(() => act(() => closeTalk()));

describe("What Atlas says about the list", () => {
  it("does not repeat a claim of the AI without saying that nothing changed", () => {
    expect(replyLines(reply({ say: "I added the report to your list." }))).toEqual(["The AI says: I added the report to your list.", "Nothing was changed."]);
  });
  it("tells what was really done, and marks the words of the AI as its own", () => {
    expect(replyLines(reply({ say: "Which invoice?", actions: [{ what: "added", task: task({ due: "2027-01-02" }) }] }))).toEqual(["Added: Send the report, due 2 Jan 2027.", "The AI says: Which invoice?"]);
    expect(replyLines(reply({ say: "One is late.", tasks: [task()] }))).toEqual(["The AI says: One is late.", "1 task:"]);
  });
  it("names the old title when it was changed", () => {
    expect(replyLines(reply({ actions: [{ what: "changed", task: task(), before: "Call Asha" }] }))).toEqual(["Changed: Send the report (before: Call Asha)."]);
  });
  it("says try again only when nothing was done, so nothing is done twice", () => {
    expect(replyLines(reply({ trouble: "timeout", actions: [{ what: "done", task: task() }] }))).toEqual(["Done: Send the report.", "The AI took too long. Look at your list before you ask for the rest."]);
    expect(replyLines(reply({ trouble: "timeout" }))).toEqual(["The AI took too long. Try again."]);
  });
  it("puts the earliest day first and tasks without a day last", () => {
    const { open, done } = inOrder([task({ id: "a" }), task({ id: "b", due: "2027-02-01" }), task({ id: "c", due: "2027-01-01" }), task({ id: "d", done: true })]);
    expect(open.map((t) => t.id)).toEqual(["c", "b", "a"]);
    expect(done.map((t) => t.id)).toEqual(["d"]);
  });
  it("passes the whole sentence on, and never without one", () => {
    expect(fromAi({ command: "tasks", text: "milk" }, [], "put milk on my list")).toEqual({ do: "tasks", text: "put milk on my list" });
    expect(fromAi({ command: "tasks", text: "milk" }, [])).toBeNull();
  });
});

it.each(["sam@example.com", "admin@example.com"])("the home screen leads to both pages (%s)", async (email) => {
  renderApp({ email });
  const more = await screen.findByRole("navigation", { name: "More that Atlas can do" });
  expect(within(more).getByRole("link", { name: /^Compare/ })).toHaveAttribute("href", "/compare");
  await userEvent.click(within(more).getByRole("link", { name: /^Tasks/ }));
  expect(await screen.findByRole("heading", { name: "Tasks", level: 1 })).toBeInTheDocument();
});

describe("Tasks page", () => {
  it("adds, ticks, edits and deletes without any AI", async () => {
    renderApp({ route: "/tasks" });
    await screen.findByText("Nothing to do");
    await userEvent.type(screen.getByLabelText("Task"), "Pay the invoice");
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    const open = await screen.findByRole("list", { name: "Open tasks" });
    expect(within(open).getByText("Pay the invoice")).toBeInTheDocument();
    expect(screen.getByLabelText("Task")).toHaveValue("");

    await userEvent.click(screen.getByRole("button", { name: "Edit: Pay the invoice" }));
    const form = screen.getByRole("form", { name: "Edit: Pay the invoice" });
    await userEvent.clear(within(form).getByLabelText("Task"));
    await userEvent.type(within(form).getByLabelText("Task"), "Pay two invoices");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));

    await userEvent.click(await screen.findByRole("checkbox", { name: "Pay two invoices" }));
    expect(await screen.findByRole("list", { name: "Done tasks" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Delete: Pay two invoices" }));
    expect(screen.getByRole("checkbox", { name: "Pay two invoices" })).toBeInTheDocument(); // not yet
    await userEvent.click(screen.getByRole("button", { name: "Yes, delete: Pay two invoices" }));
    await screen.findByText("Nothing to do");
  });

  it("sends the person's own day, and deletes only after the button", async () => {
    const deleteTask = vi.fn(async () => {});
    const askTasks = vi.fn(async () => reply({ say: "Deleted.", confirm: [task()] }));
    renderApp({ route: "/tasks", api: withAi({ askTasks, deleteTask, listTasks: async () => [task()] }) });
    await userEvent.type(await screen.findByLabelText("What should change on your list?"), "delete the report{Enter}");
    expect(await screen.findByText(/Delete this task\?/)).toHaveTextContent("Send the report");
    expect(askTasks).toHaveBeenCalledWith("delete the report", todayIso());
    expect(deleteTask).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    await waitFor(() => expect(deleteTask).toHaveBeenCalledWith("t1"));
  });

  it("deletes the rest when one is gone already", async () => {
    const deleteTask = vi.fn(async (id: string) => (id === "t1" ? Promise.reject(new ApiError({ status: 404, code: "not_found", message: "Task not found." })) : undefined));
    renderApp({ route: "/tasks", api: withAi({ askTasks: async () => reply({ confirm: [task(), task({ id: "t2", title: "Call Asha" })] }), deleteTask }) });
    await userEvent.type(await screen.findByLabelText("What should change on your list?"), "delete both{Enter}");
    await userEvent.click(await screen.findByRole("button", { name: "Yes, delete" }));
    expect(await screen.findByText("Deleted 2 tasks.")).toBeInTheDocument();
    expect(deleteTask).toHaveBeenCalledTimes(2);
  });

  it("keeps the sentence when nothing was done, and says where it goes", async () => {
    renderApp({ route: "/tasks", api: withAi({ askTasks: async () => reply({ say: "Which report?" }) }) });
    const box = await screen.findByLabelText("What should change on your list?");
    expect(await screen.findByText(/go to Google Gemini, an outside service/)).toBeInTheDocument();
    await userEvent.type(box, "delete the report{Enter}");
    expect(await screen.findByText("The AI says: Which report?")).toBeInTheDocument();
    expect(box).toHaveValue("delete the report");
  });

  it("does not lose the place of a keyboard after a tick", async () => {
    let done = false;
    renderApp({ route: "/tasks", api: withAi({ listTasks: async () => [task({ done })], changeTask: async () => ((done = true), task({ done })) }) });
    (await screen.findByRole("checkbox", { name: "Send the report" })).focus();
    await userEvent.keyboard(" ");
    await screen.findByRole("list", { name: "Done tasks" });
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
  });

  it("does not say that it wakes up when the table is missing", async () => {
    renderApp({ route: "/tasks", api: withAi({ listTasks: async () => Promise.reject(new ApiError({ status: 503, code: "tasks_not_ready", message: "x" })) }) });
    expect(await screen.findByRole("alert")).toHaveTextContent("Tasks are not switched on yet. Please tell an admin.");
    expect(screen.queryByText("Atlas is waking up")).toBeNull();
  });

  it("loads again by itself while the server wakes up, but never sends a change again", async () => {
    const down = () => Promise.reject(new ApiError({ status: 503, code: "http_error", message: "x" }));
    renderApp({ route: "/tasks", api: withAi({ listTasks: down }) });
    expect(await screen.findByText("Atlas is waking up")).toBeInTheDocument();
    cleanup();
    renderApp({ route: "/tasks", api: withAi({ listTasks: async () => [task()], changeTask: down }) });
    await userEvent.click(await screen.findByRole("checkbox", { name: "Send the report" }));
    await screen.findByRole("alert");
    expect(screen.queryByText("Atlas is waking up")).toBeNull();
  });

  it("marks a late task in words and says why an error happened", async () => {
    const changeTask = vi.fn(async () => Promise.reject(new ApiError({ status: 404, code: "not_found", message: "Task not found." })));
    renderApp({ route: "/tasks", api: withAi({ changeTask, listTasks: async () => [task({ due: "2020-01-01" })] }) });
    expect(await screen.findByText("Late, was due 1 Jan 2020")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox", { name: "Send the report" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("We could not find this.");
  });

  it("shows a title with code in it as plain text", async () => {
    renderApp({ route: "/tasks", api: withAi({ listTasks: async () => [task({ title: "<img src=x onerror=alert(1)>" })] }) });
    expect(await screen.findByText("<img src=x onerror=alert(1)>")).toBeInTheDocument();
    expect(document.querySelector("img[src=x]")).toBeNull();
  });
});

describe("Tasks by voice or typed on the home screen", () => {
  const talk = async (ai: Partial<Api["ai"]>, words: string) => {
    renderApp({ email: "admin@example.com", api: (b) => ({ ...withAi({ understand: async () => ({ do: "command", command: "tasks", text: null }) as never, ...ai })(b), local: undefined }) as unknown as Api });
    await screen.findByRole("heading", { level: 1 });
    act(() => tellAtlas(words));
    return screen.findByRole("region", { name: "Talk with Atlas" });
  };
  it("says what was done", async () => {
    const askTasks = vi.fn(async () => reply({ actions: [{ what: "added", task: task({ title: "Buy milk" }) }] }));
    const box = await talk({ askTasks }, "put buying milk on my list");
    await waitFor(() => expect(box).toHaveTextContent("Added: Buy milk."));
    expect(askTasks).toHaveBeenCalledWith("put buying milk on my list", todayIso());
  });
  it("asks before it deletes", async () => {
    const deleteTask = vi.fn(async () => {});
    const box = await talk({ askTasks: async () => reply({ confirm: [task()] }), deleteTask }, "remove the report from my list");
    expect(await within(box).findByRole("alert")).toHaveTextContent("Delete the task: Send the report?");
    expect(deleteTask).not.toHaveBeenCalled();
    act(() => tellAtlas("right"));
    await waitFor(() => expect(box).toHaveTextContent("Deleting cannot be undone, so I need a clear yes."));
    expect(deleteTask).not.toHaveBeenCalled();
    await userEvent.click(within(box).getByRole("button", { name: "Yes" }));
    await waitFor(() => expect(deleteTask).toHaveBeenCalledWith("t1"));
  });
});

describe("Compare page", () => {
  const RESULT: CompareResult = {
    requirements: ["3 years of React", "Under 30 years old"],
    not_checked: [2],
    items: [
      { name: "Person A", results: [{ n: 1, met: "yes", quote: "Five years of React." }], left_out: ["orders"], trouble: null, provider: "gemini" },
      { name: "Person B", results: [{ n: 1, met: "unclear", quote: null }], left_out: [], trouble: null, provider: "gemini" },
      { name: "Person C", results: [], left_out: [], trouble: "timeout", provider: null },
    ],
    trouble: null,
  };
  it("shows the proof, what was not checked and what went wrong, without a score", async () => {
    const compare = vi.fn(async () => RESULT);
    renderApp({ route: "/compare", api: withAi({ compare }) });
    await userEvent.click(await screen.findByRole("button", { name: "People for a job" }));
    expect(screen.getByText(/rejects nobody/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Fill in an example" }));
    await userEvent.click(screen.getByRole("button", { name: "Compare" }));
    const a = await screen.findByRole("region", { name: "Person A" });
    expect(a).toHaveTextContent("Five years of React.");
    expect(a).toHaveTextContent("give orders to an AI");
    expect(screen.getByRole("region", { name: "Person B" })).toHaveTextContent("Read it yourself");
    expect(screen.getByRole("region", { name: "Person C" })).toHaveTextContent("took too long");
    expect(screen.getByText("Under 30 years old")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Result" })).toHaveFocus();
    expect(compare).toHaveBeenCalledWith("people", expect.stringContaining("React"), expect.any(Array), expect.anything());
    expect(screen.getByRole("main").textContent).not.toMatch(/\d+ ?%|\brank/i);
  });
  it("asks for what is missing before anything is sent", async () => {
    const compare = vi.fn(async () => RESULT);
    renderApp({ route: "/compare", api: withAi({ compare }) });
    await userEvent.click(await screen.findByRole("button", { name: "Compare" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Write at least one line");
    await userEvent.type(screen.getByLabelText(/^What you need/), "Fast delivery");
    await userEvent.click(screen.getByRole("button", { name: "Compare" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Add at least one text");
    expect(compare).not.toHaveBeenCalled();
  });
  it("reads a file into its own box and says when it was cut", async () => {
    renderApp({ route: "/compare", api: withAi({ readForCompare: async () => ({ name: "Offer", text: "We deliver fast.", cut: true }) }) });
    await userEvent.upload((await screen.findAllByLabelText(/^Or take it from a file/))[1], new File(["x"], "Offer.txt", { type: "text/plain" }));
    await waitFor(() => expect(screen.getAllByLabelText("Paste the text")[1]).toHaveValue("We deliver fast."));
    expect(screen.getAllByLabelText("Name")[1]).toHaveValue("Offer");
    expect(screen.getAllByLabelText("Paste the text")[0]).toHaveValue("");
    expect(screen.getByText(/Only the first 8,000 characters/)).toBeInTheDocument();
  });
  it("says at once that no AI is connected, before anybody types", async () => {
    renderApp({ route: "/compare" });
    expect(await screen.findByText(/No AI is connected now/)).toBeInTheDocument();
  });
  it("tells when a text is too long and cuts nothing in silence", async () => {
    const compare = vi.fn(async () => RESULT);
    renderApp({ route: "/compare", api: withAi({ compare }) });
    fireEvent.change(await screen.findByLabelText(/^What you need/), { target: { value: "Fast" } });
    fireEvent.change(screen.getAllByLabelText("Paste the text")[1], { target: { value: "a".repeat(8001) } });
    await userEvent.click(screen.getByRole("button", { name: "Compare" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Text 2 is too long: 8,001 of 8,000 characters.");
    expect(compare).not.toHaveBeenCalled();
  });
  it("offers the example only while it cannot wipe out the person's own words", async () => {
    renderApp({ route: "/compare" });
    await userEvent.click(await screen.findByRole("button", { name: "Fill in an example" }));
    await userEvent.click(screen.getByRole("button", { name: "People for a job" }));
    await userEvent.click(screen.getByRole("button", { name: "Fill in an example" })); // an example over an example is fine
    await userEvent.type(screen.getByLabelText(/^What you need/), " and mine");
    expect(screen.queryByRole("button", { name: "Fill in an example" })).toBeNull();
  });
  it("the demo tells no wrong answer about the example", async () => {
    renderApp({ route: "/compare" });
    await userEvent.click(await screen.findByRole("button", { name: "Fill in an example" }));
    await userEvent.click(screen.getByRole("button", { name: "Compare" }));
    const b = await screen.findByRole("region", { name: "Offer from Contoso (invented)" });
    expect(within(b).getAllByRole("listitem").map((x) => x.querySelector(".chip")?.textContent)).toEqual(["No", "Yes", "No"]);
  });
  it("moves the focus to a new text, and back after Remove", async () => {
    renderApp({ route: "/compare" });
    await userEvent.click(await screen.findByRole("button", { name: "Add another text" }));
    expect(screen.getAllByLabelText("Name")[2]).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Remove text 3" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Add another text" })).toHaveFocus());
  });
});

describe("A question about a picture", () => {
  const png = (name = "error.png") => new File(["x"], name, { type: "image/png" });
  const attach = async (f: File) => userEvent.upload(await screen.findByLabelText("Choose a document or a picture to attach"), f, { applyAccept: false });

  it("waits for the question, is sent once, and is never saved as a document", async () => {
    const askImage = vi.fn(async () => ({ answer: "It is an error about a missing file.", trouble: null, generation: null }));
    const uploadDocument = vi.fn();
    const ask = vi.fn();
    renderApp({ api: withAi({ askImage, uploadDocument, ask }) });
    await attach(png());
    expect(await screen.findByText("error.png")).toBeInTheDocument();
    expect(askImage).not.toHaveBeenCalled();
    expect(screen.getByText(/^Goes to Google Gemini, an outside service/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Ask about your picture"), "What is wrong here?{Enter}");
    const answer = await screen.findByRole("article", { name: "Atlas answer" });
    await waitFor(() => expect(answer).toHaveTextContent("It is an error about a missing file."));
    await waitFor(() => expect(answer).toHaveTextContent("From your picture, not from your documents."));
    expect(within(answer).queryByRole("button", { name: "Regenerate" })).toBeNull(); // the picture is gone: it would ask the documents
    expect(screen.queryByText("error.png")).toBeNull();
    expect(askImage).toHaveBeenCalledTimes(1);
    expect(uploadDocument).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
  });
  it("gives the picture and the question back when there is no answer", async () => {
    renderApp({ api: withAi({ askImage: async () => ({ answer: null, trouble: "no_picture_model", generation: null }) }) });
    await attach(png());
    await screen.findByText("error.png");
    await userEvent.type(screen.getByLabelText("Ask about your picture"), "What is this?{Enter}");
    expect(await screen.findByText(/No AI that can see pictures is connected/)).toBeInTheDocument();
    expect(screen.getByText("error.png")).toBeInTheDocument();
    expect(screen.getByLabelText("Ask about your picture")).toHaveValue("What is this?");
  });
  it("does not leave the computer when the person chose the model on it", async () => {
    saveProvider("laptop");
    const askImage = vi.fn();
    renderApp({ api: withAi({ askImage }) });
    await attach(png());
    await screen.findByText("error.png");
    await userEvent.type(screen.getByLabelText("Ask about your picture"), "What is this?{Enter}");
    expect(await screen.findByText(/^The model you chose cannot see pictures\. Choose Auto/)).toBeInTheDocument();
    expect(askImage).not.toHaveBeenCalled();
    saveProvider("");
  });
  it("names the picture types when the file is another kind of picture", async () => {
    renderApp();
    await attach(new File(["x"], "IMG_1.HEIC", { type: "image/heic" }));
    expect(await screen.findByText(/PNG, JPEG and WebP pictures\. Save this one as JPEG first/)).toBeInTheDocument();
  });
  it("can be removed, and then the question goes to the documents", async () => {
    const askImage = vi.fn();
    renderApp({ api: withAi({ askImage }) });
    await attach(png());
    await userEvent.click(await screen.findByRole("button", { name: "Remove the picture error.png" }));
    await userEvent.type(screen.getByLabelText("Ask about your documents"), "Hotel limit in 2026?{Enter}");
    await screen.findByRole("article", { name: "Atlas answer" });
    expect(askImage).not.toHaveBeenCalled();
  });
  it("says it when a picture cannot be opened", async () => {
    renderApp();
    await attach(png("broken.png"));
    expect(await screen.findByText("This picture could not be opened. Try a PNG or JPEG file.")).toBeInTheDocument();
  });
  it("Stop ends it without an answer", async () => {
    renderApp({ api: withAi({ askImage: (_f, _q, o) => new Promise((_, no) => o?.signal?.addEventListener("abort", () => no(new DOMException("x", "AbortError")))) }) });
    await attach(png());
    await screen.findByText("error.png");
    await userEvent.type(screen.getByLabelText("Ask about your picture"), "What is this?{Enter}");
    expect(await screen.findByText("Looking at your picture")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(await screen.findByText(/^Stopped\./)).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Atlas answer" })).toBeNull();
  });
});

describe("The backup AI on the AI quality page", () => {
  const status = (backup?: string[]) => async () => ({ providers: [], default: "gemini", backup });
  it.each([
    [["claude"], /Google Gemini answers when nobody chose another model\. When it fails, the same text goes to Anthropic Claude\./],
    [[], /No backup is active/],
  ])("%j", async (backup, words) => {
    renderApp({ email: "admin@example.com", route: "/admin/stats", api: withAi({ llmStatus: status(backup) }) });
    expect(await screen.findByText(words)).toBeInTheDocument();
  });
});
