/** P9-12, P9-15: an order is an order (typed or spoken, also misheard or cut off), and a question stays a question. */
import { appOrder, correctTech, documentText, pickDocument, readOrder, serverInTalk, techInTalk } from "../lib/buildOrder";
import { isOrder } from "../lib/order";
import { talkCommand } from "../lib/talk";
import type { DocumentRecord } from "../api";

/** Sure: built after the plan and a Yes. Ask: Atlas asks "Do you want me to build ...?" first. */
const ORDERS: [string, "sure" | "ask"][] = [
  ["Atlas Designer dashboard in React which show me my leaves based on my document.", "sure"],
  ["E React Dashboard.", "ask"],
  ["Read, proceed. Create the dashboard, create the code for the.", "ask"],
  ["Atlas, create a React dashboard that shows my leaves from the leave document I have uploaded", "sure"],
  ["create react dashboard form the the leave document i have uplaoded", "sure"],
  ["build me a dashboard based on my document", "sure"],
  ["build me a dashboard from the E2E Leave Policy", "sure"],
  ["from the leave policy document, make a dashboard of my leaves", "sure"],
  ["read my leave document and create a dashboard", "sure"],
  ["design a dashboard in React for my leaves", "sure"],
  ["Designer dashboard showing my leave balance", "sure"],
  ["make me an app that tracks my leaves", "sure"],
  ["generate a leave tracker from my policy document", "sure"],
  ["can you build a leave tracker using the document I uploaded", "sure"],
  ["please create a dashboard with React", "sure"],
  ["I want you to build a React app for leave planning", "sure"],
  ["hey Atlas could you make a dashboard", "sure"],
  ["create the code for a leave dashboard", "sure"],
  ["write the code for a calculator", "sure"],
  ["bill me a dashboard from my leave document", "sure"],
  ["built me an app for my expenses", "sure"],
  ["crate a dashboard based on the leave policy", "sure"],
  ["put together a leave planner for me", "sure"],
  ["I need a dashboard from my leave document", "sure"],
  ["give me a dashboard based on the handbook", "sure"],
  ["build a tool that counts my leave days", "sure"],
  ["make a report page from the leave document", "sure"],
  ["create a web page that shows the leave rules from my document", "sure"],
  ["develop a small app using React for my team", "sure"],
  ["build me a sales dashboard", "sure"],
  ["create a dashboard from my Excel file", "sure"],
  ["make me a page that shows my leaves", "ask"],
  ["generate a report of my leaves based on my document", "ask"],
  ["create a report from the leave policy", "ask"],
  ["make the dashboard from my document", "ask"],
  ["create the dashboard", "ask"],
  ["React dashboard", "ask"],
  ["dashboard in React from my leave document", "ask"],
  ["a leave dashboard", "ask"],
  ["create the code for the", "ask"],
  ["build me a", "ask"],
  ["make me a chart of my leaves from the document", "ask"],
  ["can you show me a dashboard from my leave document", "ask"],
];

const QUESTIONS = [
  "what does the dashboard policy say", "What does the leave policy say about sick leave?", "how many leaves do I have", "how do I create a report", "how can I build a dashboard",
  "who can build the app", "can I create a dashboard", "should I make a report to my manager", "is there a policy for creating apps", "where is the leave dashboard documented",
  "why was the report page removed", "when do we design the new tool", "does the policy allow me to build apps at home", "what is React", "do we have a dashboard standard",
  "report a harassment incident", "dashboard access policy", "tell me about the report writing rules", "explain the app usage policy", "which document talks about dashboards",
  "create a request for leave", "make a leave request", "what are the rules to design a website for the company", "write a report on the travel policy", "I need a manager",
  "I want a form for leave", "make a list of employees", "who approves the expense tool", "summarise the leave document", "my leaves based on the policy",
  "the report page policy", "leave policy",
];

describe("orders", () => {
  it.each(ORDERS)("%s", (said, how) => {
    const o = readOrder(said);
    expect(o).not.toBeNull();
    expect(o!.sure ? "sure" : "ask").toBe(how);
    expect(isOrder(said, [], "u1")).toBe(true);
  });
  it.each(QUESTIONS)("stays a question: %s", (said) => {
    expect(readOrder(said)).toBeNull();
    expect(appOrder(said)).toBe(false);
    expect(talkCommand(said)?.do).not.toBe("build");
    expect(isOrder(said, [], "u1")).toBe(false);
  });
  it("reads the owner's own words", () => {
    expect(talkCommand("Atlas Designer dashboard in React which show me my leaves based on my document.")).toMatchObject({ do: "build", title: "Leaves dashboard", from: "my document", tech: "React" });
    expect(readOrder("E React Dashboard.")).toMatchObject({ tech: "React", wish: { title: "Dashboard" } });
    expect(readOrder("create react dashboard form the the leave document i have uplaoded")?.from).toMatch(/leave document/);
    expect(readOrder("create a dashboard from my Excel file")?.from).toBeNull();
    expect(readOrder("create the code for the")?.wish.title).toBe("");
  });
  it.each([
    ["Jarvis, build this dashboard in Angular", "Angular"], ["build me a sales dashboard in Angular", "Angular"], ["create an Angular app for leave planning", "Angular"], ["build a dashboard with angular js", "Angular"],
    ["build me a leave dashboard in React", "React"], ["make a tracker in Vue", "Vue"], ["create a Next.js dashboard for sales", "Next.js"], ["build me a sales dashboard", ""], ["build me a dashboard that shows the next leave", ""],
  ])("hears the framework: %s", (said, tech) => {
    const o = readOrder(said);
    expect(o?.tech).toBe(tech);
    expect(`${o?.wish.title} ${o?.wish.what}`).not.toMatch(/angular|react|vue|next\.js/i); // it is said to the plan, not to the wish
  });
  it.each([
    ["a simple page", "", ""], ["no, make a simple page", "", ""], ["not on GitHub", "", ""], ["no GitHub please", "", ""], ["without Angular", "", ""], ["keep it on my computer", "", ""],
    ["a simple page, with a team filter", "", "with a team filter"], ["in React instead", "React", ""], ["not in Angular, in React", "React", ""],
    ["add a simple page for managers", "Angular", "add a simple page for managers"], ["there should be no upload button", "Angular", "there should be no upload button"], ["show the angular speed", "Angular", "show the angular speed"],
  ])("a correction of an Angular plan: %s", (said, tech, rest) => {
    expect(correctTech(said, "Angular")).toEqual({ tech, rest });
  });
  it("hears the framework in a later answer, and not in the question of Atlas", () => {
    expect(correctTech("sales by month, in Angular", "")).toEqual({ tech: "Angular", rest: "sales by month" });
    expect(correctTech("a simple page for my team", "")).toEqual({ tech: "", rest: "a simple page for my team" });
    expect(techInTalk("build me something\nYou asked me: Angular or React?\nMy answer: React")).toBe("React");
    expect(techInTalk("an Angular app\nYou asked me: What should it show, for example in React?\nMy answer: sales")).toBe("Angular");
  });
  it("takes the name of the app from the person's words, for any subject", () => {
    expect(readOrder("create a dashboard in React which shows my expenses")?.wish.title).toBe("Expenses dashboard");
    expect(readOrder("build me a dashboard from the travel policy")?.wish.title).toBe("Travel dashboard");
  });
  describe("P9-18: an order beside another sentence", () => {
    const OWNER = "Attach the casual leave document. Can you prepare the leave dashboard for this in Angler and Net?";
    it("reads the owner's own words", () => {
      expect(readOrder(OWNER)).toEqual({ sure: false, from: "the casual leave document", tech: "Angular", wish: { title: "Casual leave dashboard", what: "", server: true } });
      expect(isOrder(OWNER, [], "u1")).toBe(true);
    });
    it.each([
      ["I have uploaded the casual leave document. Please build a leave dashboard from it in React.", "the casual leave document", "React"],
      ["Build me a dashboard. Use the travel policy.", "the travel policy", ""],
      ["Attach the casual leave document and can you prepare a dashboard for this in Angular", "the casual leave document", "Angular"],
      ["Attach casual leave document. Make a tracker", "casual leave document", ""],
      ["We are a small team. Build me a leave tracker in Angular.", null, "Angular"],
    ])("%s", (said, from, tech) => {
      const o = readOrder(said);
      expect(o).toMatchObject({ from, tech });
      expect(o!.wish.what).not.toMatch(/\b(?:for|from) (?:this|it)\b/i);
      expect(isOrder(said, [], "u1")).toBe(true);
    });
    it("asks first, and loses nothing of what else was said", () => {
      expect(readOrder("We are a small team. Build me a leave tracker in Angular.")).toMatchObject({ sure: false, wish: { title: "Leave tracker", what: "We are a small team" } });
    });
    it.each([
      "Attach the casual leave document. How many days do I get?", "Open the leave document. Can I create a dashboard?", "I read the travel policy. What does it say about building apps?",
      "Attach the casual leave document. Summarise it.", "I lost my card. The app shows an error.", "What is the notice period? Build on that answer.",
    ])("stays a question: %s", (said) => {
      expect(readOrder(said)).toBeNull();
      expect(isOrder(said, [], "u1")).toBe(false);
    });
    it.each([
      ["build me a sales dashboard in Angular and .NET", true], ["build me a sales dashboard in Angular with a dot net backend", true], ["create an app for sales using ASP.NET Core", true], ["build me a sales dashboard in Angular and Net", true],
      ["build me a dashboard with net salary", false], ["build me a sales dashboard in Angular and net profit", false], ["build me a dashboard for shop.net", false],
    ])("hears .NET, and not every net: %s", (said, server) => {
      const o = readOrder(said);
      expect(!!o?.wish.server).toBe(server);
      if (server) expect(`${o?.wish.title} ${o?.wish.what}`).not.toMatch(/\bnet\b/i);
    });
    it.each([
      "can u build me a leave dashboard", "Can u pls make me a leave dashboard?", "could u please create a leave dashboard in Angular", "will u build a leave tracker for me", "i want u to make a leave dashboard",
      "I need you to build me a leave dashboard", "is it possible for you to build me a leave dashboard?", "would it be possible to make me a leave dashboard", "do you think you could build a leave dashboard", "I was wondering if you could make a leave dashboard", "we want you to build a leave dashboard",
      "Attach the casual leave document. can u make a leave dashboard for this",
    ])("a polite request is an order, not a question: %s", (said) => {
      expect(readOrder(said)).not.toBeNull();
      expect(isOrder(said, [], "u1")).toBe(true);
    });
    it.each(["can u tell me the leave policy", "can u explain how many leaves I have?", "is it possible to carry over leave", "would it be possible to take leave in March", "can we build apps at home"])("a polite question stays a question: %s", (said) => {
      expect(readOrder(said)).toBeNull();
      expect(isOrder(said, [], "u1")).toBe(false);
    });
    // Found by the review
    it.each([
      ["Can you prepare a leave dashboard for this in Angular? Attach the casual leave document.", "the casual leave document", "Angular"],
      ["Build a dashboard for my team. Use the travel policy.", "the travel policy", ""],
      ["Attach the casual leave document. Build a leave dashboard from this document.", "the casual leave document", ""],
      ["Attach the leave document. Show me a dashboard for this.", "the leave document", ""],
      ["Build me a sales dashboard. Use React.", null, "React"],
      ["Build me a sales dashboard. It should be in Angular.", null, "Angular"],
    ])("in any order of the sentences: %s", (said, from, tech) => {
      const o = readOrder(said);
      expect(o).toMatchObject({ sure: false, from, tech });
      expect(o!.wish.what).not.toMatch(/attach|react|angular|should be/i);
    });
    it("a greeting beside an order changes nothing", () => expect(readOrder("Hey Atlas. Build me a sales dashboard.")).toMatchObject({ sure: true, wish: { title: "Sales dashboard" } }));
    it.each(["I need a travel app. Any rules for that?", "Create a dashboard. According to the policy, is this allowed?", "Expense app. My login fails.", "Build me a sales dashboard for this. What does the leave policy say?"])("a question beside it: %s", (said) => {
      expect(readOrder(said)).toBeNull();
      expect(isOrder(said, [], "u1")).toBe(false);
    });
    it.each(["build me a quiz about .NET", "make a training tracker for .NET developers", "build me a tracker for people with .NET skills"])(".NET as the subject stays: %s", (said) => {
      const o = readOrder(said)!;
      expect(o.wish.server).toBeUndefined();
      expect(`${o.wish.title} ${o.wish.what}`).toMatch(/\.NET/);
    });
    it("hears .NET in an answer and a correction, and not in the question of Atlas", () => {
      for (const t of ["in Angular and .NET", "in Angular and Net", "in Angular with a .NET backend"]) expect(correctTech(t, "")).toEqual({ tech: "Angular", rest: "", server: true });
      expect(correctTech("my excel file, with a .NET API", "")).toEqual({ tech: "", rest: "my excel file", server: true });
      expect(readOrder("build me a .NET dashboard for sales")).toMatchObject({ wish: { title: "Dashboard", server: true } });
      expect(serverInTalk("an app\nYou asked me: Should it be in .NET?\nMy answer: a web page")).toBe(false);
      expect(serverInTalk("an app\nYou asked me: Which language?\nMy answer: in .NET")).toBe(true);
    });
    it("hears Angler as Angular only where a framework is named", () => {
      expect(correctTech("in angler please", "")).toMatchObject({ tech: "Angular" });
      expect(techInTalk("a stock page in Angler")).toBe("Angular");
      expect(readOrder("build me a tracker for the angler club")?.tech).toBe("");
    });
  });
  it("orders about an app that need the computer", () => {
    for (const t of ["open the sales dashboard", "change the leave dashboard", "lock my computer", "open Chrome on my laptop"]) expect(appOrder(t)).toBe(true);
  });
});

const doc = (id: string, title: string, status = "ready") => ({ id, title, status }) as DocumentRecord;
const DOCS = [doc("1", "E2E Leave Policy"), doc("2", "Travel Policy"), doc("3", "Shivanshu Resume"), doc("4", "Old Leave Policy", "flagged")];

describe("which document", () => {
  it("by name, by what the order is about, by the chat, or it asks", () => {
    const pick = (from: string, said = "", chosen: string | null = null, docs = DOCS) => pickDocument(docs, from, said, chosen);
    expect(pick("the E2E Leave Policy")).toMatchObject({ one: { id: "1" } });
    expect(pick("my document", "a dashboard which shows my leaves based on my document")).toMatchObject({ one: { id: "1" } });
    expect(pick("this document", "", "2")).toMatchObject({ one: { id: "2" } });
    expect(pick("my document", "", "3")).toMatchObject({ one: { id: "3" } });
    expect(pick("my document").ask?.map((d) => d.id)).toEqual(["1", "2", "3"]);
    expect(pick("the policy").ask?.map((d) => d.id)).toEqual(["1", "2"]);
    expect(pick("the salary document").ask).toHaveLength(3);
    expect(pick("my document", "", null, [DOCS[1]])).toMatchObject({ one: { id: "2" } });
    expect(pick("my document", "", null, [])).toEqual({ ask: [] });
  });
  it("sends a limited text, without internet addresses", () => {
    const t = documentText([{ n: 1, text: "Annual leave: 18 days. See https://example.com/leave" }, { n: 2, text: "x".repeat(9000) }]);
    expect(t.text).toContain("Annual leave: 18 days.");
    expect(t.text).not.toContain("example.com");
    expect(t.text.length).toBe(6000);
    expect(t.cut).toBe(true);
  });
});
