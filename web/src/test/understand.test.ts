/** P9-16: which sentences are given to the AI of Atlas Fixer, and what is said when it cannot answer. How well a real AI chooses is not tested here. */
import { vi } from "vitest";
import { ApiError, type Api, type Meaning, type Work } from "../api";
import { saveProvider, saveRepo } from "../lib/localAgent";
import { isOrder } from "../lib/order";
import { talkCommand } from "../lib/talk";
import { askFirst, forgetUnderstood, isWork, mayBeWork, namesProject, serverCan, soundsLikeCode, understand, worthAsking } from "../lib/understand";

/** Coding orders in free words. No fixed sentence knows them. */
export const FREE = [
  "the login in talent pool is broken, sort that out", "add dark mode to the shop", "write tests for the matching engine", "the cart adds up wrong, please repair it", "why does the total come out wrong, fix it",
  "refactor the approval service so it is easier to read", "rename the button on the home page to Start", "make the header smaller on phones", "speed up the search in the candidate list", "can you put a filter by city above the table",
  "I want the export to have the phone number too", "remove the old payment code", "the page jumps when I scroll, get rid of that", "connect the form to the new endpoint", "translate the error messages to Hindi",
  "write a Python script that renames my photos", "turn the class component into a function", "handle the empty list without crashing", "add a loading state to the dashboard page", "show the date in Indian format everywhere",
  "users must not see salaries, hide them", "update the readme with the new setup steps", "convert the api client to TypeScript", "let managers approve three requests at once", "the tests fail since yesterday, find out why and fix that",
  "change the colour of the links", "move the menu to the left side", "give the upload a limit of ten megabytes", "I need the report sorted by month", "do the second ticket on the board",
];
const QUESTIONS = [
  "what does the leave policy say about sick leave", "how many leaves do I have", "who approves the expense tool", "summarise the leave document", "is there a code of conduct", "leave policy", "the code of conduct document",
  "my leaves based on the policy", "find the notice period", "tell me about the travel rules", "sick leave?", "can I work from home on Friday",
];

const api = (f?: (said: string, repo: string | null) => Promise<Work>) => ({ local: f ? { understand: f } : {} }) as unknown as Api;
const link = () => {
  localStorage.setItem("atlas.local.url", "http://127.0.0.1:8787");
  sessionStorage.setItem("atlas.local.url", "http://127.0.0.1:8787");
  sessionStorage.setItem("atlas.local.token", "t".repeat(20));
};
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  forgetUnderstood();
});

describe("who decides", () => {
  it.each(FREE)("the AI is asked: %s", (said) => expect(mayBeWork(said)).toBe(true));
  it.each([...FREE, "make the email field required in the shop", "add a note field to the shop"].filter((s) => !/^write a Python/.test(s)))("no fixed sentence takes it before: %s", (said) => {
    expect(talkCommand(said)).toBeNull();
    expect(isOrder(said, [], "u1")).toBe(false);
  });
  it.each([
    "Can you fix the login bug in the shop?", "Could you add dark mode to the shop?", "add a pdf export to the shop", "the document upload in talent pool is broken, sort that out", "make the policy page load faster",
    "find and fix the login bug in the shop", "do a code review of the shop",
  ])("is work, although it looks like a question or a document: %s", (said) => expect(mayBeWork(said)).toBe(true));
  // Naming a document does not make a sentence a question: what is not plainly one is the AI's to decide
  const NOT_ASKING = ["the code of conduct document", "my leaves based on the policy"];
  it.each(QUESTIONS.filter((s) => !NOT_ASKING.includes(s)))("goes to the documents at once: %s", (said) => expect(mayBeWork(said)).toBe(false));
  it.each(NOT_ASKING)("is left to the AI: %s", (said) => expect(mayBeWork(said)).toBe(true));
  it.each([...QUESTIONS, "python coding guidelines", "repository access policy", "notice period for managers", "Can you tell me how many leaves I have?", "make me a summary of the contracts", "plan my holidays in May"])(
    "is searched in the documents when there is no AI: %s", (said) => expect(soundsLikeCode(said)).toBe(false));
  it.each(["the cart in the shop adds up wrong, sort that out", "make the header smaller on phones", "add dark mode to the shop", "rename the button on the home page to Start", "the page jumps when I scroll, get rid of that"])(
    "gets the reason when there is no AI, not a line from a document: %s", (said) => expect(soundsLikeCode(said)).toBe(true));
  it("orders for the computer are not given to an AI", () => {
    for (const t of ["open the photos app", "close all my windows", "lock the screen now"]) expect(mayBeWork(t), t).toBe(false);
  });
  it("asks the AI first when a new app is perhaps not meant", () => {
    for (const t of ["build a tracker in the talentpool project", "write a python program that renames my photos", "build me an Android app"]) expect(askFirst(t), t).toBe(true);
    for (const t of ["build me a sales dashboard", "build me a project tracker"]) expect(askFirst(t), t).toBe(false);
  });
  it("knows words of software work, also without an AI", () => {
    for (const t of ["fix the login bug", "refactor the approval service", "write a script for my photos"]) expect(soundsLikeCode(t), t).toBe(true);
    for (const t of ["what is the code of conduct", "the code of conduct", "plan my holidays in May", "how do I deploy"]) expect(soundsLikeCode(t), t).toBe(false);
  });
  it("sees that a sentence is about a project that exists", () => {
    expect(namesProject("build a dashboard in talent pool")).toBe(false);
    saveRepo("https://github.com/acme/talentpool");
    expect(namesProject("build a dashboard in talent pool")).toBe(true);
    expect(namesProject("build a dashboard for my team")).toBe(false);
  });
});

/** P9-19: the server's AI reads every sentence, whatever words are in it. */
describe("asking the AI of the server", () => {
  const both = (server: (t: string) => Promise<Meaning>, fixer?: () => Promise<Work>) => {
    const u = vi.fn(server);
    return { u, api: { ai: { understand: u }, local: fixer ? { understand: fixer } : {} } as unknown as Api };
  };
  const ODD = ["ek leave ka dashboard bana do", "yaar mujhe sales wala page chahiye", "what about a small thing where my team sees who is away?", "is there any chance of a leave board from that pdf", "need smth 2 track expnses"];
  it.each([...ODD, ...QUESTIONS])("no word list stands before it: %s", async (said) => {
    const { u, api: a } = both(async () => ({ do: "ask" }));
    expect(worthAsking(a, said)).toBe(said.split(" ").length > 1);
    await understand(a, said);
    expect(u).toHaveBeenCalledTimes(1);
  });
  it("takes its answer, without Atlas Fixer, and asks once for the box and for Talk", async () => {
    const { u, api: a } = both(async () => ({ do: "build", title: "Leave dashboard", what: "", from: "", tech: "Angular", server: false }));
    expect(await isWork(a, ODD[0])).toBe(true);
    expect(await understand(a, ODD[0])).toMatchObject({ do: "build", tech: "Angular" });
    expect(u).toHaveBeenCalledTimes(1);
  });
  it.each(["no_model", "key_rejected", "quota", "model_error"])("goes to Atlas Fixer when it cannot decide, and does not ask again at once: %s", async (reason) => {
    link();
    const { u, api: a } = both(async () => ({ do: null, reason }), async () => ({ do: "question", question: "Which one?" }));
    expect(await understand(a, "sort the thing out")).toMatchObject({ do: "question" });
    expect(serverCan(a)).toBe(false);
    await understand(a, "sort the other thing out");
    expect(u).toHaveBeenCalledTimes(1);
  });
  it("an unclear answer does not switch it off", async () => {
    const { api: a } = both(async () => ({ do: null, reason: "unclear" }));
    expect(await understand(a, "hm that thing")).toMatchObject({ code: "off" });
    expect(serverCan(a)).toBe(true);
  });
  it("code work needs Atlas Fixer, and says so instead of searching documents", async () => {
    const { api: a } = both(async () => ({ do: "code", what: "Fix the cart." }));
    expect(await isWork(a, "cart thik karo")).toBe(true);
    expect(await understand(a, "cart thik karo")).toMatchObject({ no: expect.stringMatching(/not connected/), sure: true });
  });
  it("says so too when Atlas Fixer is connected but does not run", async () => {
    link();
    const { api: a } = both(async () => ({ do: "code", what: "Fix the cart." }), async () => Promise.reject(new ApiError({ status: 0, code: "local_unreachable", message: "x" })));
    expect(await isWork(a, "cart thik karo")).toBe(true);
    expect(await understand(a, "cart thik karo")).toMatchObject({ no: expect.stringMatching(/does not answer/), sure: true });
  });
  it.each(["how many leaves do I have", "close all my windows"])("does not wait for Atlas Fixer when the server fails: %s", async (said) => {
    link();
    const fixer = vi.fn(async (): Promise<Work> => ({ do: "ask" }));
    const { api: a } = both(async () => ({ do: null, reason: "key_rejected" }), fixer);
    expect(await isWork(a, said)).toBe(false);
    expect(fixer).not.toHaveBeenCalled();
  });
  it.each(["laptop", "ollama", "llamacpp", "extractive"])("nothing goes to the server's AI with the choice %s, also when storage is blocked", async (choice) => {
    const { u, api: a } = both(async () => ({ do: "ask" }));
    const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    saveProvider(choice);
    await understand(a, "salary review notes");
    blocked.mockRestore();
    saveProvider(choice);
    await understand(a, "the salary review notes");
    expect(u).not.toHaveBeenCalled();
    saveProvider("");
    expect(serverCan(a)).toBe(true);
  });
  it("a clear order asks only the server, and names the AI that failed", async () => {
    link();
    const fixer = vi.fn(async (): Promise<Work> => ({ do: "ask" }));
    const { api: a } = both(async () => ({ do: null, reason: "unclear" }), fixer);
    expect(await understand(a, "build me a sales dashboard", true)).toMatchObject({ code: "undecided", no: expect.stringMatching(/AI of Atlas did not answer/) });
    expect(fixer).not.toHaveBeenCalled();
  });
  it("sends the start of a long talk too, and a sentence without spaces", async () => {
    const { u, api: a } = both(async () => ({ do: "ask" }));
    const talk = `start ${"x ".repeat(900)}`;
    await understand(a, talk);
    expect((u.mock.calls[0] as unknown[])[0]).toBe(talk);
    expect(worthAsking(a, "休暇のダッシュボードを作って")).toBe(true);
  });
  it("keeps the words here when a model on this computer was chosen, and a password too", async () => {
    sessionStorage.setItem("atlas.provider", "laptop");
    const { u, api: a } = both(async () => ({ do: "ask" }));
    await understand(a, "salary review notes");
    expect(u).not.toHaveBeenCalled();
    sessionStorage.clear();
    const s = both(async () => ({ do: null, reason: "secret" }));
    expect(await isWork(s.api, "use this for payments")).toBe(true); // Talk says why; it is not searched
  });
});

describe("asking the AI", () => {
  it("sends the words and the last project, and asks once for the box and for Talk", async () => {
    link();
    saveRepo("https://github.com/acme/shop");
    const f = vi.fn(async (): Promise<Work> => ({ do: "code", repo: "https://github.com/acme/shop", name: "shop", branch: null, what: "fix it" }));
    expect(await isWork(api(f), "the cart is wrong")).toBe(true);
    expect(await understand(api(f), "the cart is wrong")).toMatchObject({ do: "code", name: "shop" });
    expect(f).toHaveBeenCalledTimes(1);
    expect(f).toHaveBeenCalledWith("the cart is wrong", "https://github.com/acme/shop", expect.anything());
  });
  it.each([["", false], ["claude", false], ["laptop", true], ["ollama", true], ["extractive", true]])("model %s: only this computer is %s", async (model, here) => {
    link();
    if (model) sessionStorage.setItem("atlas.provider", model);
    const f = vi.fn(async (): Promise<Work> => ({ do: "ask" }));
    await understand(api(f), "salary review notes");
    expect(f).toHaveBeenCalledWith("salary review notes", null, expect.objectContaining({ here }));
  });
  it("a question stays one", async () => {
    link();
    expect(await isWork(api(async () => ({ do: "ask" })), "notice period for managers")).toBe(false);
  });
  it.each([["local_unreachable", 0, /does not answer\. Start it/], ["not_found", 404, /too old/], ["no_ai", 503, /^the reason$/]] as const)("says why not: %s", async (code, status, why) => {
    link();
    const f = api(async () => Promise.reject(new ApiError({ status, code, message: "the reason" })));
    expect((await understand(f, "fix the login bug")) as { no: string }).toMatchObject({ no: expect.stringMatching(why) });
    expect(await isWork(f, "fix the login bug")).toBe(true); // Talk says the reason
    expect(await isWork(f, "notice period for managers")).toBe(false); // no reason to keep this from the documents
  });
  it("never sends words with a key in them on to the server", async () => {
    link();
    expect(await isWork(api(async () => Promise.reject(new ApiError({ status: 400, code: "secret", message: "x" }))), "use this value for payments")).toBe(true);
  });
  it("asks nobody when Atlas Fixer is not connected", async () => {
    const f = vi.fn();
    expect(await understand(api(f), "fix the login bug")).toMatchObject({ code: "off" });
    expect(f).not.toHaveBeenCalled();
  });
});
