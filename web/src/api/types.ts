// Shapes follow docs/plan/02-architecture-and-security.md sections 3.2 to 3.5. snake_case on the wire.
import type { QualityApi, TeamApi } from "./teamTypes";

export * from "./teamTypes";
export type Role = "employee" | "manager" | "admin";

export interface Me {
  id: string;
  display_name: string;
  email: string;
  role: Role;
  departments: { id: string; slug: string; name: string }[];
  manager: { id: string; display_name: string } | null;
}

export interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

export const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024; // txt, md, docx
export const MAX_PDF_BYTES = 10 * 1024 * 1024; // a pdf may be larger
export const DOCUMENT_EXTENSIONS = ["txt", "md", "pdf", "docx"] as const;

export type DocumentStatus = "flagged" | "ready";
export type DocumentVisibility = "department" | "org";

export interface DocumentRecord {
  id: string;
  title: string;
  department: string;
  visibility: DocumentVisibility;
  status: DocumentStatus;
  chunk_count: number;
  created_at: string;
  flag_reasons?: string[];
  size_bytes?: number | null;
  /** True when the signed-in person uploaded this document (they may remove it). Older services leave it out. */
  mine?: boolean;
  /** Who keeps this document right, the next review day (YYYY-MM-DD) and when it was last checked. Older services leave them out. */
  owner?: string | null;
  review_by?: string | null;
  verified_at?: string | null;
  review?: ReviewState;
}
/** none: nobody checks it. overdue: its review day has passed. */
export type ReviewState = "none" | "verified" | "overdue";
export interface ReviewInput {
  owner: string | null;
  review_by: string | null;
  /** The admin read it and it is right today. */
  confirm: boolean;
}
/** GET /v1/admin/security: counts and codes only, never a question or a text. */
export interface SecurityAlert {
  id: string;
  rule: string;
  level: "high" | "medium" | "info";
  text: string;
  count: number;
  last_at: string;
  ip: string | null;
  user_id: string | null;
}
export interface SecurityReport {
  /** "memory": lost on a restart, because sql/006 has not been run. */
  source: "memory" | "postgres";
  hours: number;
  /** The address the server saw for this request, to check that it sees people and not a proxy. */
  your_address: string;
  /** false: ATLAS_PROXY_HOPS is not set, so blocking is off. */
  can_block: boolean;
  totals: Record<string, number>;
  alerts: SecurityAlert[];
  events: { at: string; kind: string; ip: string; user_id: string; detail: string; count: number }[];
  blocks: { ip: string; until: string; by: string }[];
}
/** GET /v1/admin/actions: what was changed on the AI service. Ids and action names, no text. */
export interface AdminActions {
  source: "memory" | "postgres";
  items: { at: string; actor: string; action: string; target: string }[];
}
/** GET /v1/briefing: facts counted by the server. Admins only. */
export interface BriefingPart {
  count: number;
  titles: string[];
}
export interface Briefing {
  days: number;
  /** How many documents Atlas answers from. */
  documents: number;
  new_documents: BriefingPart;
  overdue: BriefingPart;
  flagged?: BriefingPart;
  missing_topics?: BriefingPart;
}
/** A topic people asked for and no document covers. Only stored when a person pressed the button. */
export interface KnowledgeGap {
  key: string;
  question: string;
  people: number;
  last_asked: string;
  done: boolean;
}

/** One run of "is this topic covered now?". `answer` is there only while it waits for the admin. */
export interface TopicCheckRun {
  id: string;
  status: "running" | "waiting" | "done" | "failed";
  step: string;
  result: "covered" | "still_missing" | "rejected" | "gone" | "replaced" | null;
  titles: string[];
  answer?: string;
}

export interface DocumentUploadInput {
  file: File;
  department: string;
  title?: string;
  visibility?: DocumentVisibility;
}

export interface DocumentUploadResult {
  id: string;
  title: string;
  chunks: number;
  status: DocumentStatus;
  flag_reasons: string[];
  warning: string | null;
  size_bytes?: number | null;
  /** Pages that were pictures and were read by the text reader. */
  scanned_pages?: number;
  /** Pages that hold a picture and could not be read: they are not searched. */
  unread_pages?: number;
}

export interface Source {
  n: number;
  document_id: string;
  title: string;
  excerpt: string;
  /** Search similarity 0..1. null for a summary: the passages were read in order, not searched. */
  similarity: number | null;
  /** Page of the passage in the original PDF. Only present for PDF documents. */
  page?: number;
  /** Set only when a person checks the document. */
  review?: "verified" | "overdue";
}

export interface AskResponse {
  request_id: string;
  /** Always text in the app: the real API layer turns the server's `null` (a refusal) into "". Pages still guard it, because saved chats hold the raw reply. */
  answer: string;
  refused: boolean;
  reason: string | null;
  cited: number;
  /** "general": from the AI's general knowledge, not from a document. It has no sources. */
  generator: "llm" | "extractive" | "general";
  fallback_reason: string | null;
  /** Set when the question was read together with the one before it. */
  standalone_question?: string;
  /** Worked out by code, not by the AI: "3 x 450 = 1,350". */
  calculations?: string[];
  /** Another AI model read this answer. */
  second?: { provider: string; verdict: "agrees" | "doubts" | "not_checked" };
  /** The same question over the same passages was answered before. */
  reused?: boolean;
  sources: Source[];
  timing_ms?: { retrieve: number; generate: number; total: number };
  /** The parts of a question that were searched on their own ("compare A and B"). Absent for a normal question. */
  searches?: { query: string; found: boolean }[];
  /** True when `searches` are other wordings of the same question (the first search found too little). */
  reworded?: boolean;
  /** Who wrote the answer and how fast (AI service; absent on older servers). */
  generation?: Generation;
  /** Made in the browser from POST /v1/ask/image: the answer is about a picture, which is not kept. */
  picture?: true;
}

/** POST /v1/ask/image */
export interface PictureAnswer {
  answer: string | null;
  trouble: string | null;
  generation: Generation | null;
}

/** GET /v1/tasks items: the person's own to-do list. */
export interface TodoTask {
  id: string;
  title: string;
  /** YYYY-MM-DD */
  due: string | null;
  done: boolean;
  created_at: string;
}
export interface TodoChange {
  title?: string;
  due?: string | null;
  done?: boolean;
}
/** POST /v1/tasks/ask. `actions` is written by code: what was really done. `say` is the AI's own sentence. */
export interface TaskReply {
  say: string | null;
  /** `before`: the old title, when it was changed. */
  actions: { what: "added" | "done" | "opened again" | "changed"; task: TodoTask; before?: string }[];
  /** The list the person asked to see. */
  tasks: TodoTask[] | null;
  /** Asked to be deleted. Nothing is deleted before the person says yes. */
  confirm: TodoTask[];
  trouble: string | null;
}

export type CompareKind = "people" | "documents";
export type CompareMet = "yes" | "partly" | "no" | "not_stated" | "unclear";
export interface CompareItemInput {
  name: string;
  text: string;
}
export interface CompareItem {
  name: string;
  results: { n: number; met: CompareMet; quote: string | null }[];
  /** Lines that were not passed on to the AI. */
  left_out: ("orders" | "secrets")[];
  trouble: string | null;
  provider: string | null;
}
/** POST /v1/compare. There is no score and no order: a person decides. */
export interface CompareResult {
  requirements: string[];
  /** Numbers (from 1) of the requirements about personal traits. Atlas does not check these about people. */
  not_checked: number[];
  items: CompareItem[];
  trouble: string | null;
}

export type LlmProviderId= "extractive" | "gemini" | "claude" | "ollama" | "llamacpp";

export interface Generation {
  provider: LlmProviderId | string;
  model: string | null;
  tokens_out: number;
  tokens_per_s: number | null;
  seconds: number;
}

/** GET /v1/llm/status */
export interface LlmProvider {
  id: LlmProviderId;
  available: boolean;
  model: string | null;
  reason: string | null;
  /** Admin only: the code words with which the provider refused the key. */
  why?: string;
  models?: string[];
}
export interface LlmStatus {
  providers: LlmProvider[];
  default: string;
  /** Who writes when the default AI fails. Absent on an older server. */
  backup?: string[];
}

export type UserStatus = "active" | "disabled";
export type InviteStatus = "pending" | "accepted" | "revoked" | "expired";
export interface DepartmentRef {
  id: string;
  slug: string;
  name: string;
}

/** GET /api/v1/admin/users items. */
export interface AdminUser {
  id: string;
  display_name: string;
  email: string;
  role: Role;
  status: UserStatus;
  departments: DepartmentRef[];
  manager_id: string | null;
  created_at: string;
}

/** GET /api/v1/admin/invites items. Never holds a token. */
export interface Invite {
  id: string;
  email: string;
  role: Role;
  departments: DepartmentRef[];
  manager_id: string | null;
  status: InviteStatus;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  accepted_at: string | null;
}

/** POST /api/v1/admin/invites reply. `token` is shown once and is never returned again. */
export interface InviteCreated extends Omit<Invite, "revoked_at" | "accepted_at"> {
  token: string;
}

/** POST /api/v1/invites/accept body. The caller must be signed in (Supabase token) with the invited, verified email. */
export interface AcceptInviteBody {
  token: string;
  display_name?: string;
}

export interface CreateInviteBody {
  email: string;
  role: Role;
  /** Department slugs. */
  departments: string[];
  manager_id: string | null;
  expires_in_days?: number;
}

export type AccessRequestStatus = "pending" | "approved" | "rejected";

/** POST /api/v1/access-requests body (public, no sign-in). Nothing else is read by the API. */
export interface AccessRequestBody {
  email: string;
  full_name: string;
  department?: string;
  reason?: string;
}

/** The one reply of the public form: the same for a new address, a repeat and a known person. */
export interface AccessRequestReceived {
  status: "received";
  message: string;
}

/** GET /api/v1/access-requests items (admin only). The text fields were typed by a stranger: show as plain text only. */
export interface AccessRequestItem {
  id: string;
  email: string;
  full_name: string;
  department: string | null;
  reason: string | null;
  status: AccessRequestStatus;
  created_at: string;
  decided_at: string | null;
}

/** POST /api/v1/access-requests/{id}/approve body: the admin chooses role and departments. */
export interface ApproveAccessRequestBody {
  role: Role;
  /** Department slugs. */
  departments: string[];
  manager_id?: string | null;
  expires_in_days?: number;
}

/** GET /api/v1/audit items (admin only). No before/after, no IP: who (id), what, when, on which record. */
export interface AuditRow {
  id: number;
  at: string; // ISO date-time
  actor_id: string | null;
  actor_kind: string;
  action: string;
  entity_type: string;
  entity_id: string;
  request_id: string | null;
}

export interface AuditQuery {
  entity_type?: string;
  cursor?: string;
  limit?: number;
}

/* ===== Setup (docs/SETUP-API.md, admin only, org from the caller) ===== */

export interface SetupDepartment {
  id: string;
  slug: string;
  name: string;
  people: number;
}

/** GET /api/v1/admin/setup?year= */
export interface SetupOverview {
  org: { id: string; name: string };
  year: number;
  departments: SetupDepartment[];
  people: { active: number; without_manager: number; without_department: number };
}

export interface SetupApi {
  overview(year?: number, o?: CallOptions): Promise<SetupOverview>;
  renameOrg(name: string, o?: CallOptions): Promise<{ id: string; name: string }>;
  /** 409 duplicate_department when the slug made from the name exists. */
  createDepartment(name: string, o?: CallOptions): Promise<SetupDepartment>;
  renameDepartment(id: string, name: string, o?: CallOptions): Promise<SetupDepartment>;
}

export interface CallOptions {
  signal?: AbortSignal;
}

export interface AskOptions extends CallOptions {
  /** Answer from this one document only (the service returns 404 if the caller cannot read it). */
  documentId?: string;
  /** Pick the answer writer. Send only when the person chose one (the service answers 409 provider_unavailable otherwise). */
  provider?: LlmProviderId;
  /** The question before this one in the same chat, so "and in London?" is understood. */
  previous?: string;
  /** Regenerate: do not take an answer that was kept from before. */
  fresh?: boolean;
  /** When the documents hold no answer, the AI may answer from general knowledge (generator "general"). */
  general?: boolean;
  /** The last general answer of this chat, so "make it shorter" is understood. */
  previousAnswer?: string;
}

export interface CoreApi {
  me(o?: CallOptions): Promise<Me>;
  listAdminUsers(o?: CallOptions): Promise<Page<AdminUser>>;
  /** Admin only. Newest first, keyset paged. */
  listAudit(q?: AuditQuery, o?: CallOptions): Promise<Page<AuditRow>>;
  /** Admin only. The same filter as the list; at most 10,000 rows, newest first. The token goes in a header. */
  exportAuditCsv(q?: Pick<AuditQuery, "entity_type">, o?: CallOptions): Promise<{ blob: Blob; filename: string; truncated: boolean }>;
  setUserStatus(id: string, status: UserStatus, o?: CallOptions): Promise<AdminUser>;
  listInvites(o?: CallOptions): Promise<Page<Invite>>;
  createInvite(body: CreateInviteBody, o?: CallOptions): Promise<InviteCreated>;
  revokeInvite(id: string, o?: CallOptions): Promise<void>;
  /**
   * Signed in as the invited person: turns a pending invite into an account (201, the new Me). Every failure to match
   * (unknown, used, revoked, expired, other email) is one 404; 409 user_exists when the person already has an account.
   */
  acceptInvite(body: AcceptInviteBody, o?: CallOptions): Promise<Me>;
  /** Public: works without a session. Never creates an account. Always the same reply (202). */
  requestAccess(body: AccessRequestBody, o?: CallOptions): Promise<AccessRequestReceived>;
  /** Admin only. Pending by default. */
  listAccessRequests(status?: AccessRequestStatus | "all", o?: CallOptions): Promise<Page<AccessRequestItem>>;
  /** Admin only. Makes the normal invite; the token comes back once. */
  approveAccessRequest(id: string, body: ApproveAccessRequestBody, o?: CallOptions): Promise<InviteCreated>;
  rejectAccessRequest(id: string, o?: CallOptions): Promise<void>;
  /** Admin setup routes (docs/SETUP-API.md). */
  setup: SetupApi;
  /** Your saved chats. */
  chats: ChatsApi;
}

/** GET /v1/admin/stats (admin only). Counts and timings; never question or answer text. */
export interface AiLatency {
  count: number;
  p50: number;
  p95: number;
  max: number;
}
export interface AiStats {
  days: number;
  since: string;
  retention_days: number;
  /** "memory" resets when the service restarts; "postgres" is kept. */
  source: "memory" | "postgres";
  totals: Record<"ask" | "upload" | "feedback", number>;
  answered: number;
  refused: number;
  errors: number;
  refusals_by_reason: { reason: string; count: number }[];
  latency_ms: Record<"ask" | "upload" | "feedback", AiLatency>;
  model_use: { calls_today: number; daily_cap_per_user: number; model_enabled: boolean };
  documents: { total: number; flagged: number };
  /** "Was this helpful?" Left out by an older AI service. */
  votes?: { helpful: number; not_helpful: number };
}

/** Events from POST /v1/ask/stream (docs/API-CONTRACT.md). The final answer always comes as the resolved AskResponse. */
export type AskStreamEvent =
  | { type: "status"; phase: "searching" | "writing" }
  | { type: "delta"; text: string }
  | { type: "reset" }
  | { type: "stats"; tokens: number; tokens_per_s: number | null };

export interface AskStreamOptions extends AskOptions {
  onEvent: (e: AskStreamEvent) => void;
}

/** Chat history kept on the server (Core /api/v1/chats): only the owner can read it. */
export interface ChatSummary {
  id: string;
  title: string;
  updated_at: string;
}
export interface StoredChat extends ChatSummary {
  doc: { id: string; title: string } | null;
  items: unknown[];
}
export interface SaveChatBody {
  title: string;
  doc: { id: string; title: string } | null;
  items: unknown[];
}
export interface ChatsApi {
  list(o?: CallOptions): Promise<ChatSummary[]>;
  get(id: string, o?: CallOptions): Promise<StoredChat>;
  save(id: string, body: SaveChatBody, o?: CallOptions): Promise<{ id: string; updated_at: string }>;
  remove(id: string, o?: CallOptions): Promise<void>;
  removeAll(o?: CallOptions): Promise<void>;
}

/** POST /v1/ask/context: retrieval only. The question is answered on the person's own laptop from these passages. */
export interface AskContextReady {
  request_id: string;
  refused: false;
  system: string;
  prompt: string;
  sources: Source[];
  passages: { n: number; text: string }[];
  max_chars: number;
}
export type AskContext = (AskContextReady & { standalone_question?: string }) | (Omit<AskResponse, "answer" | "generator"> & { refused: true; answer: string | null; generator: AskResponse["generator"] | null });

// ---- Registered apps (other dashboards that use the Atlas assistant) ----

export interface RegisteredApp {
  id: string;
  name: string;
  origins: string[];
  daily_questions: number;
  max_documents: number;
  max_bytes: number;
  enabled: boolean;
  /** May this app's text go to the AI model? Absent on older servers. Off: answers only quote the documents. */
  ai_model?: boolean;
  created_at: string;
  /** A short fingerprint of the public key. The private key is never stored by Atlas. */
  key_fingerprint: string;
  documents: number;
  questions_today: number;
}
export interface AppCreateInput {
  name: string;
  id?: string;
  origins: string[];
  daily_questions?: number;
  max_documents?: number;
}
export interface AppSnippet {
  widget_html: string;
  env_names: string[];
}
export interface AppCreated {
  app: RegisteredApp;
  /** Shown once. Hold it in component state only. */
  private_key_pem: string;
  snippet: AppSnippet;
}
export interface AppUpdateInput {
  enabled?: boolean;
  ai_model?: boolean;
  origins?: string[];
  daily_questions?: number;
  max_documents?: number;
  name?: string;
}

export interface AiApi {
  /** The own computer from another device, through the server. Optional: an older server does not have it. */
  remote?: { online(o?: CallOptions): Promise<boolean>; order(op: RemoteOp, body: Record<string, unknown>, o?: CallOptions): Promise<unknown> };
  /** Retrieval for the laptop model: a refusal shaped like AskResponse, or the prompt and passages to verify against. */
  askContext(question: string, o?: { documentId?: string; previous?: string; signal?: AbortSignal }): Promise<AskContext>;
  ask(question: string, o?: AskOptions): Promise<AskResponse>;
  /** Streams the answer as it is written; resolves with the same final AskResponse as ask(). */
  askStream(question: string, o: AskStreamOptions): Promise<AskResponse>;
  /** key: only to answer a needs_input question; it continues the same round. */
  feedback(requestId: string, helpful: boolean, o?: CallOptions): Promise<void>;
  /** Which answer writers this server offers. */
  llmStatus(o?: CallOptions): Promise<LlmStatus>;
  listDocuments(o?: CallOptions): Promise<DocumentRecord[]>;
  uploadDocument(input: DocumentUploadInput, o?: CallOptions): Promise<DocumentUploadResult>;
  deleteDocument(id: string, o?: CallOptions): Promise<void>;
  /** Admin only. */
  security(hours?: number, o?: CallOptions): Promise<SecurityReport>;
  /** Optional: an older AI service does not have it. */
  adminActions?(o?: CallOptions): Promise<AdminActions>;
  blockAddress(ip: string, hours: number, o?: CallOptions): Promise<void>;
  unblockAddress(ip: string, o?: CallOptions): Promise<void>;
  /** Hides the alert as it was shown (`lastAt`): anything newer brings it back. */
  alertSeen(id: string, lastAt: string, o?: CallOptions): Promise<void>;
  /** Free speech: the AI names one entry of a fixed list, or none. It runs nothing. */
  command(text: string, pages: string[], o?: CallOptions): Promise<{ command: string | null; text: string | null }>;
  /** What the person wants, decided by the server's AI. `do` null: it could not decide, `reason` says why. It runs nothing. Optional: an older server does not have it. */
  understand?(text: string, pages: string[], apps: string[], o?: CallOptions): Promise<Meaning>;
  /** Admin only. */
  briefing(o?: CallOptions): Promise<Briefing>;
  /** Admin only. */
  reviewDocument(id: string, body: ReviewInput, o?: CallOptions): Promise<DocumentRecord>;
  /** A question about one picture (PNG, JPEG or WebP, up to 4 MB). The picture is not kept. `provider`: only when the person picked one. */
  askImage(file: File, question: string, o?: CallOptions & { provider?: string }): Promise<PictureAnswer>;
  /** The person's own to-do list. */
  listTasks(o?: CallOptions): Promise<TodoTask[]>;
  addTask(title: string, due: string | null, o?: CallOptions): Promise<TodoTask>;
  changeTask(id: string, change: TodoChange, o?: CallOptions): Promise<TodoTask>;
  deleteTask(id: string, o?: CallOptions): Promise<void>;
  /** One sentence about the list. today: the person's own date, YYYY-MM-DD. */
  askTasks(text: string, today: string, o?: CallOptions): Promise<TaskReply>;
  /** requirements: one per line. */
  compare(kind: CompareKind, requirements: string, items: CompareItemInput[], o?: CallOptions): Promise<CompareResult>;
  /** The words of a file, for compare(). The file is not kept. `cut`: it was longer than Atlas reads. */
  readForCompare(file: File, o?: CallOptions): Promise<{ name: string; text: string; cut: boolean }>;
  /** Tasks between colleagues, and the notices of both features below. */
  team: TeamApi;
  /** Reviews of merged pull requests, and their defects. */
  quality: QualityApi;
  /** The person asks for a topic to be covered. This is the only way a question is kept. */
  addGap(question: string, o?: CallOptions): Promise<void>;
  /** Admin only. */
  listGaps(o?: CallOptions): Promise<KnowledgeGap[]>;
  setGapDone(key: string, done: boolean, o?: CallOptions): Promise<void>;
  deleteGap(key: string, o?: CallOptions): Promise<void>;
  /** Ask the topic again. It waits for a decision when a document answers it now. */
  checkGap(key: string, o?: CallOptions): Promise<TopicCheckRun>;
  decideGap(runId: string, covered: boolean, o?: CallOptions): Promise<TopicCheckRun>;
  /** Admin only. days: 1 to 30. */
  adminStats(days: number, o?: CallOptions): Promise<AiStats>;
  /** Admin only: apps registered to use Atlas. */
  listApps(o?: CallOptions): Promise<RegisteredApp[]>;
  createApp(input: AppCreateInput, o?: CallOptions): Promise<AppCreated>;
  /** The new private key comes back once. */
  rotateAppKey(id: string, o?: CallOptions): Promise<{ private_key_pem: string }>;
  updateApp(id: string, patch: AppUpdateInput, o?: CallOptions): Promise<RegisteredApp>;
  /** Also deletes the app's documents. */
  deleteApp(id: string, o?: CallOptions): Promise<void>;
}

// ---- Atlas Fixer: a local agent on the person's laptop (not the Atlas servers, not the Atlas login) ----

export type LocalEngine = "ollama" | "claude" | "auto";
export interface LocalHealth {
  ok: boolean;
  version: string;
  offline: boolean;
  /** Only present when a token header was sent: true when the agent accepted it. */
  token_ok?: boolean;
  engines: { id: "ollama" | "claude"; available: boolean; installed?: boolean; models?: string[]; model?: string | null }[];
}
export interface LocalTaskRef {
  kind: "tasks_md" | "github_issue" | "none";
  ref: string;
}
export interface LocalJobRequest {
  task: string;
  repo: string;
  engine: LocalEngine;
  base_branch: string | null;
  task_ref: LocalTaskRef | null;
  /** The person confirmed they trust this repository (its tests run on this laptop). */
  trust_repo?: boolean;
  /** Which Claude model the Claude engine uses: sonnet, opus, haiku, or null for your account default. */
  claude_model?: "sonnet" | "opus" | "haiku" | null;
  /** false: always one agent alone. Left out: Atlas decides how many agents it needs and which ones. */
  team?: boolean;
}
/** One agent of the team that works on a job. */
export interface TeamAgent {
  id: string;
  name: string;
  state: "waiting" | "working" | "done" | "stopped";
  note: string;
  seconds: number;
}
/** What GET /v1/jobs/{id} says (used to finish a job when the event stream is gone). */
/** Voice control of this computer. The person switches it on at the computer itself. */
export type ComputerAction = "open-program" | "open-site" | "search-web" | "find-file" | "open-file" | "open-folder" | "volume-up" | "volume-down" | "mute" | "play-pause" | "next-track" | "previous-track" | "screenshot" | "show-desktop" | "health" | "lock" | "cancel-shutdown" | "close-program" | "recycle-file" | "shutdown" | "restart" | "sleep";
export interface ComputerInfo {
  on: boolean;
  /** false: not a Windows computer. */
  works: boolean;
  programs: string[];
}
export interface FoundFile {
  id: string;
  name: string;
  folder: string;
}
/** An app that Atlas Fixer built on this computer. */
export interface LocalProject {
  name: string;
  title: string;
  at: string;
  /** null: this computer could not run that check. */
  checks: { tests: number | null; browser: boolean | null };
  problems: string[];
  summary: string;
  /** "angular" or "react": a change is built on GitHub too. */
  stack?: string;
}
/** Where Angular and React apps are built. `why`: the reason when it is not possible. */
export interface BuildPlace {
  ready: boolean;
  repo: string;
  why: string;
}
/** The own calendar for one day, read by Atlas Fixer. `on` false: no calendar was added at the computer. */
export interface DayPlan {
  on: boolean;
  events: { what: string; where: string; all_day: boolean; start: number | null; end: number | null }[];
  /** Entries that could not be understood: never kept silent. */
  missed: number;
}
export type RemoteOp = "info" | "sites" | "sites-check" | "projects" | "build" | "job" | "cancel" | "computer";
/** A web site that Atlas Fixer watches. Times are seconds since 1970; `up` null: not looked at yet. */
export interface LocalSite {
  name: string;
  url: string;
  up: boolean | null;
  why: string;
  status: number | null;
  ms: number | null;
  at: number | null;
  since: number | null;
  was_down_s: number | null;
}
/** What free words mean. `repo` null: the person has not named any project yet. */
export type Work =
  | { do: "ask" }
  | { do: "question"; question: string }
  /** One name of the fixed list of commands. */
  | { do: "command"; command: string | null; text: string | null }
  /** `tech` and `server` (a backend was asked for): only from the server's AI. */
  | { do: "build"; title: string; what: string; from: string; tech?: string; server?: boolean }
  | { do: "change"; project: string; what: string }
  | { do: "code"; repo: string | null; name: string; branch: string | null; what: string };
/** The answer of the server's AI. It knows no repository: Atlas Fixer finds that. */
export type Meaning = Exclude<Work, { do: "code" }> | { do: "code"; what: string } | { do: null; reason: string };
/** `file`: the id of a found file. Only its name and its column names are given to the AI. */
export type BuildRequest = { title: string; what: string; data: string; extra: string; file?: string; /** Text of a document the app is made from (at most 6000 characters). */ document?: string; document_title?: string; /** A real Angular or React app, built on GitHub. */ stack?: "angular" | "react"; /** The private repository the person said yes to. */ upload?: string; engine?: "claude" | "ollama" } | { project: string; change: string; upload?: string; engine?: "claude" | "ollama" };
export interface LocalJobInfo {
  /** Only for a build. */
  title?: string;
  step?: string;
  seconds?: number;
  agents?: TeamAgent[];
  result?: { project: string; title: string; checks: LocalProject["checks"]; problems: string[] } | null;
  status: string;
  branch?: string | null;
  pr_url?: string | null;
  task_updated?: boolean;
  summary?: string;
  error?: { code?: string; message?: string } | null;
}
export type LocalStepName = "clone" | "plan" | "edit" | "test" | "review";
export type LocalJobEvent =
  | { type: "step"; name: LocalStepName; status: "running" | "done" | "failed" }
  | { type: "token"; text: string }
  | { type: "team"; agents: TeamAgent[] }
  | { type: "stats"; tokens: number; tokens_per_s: number | null; engine?: string; model?: string | null }
  | { type: "file"; path: string; action: string }
  | { type: "test"; command: string; passed: boolean; output_tail: string }
  | { type: "diff"; patch: string }
  | { type: "awaiting_approval"; branch: string; files: string[]; risky_files?: string[]; diff_truncated?: boolean; back?: boolean; pages?: string[]; where?: string }
  | { type: "page"; url?: string; search?: string }
  | { type: "approve_failed"; message: string; code?: string }
  | { type: "done"; branch: string; pr_url: string | null; task_updated: boolean; summary: string }
  | { type: "error"; code: string; message: string };
/** Address and token are given for "Test connection" before they are saved; otherwise the saved ones are used. */
export interface LocalCallOptions extends CallOptions {
  url?: string;
  token?: string;
}
/** GET /v1/github/prs: open pull requests of the projects in chat.json. */
export interface OpenPrs {
  /** null: not known (no project listed, or GitHub could not be read). */
  open: number | null;
  items: { repo: string; number: number; title: string; url: string }[];
}
/** Events of POST /v1/generate on the local agent. */
export type LocalGenEvent =
  | { type: "token"; text: string }
  | { type: "stats"; tokens: number; tokens_per_s: number | null; model: string | null }
  | { type: "done"; text: string; tokens_out: number; tokens_per_s: number | null; model: string | null; seconds: number }
  | { type: "error"; code: string; message: string };
/** POST /v1/ollama/start */
export interface OllamaStartResult {
  available: boolean;
  models: string[];
  started: boolean;
  hint: string | null;
}
export interface GithubStatus {
  active: string | null;
  accounts: string[];
  repo: string | null;
  owner: string | null;
  permission: string | null;
  can_push: boolean | null;
}
/** GET /v1/autopilot: Atlas looks after the owner's projects by itself. */
export interface PilotProject {
  /** "owner/name" */
  repo: string;
  branch: string | null;
  /** The name of a watched site, or null. */
  site: string | null;
  checks: boolean;
  issues: boolean;
  reviews: boolean;
}
export interface PilotTask {
  repo: string;
  words: string;
  /** 0 is Monday. */
  days: number[];
  at: string;
}
export interface PilotSettings {
  on: boolean;
  /** The owner says that Atlas may run the tests of these projects on this computer. */
  trust: boolean;
  per_day: number;
  projects: PilotProject[];
  tasks: PilotTask[];
}
export interface PilotNews {
  id: string;
  at: number;
  repo: string;
  kind: "work" | "pr" | "good" | "needs-you" | "note" | "quiet";
  text: string;
  url: string;
}
export interface Pilot extends PilotSettings {
  broken?: boolean;
  doing: string;
  /** Seconds until it goes on, after the limit of Claude was reached. */
  paused: number;
  used_today: number;
  /** Pull requests that were merged. */
  done: number;
  trouble: Record<string, string>;
  prs: { repo: string; url: string; title: string; repairs: number }[];
  history: PilotNews[];
}
/** GET /v1/doctor. ok null: not set up, which is no fault. */
export interface HealthItem {
  id: string;
  name: string;
  ok: boolean | null;
  say: string;
  fix: "" | "setup" | "ollama";
}
export interface FixerReport {
  items: HealthItem[];
  healed: { at: number; text: string }[];
}
export interface MemoryLine {
  id: string;
  /** "all" or "owner/name" */
  scope: string;
  kind: "rule" | "fact" | "decision";
  text: string;
  from: string;
  at: number;
}
export interface Spend {
  jobs: number;
  tokens: number;
  cost: number;
}
export interface BudgetView {
  limit: number | null;
  /** Small tasks go to the small model first. */
  route: boolean;
  today: Spend;
  days: ({ day: string } & Spend)[];
  models: ({ model: string } & Spend)[];
  /** The middle one of the last jobs of this kind, or null: none yet. */
  guess: Record<"small" | "code" | "build", { jobs: number; tokens: number; cost: number; s: number } | null>;
}
/** GET /v1/voice */
export interface RealVoiceInfo {
  on: boolean;
  voices: { id: string; name: string; about: string }[];
  /** Letters left this month, or null when ElevenLabs does not tell. */
  left: number | null;
}
export interface Estimate {
  kind: "small" | "code" | "build";
  small_first: boolean;
  /** false: no such job ran yet, so there is no honest number. */
  known: boolean;
  jobs: number;
  low?: number;
  usual?: number;
  high?: number;
  tokens?: number;
  s?: number;
  /** Dollars left today; null: no limit. */
  left: number | null;
}
export interface LogRow {
  at: number;
  what: string;
  detail: string;
  by: string;
  ok: boolean;
  url?: string;
}
export interface WorkSettings {
  web: boolean;
  sandbox: "auto" | "on" | "off";
  docker: boolean;
}
export interface AccountRead {
  say: string;
  rows: { title: string; note: string; url: string; bad?: boolean }[];
}
export interface DatabaseAnswer {
  say: string;
  sql: string;
  columns: string[];
  table: string[][];
}
export interface BackupView {
  on: boolean;
  trouble: string;
  folder: string;
  busy: boolean;
  keep: number;
  connected: boolean;
  files: { name: string; size: number; at: number }[];
}
export interface LocalAgentApi {
  health(o?: LocalCallOptions): Promise<LocalHealth>;
  /** Programs and folders the owner listed in apps.json on this computer. Only a name is ever sent. */
  apps(o?: LocalCallOptions): Promise<string[]>;
  /** Optional: an older Atlas Fixer does not have it. */
  openPrs?(o?: LocalCallOptions): Promise<OpenPrs>;
  openApp(name: string, o?: LocalCallOptions): Promise<void>;
  /** Writes an answer with the laptop model. Resolves when the stream ends (a 429 "busy" or a refused call throws). */
  generate(body: { system: string; prompt: string; max_tokens: number | null }, onEvent: (e: LocalGenEvent) => void, o?: LocalCallOptions): Promise<void>;
  /** Starts Ollama on this laptop if it is installed (waits up to about 25 s). */
  ollamaStart(o?: LocalCallOptions): Promise<OllamaStartResult>;
  /** Optional: an older Atlas Fixer does not have it. */
  computer?(o?: LocalCallOptions): Promise<ComputerInfo>;
  computerDo?(action: ComputerAction, name: string, yes: boolean, o?: LocalCallOptions): Promise<{ say: string; files?: FoundFile[] }>;
  /** Optional: an older Atlas Fixer does not have these. */
  sites?(o?: LocalCallOptions): Promise<LocalSite[]>;
  addSite?(name: string, url: string, o?: LocalCallOptions): Promise<LocalSite[]>;
  removeSite?(name: string, o?: LocalCallOptions): Promise<LocalSite[]>;
  checkSites?(name?: string, o?: LocalCallOptions): Promise<LocalSite[]>;
  /** The real voice (ElevenLabs), when its key was added at that computer. */
  voice?(o?: LocalCallOptions): Promise<RealVoiceInfo>;
  voiceSay?(text: string, voice: string, speed: number, o?: LocalCallOptions): Promise<ArrayBuffer>;
  day?(tomorrow?: boolean, o?: LocalCallOptions): Promise<DayPlan>;
  /** One picture of the screen goes to Claude on that computer. Only after a yes. */
  askScreen?(question: string, yes: boolean, o?: LocalCallOptions): Promise<string>;
  typeText?(text: string, where: string, yes: boolean, o?: LocalCallOptions): Promise<string>;
  draftMail?(what: string, o?: LocalCallOptions): Promise<{ subject: string; text: string }>;
  /** The column names of a found file: exactly what the AI would get from it. */
  fileColumns?(id: string, o?: LocalCallOptions): Promise<string[]>;
  /** New apps ("build me a sales dashboard"). Optional: an older Atlas Fixer does not have it. */
  projects?(o?: LocalCallOptions): Promise<{ folder: string; running: string | null; projects: LocalProject[] }>;
  /** `document`: true when the text of a document was taken over. An older Atlas Fixer ignores it and does not say so. */
  startBuild?(body: BuildRequest, o?: LocalCallOptions): Promise<{ id: string; document?: boolean }>;
  buildPlace?(o?: LocalCallOptions): Promise<BuildPlace>;
  openProject?(name: string, folder?: boolean, o?: LocalCallOptions): Promise<void>;
  /** The version before the last change. */
  undoProject?(name: string, o?: LocalCallOptions): Promise<void>;
  /** The first screen as PNG (base64), or null. */
  projectPicture?(name: string, o?: LocalCallOptions): Promise<string | null>;
  startJob(body: LocalJobRequest, o?: LocalCallOptions): Promise<{ id: string }>;
  /** Resolves when the stream ends. Unknown events are ignored. */
  streamEvents(id: string, onEvent: (e: LocalJobEvent) => void, o?: LocalCallOptions): Promise<void>;
  approve(id: string, body: { open_pr: boolean; update_task: boolean; confirm_risky?: boolean; allow_fork?: boolean }, o?: LocalCallOptions): Promise<void>;
  /** Which GitHub account the laptop uses, which others are signed in, and what the active one may do on `repo`. */
  githubStatus(repo: string, o?: LocalCallOptions): Promise<GithubStatus>;
  /** Make another signed-in GitHub account the active one (never signs in or out). */
  githubSwitch(login: string, o?: LocalCallOptions): Promise<void>;
  /** Optional: an older Atlas Fixer does not have these. */
  pilot?(o?: LocalCallOptions): Promise<Pilot>;
  savePilot?(s: PilotSettings, o?: LocalCallOptions): Promise<Pilot>;
  lookPilot?(o?: LocalCallOptions): Promise<Pilot>;
  report?(o?: LocalCallOptions): Promise<FixerReport>;
  heal?(o?: LocalCallOptions): Promise<FixerReport>;
  memory?(o?: LocalCallOptions): Promise<MemoryLine[]>;
  addMemory?(text: string, scope: string, o?: LocalCallOptions): Promise<MemoryLine[]>;
  changeMemory?(id: string, text: string, o?: LocalCallOptions): Promise<MemoryLine[]>;
  removeMemory?(id: string, o?: LocalCallOptions): Promise<MemoryLine[]>;
  budget?(o?: LocalCallOptions): Promise<BudgetView>;
  setBudget?(limit: number | null, route: boolean, o?: LocalCallOptions): Promise<BudgetView>;
  /** What jobs like this one took before. Optional: an older Atlas Fixer does not have these. */
  estimate?(task: string, build?: boolean, o?: LocalCallOptions): Promise<Estimate>;
  /** The change as it was one step earlier. */
  jobBack?(id: string, o?: LocalCallOptions): Promise<string>;
  undoPr?(url: string, o?: LocalCallOptions): Promise<{ say: string; url: string | null }>;
  lookup?(question: string, o?: LocalCallOptions): Promise<{ say: string; pages: string[] }>;
  /** What does the person want? The AI of Atlas Fixer chooses; it starts nothing. `repo`: the project used last. `here`: only a model on this computer, never Claude. */
  understand?(said: string, repo: string | null, o?: LocalCallOptions & { here?: boolean }): Promise<Work>;
  log?(o?: LocalCallOptions): Promise<LogRow[]>;
  work?(o?: LocalCallOptions): Promise<WorkSettings>;
  setWork?(web: boolean, sandbox: WorkSettings["sandbox"], o?: LocalCallOptions): Promise<WorkSettings>;
  accounts?(o?: LocalCallOptions): Promise<{ id: string; name: string; on: boolean }[]>;
  readAccount?(id: string, o?: LocalCallOptions): Promise<AccountRead>;
  askDatabase?(question: string, o?: LocalCallOptions): Promise<DatabaseAnswer>;
  backups?(o?: LocalCallOptions): Promise<BackupView>;
  setBackups?(on: boolean, o?: LocalCallOptions): Promise<BackupView>;
  backupNow?(o?: LocalCallOptions): Promise<BackupView>;
  /** The folder of a running job in VS Code on that computer. */
  openEditor?(id: string, o?: LocalCallOptions): Promise<void>;
  getJob(id: string, o?: LocalCallOptions): Promise<LocalJobInfo>;
  cancel(id: string, o?: LocalCallOptions): Promise<void>;
}

export interface Api {
  core: CoreApi;
  ai: AiApi;
  /** Atlas Fixer client. Optional so older test doubles keep working. */
  local?: LocalAgentApi;
  /** Wake both hosts (free tier sleeps). Never throws. */
  wake(): Promise<void>;
}
