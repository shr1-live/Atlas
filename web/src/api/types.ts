// Shapes follow docs/plan/02-architecture-and-security.md sections 3.2 to 3.5. snake_case on the wire.

export type Role = "employee" | "manager" | "admin";

export interface Me {
  id: string;
  display_name: string;
  email: string;
  role: Role;
  departments: { id: string; slug: string; name: string }[];
  manager: { id: string; display_name: string } | null;
}

export interface LeaveType {
  id: string;
  code: string;
  name: string;
  max_days_per_request: number | null;
  needs_approval: boolean;
}

export interface BalanceRow {
  leave_type: string; // code
  entitled_days: number;
  used_days: number;
  pending_days: number;
  available_days: number;
}

export type HalfDay = "am" | "pm" | null;
export type RequestStatus = "pending" | "approved" | "rejected" | "cancelled";

export interface LeaveRequest {
  id: string;
  requester?: { id: string; display_name: string };
  leave_type: string; // code
  start_date: string; // YYYY-MM-DD
  end_date: string;
  half_day: HalfDay;
  working_days: number;
  reason: string | null;
  status: RequestStatus;
  decision_note?: string | null;
  source?: "form" | "agent";
  row_version: string;
  /** True only when the request is pending and the caller may approve or reject it now. Older servers leave it out. */
  can_decide?: boolean;
}

export interface TeamLeaveEntry {
  display_name: string;
  /** Generic ("Away"). Colleagues never see the leave type. */
  label: string;
  /** Computed by the server: true when the entry is the signed-in person's own leave. */
  is_me: boolean;
  start_date: string;
  end_date: string;
  half_day: HalfDay;
  working_days: number;
}

/** Approved leave of people in the caller's own department(s), 31 days (GET /api/v1/team/calendar). */
export interface TeamCalendar {
  from: string;
  to: string;
  departments: { id: string; slug: string; name: string }[];
  entries: TeamLeaveEntry[];
}

export interface CreateLeaveBody {
  leave_type: string;
  start_date: string;
  end_date: string;
  half_day?: HalfDay;
  reason?: string;
  source?: "form" | "agent";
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
}

export interface AskResponse {
  request_id: string;
  answer: string;
  refused: boolean;
  reason: string | null;
  cited: number;
  generator: "llm" | "extractive";
  fallback_reason: string | null;
  standalone_question?: string;
  sources: Source[];
  timing_ms?: { retrieve: number; generate: number; total: number };
  /** Who wrote the answer and how fast (AI service; absent on older servers). */
  generation?: Generation;
}

export type LlmProviderId = "extractive" | "gemini" | "claude" | "ollama";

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
  models?: string[];
}
export interface LlmStatus {
  providers: LlmProvider[];
  default: string;
}

export interface DraftWarning {
  code: string;
  message: string;
}

/** Proposal part of POST /v1/leave/draft (ai/atlas_ai/leave/workflow.py _propose). Never saved. */
export interface DraftProposal {
  leave_type: string; // code
  start_date: string;
  end_date: string;
  /** The service may send "am", "pm", true, false or null. */
  half_day: HalfDay | boolean;
  reason: string;
  working_days: number;
  warnings: DraftWarning[];
  source: "agent";
  saved: false;
  note: string;
}

/** Reply of POST /v1/leave/draft. Failures (429, 502, 503) come as the standard error body instead. */
export interface LeaveDraftResult {
  status: "done" | "needs_input" | "refused";
  key: string;
  proposal: DraftProposal | null;
  question: string | null;
  refusal: { code: string; message: string } | null;
  injection_suspected: boolean;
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

export interface SetupHoliday {
  date: string; // YYYY-MM-DD
  name: string;
  region: string;
}

export interface SetupAllowance {
  leave_type_id: string;
  people_with_balance: number;
  people_without_balance: number;
}

/** GET /api/v1/admin/setup?year= */
export interface SetupOverview {
  org: { id: string; name: string };
  year: number;
  departments: SetupDepartment[];
  leave_types: LeaveType[];
  holidays: SetupHoliday[];
  allowance: SetupAllowance[];
  people: { active: number; without_manager: number; without_department: number };
}

export interface CreateLeaveTypeBody {
  name: string;
  code?: string;
  max_days_per_request: number;
  needs_approval: boolean;
}

export interface UpdateLeaveTypeBody {
  name?: string;
  max_days_per_request?: number;
  needs_approval?: boolean;
}

export interface AllowanceBody {
  leave_type_id: string;
  year: number;
  entitled_days: number;
}

export interface AllowanceResult {
  created: number;
  skipped: number;
}

export interface SetBalanceBody {
  leave_type_id: string;
  year: number;
  entitled_days: number;
}

export interface UserBalance {
  leave_type: string;
  year: number;
  entitled_days: number;
  used_days: number;
  pending_days: number;
  remaining_days: number;
}

export interface SetupApi {
  overview(year?: number, o?: CallOptions): Promise<SetupOverview>;
  renameOrg(name: string, o?: CallOptions): Promise<{ id: string; name: string }>;
  /** 409 duplicate_department when the slug made from the name exists. */
  createDepartment(name: string, o?: CallOptions): Promise<SetupDepartment>;
  renameDepartment(id: string, name: string, o?: CallOptions): Promise<SetupDepartment>;
  /** 409 duplicate_leave_type when the code exists. */
  createLeaveType(body: CreateLeaveTypeBody, o?: CallOptions): Promise<LeaveType>;
  updateLeaveType(id: string, body: UpdateLeaveTypeBody, o?: CallOptions): Promise<LeaveType>;
  /** 409 duplicate_holiday when that date exists. */
  addHoliday(date: string, name: string, o?: CallOptions): Promise<SetupHoliday>;
  removeHoliday(date: string, o?: CallOptions): Promise<void>;
  /** Creates a balance only for active people without one; never changes an existing balance. */
  applyAllowance(body: AllowanceBody, o?: CallOptions): Promise<AllowanceResult>;
  /** 409 below_used when entitled_days is less than used plus pending; 409 stale_version on a concurrent change. */
  setUserBalance(userId: string, body: SetBalanceBody, o?: CallOptions): Promise<UserBalance>;
}

export interface CallOptions {
  signal?: AbortSignal;
}

export interface AskOptions extends CallOptions {
  /** Answer from this one document only (the service returns 404 if the caller cannot read it). */
  documentId?: string;
  /** Pick the answer writer. Send only when the person chose one (the service answers 409 provider_unavailable otherwise). */
  provider?: LlmProviderId;
}

export interface CoreApi {
  me(o?: CallOptions): Promise<Me>;
  leaveTypes(o?: CallOptions): Promise<LeaveType[]>;
  balance(o?: CallOptions): Promise<BalanceRow[]>;
  teamCalendar(o?: CallOptions): Promise<TeamCalendar>;
  listRequests(scope: "mine" | "team", status?: RequestStatus, o?: CallOptions): Promise<Page<LeaveRequest>>;
  createRequest(body: CreateLeaveBody, idempotencyKey: string, o?: CallOptions): Promise<LeaveRequest>;
  cancel(id: string, rowVersion: string, o?: CallOptions): Promise<LeaveRequest>;
  approve(id: string, rowVersion: string, note?: string, o?: CallOptions): Promise<LeaveRequest>;
  reject(id: string, rowVersion: string, note: string, o?: CallOptions): Promise<LeaveRequest>;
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
  totals: Record<"ask" | "upload" | "leave_draft" | "feedback", number>;
  answered: number;
  refused: number;
  errors: number;
  refusals_by_reason: { reason: string; count: number }[];
  latency_ms: Record<"ask" | "upload" | "leave_draft" | "feedback", AiLatency>;
  model_use: { calls_today: number; daily_cap_per_user: number; model_enabled: boolean };
  documents: { total: number; flagged: number };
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
export type AskContext = AskContextReady | (Omit<AskResponse, "answer" | "generator"> & { refused: true; answer: string | null; generator: "llm" | "extractive" | null });

export interface AiApi {
  /** Retrieval for the laptop model: a refusal shaped like AskResponse, or the prompt and passages to verify against. */
  askContext(question: string, o?: { documentId?: string; signal?: AbortSignal }): Promise<AskContext>;
  ask(question: string, o?: AskOptions): Promise<AskResponse>;
  /** Streams the answer as it is written; resolves with the same final AskResponse as ask(). */
  askStream(question: string, o: AskStreamOptions): Promise<AskResponse>;
  /** key: only to answer a needs_input question; it continues the same round. */
  leaveDraft(text: string, key?: string, o?: CallOptions): Promise<LeaveDraftResult>;
  feedback(requestId: string, helpful: boolean, o?: CallOptions): Promise<void>;
  /** Which answer writers this server offers. */
  llmStatus(o?: CallOptions): Promise<LlmStatus>;
  listDocuments(o?: CallOptions): Promise<DocumentRecord[]>;
  uploadDocument(input: DocumentUploadInput, o?: CallOptions): Promise<DocumentUploadResult>;
  deleteDocument(id: string, o?: CallOptions): Promise<void>;
  /** Admin only. days: 1 to 30. */
  adminStats(days: number, o?: CallOptions): Promise<AiStats>;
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
}
/** What GET /v1/jobs/{id} says (used to finish a job when the event stream is gone). */
export interface LocalJobInfo {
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
  | { type: "stats"; tokens: number; tokens_per_s: number | null; engine?: string; model?: string | null }
  | { type: "file"; path: string; action: string }
  | { type: "test"; command: string; passed: boolean; output_tail: string }
  | { type: "diff"; patch: string }
  | { type: "awaiting_approval"; branch: string; files: string[]; risky_files?: string[]; diff_truncated?: boolean }
  | { type: "approve_failed"; message: string; code?: string }
  | { type: "done"; branch: string; pr_url: string | null; task_updated: boolean; summary: string }
  | { type: "error"; code: string; message: string };
/** Address and token are given for "Test connection" before they are saved; otherwise the saved ones are used. */
export interface LocalCallOptions extends CallOptions {
  url?: string;
  token?: string;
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
export interface LocalAgentApi {
  health(o?: LocalCallOptions): Promise<LocalHealth>;
  /** Writes an answer with the laptop model. Resolves when the stream ends (a 429 "busy" or a refused call throws). */
  generate(body: { system: string; prompt: string; max_tokens: number | null }, onEvent: (e: LocalGenEvent) => void, o?: LocalCallOptions): Promise<void>;
  /** Starts Ollama on this laptop if it is installed (waits up to about 25 s). */
  ollamaStart(o?: LocalCallOptions): Promise<OllamaStartResult>;
  startJob(body: LocalJobRequest, o?: LocalCallOptions): Promise<{ id: string }>;
  /** Resolves when the stream ends. Unknown events are ignored. */
  streamEvents(id: string, onEvent: (e: LocalJobEvent) => void, o?: LocalCallOptions): Promise<void>;
  approve(id: string, body: { open_pr: boolean; update_task: boolean; confirm_risky?: boolean; allow_fork?: boolean }, o?: LocalCallOptions): Promise<void>;
  /** Which GitHub account the laptop uses, which others are signed in, and what the active one may do on `repo`. */
  githubStatus(repo: string, o?: LocalCallOptions): Promise<GithubStatus>;
  /** Make another signed-in GitHub account the active one (never signs in or out). */
  githubSwitch(login: string, o?: LocalCallOptions): Promise<void>;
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
