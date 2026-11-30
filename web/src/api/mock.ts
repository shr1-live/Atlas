// Built-in mock mode (VITE_MOCK=1): fake data from the seed names, example.com addresses only.
import { ApiError } from "./errors";
import type {
  Api,
  AskResponse,
  BalanceRow,
  CallOptions,
  HalfDay,
  LeaveRequest,
  LeaveType,
  Me,
  Role,
  TeamCalendar,
} from "./types";

const TYPES: LeaveType[] = [
  { id: "t1", code: "annual", name: "Annual leave", max_days_per_request: 20, needs_approval: true },
  { id: "t2", code: "sick", name: "Sick leave", max_days_per_request: 10, needs_approval: true },
];

const PRIYA = { id: "u-priya", display_name: "Priya Shah" };

/** In mock mode the role comes from the e-mail name: priya or manager = manager, admin = admin. */
export function mockUserFor(email: string): Me {
  const e = email.toLowerCase();
  const role: Role =
    e.startsWith("priya") || e.startsWith("manager") ? "manager" : e.startsWith("admin") ? "admin" : "employee";
  const name = role === "manager" ? "Priya Shah" : role === "admin" ? "Hana Admin" : "Sam Lee";
  return {
    id: role === "manager" ? PRIYA.id : role === "admin" ? "u-admin" : "u-sam",
    display_name: name,
    email: e,
    role,
    departments: [{ id: "d1", slug: "engineering", name: "Engineering" }],
    manager: role === "employee" ? PRIYA : null,
  };
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(new DOMException("Aborted", "AbortError"));
      },
      { once: true },
    );
  });
}

function futureIso(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function workingDays(start: string, end: string): number {
  let n = 0;
  const d = new Date(start + "T00:00:00Z");
  const e = new Date(end + "T00:00:00Z");
  while (d <= e) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return n;
}

export function createMockApi(getEmail: () => string | null, delayMs = 350): Api {
  const me = () => mockUserFor(getEmail() ?? "sam@example.com");
  let seq = 100;
  const requests: LeaveRequest[] = [
    {
      id: "r1",
      requester: { id: "u-sam", display_name: "Sam Lee" },
      leave_type: "annual",
      start_date: "2027-01-12",
      end_date: "2027-01-14",
      half_day: null,
      working_days: 3,
      reason: "Family trip",
      status: "pending",
      row_version: "1",
      source: "form",
    },
    {
      id: "r2",
      requester: { id: "u-ana", display_name: "Ana Costa" },
      leave_type: "sick",
      start_date: "2027-02-02",
      end_date: "2027-02-02",
      half_day: "am",
      working_days: 0.5,
      reason: null,
      status: "pending",
      row_version: "1",
      source: "form",
    },
    {
      id: "r3",
      requester: { id: "u-sam", display_name: "Sam Lee" },
      leave_type: "annual",
      start_date: "2026-08-03",
      end_date: "2026-08-07",
      half_day: null,
      working_days: 5,
      reason: null,
      status: "approved",
      row_version: "2",
      source: "form",
    },
  ];
  const idem = new Map<string, LeaveRequest>();

  const find = (id: string): LeaveRequest => {
    const r = requests.find((x) => x.id === id);
    if (!r) throw new ApiError({ status: 404, code: "not_found", message: "Not found" });
    return r;
  };
  const checkVersion = (r: LeaveRequest, rv: string) => {
    if (r.status !== "pending")
      throw new ApiError({ status: 409, code: "already_decided", message: "This request was already decided." });
    if (r.row_version !== rv)
      throw new ApiError({ status: 409, code: "stale_version", message: "This request changed. Reload and try again." });
  };
  const decide = (id: string, rv: string, status: "approved" | "rejected", note?: string): LeaveRequest => {
    if (me().role !== "manager")
      throw new ApiError({ status: 403, code: "forbidden", message: "Only a manager can decide requests." });
    const r = find(id);
    checkVersion(r, rv);
    r.status = status;
    r.decision_note = note ?? null;
    r.row_version = String(Number(r.row_version) + 1);
    return { ...r };
  };

  const ask = async (question: string, o?: CallOptions): Promise<AskResponse> => {
    await wait(delayMs * 3, o?.signal);
    const q = question.toLowerCase();
    if (q.includes("leave") || q.includes("holiday") || q.includes("days")) {
      return {
        request_id: "mock-ask-" + ++seq,
        answer:
          "Full-time staff get 25 days of paid annual leave a year [1]. Unused days can be carried over for 3 months [2].",
        refused: false,
        reason: null,
        cited: 2,
        generator: "llm",
        fallback_reason: null,
        sources: [
          {
            n: 1,
            document_id: "doc-1",
            title: "Leave policy 2026",
            excerpt: "Full-time employees are entitled to 25 days of paid annual leave per calendar year.",
            similarity: 0.81,
          },
          {
            n: 2,
            document_id: "doc-1",
            title: "Leave policy 2026",
            excerpt: "Up to 5 unused days may be carried over and must be used within 3 months.",
            similarity: 0.72,
          },
        ],
      };
    }
    return {
      request_id: "mock-ask-" + ++seq,
      answer: "",
      refused: true,
      reason: "no_evidence",
      cited: 0,
      generator: "extractive",
      fallback_reason: null,
      sources: [],
    };
  };

  return {
    wake: async () => {},
    core: {
      me: async (o) => {
        await wait(delayMs / 2, o?.signal);
        return me();
      },
      leaveTypes: async (o) => {
        await wait(delayMs / 2, o?.signal);
        return TYPES;
      },
      balance: async (o): Promise<BalanceRow[]> => {
        await wait(delayMs / 2, o?.signal);
        const pending = requests
          .filter((r) => r.status === "pending" && r.requester?.id === me().id)
          .reduce((a, r) => a + r.working_days, 0);
        return [
          { leave_type: "annual", entitled_days: 25, used_days: 7, pending_days: pending, available_days: 18 - pending },
          { leave_type: "sick", entitled_days: 10, used_days: 1, pending_days: 0, available_days: 9 },
        ];
      },
      teamCalendar: async (o): Promise<TeamCalendar> => {
        await wait(delayMs, o?.signal);
        const entry = (id: string, name: string, type: string, from: number, to: number, days: number, half: HalfDay = null) => ({
          user_id: id,
          display_name: name,
          leave_type: type,
          start_date: futureIso(from),
          end_date: futureIso(to),
          half_day: half,
          working_days: days,
        });
        return {
          from: futureIso(0),
          to: futureIso(30),
          departments: me().departments,
          entries: [
            entry("u-ana", "Ana Costa", "sick", 2, 2, 0.5, "am"),
            entry("u-sam", "Sam Lee", "annual", 9, 11, 3),
            entry("u-ben", "Ben Okoye", "annual", 20, 24, 5),
          ],
        };
      },
      listRequests: async (scope, status, o) => {
        await wait(delayMs, o?.signal);
        if (scope === "team" && me().role === "employee")
          throw new ApiError({ status: 403, code: "forbidden", message: "Only managers can see team requests." });
        const mine = me().id;
        let items = requests.filter((r) =>
          scope === "mine" ? (r.requester?.id ?? "") === mine : r.requester?.id !== mine,
        );
        if (status) items = items.filter((r) => r.status === status);
        return { items: items.map((r) => ({ ...r })), next_cursor: null };
      },
      createRequest: async (body, key, o) => {
        await wait(delayMs, o?.signal);
        const prev = idem.get(key);
        if (prev) return { ...prev };
        if (body.end_date < body.start_date)
          throw new ApiError({ status: 400, code: "bad_dates", message: "The end date must be on or after the start date." });
        const days = workingDays(body.start_date, body.end_date) - (body.half_day ? 0.5 : 0);
        const r: LeaveRequest = {
          id: "r" + ++seq,
          requester: { id: me().id, display_name: me().display_name },
          leave_type: body.leave_type,
          start_date: body.start_date,
          end_date: body.end_date,
          half_day: body.half_day ?? null,
          working_days: days,
          reason: body.reason ?? null,
          status: "pending",
          row_version: "1",
          source: body.source ?? "form",
        };
        requests.unshift(r);
        idem.set(key, r);
        return { ...r };
      },
      cancel: async (id, rv, o) => {
        await wait(delayMs, o?.signal);
        const r = find(id);
        if (r.requester?.id !== me().id) throw new ApiError({ status: 404, code: "not_found", message: "Not found" });
        checkVersion(r, rv);
        r.status = "cancelled";
        r.row_version = String(Number(r.row_version) + 1);
        return { ...r };
      },
      approve: async (id, rv, note, o) => {
        await wait(delayMs, o?.signal);
        return decide(id, rv, "approved", note);
      },
      reject: async (id, rv, note, o) => {
        await wait(delayMs, o?.signal);
        return decide(id, rv, "rejected", note);
      },
    },
    ai: {
      ask,
      leaveDraft: async (message, o) => {
        await wait(delayMs * 2, o?.signal);
        if (!/\d|day|leave/i.test(message))
          throw new ApiError({
            status: 422,
            code: "unreadable",
            message: "I could not read dates from that. Try: Book 3 days from 12 January.",
          });
        return {
          id: "draft-" + ++seq,
          status: "proposed",
          proposal: {
            leave_type: "annual",
            start_date: futureIso(30),
            end_date: futureIso(32),
            half_day: null,
            working_days: 3,
            available_after: 15,
          },
          message: "I can request 3 days of annual leave. You will have 15 days left. Review and send?",
        };
      },
      feedback: async (_id, _helpful, o) => {
        await wait(delayMs / 2, o?.signal);
      },
    },
  };
}
