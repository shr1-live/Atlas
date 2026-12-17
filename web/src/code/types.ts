/** Types for the Atlas Code workspace (the coding agent). They mirror ai/atlas_ai/harness. */

export type Mode = "default" | "acceptEdits" | "plan" | "auto";
export const MODES: Mode[] = ["default", "acceptEdits", "plan", "auto"];
export const MODE_LABEL: Record<Mode, string> = {
  default: "Ask first",
  acceptEdits: "Accept edits",
  plan: "Plan only",
  auto: "Auto",
};
export const MODE_HELP: Record<Mode, string> = {
  default: "Atlas asks before it edits files or runs commands.",
  acceptEdits: "File edits go ahead; commands still ask.",
  plan: "Atlas only reads and plans. Nothing is changed.",
  auto: "Tools run without asking, except the rules that always block or ask (git push is always blocked).",
};

export interface Todo {
  id: string;
  content: string;
  status: "pending" | "in_progress" | "completed";
  activeForm?: string;
}

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  model_calls: number;
  context_tokens?: number;
}

export interface CodeEvent {
  type: string;
  data: Record<string, unknown>;
  ts?: number;
}

export interface SlashCommand {
  name: string;
  description: string;
  custom: boolean;
}

export interface Project {
  id: string;
  name: string;
  path: string;
  pinned: boolean;
  last_opened: number;
  exists?: boolean;
  branch?: string | null;
  default?: boolean;
  live_sessions?: number;
}

export interface Checkpoint {
  turn: number;
  prompt: string;
  files: string[];
}

export interface CodeInfo {
  workspace: string;
  workspace_path?: string;
  provider: string;
  model: string;
  modes: Mode[];
  branch: string | null;
  neural_tts: boolean;
  commands: SlashCommand[];
  verify_command?: string | null;
  default_project?: string;
  projects?: Project[];
  can_add_projects?: boolean;
  roots?: string[];
}

export interface TranscriptEntry {
  role: "user" | "assistant";
  text: string;
  tool_uses: { id: string; name: string; input: Record<string, unknown> }[];
  tool_results: { tool_use_id: string; content: string; is_error: boolean }[];
}

export interface SessionState {
  id: string;
  mode: Mode;
  running: boolean;
  todos: Todo[];
  usage: Usage;
  context_tokens: number;
  transcript: TranscriptEntry[];
  provider: string;
  model: string;
  pending: string[];
  project?: string;
  checkpoints?: Checkpoint[];
  shells?: { id: string; command: string; status: string }[];
}

export interface SavedSession {
  id: string;
  title: string;
  messages: number;
  updated: number;
}

export interface FileEntry {
  name: string;
  path: string;
  dir: boolean;
  size: number | null;
}

export interface GitState {
  branch: string | null;
  changes: { status: string; path: string }[];
  stat: string;
}

export interface CommandResult {
  text: string;
  prompt: string | null;
  cleared: boolean;
  state: SessionState;
}

export type PermissionDecision = "allow" | "always" | "deny";

export interface CodeClient {
  /** "mock" runs a scripted demo in the browser; "real" talks to the local Atlas Code server. */
  kind: "mock" | "real";
  baseUrl: string;
  hasToken(): boolean;
  setToken(token: string, baseUrl?: string): void;
  forget(): void;
  info(): Promise<CodeInfo>;
  createSession(opts?: { mode?: Mode; resume?: string; project?: string }): Promise<SessionState>;
  sessions(project?: string): Promise<{ saved: SavedSession[] }>;
  projects(): Promise<{ default: string; projects: Project[] }>;
  addProject(path: string, name?: string): Promise<Project>;
  updateProject(id: string, patch: { name?: string; pinned?: boolean }): Promise<Project>;
  removeProject(id: string): Promise<void>;
  rewind(sessionId: string, opts: { turns?: number; code?: boolean; conversation?: boolean }): Promise<{ rewound: { turns: number; files: string[]; prompt: string }; state: SessionState }>;
  /** Sends a prompt and calls onEvent for every event until the run ends. */
  send(sessionId: string, text: string, onEvent: (e: CodeEvent) => void, signal?: AbortSignal): Promise<void>;
  getSession(sessionId: string): Promise<SessionState>;
  answer(sessionId: string, requestId: string, decision: PermissionDecision): Promise<void>;
  interrupt(sessionId: string): Promise<void>;
  setMode(sessionId: string, mode: Mode): Promise<SessionState>;
  command(sessionId: string, line: string): Promise<CommandResult>;
  files(path?: string, project?: string): Promise<{ path: string; entries: FileEntry[] }>;
  file(path: string, project?: string): Promise<{ path: string; content: string; binary: boolean; truncated?: boolean }>;
  git(project?: string): Promise<GitState>;
  /** Neural speech from the server (when it has a voice key). Null when not set up. */
  tts(text: string, voice?: string): Promise<Blob | null>;
}
