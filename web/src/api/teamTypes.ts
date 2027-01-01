// Team tasks, notices and Quality (ADR-0081). The server decides who sees and does what; these are only the shapes.
import type { CallOptions } from "./types";

/** GET /v1/people: the colleagues. No e-mail address and no role. */
export interface Colleague {
  id: string;
  name: string;
  /** false: the account is switched off. The name is still needed for old tasks. */
  active: boolean;
  reports_to_me: boolean;
}

export type TeamStatus = "todo" | "doing" | "done";
export interface TeamTask {
  id: string;
  title: string;
  details: string;
  /** YYYY-MM-DD */
  due: string | null;
  status: TeamStatus;
  created_by: string;
  assignee: string;
  /** Set when it was made from a defect: it ends with the defect. */
  defect_id: string | null;
  rev: number;
  created_at: string;
  updated_at: string;
  done_at: string | null;
}
/** One line of a history. `by_user` null: Atlas did it. */
export interface TeamEvent {
  by_user: string | null;
  what: string;
  note: string;
  at: string;
}
export interface TeamTaskInput {
  title: string;
  details: string;
  due: string | null;
  assignee: string;
}
/** rev: the version the person saw. 409 `changed` when somebody was faster. */
export type TeamTaskChange = { rev: number; status?: TeamStatus } & Partial<TeamTaskInput>;

export interface Notice {
  id: string;
  words: string;
  /** A page of Atlas, such as /team/… */
  link: string;
  seen: boolean;
  at: string;
}

export interface TeamApi {
  people(o?: CallOptions): Promise<Colleague[]>;
  list(o?: CallOptions): Promise<TeamTask[]>;
  get(id: string, o?: CallOptions): Promise<TeamTask & { history: TeamEvent[] }>;
  add(task: TeamTaskInput, o?: CallOptions): Promise<TeamTask>;
  change(id: string, change: TeamTaskChange, o?: CallOptions): Promise<TeamTask>;
  remove(id: string, o?: CallOptions): Promise<void>;
  comment(id: string, text: string, o?: CallOptions): Promise<{ history: TeamEvent[] }>;
  notices(o?: CallOptions): Promise<{ unseen: number; items: Notice[] }>;
  /** No ids: all of them. */
  seen(ids?: string[], o?: CallOptions): Promise<void>;
}

/** The computer with the code: limit = its budget for today is used up, claude = Claude gives no answers on it now. */
export type QaComputer = "ready" | "busy" | "limit" | "claude" | "off";
export type Severity = "high" | "medium" | "low";
export type DefectStatus = "found" | "fixing" | "fix_ready" | "checking" | "ready" | "closed" | "rejected";
export type DefectStep = "fix" | "assign" | "fixed" | "reject" | "close" | "reopen";

export interface QaNotes {
  about: string;
  areas: { name: string; what: string; files: string[] }[];
  stack: string[];
  tests: string;
  risks: string[];
  files: number | null;
  commit: string;
}
export interface QaProject {
  id: string;
  name: string;
  /** owner/name on GitHub */
  repo: string;
  branch: string;
  qa_user: string;
  members: string[];
  notes: QaNotes | null;
  notes_at: string | null;
  /** When the computer last looked for merges. */
  looked_at: string | null;
  /** false: the computer is there, but this project is not in its list, so nobody sees new merges. */
  watched: boolean;
  created_at: string;
  state: "reading" | "ready" | "failed";
  trouble: string | null;
  counts: Record<"found" | "fixing" | "fix_ready" | "checking" | "ready", number>;
  high: number;
  to_review: number;
  my_role: "admin" | "qa" | "member";
}
export interface QaReview {
  id: string;
  pr: number;
  title: string;
  url: string;
  author: string;
  merged_at: string;
  status: "waiting" | "reviewing" | "done" | "failed";
  summary: string;
  /** What QA can try by hand. */
  try_this: string[];
  /** Only a part of the change could be read. */
  partly: boolean;
  finished_at: string | null;
}
export interface Defect {
  id: string;
  project_id: string;
  /** null: a person reported it. */
  review_id: string | null;
  title: string;
  file: string;
  line: number | null;
  severity: Severity;
  /** A second look at the code agreed, or a person saw it. */
  sure: boolean;
  reason: string;
  steps: string[];
  status: DefectStatus;
  /** "atlas", the id of a person, or nobody yet. */
  fixer: string | null;
  fix_url: string | null;
  note: string;
  rev: number;
  created_at: string;
  updated_at: string;
}
export type DefectFull = Defect & {
  project: Pick<QaProject, "id" | "name" | "repo" | "branch" | "qa_user" | "members">;
  review: QaReview | null;
  history: TeamEvent[];
  /** The steps this person can take now, decided by the server. */
  can: DefectStep[];
  /** May Atlas write the fix? "no": the owner of the computer did not allow it. "off": the computer is not connected. */
  atlas_fix: "yes" | "no" | "off";
  computer: QaComputer;
};
export interface QaQuestion {
  id: string;
  status: "waiting" | "taken" | "done" | "failed";
  by_user: string | null;
  created_at: string;
  finished_at: string | null;
  question: string;
  answer?: string;
  places?: { file: string; line: number | null }[];
  /** The version of the code the answer is about. */
  commit?: string;
  trouble?: string;
}
export interface QaOverview {
  computer: QaComputer;
  /** false: this server has no key for a computer at all. */
  connected: boolean;
  projects: QaProject[];
  /** Repositories the computer offers and that are not in Quality yet. Admins only. */
  offers: string[];
  /** Projects in the list of the computer that it cannot use, and why. Admins only. */
  refused: { repo: string; why: string }[];
}
export type QaProjectFull = QaProject & { computer: QaComputer; reviews: (QaReview & { defects: number })[]; defects: Defect[] };
export interface QaProjectInput {
  name: string;
  repo: string;
  qa_user: string;
  members: string[];
}
export interface DefectInput {
  title: string;
  severity: Severity;
  reason: string;
  steps: string[];
  file: string;
}
export interface DefectStepInput {
  rev: number;
  do: DefectStep;
  note?: string;
  /** assign: who fixes it, and until when. */
  person?: string;
  due?: string;
  /** fixed: the pull request. Without one the defect goes to QA at once. */
  url?: string;
}

export interface QualityApi {
  overview(o?: CallOptions): Promise<QaOverview>;
  addProject(p: QaProjectInput, o?: CallOptions): Promise<QaProject>;
  project(id: string, o?: CallOptions): Promise<QaProjectFull>;
  changeProject(id: string, change: Partial<Omit<QaProjectInput, "repo">>, o?: CallOptions): Promise<QaProject>;
  removeProject(id: string, o?: CallOptions): Promise<void>;
  readAgain(id: string, o?: CallOptions): Promise<QaProject>;
  questions(id: string, o?: CallOptions): Promise<QaQuestion[]>;
  ask(id: string, text: string, o?: CallOptions): Promise<QaQuestion>;
  review(id: string, o?: CallOptions): Promise<QaReview & { project: Pick<QaProject, "id" | "name" | "repo" | "qa_user">; defects: Defect[] }>;
  reviewAgain(id: string, o?: CallOptions): Promise<QaReview>;
  report(projectId: string, defect: DefectInput, o?: CallOptions): Promise<Defect>;
  defect(id: string, o?: CallOptions): Promise<DefectFull>;
  step(id: string, step: DefectStepInput, o?: CallOptions): Promise<Defect>;
  comment(id: string, text: string, o?: CallOptions): Promise<{ history: TeamEvent[] }>;
}
