import { navFor } from "../App";
import { greeting } from "../lib/briefing";
import { isOrder } from "../lib/order";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ApiError, isAbort, type AskResponse, type DocumentRecord, type DocumentUploadInput, type Estimate, type LocalJobRequest, type LlmProviderId, type LlmStatus } from "../api";
import { newId, useChats, type ChatDocument, type ThreadItem } from "../chat";
import { AnswerText, markFresh, useReveal } from "../components/AnswerText";
import { BuildView } from "../components/BuildView";
import { CodeJobView } from "../components/CodeJobView";
import { ErrorNotice } from "../components/ErrorNotice";
import { generationCaption, LiveSpeed } from "../components/Speed";
import {
  IconArrowUp,
  IconCheckSmall,
  IconClip,
  IconCompare,
  IconCopy,
  IconPencil,
  IconPicture,
  IconTasks,
  IconRefresh,
  IconDoc,
  IconInfo,
  IconSettings,
  IconSpinner,
  IconStop,
  IconThumbDown,
  IconTalk,
  IconThumbUp,
} from "../components/Icons";
import { DictateButton, ReadAloudButton } from "../components/Voice";
import { useApp } from "../context";
import { canAsk } from "../lib/askable";
import { jobSummary, startCodeJob } from "../lib/codeJobs";
import { linked } from "../lib/linked";
import { lastRepo, normalizeRepo, openLocalSettings, readMode, readProvider, saveMode, saveProvider, saveRepo, type Mode } from "../lib/localAgent";
import { isWork, serverCan, staysHere, worthAsking } from "../lib/understand";
import { askWithLaptop, laptopState } from "../lib/laptop";
import { useLocalAgent, useOnline } from "../lib/useLocalAgent";
import { markEvidence } from "../lib/evidence";
import { cleanForSpeech } from "../lib/speech";
import { HomeBoard, TalkButton } from "../components/HomeBoard";
import { KeyHelp } from "../components/KeyHelp";
import { REFUSALS, SECRET } from "../lib/refusals";
import { coverOf } from "../lib/cover";
import { takeOver } from "../lib/handoff";
import { useNarrow } from "../lib/useNarrow";
import { keepUnsent, openTalk, setAskHandler, tellAtlas, talkOpen, talkSupported, talkUser, unsentNow, useTalkOpen, type AskResult } from "../lib/talkState";
import { ACCEPT, uploadErrorMessage, validateUpload } from "../lib/upload";
import { isPicture, PICTURE_ACCEPT, pictureTrouble, preparePicture, type Picture } from "../lib/picture";
import { goesTo } from "../lib/whichAi";

const MIN_Q = 2;
const MAX_Q = 500;
const MAX_TASK = 2000;
const COUNTER_FROM = 400;
const WAKE_AFTER_MS = 6000;
/** Plain words for the reason codes a server may send; anything else is shown as it came. */
const REASON_WORDS: Record<string, string> = {
  not_configured: "not set up on this server",
  not_running: "not running",
  model_not_installed: "model not installed",
  temporarily_failing: "paused, retrying soon",
  key_rejected: "its key was refused by the provider (ask an admin to check the key)",
};
const reasonWords = (r: string) => REASON_WORDS[r] ?? r;

const BUSY_SENTENCE = /The AI model was busy[^.]*\.\s*/;
/** A chat's saved document, if it has the right shape (sessionStorage can hold anything). */
function validDoc(d: unknown): ChatDocument | null {
  if (!d || typeof d !== "object") return null;
  const { id, title } = d as { id?: unknown; title?: unknown };
  return typeof id === "string" && typeof title === "string" ? { id, title } : null;
}


type Phase = "searching" | "writing" | "slow" | "looking";
interface Pending {
  chatId: string;
  phase: Phase;
  text: string;
  stats?: { tokens: number; tokens_per_s: number | null };
  /** Who is writing, when the stream says so (the laptop model). */
  via?: { engine: string; model: string | null };
}
type Choice = LlmProviderId | "laptop" | "";
const START_MAX_MS = 25_000;
/** Start Ollama on its own only once per page load, the first time the laptop model is picked while it is not running. */
let autoStartTried = false;
export const resetAutoStart = () => {
  autoStartTried = false;
};
const MODEL_LABEL: Record<LlmProviderId, string> = {
  extractive: "Extractive (no AI)",
  gemini: "Gemini",
  claude: "Claude",
  ollama: "Laptop model (Ollama)",
  llamacpp: "Local model (llama.cpp)",
};
const PHASE_TEXT: Record<Phase, string> = {
  searching: "Searching your documents",
  writing: "Writing the answer",
  slow: "Still working. The free AI model is slow right now.",
  looking: "Looking at your picture",
};


/** Your question, set as the heading of its answer. Copy and Edit show beside it on hover or focus. */
function UserMessage({ text, onEdit }: { text: string; onEdit: () => void }) {
  const [copied, setCopied] = useState(false);
  const t = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(t.current), []);
  return (
    <div className="msg msg-user">
      <h2 className="bubble">
        <span className="sr-only">You asked: </span>
        {text}
      </h2>
      <div className="msg-user-actions" role="group" aria-label="Question actions">
        <button
          type="button"
          className="icon-btn"
          aria-label={copied ? "Question copied" : "Copy question"}
          title="Copy"
          onClick={() => {
            void navigator.clipboard?.writeText(text).then(
              () => {
                setCopied(true);
                window.clearTimeout(t.current);
                t.current = window.setTimeout(() => setCopied(false), 2000);
              },
              () => {},
            );
          }}
        >
          {copied ? <IconCheckSmall /> : <IconCopy />}
        </button>
        <button type="button" className="icon-btn" aria-label="Edit question" title="Edit" onClick={onEdit}>
          <IconPencil />
        </button>
      </div>
    </div>
  );
}

const WIDE = "(min-width: 1200px)";
/** Is there room for the sources beside the answer? Then the first one starts open. */
const isWide = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(WIDE).matches;

/** The sources of an answer: beside it on wide screens, under it on narrow ones. The lines the answer rests on are marked. */
function Evidence({ resp, openN, onToggle }: { resp: AskResponse; openN: number | null; onToggle: (n: number) => void }) {
  return (
    <aside className="evidence" aria-label="Where this answer comes from">
      <p className="sources-head">Sources</p>
      <ul className="source-chips" aria-label="Sources">
        {resp.sources.map((s) => (
          <li key={s.n} className={openN === s.n ? "slip is-open" : "slip"}>
            <button type="button" className="source-chip" aria-expanded={openN === s.n} onClick={() => onToggle(s.n)}>
              <span className="n">[{s.n}]</span> {s.title}
              {s.page != null && <span className="slip-page">page {s.page}</span>}
              {s.review && <span className={`slip-page slip-${s.review}`}>{s.review === "verified" ? "checked" : "past its review day"}</span>}
            </button>
            {openN === s.n && (
              <blockquote className="passage" aria-label={`Passage from ${s.title}`}>
                {!s.excerpt && <p className="muted">Saved chats do not keep the source text. Ask again to see it, or open the document.</p>}
                <p hidden={!s.excerpt}>
                  {markEvidence(s.excerpt, resp.answer ?? "", s.n).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}
                </p>
              </blockquote>
            )}
          </li>
        ))}
      </ul>
    </aside>
  );
}

/** Which parts of a question were searched, and which found nothing. */
function SearchTrail({ searches, reworded, refused }: { searches: NonNullable<AskResponse["searches"]>; reworded?: boolean; refused?: boolean }) {
  return (
    <ul className="trail" aria-label={reworded ? "Atlas searched again in other words" : "Searches for this question"}>
      {reworded && <li className="trail-lead">Searched again in other words</li>}
      {/* Close passages that did not answer the question are not a success: no tick on a refusal. */}
      {reworded && refused && searches.map((s) => <li key={s.query}>{s.query}</li>)}
      {!(reworded && refused) && searches.map((s) => (
        <li key={s.query} className={s.found ? "trail-hit" : "trail-miss"}>
          {s.found ? <IconCheckSmall size={14} /> : <IconInfo size={14} />}
          <span>
            {s.query}
            {s.found ? <span className="sr-only">: found</span> : ": nothing found"}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** A refusal can become a request: the question is kept for the admins only when the person presses the button. */
function AskForTopic({ question }: { question: string }) {
  const { api } = useApp();
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");
  const [problem, setProblem] = useState("");
  const sent = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (state === "sent") sent.current?.focus(); // the button is gone: keep keyboard focus here
  }, [state]);
  if (state === "sent")
    return (
      <p role="status" className="msg-quiet" ref={sent} tabIndex={-1}>
        <IconCheckSmall size={14} />
        <span>Sent. An admin can see the question, not your name.</span>
      </p>
    );
  return (
    <div className="topic-ask">
      <button
        type="button"
        className="btn btn-small"
        disabled={state === "sending"}
        onClick={() => {
          setState("sending");
          api.ai.addGap(question.slice(0, 500)).then(
            () => setState("sent"),
            (e: unknown) => {
              // "not set up" and "list full" will not pass by waiting: say what the server said.
              setProblem(e instanceof ApiError && ["gaps_not_ready", "gaps_full"].includes(e.code) ? e.message : "Could not send. Try again in a minute.");
              setState("failed");
            },
          );
        }}
      >
        {state === "sending" ? "Sending" : "Ask for this to be added"}
      </button>
      <span className="muted small">Your question goes to the admins, without your name.</span>
      {state === "failed" && (
        <span role="alert" className="field-error">
          {problem}
        </span>
      )}
    </div>
  );
}
const CAN_REQUEST = new Set(["no_evidence", "low_evidence", "no_documents"]);

/** What jobs like this one took before, while the task is written. Nothing is guessed when there was none yet. */
function JobEstimate({ task, engine }: { task: string; engine: string }) {
  const { api } = useApp();
  const [e, setE] = useState<Estimate | null>(null);
  const words = task.trim();
  useEffect(() => {
    if (words.length < 4 || engine === "ollama" || !api.local?.estimate || !linked()) return setE(null);
    let live = true;
    const t = window.setTimeout(() => void api.local!.estimate!(words).then((x) => live && setE(x), () => live && setE(null)), 500);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [api, words, engine]);
  if (!e) return null;
  const usd = (n = 0) => `$${n.toFixed(2)}`;
  return (
    <p className="set-hint job-estimate" role="status">
      {e.known ? `Jobs like this took about ${usd(e.usual)} (${usd(e.low)} to ${usd(e.high)}) and ${Math.max(1, Math.round((e.s ?? 0) / 60))} min of AI time.` : "The cost is not known yet: this is the first job of this kind."}
      {e.small_first && " The small model goes first."}
      {e.left !== null && ` ${usd(e.left)} is left of today\u2019s limit.`}
    </p>
  );
}

/** One Atlas reply: the answer with its sources, or a calm refusal. Each has its own Helpful buttons. */
function AnswerMessage({ resp, question, onRegenerate, onAskAlone }: { resp: AskResponse; question: string | null; onRegenerate?: () => void; onAskAlone?: () => void }) {
  const { api, me } = useApp();
  const talking = useTalkOpen(); // two voices at once would also reach the microphone
  const [openN, setOpenN] = useState<number | null>(() => (isWide() && resp.sources[0]?.excerpt ? resp.sources[0].n : null));
  const [vote, setVote] = useState<"none" | "sending" | "sent" | "failed">("none");
  const toggle = (n: number) => setOpenN((cur) => (cur === n ? null : n));
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const copyTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);
  const copied = copyState === "copied";

  async function copy() {
    window.clearTimeout(copyTimer.current);
    try {
      // Plain text only: the answer as shown on screen, plus the source titles.
      const text = (resp.answer ?? "").replace(BUSY_SENTENCE, "");
      const src = resp.sources.map((s) => `[${s.n}] ${s.title}`).join("\n");
      await navigator.clipboard.writeText(src ? `${text}\n\nSources:\n${src}` : text);
      setCopyState("copied");
    } catch {
      // The clipboard can be blocked or missing (no permission, not https): say so instead of failing silently.
      setCopyState("failed");
    }
    copyTimer.current = window.setTimeout(() => setCopyState("idle"), 2000);
  }

  async function sendVote(helpful: boolean) {
    setVote("sending");
    try {
      await api.ai.feedback(resp.request_id, helpful);
      setVote("sent");
    } catch {
      setVote("failed");
    }
  }

  const refusal = resp.refused ? (REFUSALS[resp.reason ?? ""] ?? REFUSALS.no_evidence) : null;
  const { shown, done } = useReveal(resp.request_id, (resp.answer ?? "").replace(BUSY_SENTENCE, "") || (resp.refused ? "" : "The answer came back empty. Please ask again."));
  const quoted = !resp.refused && (resp.generator === "extractive" || BUSY_SENTENCE.test(resp.answer ?? ""));
  const caption = !resp.refused && resp.generation ? generationCaption(resp.generation, resp.generator, resp.fallback_reason) : null;
  const withSources = !refusal && done && resp.sources.length > 0;
  return (
    <article className={`msg msg-atlas${refusal ? " msg-refusal" : ""}${withSources ? " has-evidence" : ""}`} aria-label="Atlas answer" aria-busy={!refusal && !done ? true : undefined}>
      {resp.standalone_question && (
        <p className="read-with small">
          Read together with your last question.
          {onAskAlone && (
            <button type="button" className="link-btn" onClick={onAskAlone}>
              Ask it as a new question
            </button>
          )}
        </p>
      )}
      {resp.searches && (resp.reworded ? resp.searches.length > 0 : resp.searches.length > 1) && <SearchTrail searches={resp.searches} reworded={resp.reworded} refused={resp.refused} />}
      {refusal ? (
        <>
          <p>
            <span className="chip chip-warning">{refusal.chip}</span>
          </p>
          <p>{refusal.lead ?? "I could not find this in the documents you can read, so I will not guess."}</p>
          <p className="muted">{refusal.line}</p>
          {resp.fallback_reason === "key_rejected" && <KeyHelp />}
          {resp.fallback_reason === "secret" && <p className="notice notice-warning">{SECRET}</p>}
          <p className="muted small">
            {refusal.hint ??
              "Try words that appear in the document, choose one document in the Search in box, or attach a document that covers it."}{" "}
            Your documents are on the <Link to="/documents">Documents</Link> page.
          </p>
          {question && CAN_REQUEST.has(resp.reason ?? "no_evidence") && <AskForTopic question={question} />}
        </>
      ) : (
        <>
          <AnswerText text={shown} sources={resp.sources} onOpen={toggle} openN={openN} />
          {done && resp.sources.some((s) => s.review === "overdue") && (
            <p className="notice notice-warning review-note">
              {resp.sources.length > 1 ? "A document behind this answer" : "The document behind this answer"} is past its review day. Check with its owner before you rely on it.
            </p>
          )}
          {done && !!resp.calculations?.length && (
            <div className="answer-sums">
              <p className="small">Worked out by code, not by the AI:</p>
              <ul>
                {resp.calculations.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </div>
          )}
          {done && resp.second?.verdict === "doubts" && (
            <p className="notice notice-warning review-note">Not sure: a second AI model does not agree with this answer. Read the source before you rely on it.</p>
          )}
          {done && resp.generator === "general" && (
            <p className="msg-quiet">
              <IconInfo size={14} />
              <span>{resp.picture ? "From your picture, not from your documents. Atlas did not keep the picture: attach it again to ask more. Check important facts." : "General answer, not from your documents. Check important facts."}</span>
            </p>
          )}
          {done && resp.fallback_reason === "key_rejected" && me.role === "admin" && <KeyHelp />}
          {done && caption && (
            <p className="gen-caption">
              {caption}
              {resp.second?.verdict === "agrees" && ". A second model checked it"}
              {resp.reused && ". Kept from an earlier question, so it cost nothing"}
            </p>
          )}
          {done && quoted && !caption && (
            <p className="msg-quiet">
              <IconInfo size={14} />
              <span>Quoted word for word from your documents. AI-written answers are off.</span>
            </p>
          )}
        </>
      )}
      <div className="msg-actions" role="group" aria-label="Answer actions" hidden={!refusal && !done}>
        {!refusal && (
          <button
            type="button"
            className="icon-btn"
            aria-label={copied ? "Copied" : "Copy answer"}
            title={copied ? "Copied" : "Copy"}
            onClick={() => void copy()}
          >
            {copied ? <IconCheckSmall /> : <IconCopy />}
          </button>
        )}
        {!refusal && !talking && <ReadAloudButton text={cleanForSpeech((resp.answer ?? "").replace(BUSY_SENTENCE, ""))} />}
        {onRegenerate && (
          <button type="button" className="icon-btn" aria-label="Regenerate" title="Regenerate" onClick={onRegenerate}>
            <IconRefresh />
          </button>
        )}
        <span role="status" className={copyState === "failed" ? "msg-actions-note" : "sr-only"}>
          {copyState === "copied" ? "Copied to the clipboard." : copyState === "failed" ? "Could not copy. Select the text instead." : ""}
        </span>
        {resp.picture ? null : vote === "sent" ? (
          <span role="status" className="msg-actions-note">
            Thanks for the feedback.
          </span>
        ) : (
          <>
            <button
              type="button"
              className="icon-btn"
              disabled={vote === "sending"}
              onClick={() => void sendVote(true)}
              aria-label="Yes, helpful"
              title="Helpful"
            >
              <IconThumbUp />
            </button>
            <button
              type="button"
              className="icon-btn"
              disabled={vote === "sending"}
              onClick={() => void sendVote(false)}
              aria-label="No, not helpful"
              title="Not helpful"
            >
              <IconThumbDown />
            </button>
          </>
        )}
        {vote === "failed" && (
          <span role="alert" className="msg-actions-note">
            Could not send. Try again.
          </span>
        )}
      </div>
      {withSources && <Evidence resp={resp} openN={openN} onToggle={toggle} />}
    </article>
  );
}

/**
 * The question a new one may lean on: the last one that Atlas answered in this chat, about the same document choice
 * (before `answerId` when that answer is redone). A refused question gives no topic.
 */
function previousQuestion(items: ThreadItem[], doc: string | undefined, answerId?: string): string | undefined {
  const end = answerId ? items.findIndex((x) => x.id === answerId) : items.length;
  for (let i = end - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind !== "answer" || it.resp.refused) continue;
    if (it.doc !== doc || it.resp.picture) return undefined; // "what is this?" was about a picture, not about a document
    const joined = it.resp.standalone_question;
    if (joined && joined.length <= 400) return joined; // "leave days? and sick leave?" keeps the topic for the next one
    const asked = items.slice(0, i).reverse().find((x) => x.kind === "user");
    return asked && asked.kind === "user" ? asked.text : undefined;
  }
  return undefined;
}

/** The last answer of this chat (before `answerId` when that one is redone), only when it was a general one: "make it shorter" is about it. */
function lastGeneralAnswer(items: ThreadItem[], answerId?: string): string | undefined {
  const end = answerId ? items.findIndex((x) => x.id === answerId) : items.length;
  for (let i = end - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind === "answer") return it.resp.generator === "general" && !it.resp.refused ? it.resp.answer || undefined : undefined;
  }
  return undefined;
}

/** A few words about "it", right under an answer: "make it shorter", "translate that". They are about this answer, so nobody has to work out what is wanted. */
function aboutAnswer(items: ThreadItem[], said: string): boolean {
  const last = items[items.length - 1];
  return last?.kind === "answer" && !last.resp.refused && said.split(/\s+/).length <= 6 && /\b(?:it|this|that)\b/i.test(said);
}

const SHELF_MAX = 6;
/** The documents this person can ask about, on the empty home screen: pick one, or get its summary at once. */
function Shelf({ docs, onAsk, onSummarise }: { docs: DocumentRecord[]; onAsk: (d: DocumentRecord) => void; onSummarise: (d: DocumentRecord) => void }) {
  return (
    <section className="shelf" aria-labelledby="shelf-h">
      <div className="shelf-head">
        <h2 id="shelf-h">Documents you can ask about</h2>
        <Link to="/documents">{docs.length > SHELF_MAX ? `See all ${docs.length}` : "Add or manage"}</Link>
      </div>
      {docs.length === 0 ? (
        <p className="muted">None yet. Attach a policy or handbook with the paperclip above, then ask about it.</p>
      ) : (
        <ul>
          {docs.slice(0, SHELF_MAX).map((d) => (
            <li key={d.id}>
              <span className={`cover cover-${coverOf(d.department)}`}>
                <span className="cover-dept">{d.department}</span>
                <span className="cover-title">{d.title}</span>
              </span>
              <button type="button" className="btn btn-small" aria-label={`Summarise ${d.title}`} onClick={() => onSummarise(d)}>
                Summarise
              </button>
              <button type="button" className="btn btn-small" aria-label={`Ask only in ${d.title}`} onClick={() => onAsk(d)}>
                Ask in it
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function Ask() {
  const { api, me } = useApp();
  const chats = useChats();
  const [q, setQ] = useState(unsentNow);
  useEffect(() => keepUnsent(""), []);
  const [qError, setQError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [mode, setModeState] = useState<Mode>(readMode);
  const [viaAtlas, setViaAtlas] = useState(false);
  const [repo, setRepo] = useState(lastRepo);
  const [engine, setEngine] = useState<"ollama" | "claude" | "auto">("auto");
  const [claudeModel, setClaudeModel] = useState<"" | "sonnet" | "opus" | "haiku">("");
  const [taskKind, setTaskKind] = useState<"none" | "tasks_md" | "github_issue">("none");
  const [issueNo, setIssueNo] = useState("");
  const [llm, setLlm] = useState<LlmStatus | null>(null);
  const [trust, setTrust] = useState(false);
  // After the first send the repository, engine and trust box fold into one line; trust is remembered for that repository only.
  const [setupOpen, setSetupOpen] = useState(true);
  const [trustedRepo, setTrustedRepo] = useState("");
  const [provider, setProviderState] = useState<Choice>(() => readProvider() as Choice);
  const setProvider = (p: Choice) => {
    setProviderState(p);
    saveProvider(p);
  };
  const [startedOllama, setStartedOllama] = useState<{ models: string[] } | null>(null);
  const [startState, setStartState] = useState<{ busy: boolean; note: string }>({ busy: false, note: "" });
  const code = mode === "code";
  const narrow = useNarrow();
  /** Phones: which documents, which model and the mode stand behind one button, so the box stays small. */
  const [optsOpen, setOptsOpen] = useState(false);
  const talking = useTalkOpen();
  const agent = useLocalAgent(api);
  const online = useOnline();
  const laptop = laptopState(agent, online, startedOllama);
  useEffect(() => setStartedOllama(null), [agent.health]); // a fresh health answer is the truth again
  const offline = !online || (agent.state === "ok" && agent.health?.offline === true);
  const setMode = (m: Mode) => {
    setModeState(m);
    saveMode(m);
    if (m === "documents") setViaAtlas(false);
    setQError(null);
  };
  const [uploading, setUploading] = useState(0);
  // Documents this person can ask about (ready, and company-wide or in one of their departments).
  const [library, setLibrary] = useState<DocumentRecord[] | null>(null);
  // The document for the next question while no chat exists yet (a chat keeps its own).
  const [draftDoc, setDraftDoc] = useState<ChatDocument | null>(null);
  const [params, setParams] = useSearchParams();
  const [docNotice, setDocNotice] = useState<string | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  const timers = useRef<number[]>([]);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const attachBtn = useRef<HTMLButtonElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  // Latest values for callbacks that outlive a render (timers, unmount).
  const live = useRef<{ chats: typeof chats; pending: Pending | null }>({ chats, pending });
  live.current = { chats, pending };

  const chat = chats.current;
  const chatDoc = validDoc(chat?.doc);
  const activeDoc = chat ? chatDoc : draftDoc;
  const items = chat?.items ?? [];
  const runningHere = pending !== null && pending.chatId === chats.currentId;
  const empty = items.length === 0 && !runningHere;

  const clearTimers = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };

  /** Abort the question in flight and leave a "Stopped" line in its chat. */
  function abortPending() {
    const p = live.current.pending;
    if (!p) return;
    ctrl.current?.abort();
    ctrl.current = null;
    clearTimers();
    live.current.chats.add(p.chatId, { kind: "stopped", id: newId() });
    live.current.pending = null;
    setPending(null);
  }

  useEffect(
    () => () => {
      // Leaving the page stops the question; the chat keeps a "Stopped" line.
      abortPending();
    },
    [],
  );

  // Focus the composer when the person starts a new chat or opens another one (not on first load).
  const shownChat = useRef(chats.currentId);
  useEffect(() => {
    if (shownChat.current === chats.currentId) return;
    shownChat.current = chats.currentId;
    setQError(null);
    if (!talkOpen()) inputRef.current?.focus();
  }, [chats.currentId]);


  const mine = useRef(me);
  mine.current = me;
  const libraryCall = useRef(0);
  const loadLibrary = () => {
    const n = ++libraryCall.current; // only the newest answer is used
    api.ai.listDocuments().then(
      (all) => {
        if (n === libraryCall.current) setLibrary(all.filter((d) => d.status === "ready" && canAsk(mine.current, d)));
      },
      () => {
        if (n === libraryCall.current) setLibrary([]); // the picker then offers "All documents" only; asking still works
      },
    );
  };
  useEffect(loadLibrary, [api]);
  // Which models can answer right now. Asked again when the picker is opened and when the window gets focus (at most every 10 s).
  const llmAt = useRef(0);
  const llmAlive = useRef(true);
  const loadLlm = useCallback(
    (force = false) => {
      const now = Date.now();
      if (!force && now - llmAt.current < 10_000) return;
      llmAt.current = now;
      void Promise.resolve()
        .then(() => api.ai.llmStatus())
        .then(
          (st) => llmAlive.current && setLlm(st && Array.isArray(st.providers) ? st : null),
          () => llmAlive.current && setLlm(null), // an older server: no picker, answers work as before
        );
    },
    [api],
  );
  useEffect(() => {
    llmAlive.current = true;
    loadLlm(true);
    const onFocus = () => loadLlm();
    window.addEventListener("focus", onFocus);
    return () => {
      llmAlive.current = false;
      window.removeEventListener("focus", onFocus);
    };
  }, [loadLlm]);

  // A remembered hosted choice that this server no longer offers goes back to Auto.
  useEffect(() => {
    if (!llm || provider === "" || provider === "laptop") return;
    if (!llm.providers.some((p) => p.id === provider && p.available)) setProvider("");
  }, [llm, provider]);

  // /ask?doc=<id> (from "Ask about this" on the Documents page): a new chat about that document.
  const wanted = params.get("doc");
  useEffect(() => {
    if (!wanted || library === null) return;
    const d = library.find((x) => x.id === wanted);
    if (d) {
      live.current.chats.newChat();
      setDraftDoc({ id: d.id, title: d.title });
      setDocNotice(null);
    } else {
      setDocNotice("That document cannot be asked about here: it may be removed, flagged, or outside your departments.");
    }
    setParams({}, { replace: true });
  }, [wanted, library, setParams]);

  function chooseDoc(id: string) {
    const d = id ? (library?.find((x) => x.id === id) ?? (activeDoc?.id === id ? activeDoc : null)) : null;
    const next = d ? { id: d.id, title: d.title } : null;
    if (chats.currentId) chats.setDocument(chats.currentId, next);
    else setDraftDoc(next);
  }

  // Keep the newest line in view.
  useEffect(() => {
    const el = endRef.current;
    if (el && typeof el.scrollIntoView === "function" && !empty) el.scrollIntoView({ block: "end" });
  }, [items.length, runningHere, empty, pending?.text.length]);

  // The box grows with the text, up to a limit.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    if (el.scrollHeight > 0) el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [q]);

  /** Ask the local agent to start Ollama (up to 25 s), then choose the laptop model. Failure shows the agent's hint. */
  async function startOllama() {
    if (startState.busy || !api.local) return;
    setStartState({ busy: true, note: "Starting Ollama…" });
    const c = new AbortController();
    const t = window.setTimeout(() => c.abort(), START_MAX_MS + 5000);
    try {
      const r = await api.local.ollamaStart({ signal: c.signal });
      if (r.available) {
        setStartedOllama({ models: r.models });
        setProvider("laptop");
        setStartState({ busy: false, note: "Ollama is running." });
        agent.recheck();
      } else setStartState({ busy: false, note: r.hint || "Ollama did not start. Start it yourself, then try again." });
    } catch {
      setStartState({ busy: false, note: "Could not start Ollama from here. Start it yourself, then try again." });
    } finally {
      window.clearTimeout(t);
    }
  }

  function chooseProvider(v: Choice) {
    setProvider(v);
    setStartState((s) => (s.busy ? s : { busy: false, note: "" }));
    if (v === "laptop" && laptop.canStart && !autoStartTried && agent.state === "ok") {
      autoStartTried = true;
      void startOllama();
    }
  }

  /** Ask a question. With `again`, the last answer (id) is replaced instead of adding the question once more. */
  async function run(question: string, again?: { answerId: string }, alone = false): Promise<AskResult> {
    if (provider === "laptop" && !laptop.ok) {
      // Never send a question to a model that cannot answer it: say why, and keep the text.
      setQError(`The laptop model is not ready: ${laptop.reason}.`);
      if (!again) setQ(question);
      return "failed";
    }
    abortPending();
    const store = live.current.chats;
    let chatId = store.currentId;
    const previous = alone ? undefined : previousQuestion(store.current?.items ?? [], (store.current ? store.current.doc : draftDoc)?.id, again?.answerId);
    const previousAnswer = alone ? undefined : lastGeneralAnswer(store.current?.items ?? [], again?.answerId);
    const doc = store.current ? validDoc(store.current.doc) : draftDoc;
    setDocNotice(null);
    if (!chatId) {
      chatId = store.startChat(question, true);
      if (doc) store.setDocument(chatId, doc);
      setDraftDoc(null);
    } else if (store.current && !store.current.titled) store.setTitle(chatId, question);
    if (again) store.replace(chatId, again.answerId, []);
    else store.add(chatId, { kind: "user", id: newId(), text: question });

    const c = new AbortController();
    ctrl.current = c;
    const p: Pending = { chatId, phase: "searching", text: "" };
    live.current.pending = p;
    setPending(p);
    const setPhase = (phase: Phase) => setPending((s) => (s && s.chatId === chatId && ctrl.current === c ? { ...s, phase } : s));
    timers.current.push(
      window.setTimeout(() => setPhase("writing"), 1500),
      window.setTimeout(() => setPhase("slow"), 8000),
    );
    try {
      // Streamed: words appear as the server sends them; the final answer (checked against the
      // sources) replaces the live text when it is complete.
      let streamed = false;
      const mine = (f: (s: Pending) => Pending) =>
        setPending((s) => (s && s.chatId === chatId && ctrl.current === c ? f(s) : s));
      let resp: AskResponse;
      let note: string | null = null;
      if (provider === "laptop") {
        // Retrieval on the hosted service, writing on this laptop, checking here with the server's own rules.
        const r = await askWithLaptop(api, question, {
          signal: c.signal,
          documentId: doc?.id,
          previous,
          onStatus: (phase) => mine((s) => ({ ...s, phase })),
          onDelta: (text) => {
            streamed = true;
            mine((s) => ({ ...s, phase: "writing", text: s.text + text }));
          },
          onStats: (st) => mine((s) => ({ ...s, stats: { tokens: st.tokens, tokens_per_s: st.tokens_per_s }, via: { engine: "ollama", model: st.model } })),
          onReset: () => {
            streamed = false;
            mine((s) => ({ ...s, text: "" }));
          },
        });
        resp = r.resp;
        note = r.note;
      } else
        resp = await api.ai.askStream(question, {
          signal: c.signal,
          documentId: doc?.id,
          previous,
          fresh: !!again,
          general: !doc, // one chosen document: only that document answers
          previousAnswer,
          provider: provider || undefined, // only when the person picked one
          onEvent: (e) => {
            if (e.type === "status") mine((s) => ({ ...s, phase: e.phase }));
            else if (e.type === "delta") {
              streamed = true;
              mine((s) => ({ ...s, phase: "writing", text: s.text + e.text }));
            } else if (e.type === "stats") mine((s) => ({ ...s, stats: { tokens: e.tokens, tokens_per_s: e.tokens_per_s } }));
            else mine((s) => ({ ...s, text: "" })); // reset: the checked answer follows
          },
        });
      if (c.signal.aborted) return "stopped";
      // A reply without its sources is not one the page can show: say that, instead of crashing
      if (!Array.isArray(resp.sources)) throw new ApiError({ status: 0, code: "bad_reply", message: "The server sent an answer that could not be read. Please ask again." });
      if (!streamed) markFresh(resp.request_id); // no stream from this server: reveal it word by word here
      if (note) live.current.chats.add(chatId, { kind: "note", id: newId(), tone: "info", text: note });
      live.current.chats.add(chatId, { kind: "answer", id: newId(), resp, ...(doc ? { doc: doc.id } : {}), ...(alone ? { alone: true } : {}) });
      // Another chat is open now: do not read this one aloud. Not `currentId`: a quick answer can be here before the render
      // that shows the chat this question started, and was then dropped without a word (P9-1).
      return store.openId() === chatId ? resp : "stopped";
    } catch (err) {
      if (isAbort(err) || c.signal.aborted) return "stopped"; // Stop already wrote the line
      if (doc && err instanceof ApiError && err.status === 404) {
        // The chat's document was removed, flagged or is no longer readable: stop using it.
        live.current.chats.setDocument(chatId, null);
        live.current.chats.add(chatId, {
          kind: "note",
          id: newId(),
          tone: "info",
          text: `${doc.title} is no longer available, so Search in is now All documents. Ask again.`,
        });
        return "failed";
      }
      live.current.chats.add(chatId, { kind: "error", id: newId(), question, error: err });
      return "failed";
    } finally {
      if (ctrl.current === c) {
        clearTimers();
        ctrl.current = null;
        live.current.pending = null;
        setPending(null);
      }
    }
  }

  /** Start an Atlas Fixer code job in this chat. Nothing is sent to the Atlas servers. */
  function submitCode() {
    const task = q.trim();
    if (task.length < MIN_Q) return setQError(`Describe the task in at least ${MIN_Q} characters.`);
    if (task.length > MAX_TASK) return setQError(`Keep the task under ${MAX_TASK} characters (you have ${task.length}).`);
    const clean = normalizeRepo(repo);
    if (!clean) return setQError("Enter the repository as https://github.com/owner/name.");
    if (agent.state !== "ok") return setQError("Atlas Fixer is not ready. See the message above the box.");
    if (!trust && trustedRepo !== clean) return setQError("Tick the box to say you trust this repository. Atlas Fixer runs its tests on this laptop.");
    if (taskKind === "github_issue" && !/^\d{1,9}$/.test(issueNo.trim())) return setQError("Enter the issue number, for example 42.");
    setQError(null);
    setQ("");
    setTrust(false);
    setTrustedRepo(clean);
    setSetupOpen(false);
    const updateTask = taskKind !== "none";
    void beginCode(
      {
        task,
        repo: clean,
        engine,
        claude_model: engine === "ollama" || !claudeModel ? null : claudeModel,
        base_branch: null,
        trust_repo: true,
        task_ref: updateTask ? { kind: taskKind, ref: taskKind === "tasks_md" ? "TASKS.md" : issueNo.trim() } : { kind: "none", ref: "" },
      },
      updateTask,
    );
  }

  /** The job as an item in the chat. Only after the person said that the repository is trusted: the box here, or the Yes in Talk. */
  function beginCode(req: LocalJobRequest, updateTask: boolean): Promise<string | null> {
    saveRepo(req.repo);
    let told: (problem: string | null) => void;
    const begun = new Promise<string | null>((resolve) => (told = resolve));
    const store = live.current.chats;
    const chatId = store.currentId ?? store.startChat("Code job", false);
    const itemId = newId();
    const jobId = startCodeJob(
      api,
      req,
      {
        updateTask,
        onBegun: (problem) => told(problem),
        onSettled: (j) =>
          live.current.chats.replace(chatId, itemId, [{ kind: "code-job", id: itemId, jobId: j.id, summary: jobSummary(j) }]),
      },
    );
    store.add(chatId, { kind: "code-job", id: itemId, jobId, summary: jobSummary({ task: req.task, status: "running", result: null }) });
    return begun;
  }

  function onQChange(value: string) {
    // "@atlas " at the start of a message switches to Code mode.
    const m = /^@atlas\s+/i.exec(value);
    if (m && mode === "documents") {
      setMode("code");
      setViaAtlas(true);
      setQ(value.slice(m[0].length));
      return;
    }
    setQ(value);
  }

  function submit(e?: FormEvent) {
    e?.preventDefault();
    if (code) return submitCode();
    const question = q.trim();
    if (question.length < MIN_Q) return setQError(`Type at least ${MIN_Q} characters.`);
    if (question.length > MAX_Q) return setQError(`Keep it under ${MAX_Q} characters (you have ${question.length}).`);
    setQError(null);
    if (opening) return setQError("Wait a moment: the picture is still being opened.");
    // staysHere: the person chose that nothing leaves the computer. A picture is no exception
    if (picture && staysHere()) return setQError("The model you chose cannot see pictures. Choose Auto (default) under Model. The picture then goes to an outside AI service.");
    if (picture) return void askPicture(question, picture);
    route(question);
  }

  /** A question about the picture in the box. Only this one question: the picture is not kept, here or on the server. */
  const [picture, setPicture] = useState<Picture | null>(null);
  const [opening, setOpening] = useState(false);
  async function askPicture(question: string, pic: Picture) {
    abortPending();
    const store = live.current.chats;
    let chatId = store.currentId;
    if (!chatId) {
      chatId = store.startChat(question, true);
      if (draftDoc) store.setDocument(chatId, draftDoc);
      setDraftDoc(null);
    } else if (store.current && !store.current.titled) store.setTitle(chatId, question);
    store.add(chatId, { kind: "user", id: newId(), text: question });
    setQ("");
    setPicture(null);
    const c = new AbortController();
    ctrl.current = c;
    const p: Pending = { chatId, phase: "looking", text: "" };
    live.current.pending = p;
    setPending(p);
    const failed = (text: string) => {
      live.current.chats.add(chatId!, { kind: "note", id: newId(), tone: "info", text });
      // both come back, so that one press tries again. Nothing newer in the box is overwritten
      setQ((now) => now || question);
      setPicture((now) => now ?? pic);
    };
    try {
      const r = await api.ai.askImage(pic.file, question, { signal: c.signal, provider: provider || undefined });
      if (c.signal.aborted) return;
      if (!r.answer) return failed(pictureTrouble(r.trouble, me.role === "admin"));
      const resp: AskResponse = { request_id: `picture-${newId()}`, answer: r.answer, refused: false, reason: null, cited: 0, generator: "general", fallback_reason: null, sources: [], picture: true, ...(r.generation ? { generation: r.generation } : {}) };
      markFresh(resp.request_id);
      live.current.chats.add(chatId, { kind: "answer", id: newId(), resp });
    } catch (e) {
      if (isAbort(e) || c.signal.aborted) return;
      failed(uploadErrorMessage(e) ?? (e instanceof ApiError ? e.message : "The picture could not be sent. Try again."));
    } finally {
      if (ctrl.current === c) {
        ctrl.current = null;
        live.current.pending = null;
        setPending(null);
      }
    }
  }
  async function takePicture(file: File) {
    setQError(null);
    setOpening(true);
    try {
      const pic = await preparePicture(file);
      if (!here.current) return;
      setPicture(pic);
      setQError(null);
      inputRef.current?.focus();
    } catch (e) {
      if (here.current) setQError((e as Error).message);
    } finally {
      if (here.current) setOpening(false);
    }
  }

  /** An order goes to Atlas itself, a question to the documents. When it is no fixed command, an AI decides (lib/understand.ts). */
  const [checking, setChecking] = useState(false);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const latestRun = useRef(run);
  latestRun.current = run;
  function route(text: string) {
    // The words stay in the box until it is known where they go. So nothing is lost when that takes a while.
    if (checking) return void (q.trim() || setQ(text));
    const done = () => setQ((now) => (now.trim() === text ? "" : now));
    if (me.role !== "admin") return done(), void run(text);
    if (isOrder(text, navFor(me), me.id)) return done(), tellAtlas(text); // "build me ...", "is my shop up"
    if (!worthAsking(api, text) || aboutAnswer(live.current.chats.current?.items ?? [], text)) return done(), void run(text);
    const chat = live.current.chats.currentId;
    setQ(text);
    setChecking(true);
    void isWork(api, text).then((work) => {
      if (talkUser() !== me.id) return; // signed out meanwhile: nothing of it stays for the next person
      if (!here.current) return work ? tellAtlas(text) : keepUnsent(text);
      setChecking(false);
      if (!work && live.current.chats.currentId !== chat) return; // another chat was opened: the question waits in the box
      done();
      if (work) tellAtlas(text);
      else void latestRun.current(text);
    });
  }

  // The command palette (Ctrl+K) can send a question straight here.
  useEffect(() => {
    const onAsk = (e: Event) => {
      const text = (e as CustomEvent<string>).detail;
      takeOver("ask");
      if (typeof text === "string" && text.trim().length >= MIN_Q) {
        setQError(null);
        route(text.trim()); // an order is an order here too
      }
    };
    window.addEventListener("atlas:ask", onAsk);
    return () => window.removeEventListener("atlas:ask", onAsk);
  });

  // Words that were given on another page, before this one was open
  const latestRoute = useRef(route);
  latestRoute.current = route;
  useEffect(() => {
    const t = window.setTimeout(() => {
      const write = takeOver("write");
      const ask = takeOver("ask")?.trim();
      if (ask || write) setMode("documents"); // the words are for the documents or for Atlas, also when Code was open last
      if (ask && ask.length >= MIN_Q) latestRoute.current(ask);
      else if (ask || write) editQuestion(ask ?? write ?? "");
    });
    return () => window.clearTimeout(t);
  }, []);

  // "Talk with Atlas" (on every page, for admins) asks through this page, so a spoken question is an ordinary one.
  useEffect(() => {
    setAskHandler({
      ask: (text) => {
        setMode("documents");
        setQError(null);
        return run(text);
      },
      cancel: abortPending,
      searchIn: (name) => {
        if (name === null) {
          chooseDoc("");
          return null;
        }
        const want = name.toLowerCase();
        const hit = (library ?? []).filter((d) => d.title.toLowerCase().includes(want));
        if (hit.length !== 1) return null;
        chooseDoc(hit[0].id);
        return hit[0].title;
      },
      chosen: () => activeDoc?.id ?? null,
      code: ({ task, repo: address, branch }) => beginCode({ task, repo: address, engine: staysHere() ? "ollama" : "auto", claude_model: null, base_branch: branch, trust_repo: true, task_ref: { kind: "none", ref: "" } }, false),
    });
  });
  useEffect(() => () => setAskHandler(null), []);

  function askExample(question: string) {
    setQError(null);
    void run(question);
  }

  /**
   * Attach: the paperclip opens the file picker, and the chosen (or dropped) file uploads at once to the
   * person's own department, titled after the file. Company-wide sharing and other departments stay on the Documents page.
   */
  function attachFile(file: File | undefined) {
    if (!file) return;
    if (isPicture(file)) return void takePicture(file); // it waits in the box for its question
    if (/^image\//.test(file.type) || /\.(?:heic|heif|gif|bmp|tiff?|svg|avif)$/i.test(file.name)) return setQError("Atlas can look at PNG, JPEG and WebP pictures. Save this one as JPEG first.");
    const department = me.departments[0]?.slug ?? "";
    const errs = validateUpload(file, department);
    if (errs.file) return setQError(errs.file);
    if (errs.department) return setQError("You are not in a department yet, so you cannot add documents. Ask your admin.");
    setQError(null);
    const title = file.name.replace(/\.[^.]+$/, "").trim() || undefined;
    void upload({ file, department, title, visibility: "department" });
  }

  async function upload(input: DocumentUploadInput) {
    setUploading((n) => n + 1);
    const store = live.current.chats;
    const chatId = store.currentId ?? store.startChat(`Document: ${input.title || input.file.name}`, false);
    if (!store.currentId) setDraftDoc(null);
    const progressId = newId();
    const wakeId = newId();
    store.add(chatId, { kind: "note", id: progressId, tone: "progress", text: `Uploading ${input.file.name}…` });
    let woke = false;
    const t = window.setTimeout(() => {
      woke = true;
      live.current.chats.add(chatId, {
        kind: "note",
        id: wakeId,
        tone: "info",
        text: "The server is waking up, this can take up to a minute on the free plan.",
      });
    }, WAKE_AFTER_MS);
    try {
      const r = await api.ai.uploadDocument(input);
      live.current.chats.replace(chatId, progressId, [
        {
          kind: "note",
          id: newId(),
          tone: "ready",
          text:
            r.status === "flagged"
              ? `${r.title} was uploaded but flagged for review, so it is not used in answers yet.`
              : canAsk(me, { visibility: input.visibility ?? "department", department: input.department })
                ? `${r.title} is ready. Questions in this chat now use it. To search all documents, change Search in.`
                : `${r.title} is ready for the people in its department.`,
        },
      ]);
      // "This document" in the next question means the one just uploaded.
      // Only when this person may ask about it (an admin can upload into other departments).
      const askable = r.status !== "flagged" && canAsk(me, { visibility: input.visibility ?? "department", department: input.department });
      if (askable) live.current.chats.setDocument(chatId, { id: r.id, title: r.title });
      loadLibrary();
    } catch (err) {
      live.current.chats.replace(chatId, progressId, [
        { kind: "upload-error", id: newId(), error: err, message: uploadErrorMessage(err) },
      ]);
    } finally {
      window.clearTimeout(t);
      if (woke) live.current.chats.replace(chatId, wakeId, []);
      setUploading((n) => n - 1);
      inputRef.current?.focus();
    }
  }

  /** Edit: put the question back in the composer to change it and ask again. */
  // "Start" in the window with everything Atlas can do: the beginning of the sentence, the person finishes it
  useEffect(() => {
    const onWrite = (e: Event) => {
      takeOver("write");
      setMode("documents");
      editQuestion(String((e as CustomEvent).detail ?? ""));
    };
    window.addEventListener("atlas:write", onWrite);
    return () => window.removeEventListener("atlas:write", onWrite);
  });
  function editQuestion(text: string) {
    setQ(text.slice(0, MAX_Q));
    setQError(null);
    window.requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  }

  function renderItem(it: ThreadItem) {
    switch (it.kind) {
      case "user":
        return <UserMessage key={it.id} text={it.text} onEdit={() => editQuestion(it.text)} />;
      case "answer": {
        // Regenerate only on the latest answer; it asks the question before it again.
        const last = items[items.length - 1]?.id === it.id;
        const at = items.indexOf(it);
        const prev = items.slice(0, at).reverse().find((x) => x.kind === "user");
        const question = prev && prev.kind === "user" ? prev.text : null;
        return (
          <AnswerMessage
            key={it.id}
            resp={it.resp}
            question={it.resp.standalone_question ?? question}
            onAskAlone={last && question && !runningHere ? () => void run(question, { answerId: it.id }, true) : undefined}
            onRegenerate={last && question && !runningHere && !it.resp.picture ? () => void run(question, { answerId: it.id }, it.alone) : undefined}
          />
        );
      }
      case "code-job":
        return <CodeJobView key={it.id} jobId={it.jobId} />;
      case "build":
        return <BuildView key={it.id} buildId={it.buildId} title={it.title} />;
      case "stopped":
        return (
          <p key={it.id} className="msg-system">
            <IconStop size={14} />
            <span>Stopped. Nothing was checked, so no answer is shown.</span>
          </p>
        );
      case "error":
        return (
          <div key={it.id} className="msg">
            <ErrorNotice error={it.error} onRetry={() => void run(it.question)} />
          </div>
        );
      case "upload-error":
        return (
          <div key={it.id} className="msg">
            <ErrorNotice error={it.error} message={it.message} />
          </div>
        );
      case "note":
        if (it.tone === "ready")
          return (
            <article key={it.id} className="msg msg-atlas" aria-label="Atlas">
              <p>{it.text}</p>
            </article>
          );
        return (
          <p key={it.id} className="msg-system">
            {it.tone === "progress" ? <IconSpinner /> : <IconInfo />}
            <span>{it.text}</span>
          </p>
        );
    }
  }

  const max = code ? MAX_TASK : MAX_Q;
  const len = q.trim().length;
  const over = len > max;
  const liveModel = llm?.providers.find((p) => p.id === (provider === "laptop" ? "ollama" : provider || llm.default));
  const agentEngines = agent.health?.engines ?? [];
  const engineOk = (id: "ollama" | "claude") => agentEngines.some((e) => e.id === id && e.available);
  const docOptions = library ?? [];
  const missing = activeDoc && !docOptions.some((d) => d.id === activeDoc.id) ? [activeDoc] : [];
  // With a document chosen, suggest questions about it (a chip naming another document would be confusing).
  const suggestions = activeDoc ? ["Summarise this document", "What are the key points of this document?"] : [];

  const home = empty && !code && !activeDoc && me.role === "admin";

  return (
    <main id="main" className={`chat-page${empty ? " is-empty" : ""}${home ? " is-home" : ""}`}>
      <h1 className="sr-only">Ask your documents</h1>
      <div className="chat-col">
        {offline && (
          <p className="notice notice-warning net-notice" role="status">
            You are offline. Documents mode needs an Atlas service you can reach (or Local mode, see the docs). Code mode with the
            Laptop engine can still work if Atlas Fixer is running on this laptop.
          </p>
        )}
        {empty ? (
          <div className="chat-hero">
            <h2 className="chat-hero-title">{home ? `${greeting(me.display_name)}.` : "What do you want to know?"}</h2>
            {home && <TalkButton />}
            <p>
              {code
                ? "Code mode: Atlas Fixer changes code in a GitHub repository on this laptop, shows you the result, and opens a pull request only after you approve."
                : home
                  ? "Ask about your documents, or tell Atlas what to do."
                  : "Atlas looks in the documents you can read first and shows where the answer comes from. It can also help with general questions."}
            </p>
            {docNotice && (
              <p className="muted small" role="status">
                {docNotice}
              </p>
            )}
          </div>
        ) : (
          <section className="thread" role="log" aria-label="Conversation">
            {items.map(renderItem)}
            {runningHere && pending.text && (
              // The live text is for the eyes; screen readers get the finished answer once, from the log.
              // Greyed until the server has checked it against the sources (ADR-0039: never present unchecked text as final).
              <div className="msg msg-atlas msg-live" aria-busy="true">
                <p className="msg-quiet" aria-hidden="true">
                  <IconSpinner size={14} />
                  <span>Checking the sources…</span>
                </p>
                <div aria-hidden="true">
                  <AnswerText text={pending.text.replace(/\s?\[\d+(?:[,-]\s?\d+)*\]/g, "")} sources={[]} onOpen={() => {}} openN={null} />
                </div>
                <LiveSpeed tokensPerS={pending.stats?.tokens_per_s} model={pending.via ? pending.via.model : liveModel?.model} engine={pending.via ? pending.via.engine : liveModel?.id} />
                <p className="sr-only" role="status">
                  {PHASE_TEXT.writing}
                </p>
              </div>
            )}
            {runningHere && !pending.text && (
              <div className="msg msg-atlas" role="status">
                <p className="msg-system">
                  <span className="typing" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </span>
                  <span>{PHASE_TEXT[pending.phase]}</span>
                </p>
              </div>
            )}
            <div ref={endRef} />
          </section>
        )}

        <div className="composer-wrap">
          <form
            onSubmit={submit}
            className={dragging ? "composer composer-drop" : "composer"}
            noValidate
            aria-label={code ? "Start a code job" : "Ask a question"}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes("Files")) return;
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              if (!e.dataTransfer.files.length) return;
              e.preventDefault();
              setDragging(false);
              if (uploading === 0 && !code) attachFile(e.dataTransfer.files[0]);
            }}
          >
            {code && (
              <>
                {agent.state === "none" && (
                  <p className="code-note" role="status">
                    Code mode needs Atlas Fixer on your laptop. It is not set up yet.{" "}
                    <button type="button" className="link-btn" onClick={openLocalSettings}>
                      Open Settings to add it
                    </button>
                  </p>
                )}
                {agent.state === "down" && (
                  <p className="code-note" role="status">
                    {agent.message} {agent.tokenRefused ? "Check the token in Settings." : "Start it on your laptop, then check the address and token."}{" "}
                    <button type="button" className="link-btn" onClick={openLocalSettings}>
                      Open Settings
                    </button>{" "}
                    <button type="button" className="link-btn" onClick={agent.recheck}>
                      Try again
                    </button>
                  </p>
                )}
                {agent.state === "checking" && (
                  <p className="code-note" role="status">
                    Checking Atlas Fixer…
                  </p>
                )}
                {!setupOpen ? (
                  <p className="code-note" role="status">
                    {normalizeRepo(repo) ?? repo} · {engine === "ollama" ? "Laptop (Ollama)" : engine === "claude" ? "Claude" : "Automatic"}
                    {trustedRepo === normalizeRepo(repo) ? " · trusted" : ""}{" "}
                    <button type="button" className="link-btn" onClick={() => setSetupOpen(true)}>
                      Change
                    </button>
                  </p>
                ) : (
                  <>
                <div className="code-fields">
                  <div className="field">
                    <label htmlFor="code-repo">Repository</label>
                    <input
                      id="code-repo"
                      type="text"
                      inputMode="url"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="https://github.com/owner/name"
                      value={repo}
                      onChange={(e) => setRepo(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="code-engine">Engine</label>
                    <select id="code-engine" value={engine} onChange={(e) => setEngine(e.target.value as typeof engine)}>
                      <option value="ollama" disabled={agent.state === "ok" && !engineOk("ollama")}>
                        Laptop (Ollama)
                      </option>
                      <option value="claude" disabled={agent.state === "ok" && !engineOk("claude")}>
                        Claude
                      </option>
                      <option value="auto">Auto</option>
                    </select>
                  </div>
                  {engine !== "ollama" && (
                    <div className="field">
                      <label htmlFor="code-claude-model">Claude model</label>
                      <select id="code-claude-model" value={claudeModel} onChange={(e) => setClaudeModel(e.target.value as typeof claudeModel)}>
                        <option value="">My account default</option>
                        <option value="sonnet">Sonnet</option>
                        <option value="opus">Opus</option>
                        <option value="haiku">Haiku (fastest)</option>
                      </select>
                    </div>
                  )}
                  <div className="field">
                    <label htmlFor="code-task-kind">Update my task list</label>
                    <select id="code-task-kind" value={taskKind} onChange={(e) => setTaskKind(e.target.value as typeof taskKind)}>
                      <option value="none">No</option>
                      <option value="tasks_md">TASKS.md</option>
                      <option value="github_issue">GitHub issue</option>
                    </select>
                  </div>
                  {taskKind === "github_issue" && (
                    <div className="field">
                      <label htmlFor="code-issue">Issue number</label>
                      <input
                        id="code-issue"
                        type="text"
                        inputMode="numeric"
                        autoComplete="off"
                        placeholder="42"
                        value={issueNo}
                        onChange={(e) => setIssueNo(e.target.value)}
                      />
                    </div>
                  )}
                </div>
                <div className="field field-check">
                  <label htmlFor="code-trust">
                    <input id="code-trust" type="checkbox" required checked={trust} onChange={(e) => setTrust(e.target.checked)} aria-describedby="code-trust-hint" /> I trust this
                    repository. Its tests will run on this laptop.
                  </label>
                  <p className="set-hint small" id="code-trust-hint">
                    Running a project's tests runs its code, so only tick this for a repository you know is safe.
                  </p>
                </div>
                  </>
                )}
              </>
            )}
            {!code && opening && (
              <p className="muted small" role="status">
                Opening the picture
              </p>
            )}
            {!code && picture && (
              <div className="picture-chip">
                <img src={picture.preview} alt="" />
                <span role="status">
                  <b>{picture.name}</b>
                  <span className="muted small">{staysHere() ? "The model you chose cannot see pictures." : `Goes to ${goesTo(llm, provider)}`}</span>
                </span>
                <button
                  type="button"
                  className="btn btn-small"
                  aria-label={`Remove the picture ${picture.name}`}
                  onClick={() => {
                    setPicture(null);
                    inputRef.current?.focus();
                  }}
                >
                  Remove
                </button>
              </div>
            )}
            <label htmlFor="ask-input" className="sr-only">
              {code ? "Describe the code task" : picture ? "Ask about your picture" : "Ask about your documents"}
            </label>
            <textarea
              id="ask-input"
              ref={inputRef}
              rows={1}
              value={q}
              placeholder={code ? "Describe the change you want, for example: fix the login redirect" : picture ? "What do you want to know about the picture?" : me.role === "admin" ? "Ask, or say what to do: build me a sales dashboard" : "Ask anything about your documents"}
              onChange={(e) => onQChange(e.target.value)}
              onPaste={(e) => {
                const shot = code ? undefined : Array.from(e.clipboardData?.files ?? []).find(isPicture);
                if (!shot || e.clipboardData.getData("text/plain")) return; // Excel copies a table as words and as a picture: the words count
                e.preventDefault();
                void takePicture(shot);
              }}
              aria-describedby="ask-hint ask-err"
              aria-invalid={qError ? true : undefined}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
            {code && <JobEstimate task={q} engine={engine} />}
            <p id="ask-hint" className="sr-only">
              Up to {max} characters. Enter to send, Shift+Enter for a new line.
            </p>
            <div className="composer-row">
              <div className={narrow && !code ? `pills is-folded${optsOpen ? " is-open" : ""}` : "pills"} id="ask-options">
                {narrow && !code && (
                  <button type="button" className="opts-btn" aria-expanded={optsOpen} aria-controls="ask-options" onClick={() => setOptsOpen((v) => !v)}>
                    <IconSettings size={18} />
                    <span className="sr-only">Options. Search in: </span>
                    <span className="opts-now">{activeDoc?.title ?? "All documents"}</span>
                  </button>
                )}
<div className="mode-row">
              <div className="seg" role="group" aria-label="Mode">
                <button type="button" aria-pressed={!code} onClick={() => setMode("documents")}>
                  Documents
                </button>
                <button type="button" aria-pressed={code} onClick={() => setMode("code")}>
                  Code
                </button>
              </div>
              {code && viaAtlas && (
                <span className="chip chip-at" title="Typed @atlas">
                  @atlas
                </span>
              )}
            </div>
                {!code && (
                  <>
                    <button
                      type="button"
                      ref={attachBtn}
                      className="icon-btn"
                      aria-label="Attach a document or a picture"
                      title="Attach a document (.txt, .md, .pdf, .docx) or a picture to ask about (.png, .jpg, .webp)"
                      disabled={uploading > 0}
                      onClick={() => fileRef.current?.click()}
                    >
                      <IconClip />
                    </button>
                    <input
                      ref={fileRef}
                      type="file"
                      accept={`${ACCEPT},${PICTURE_ACCEPT}`}
                      className="sr-only"
                      tabIndex={-1}
                      aria-label="Choose a document or a picture to attach"
                      onChange={(e) => {
                        attachFile(e.target.files?.[0]);
                        e.target.value = ""; // the same file can be chosen again
                      }}
                    />
                    <div className="scope-pill" title={activeDoc ? `Search in: ${activeDoc.title}` : "Search in: all documents"}>
                      <IconDoc size={16} />
                      <label htmlFor="ask-doc" className="sr-only">
                        Search in
                      </label>
                      <select id="ask-doc" value={activeDoc?.id ?? ""} onChange={(e) => chooseDoc(e.target.value)}>
                        <option value="">All documents</option>
                        {[...missing, ...docOptions].map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.title}
                          </option>
                        ))}
                      </select>
                    </div>
                    {llm && (
                      <div className="scope-pill model-pill" title="Model: who writes the answer">
                        <span className="small" aria-hidden="true">
                          Model
                        </span>
                        <label htmlFor="ask-model" className="sr-only">
                          Model
                        </label>
                        <select id="ask-model" value={provider} onFocus={() => loadLlm()} onMouseDown={() => loadLlm()} onChange={(e) => chooseProvider(e.target.value as Choice)}>
                          <option value="">Auto (default)</option>
                          {llm.providers.filter((p) => p.id !== "ollama").map((p) => (
                            <option key={p.id} value={p.id} disabled={!p.available}>
                              {MODEL_LABEL[p.id] ?? p.id}
                              {p.available ? (p.model ? ` (${p.model})` : "") : ` - unavailable${p.reason ? `: ${reasonWords(p.reason)}` : ""}`}
                            </option>
                          ))}
                          <option value="laptop" disabled={!laptop.ok && !laptop.canStart}>
                            {MODEL_LABEL.ollama}
                            {laptop.ok ? (laptop.model ? ` (${laptop.model})` : "") : ` - unavailable: ${laptop.reason}`}
                          </option>
                        </select>
                      </div>
                    )}
                    {llm && agent.state === "ok" && laptop.canStart && (
                      <button type="button" className="link-btn" disabled={startState.busy} onClick={() => void startOllama()}>
                        {startState.busy ? "Starting Ollama…" : "Start Ollama"}
                      </button>
                    )}
                  </>
                )}
              </div>
              <div className="composer-right">
                {!code && !home && !talking && me.role === "admin" && talkSupported() && (
                  <button type="button" className="icon-btn" aria-label="Talk with Atlas" title="Talk with Atlas: ask and listen, hands free" onClick={openTalk}>
                    <IconTalk />
                  </button>
                )}
                {!talking && <DictateButton value={q} onChange={setQ} onError={setQError} max={max} />}
                {len >= COUNTER_FROM && (
                  <span className={over ? "counter counter-over" : "counter"} aria-hidden="true">
                    {len} / {max}
                  </span>
                )}
                {runningHere ? (
                  <button type="button" className="send-btn" aria-label="Stop" title="Stop" onClick={abortPending}>
                    <IconStop />
                  </button>
                ) : (
                  <button
                    type="submit"
                    className="send-btn"
                    aria-label={code ? "Start code job" : "Ask"}
                    title={code ? "Start code job (Enter)" : "Ask (Enter)"}
                    disabled={code && agent.state !== "ok"}
                  >
                    <IconArrowUp />
                  </button>
                )}
              </div>
            </div>
          </form>
          {startState.note && (
            <p className="set-hint small" role="status">
              {startState.note}
            </p>
          )}
          {checking && (
            <p className="set-hint small" role="status">
              Working out what you want… {staysHere() ? "The model on this computer reads your sentence." : serverCan(api) ? "The AI of Atlas reads your sentence, and the names of your apps." : "Atlas Fixer gives your sentence to Claude over the internet, or to the model on this computer."}
            </p>
          )}
          <p id="ask-err" className="field-error" role={qError ? "alert" : undefined}>
            {qError}
          </p>
          {!empty && (
            <p className="composer-foot">
              {code ? "Atlas Fixer works on this laptop. Check the changes before you approve." : "Atlas looks in your documents first. An answer without sources is general knowledge. Check important facts."}
            </p>
          )}
        </div>

        {empty && suggestions.length > 0 && (
          <>
            <h2 className="sr-only" id="examples-h">
              Try one of these
            </h2>
            <ul className="chips" aria-labelledby="examples-h">
              {suggestions.map((ex) => (
                <li key={ex}>
                  <button type="button" className="chip-btn" onClick={() => askExample(ex)}>
                    {ex}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}

        {empty && !code && !activeDoc && (
          <nav className="home-more" aria-label="More that Atlas can do">
            <Link to="/tasks">
              <IconTasks />
              <span>
                <b>Tasks</b>
                <small>Your own to-do list, in your words</small>
              </span>
            </Link>
            <Link to="/compare">
              <IconCompare />
              <span>
                <b>Compare</b>
                <small>Offers or people against what you need</small>
              </span>
            </Link>
            <button type="button" onClick={() => fileRef.current?.click()}>
              <IconPicture />
              <span>
                <b>Ask about a picture</b>
                <small>A photo or a screenshot</small>
              </span>
            </button>
          </nav>
        )}
        {home && <HomeBoard write={(start) => editQuestion(start)} />}
        {empty && !code && !activeDoc && library !== null && (
          <Shelf
            docs={docOptions}
            onAsk={(d) => {
              chooseDoc(d.id);
              inputRef.current?.focus();
            }}
            onSummarise={(d) => askExample(`Summarise ${d.title}`)}
          />
        )}
      </div>
    </main>
  );
}
