// Demo data for Team tasks and Quality. The rules are the same as on the server (team.py, quality.py), much shorter.
// There is no computer behind the demo: what it "finds" is written here, and a fix is ready after a few seconds.
import { ApiError } from "./errors";
import type {
  CallOptions, Colleague, Defect, DefectStatus, DefectStep, Me, Notice, QaProject, QaQuestion, QaReview, QualityApi, TeamApi, TeamEvent, TeamTask,
} from "./types";

type Ctx = { me: () => Me; wait: (ms: number, signal?: AbortSignal) => Promise<void>; delayMs: number; people: { id: string; name: string; active: boolean; manager: string | null }[] };

const fail = (status: number, code: string, message: string) => new ApiError({ status, code, message });
const gone = (what: string) => fail(404, "not_found", `The ${what} was not found.`);
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const day = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const NOT_MINE: DefectStep[] = ["fixed"];
const FROM: Record<DefectStep, DefectStatus[]> = {
  fix: ["found"],
  assign: ["found", "fixing"],
  fixed: ["fixing", "fix_ready", "checking"],
  reject: ["found", "ready"],
  close: ["ready"],
  reopen: ["fixing", "fix_ready", "checking", "ready", "closed", "rejected"],
};

export function createMockTeam({ me, wait, delayMs, people }: Ctx): { team: TeamApi; quality: QualityApi } {
  let n = 0;
  const id = (p: string) => `${p}-${++n}`;
  const nap = (o?: CallOptions) => wait(delayMs / 2, o?.signal);
  const name = (u: string | null) => (u === null ? "Atlas" : (people.find((p) => p.id === u)?.name ?? "Somebody"));
  const reports = (u: string) => people.some((p) => p.id === u && p.manager === me().id);

  const notices: (Notice & { user: string })[] = [];
  const events = new Map<string, TeamEvent[]>();
  const note = (item: string, by: string | null, what: string, words = "", at = new Date().toISOString()) => void events.set(item, [...(events.get(item) ?? []), { by_user: by, what, note: words, at }]);
  const tell = (to: (string | null)[], words: string, link: string, but?: string, at = new Date().toISOString()) => {
    for (const user of new Set(to)) if (user && user !== but && user !== "atlas") notices.unshift({ id: id("n"), user, words, link, seen: false, at });
  };

  // ---------- team tasks ----------
  const tasks: TeamTask[] = [];
  const give = (t: Pick<TeamTask, "title" | "details" | "due" | "assignee"> & Partial<TeamTask>, by: string, at = new Date().toISOString()): TeamTask => {
    const full: TeamTask = { status: "todo", created_by: by, defect_id: null, rev: 1, created_at: at, updated_at: at, done_at: null, ...t, id: t.id ?? id("t") };
    tasks.unshift(full);
    note(full.id, by, "created", "", at);
    return full;
  };
  give({ id: "t-report", title: "Send the travel report for December", details: "The numbers are in the shared folder.", due: day(-2), assignee: "u-sam" }, "u-priya", ago(140));
  give({ id: "t-slides", title: "Slides for the customer visit", details: "", due: day(0), assignee: "u-ana", status: "doing" }, "u-priya", ago(70));
  give({ id: "t-desk", title: "Order a second monitor for the new desk", details: "", due: day(6), assignee: "u-priya" }, "u-sam", ago(30));
  give({ id: "t-keys", title: "Collect the old key cards", details: "", due: null, assignee: "u-sam", status: "done", done_at: ago(20) }, "u-admin", ago(90));
  tell(["u-sam"], "Priya Shah gave you a task: Send the travel report for December", "/team/t-report", undefined, ago(140));

  const sees = (t: TeamTask) => me().role === "admin" || t.created_by === me().id || t.assignee === me().id || reports(t.assignee);
  const onDefect = () => fail(409, "on_defect", "This task belongs to a defect. Finish it or give it to somebody else on the page of the defect.");
  const task = (i: string) => {
    const t = tasks.find((x) => x.id === i);
    if (!t || !sees(t)) throw gone("task");
    return t;
  };
  const somebody = (u: string) => {
    if (!people.some((p) => p.id === u && p.active)) throw fail(422, "unknown_person", "Choose somebody of your company who still has an account.");
  };

  const team: TeamApi = {
    people: async (o) => {
      await nap(o);
      return people.map<Colleague>((p) => ({ id: p.id, name: p.name, active: p.active, reports_to_me: p.manager === me().id }));
    },
    list: async (o) => {
      await nap(o);
      return structuredClone(tasks.filter(sees));
    },
    get: async (i, o) => {
      await nap(o);
      return structuredClone({ ...task(i), history: events.get(i) ?? [] });
    },
    add: async (body, o) => {
      await nap(o);
      somebody(body.assignee);
      const t = give(body, me().id);
      tell([t.assignee], `${me().display_name} gave you a task: ${t.title}`, `/team/${t.id}`, me().id);
      return structuredClone(t);
    },
    change: async (i, { rev, ...want }, o) => {
      await nap(o);
      const t = task(i);
      const owner = me().role === "admin" || t.created_by === me().id;
      if (!owner && (t.assignee !== me().id || Object.keys(want).some((k) => k !== "status"))) throw fail(403, "forbidden", "Only the person who gave the task can change it. You can say how far it is.");
      if (rev !== t.rev) throw fail(409, "changed", "Somebody else changed this task a moment ago. Look at it again.");
      if (want.assignee) somebody(want.assignee);
      if (t.defect_id && ((want.assignee && want.assignee !== t.assignee) || (want.status && want.status !== t.status && (want.status === "done" || t.status === "done")))) throw onDefect();
      const before = { ...t };
      const at = new Date().toISOString();
      Object.assign(t, want, { rev: t.rev + 1, updated_at: at, ...(want.status ? { done_at: want.status === "done" ? at : null } : {}) });
      if (t.assignee !== before.assignee) {
        note(i, me().id, "given", name(t.assignee));
        tell([t.assignee], `${me().display_name} gave you a task: ${t.title}`, `/team/${i}`, me().id);
      }
      if (t.status !== before.status) {
        note(i, me().id, "status", t.status);
        tell([t.created_by, t.assignee], `${me().display_name} ${t.status === "done" ? "finished" : "changed"}: ${t.title}`, `/team/${i}`, me().id);
      }
      if (t.due !== before.due) note(i, me().id, "due", t.due ?? "");
      if (t.title !== before.title || t.details !== before.details) note(i, me().id, "edited");
      return structuredClone(t);
    },
    remove: async (i, o) => {
      await nap(o);
      const t = task(i);
      if (me().role !== "admin" && t.created_by !== me().id) throw fail(403, "forbidden", "Only the person who gave the task can delete it.");
      if (t.defect_id && t.status !== "done") throw onDefect();
      tasks.splice(tasks.indexOf(t), 1);
    },
    comment: async (i, text, o) => {
      await nap(o);
      const t = task(i);
      note(i, me().id, "comment", text);
      tell([t.created_by, t.assignee], `${me().display_name} wrote on "${t.title}": ${text}`, `/team/${i}`, me().id);
      return structuredClone({ history: events.get(i) ?? [] });
    },
    notices: async (o) => {
      await nap(o);
      const mine = notices.filter((x) => x.user === me().id);
      return structuredClone({ unseen: mine.filter((x) => !x.seen).length, items: mine.map(({ user: _user, ...x }) => x) });
    },
    seen: async (ids, o) => {
      await nap(o);
      for (const x of notices) if (x.user === me().id && (!ids || ids.includes(x.id))) x.seen = true;
    },
  };

  // ---------- quality ----------
  const offers = ["example-org/customer-portal"];
  const PR = "https://github.com/example-org/leave-app/pull/";
  const empty = { found: 0, fixing: 0, fix_ready: 0, checking: 0, ready: 0 };
  type Kept = Omit<QaProject, "counts" | "high" | "to_review" | "my_role" | "watched">;
  const projects: Kept[] = [
    {
      id: "p-leave", name: "Leave app", repo: "example-org/leave-app", branch: "main", qa_user: "u-priya", members: ["u-sam"], notes_at: ago(50), looked_at: ago(0.02), created_at: ago(52), state: "ready", trouble: null,
      notes: {
        about: "A web app where people ask for leave and a manager says yes or no. The server keeps the days that are left and refuses a request that is too long.",
        areas: [
          { name: "Leave requests", what: "Create, change and cancel a request. The days are counted on the server.", files: ["server/leave.py", "web/LeaveForm.tsx"] },
          { name: "Approval", what: "A manager sees the requests of their own team and decides.", files: ["server/approve.py"] },
          { name: "Sign-in", what: "Sign-in with the company account.", files: ["server/auth.py"] },
        ],
        stack: ["Python", "React", "PostgreSQL"],
        tests: "Tests exist for counting days. The approval has no test.",
        risks: ["The approval has no test, so a mistake there is seen late.", "Dates are compared without a time zone."],
        files: 128,
        commit: "4f1c2ab",
      },
    },
  ];
  const reviews: (QaReview & { project_id: string })[] = [
    { id: "r-41", project_id: "p-leave", pr: 41, title: "Let managers approve from the list", url: PR + "41", author: "sam-lee", merged_at: ago(5), status: "done", partly: false, finished_at: ago(4.9), summary: "A manager can now approve a request from the list, without opening it.", try_this: ["Approve a request from the list as a manager.", "Open the list as an employee: the button must not be there."] },
    { id: "r-40", project_id: "p-leave", pr: 40, title: "Show the days that are left", url: PR + "40", author: "ana-costa", merged_at: ago(28), status: "done", partly: false, finished_at: ago(27.9), summary: "The form shows how many days are left before it is sent.", try_this: ["Open the form with 0 days left."] },
    { id: "r-39", project_id: "p-leave", pr: 39, title: "Update the packages", url: PR + "39", author: "sam-lee", merged_at: ago(49), status: "failed", partly: false, finished_at: ago(48.9), summary: "The change is too large to read.", try_this: [] },
  ];
  const defects: Defect[] = [];
  const found = (d: Partial<Defect> & Pick<Defect, "title" | "severity" | "project_id">, by: string | null, at = new Date().toISOString()): Defect => {
    const full: Defect = { review_id: null, file: "", line: null, sure: false, reason: "", steps: [], status: "found", fixer: null, fix_url: null, note: "", rev: 1, created_at: at, updated_at: at, ...d, id: d.id ?? id("d") };
    defects.unshift(full);
    note(full.id, by, by ? "reported" : "found", "", at);
    return full;
  };
  found({ id: "d-days", project_id: "p-leave", review_id: "r-40", title: "The days that are left can become less than zero", file: "web/LeaveForm.tsx", line: 62, severity: "low", sure: false, reason: "The form takes the days of the request from the days that are left and shows the result without a check.", steps: ["Have 1 day left.", "Choose 3 days.", "The form shows -2."], status: "ready", fixer: "atlas", fix_url: PR + "42", note: "The form now stops at 0 and says that the request is too long." }, null, ago(27.9));
  found({ id: "d-approve", project_id: "p-leave", review_id: "r-41", title: "An employee can approve their own request", file: "server/approve.py", line: 34, severity: "high", sure: true, reason: "The new route checks that the person is signed in, but not that the person is the manager of the requester. Every signed-in person can send the request.", steps: ["Sign in as an employee.", "Ask for one day of leave.", "Send the approve request with the number of your own request.", "The request is approved."] }, null, ago(4.9));
  tell(["u-priya", "u-admin"], "Leave app: #41 Let managers approve from the list was merged, 1 possible defect.", "/quality/review/r-41", undefined, ago(4.9));
  tell(["u-priya"], "Fixed and merged, ready for your test: The days that are left can become less than zero", "/quality/defect/d-days", undefined, ago(3));
  const questions: (QaQuestion & { project_id: string })[] = [
    { id: "q-1", project_id: "p-leave", status: "done", by_user: "u-priya", created_at: ago(26), finished_at: ago(25.9), question: "Where are the days that are left counted?", answer: "On the server, in the function days_left. It takes the days of the year and subtracts every request that is approved or still waiting.", places: [{ file: "server/leave.py", line: 88 }], commit: "4f1c2ab" },
  ];

  const mayAll = (p: Kept) => me().role === "admin" || p.qa_user === me().id;
  const view = (p: Kept): QaProject => {
    const open = defects.filter((d) => d.project_id === p.id && d.status in empty);
    return {
      ...p,
      looked_at: p.looked_at && ago(0.02), // the demo has no computer that looks again
      watched: true,
      counts: Object.fromEntries(Object.keys(empty).map((s) => [s, open.filter((d) => d.status === s).length])) as QaProject["counts"],
      high: open.filter((d) => d.severity === "high").length,
      to_review: reviews.filter((r) => r.project_id === p.id && (r.status === "waiting" || r.status === "reviewing")).length,
      my_role: me().role === "admin" ? "admin" : p.qa_user === me().id ? "qa" : "member",
    };
  };
  const project = (i: string) => {
    const p = projects.find((x) => x.id === i);
    if (!p || !(mayAll(p) || p.members.includes(me().id))) throw gone("project");
    return p;
  };
  const defect = (i: string) => {
    const d = defects.find((x) => x.id === i);
    if (!d) throw gone("defect");
    project(d.project_id);
    return d;
  };
  const admin = () => {
    if (me().role !== "admin") throw fail(403, "forbidden", "Only an admin can do this.");
  };
  const qaOnly = (p: Kept) => {
    if (!mayAll(p)) throw fail(403, "forbidden", "Only the QA person of this project can do this.");
  };
  const can = (d: Defect, p: Kept) =>
    (Object.keys(FROM) as DefectStep[]).filter((s) => FROM[s].includes(d.status) && (mayAll(p) || (NOT_MINE.includes(s) && d.fixer === me().id)) && !(s === "fixed" && d.fixer === "atlas" && d.status !== "checking"));
  const move = (d: Defect, to: DefectStatus, by: string | null, what: string, words: string, more: Partial<Defect> = {}) => {
    Object.assign(d, { status: to, rev: d.rev + 1, updated_at: new Date().toISOString(), note: words }, more);
    note(d.id, by, what, words);
  };
  const later = (times: number, go: () => void) => void setTimeout(go, delayMs * 12 * times);

  const quality: QualityApi = {
    overview: async (o) => {
      await nap(o);
      return structuredClone({ computer: "ready" as const, connected: true, projects: projects.filter((p) => mayAll(p) || p.members.includes(me().id)).map(view), offers: me().role === "admin" ? offers.filter((r) => !projects.some((p) => p.repo === r)) : [], refused: [] });
    },
    addProject: async (body, o) => {
      await nap(o);
      admin();
      somebody(body.qa_user);
      if (!offers.includes(body.repo)) throw fail(409, "not_offered", "Atlas Fixer does not offer this repository. Start it on your computer and add the project there first.");
      if (projects.some((p) => p.repo === body.repo)) throw fail(409, "exists", "This project is in Quality already.");
      const p: Kept = { ...body, members: body.members.filter((m) => m !== body.qa_user), id: id("p"), branch: "main", notes: null, notes_at: null, looked_at: null, created_at: new Date().toISOString(), state: "reading", trouble: null };
      projects.push(p);
      tell([p.qa_user], `You are the QA person of ${p.name}. Atlas tells you about every merged pull request.`, `/quality/project/${p.id}`, me().id);
      later(1, () => Object.assign(p, { state: "ready", notes_at: new Date().toISOString(), looked_at: new Date().toISOString(), notes: { about: "A demo project. In the real Atlas, the computer with the code reads it and writes here what it does.", areas: [], stack: [], tests: "", risks: [], files: 12, commit: "0000000" } }));
      return structuredClone(view(p));
    },
    project: async (i, o) => {
      await nap(o);
      const p = project(i);
      const mine = defects.filter((d) => d.project_id === i);
      return structuredClone({ ...view(p), computer: "ready" as const, reviews: reviews.filter((r) => r.project_id === i).map(({ project_id: _p, ...r }) => ({ ...r, defects: mine.filter((d) => d.review_id === r.id).length })), defects: mine });
    },
    changeProject: async (i, change, o) => {
      await nap(o);
      admin();
      const p = Object.assign(project(i), change);
      p.members = p.members.filter((m) => m !== p.qa_user);
      return structuredClone(view(p));
    },
    removeProject: async (i, o) => {
      await nap(o);
      admin();
      projects.splice(projects.indexOf(project(i)), 1);
    },
    readAgain: async (i, o) => {
      await nap(o);
      const p = project(i);
      qaOnly(p);
      p.state = "reading";
      later(1, () => Object.assign(p, { state: "ready", notes_at: new Date().toISOString() }));
      return structuredClone(view(p));
    },
    questions: async (i, o) => {
      await nap(o);
      project(i);
      return structuredClone(questions.filter((q) => q.project_id === i).map(({ project_id: _p, ...q }) => q));
    },
    ask: async (i, text, o) => {
      await nap(o);
      project(i);
      const q: QaQuestion & { project_id: string } = { id: id("q"), project_id: i, status: "waiting", by_user: me().id, created_at: new Date().toISOString(), finished_at: null, question: text };
      questions.unshift(q);
      later(1, () => Object.assign(q, { status: "done", finished_at: new Date().toISOString(), answer: "This is the demo, so nobody read any code. In the real Atlas the answer names the files it comes from.", places: [], commit: "4f1c2ab" }));
      return structuredClone(q);
    },
    review: async (i, o) => {
      await nap(o);
      const r = reviews.find((x) => x.id === i);
      if (!r) throw gone("review");
      const { id: pid, name: pname, repo, qa_user } = project(r.project_id);
      return structuredClone({ ...r, project: { id: pid, name: pname, repo, qa_user }, defects: defects.filter((d) => d.review_id === i) });
    },
    reviewAgain: async (i, o) => {
      await nap(o);
      const r = reviews.find((x) => x.id === i);
      if (!r) throw gone("review");
      qaOnly(project(r.project_id));
      if (r.status !== "failed") throw fail(409, "wrong_state", "Only a review that did not work can be started again.");
      Object.assign(r, { status: "waiting", summary: "", finished_at: null });
      later(1, () => Object.assign(r, { status: "done", finished_at: new Date().toISOString(), summary: "Only version numbers changed.", try_this: ["Start the app and sign in once."] }));
      return structuredClone(r);
    },
    report: async (i, body, o) => {
      await nap(o);
      const p = project(i);
      const d = found({ ...body, project_id: i, sure: true }, me().id);
      tell([p.qa_user], `${me().display_name} reported a defect in ${p.name}: ${d.title}`, `/quality/defect/${d.id}`, me().id);
      return structuredClone(d);
    },
    defect: async (i, o) => {
      await nap(o);
      const d = defect(i);
      const { id: pid, name: pname, repo, branch, qa_user, members } = project(d.project_id);
      return structuredClone({ ...d, project: { id: pid, name: pname, repo, branch, qa_user, members }, review: reviews.find((r) => r.id === d.review_id) ?? null, history: events.get(i) ?? [], can: can(d, project(d.project_id)), atlas_fix: "yes" as const, computer: "ready" as const });
    },
    step: async (i, s, o) => {
      await nap(o);
      const d = defect(i);
      const p = project(d.project_id);
      const words = s.note?.trim() ?? "";
      if (!can(d, p).includes(s.do)) throw fail(mayAll(p) ? 409 : 403, mayAll(p) ? "wrong_state" : "forbidden", "This step is not possible now. Look at the defect again.");
      if (s.rev !== d.rev) throw fail(409, "changed", "Somebody else changed this defect a moment ago. Look at it again.");
      if ((s.do === "reject" || s.do === "reopen") && !words) throw fail(422, "note_needed", "Write one sentence why.");
      const link = `/quality/defect/${i}`;
      const fixer = d.fixer;
      if (s.do === "fix") {
        move(d, "fixing", me().id, "fix", words, { fixer: "atlas", fix_url: null });
        later(1, () => {
          if (d.status !== "fixing" || d.fixer !== "atlas") return;
          move(d, "fix_ready", null, "fix_url", PR + "43", { fix_url: PR + "43", note: "Demo: a check was added and a test for it." });
          tell([p.qa_user], `Atlas wrote a fix. Please review and merge it on GitHub: ${d.title}`, link);
          // Nobody can merge in the demo, so it happens by itself
          later(2, () => d.status === "fix_ready" && move(d, "checking", null, "merged", "#43"));
          later(3, () => {
            if (d.status !== "checking") return;
            move(d, "ready", null, "looks_gone", "Demo: the check is there now.");
            tell([p.qa_user], `Fixed and merged, ready for your test: ${d.title}`, link);
          });
        });
      } else if (s.do === "assign") {
        somebody(s.person ?? "");
        if (![p.qa_user, ...p.members].includes(s.person!)) throw fail(422, "not_a_member", "This person is not in the project yet. Add them to the project first.");
        move(d, "fixing", me().id, "assign", words, { fixer: s.person!, fix_url: null });
        events.get(i)!.at(-1)!.note = name(s.person!);
        const t = give({ title: `Fix: ${d.title}`, details: `A defect in ${p.name}. Open it to see where it is and how to see it.`, due: s.due ?? null, assignee: s.person!, defect_id: i }, me().id);
        tell([s.person!], `${me().display_name} gave you a task: ${t.title}`, `/team/${t.id}`, me().id);
      } else if (s.do === "fixed") {
        move(d, s.url ? "fix_ready" : "ready", me().id, s.url ? "fix_url" : "fixed", words, s.url ? { fix_url: s.url } : {});
        if (s.url) events.get(i)!.at(-1)!.note = s.url;
        tell([p.qa_user], `${me().display_name} fixed it, please test: ${d.title}`, link, me().id);
      } else if (s.do === "reject") move(d, "rejected", me().id, "reject", words);
      else if (s.do === "close") move(d, "closed", me().id, "close", words);
      else move(d, "found", me().id, "reopen", words, { fixer: null, fix_url: null });
      const reporter = d.review_id ? null : (events.get(i)?.find((e) => e.what === "reported")?.by_user ?? null);
      if (s.do === "reject") tell([fixer, reporter], `${me().display_name} says that this is not a defect: ${d.title}`, link, me().id);
      if (s.do === "close" && reporter !== fixer) tell([reporter], `${me().display_name} tested the fix of what you reported and closed it: ${d.title}`, link, me().id);
      if (s.do === "close" || s.do === "reopen") tell([fixer], `${me().display_name} ${s.do === "close" ? "tested your fix and closed it" : "opened this defect again"}: ${d.title}`, link, me().id);
      if (d.status !== "fixing" && d.status !== "fix_ready") for (const t of tasks) if (t.defect_id === i && t.status !== "done") Object.assign(t, { status: "done", done_at: new Date().toISOString(), rev: t.rev + 1 });
      return structuredClone(d);
    },
    comment: async (i, text, o) => {
      await nap(o);
      const d = defect(i);
      note(i, me().id, "comment", text);
      tell([project(d.project_id).qa_user, d.fixer], `${me().display_name} wrote on "${d.title}": ${text}`, `/quality/defect/${i}`, me().id);
      return structuredClone({ history: events.get(i) ?? [] });
    },
  };
  return { team, quality };
}
