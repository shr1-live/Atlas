import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { AskResponse, BuildPlace, ComputerInfo, DocumentRecord, FoundFile, Work } from "../api";
import type { NavItem } from "../App";
import { newId, useChats } from "../chat";
import { useApp } from "../context";
import { likesLine, routineFor, useAbout, whyNotRoutine } from "../lib/about";
import { spokenDay } from "../lib/day";
import { openHub, pilotNow, refreshPilot, spokenPilot } from "../lib/pilot";
import { changeMeeting, parseMeeting, saveMeeting, type Meeting } from "../lib/meeting";
import { checkSites, sitesNow, takeSites, siteWish, spokenSites } from "../lib/sites";
import { phraseOf, routineWish, splitSteps } from "../lib/steps";
import { spokenBriefing } from "../lib/briefing";
import { answer, clearYes, meansFile, newDraft, verdict, projectWish, QUESTIONS, SIMPLE, type Draft, type ProjectWish } from "../lib/buildTalk";
import { appOrder, correctTech, heldOrder, holdOrder, noDocument, pickDocument, readOrder, serverInTalk, STACKS, techInTalk, type Held } from "../lib/buildOrder";
import { ATLAS, computerWish, pick, type ComputerWish } from "../lib/computer";
import { buildsNow, checkedLine, refreshProjects, startBuild, STEPS, stopBuild, teamLine, whyNotBuild, type Building } from "../lib/builds";
import { addressOf, callOut, courtesy, dry, greet, startLine, waitLine } from "../lib/butler";
import { cleanForSpeech, stopSpeaking } from "../lib/speech";
import { ApiError } from "../api/errors";
import { readPaper } from "../lib/docCode";
import { linked, viaServer } from "../lib/linked";
import { formatWhen, parseReminder, useNotebook } from "../lib/notebook";
import { nextToSay, said, useNews } from "../lib/news";
import { afterWakeWord, fromAi, maybeCommand, restOfAnswer, spokenAnswer, spokenSources, spokenStats, talkCommand, withoutLead, type TalkCommand } from "../lib/talk";
import { askFirst, canUnderstand, serverCan, soundsLikeCode, staysHere, understand, worthAsking } from "../lib/understand";
import { alertsNow, refreshAlerts, spokenAlerts } from "../lib/watch";
import { deleteTasks, replyLines, tasksChanged, tasksOff, taskWords } from "../lib/tasks";
import { todayIso } from "../lib/format";
import { askHandler, talkSupported, typedDone, typedNow, useTyped, waitForAsk } from "../lib/talkState";
import { openEar, type Ear } from "../voice/ear";
import { atlasVoiceSounds, atlasVoiceSupported, audio, chime, autoLoad, loadAtlasVoice, useAtlasVoice, voiceLevel } from "../voice/atlasVoice";
import { prepareLines } from "../voice/lines";
import { readPrefs, useVoice } from "../voice/useVoice";
import { britishVoice } from "../voice/voices";
import { IconClose, IconExpand, IconShrink } from "./Icons";
import { AtlasVoiceSettings } from "./AtlasVoiceSettings";
import { LiveWork } from "./LiveWork";
import { RealVoiceSettings } from "./RealVoiceSettings";
import { TalkOrb } from "./TalkOrb";
import { TalkNumbers } from "./TalkNumbers";

type CodeWork = Extract<Work, { do: "code" }>;
type Phase = "listening" | "waiting" | "thinking" | "speaking" | "paused";
const LABEL: Record<Phase, string> = {
  listening: "Listening",
  waiting: "Waiting for “Hey Atlas”",
  thinking: "Looking in your documents",
  speaking: "Speaking",
  paused: "Paused. The microphone is off.",
};
/** After this many silent rounds the microphone goes off by itself (or Atlas waits for its name, when that is on). */
const MAX_SILENT = 2;
const MAX_Q = 500;
/** Atlas waits this long for facts and for its own voice before it greets. */
const GREET_MS = 1200;
const VOICE_MS = 2000;
/** Then it says again and again that it is still looking, and after four minutes it stops and says that too. */
/** `wait`: longer than this without an answer, and Atlas says "One moment". `hold`: after Atlas spoke, the person has this long to begin before news is told. */
export const patience = { again: 30_000, giveUp: 240_000, hold: 4_000, wait: 2_500 };
/** A side request that takes longer than this counts as failed. */
const SIDE_MS = 20_000;
const soon = <T,>(p: Promise<T>): Promise<T> => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error("late")), SIDE_MS))]);
const within = <T,>(p: Promise<T>, ms: number): Promise<T | null> => Promise.race([p.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), ms))]);
const HELP = "Ask me anything about your documents. You can also say: what's new. Are we safe. Remind me in ten minutes to call Raj. Remember that the audit is on Friday. Build me a sales dashboard. Are my sites up. When I say good night, lock my computer. Open Chrome, and then tell me what's new. Status report. Open documents. New chat. Search only in, and a document name. Where is that from. Read it all. Go on. Full screen. Slower, or faster. Dark mode. Or stop.";
const round = (n: number) => Math.round(n * 10) / 10;
/** The real step and the real minutes of the build: no time is guessed. */
const progress = (b: Building) => `Not yet. ${STEPS[b.step] ?? "Starting"}: ${b.title}, ${Math.max(1, Math.round(b.seconds / 60))} minutes so far. ${teamLine(b.agents)}`.trim();

/**
 * Hands-free talk, for admins: Atlas listens, answers aloud, then listens again, on every page. A question goes through the
 * Ask page like a typed one, so the answer, sources, refusals and limits are the same. Commands only open things or change how
 * Atlas speaks; none deletes, sends or approves. No speech is recognised while Atlas thinks or speaks (else it hears itself); with "talk over
 * it" on, only the loudness of the microphone is watched meanwhile, and speech stops Atlas.
 */
export function TalkMode({ nav, onTheme, onNewChat, onClose }: { nav: NavItem[]; onTheme: (t: "light" | "dark") => void; onNewChat: () => void; onClose: () => void }) {
  const { api, me } = useApp();
  const chats = useChats();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  /** Typed words are answered on the screen: no voice, no microphone, until the person presses "Start listening". */
  const typed = useRef(typedNow() !== null || !talkSupported() || readPrefs().dictation); // no speech in this browser: then only typed
  const [quiet, setQuietState] = useState(typed.current);
  const setQuiet = (on: boolean) => {
    typed.current = on;
    setQuietState(on);
  };
  /** Typed and read on the screen. With a dictation program the words come typed too, but Atlas answers aloud. */
  const readsOnly = () => typed.current && !v.current.prefs.dictation;
  const words = useTyped();
  const [line, setLine] = useState("");
  const lineBox = useRef<HTMLInputElement>(null);
  const [phase, setPhaseState] = useState<Phase>(typed.current ? "paused" : "speaking"); // it greets first
  const phaseRef = useRef<Phase>(phase);
  const setPhase = (p: Phase) => {
    phaseRef.current = p;
    setPhaseState(p);
  };
  /** Every step for the order that was heard last, so that the person sees what Atlas is doing and what it did. */
  const [trail, setTrail] = useState<string[]>([]);
  const step = (t: string) => setTrail((was) => (was[was.length - 1] === t ? was : [...was, t].slice(-6)));
  const [heard, setHeardState] = useState("");
  const setHeard = (t: string) => {
    setHeardState(t);
    setTrail([]);
  };
  const [saying, setSaying] = useState("");
  const [unheard, setUnheard] = useState(false); // no voice could say it: then it is shown
  const [busy, setBusyState] = useState("");
  const setBusy = (t: string) => {
    setBusyState(t);
    if (t) step(t);
  };
  useEffect(() => {
    if (phase !== "thinking" || busy) return;
    const t = window.setTimeout(() => step(LABEL.thinking), 400); // not for the moment between two steps
    return () => window.clearTimeout(t);
  }, [phase, busy]);
  const [full, setFull] = useState(false);
  const box = useRef<HTMLElement>(null);
  const [wake, setWakeState] = useState(false);
  const wakeRef = useRef(false);
  const setWake = (on: boolean) => {
    wakeRef.current = on;
    setWakeState(on);
  };
  const alive = useRef(true);
  const turn = useRef(0); // a newer turn (an interruption) makes the older one stop
  const silent = useRef(0);
  const lastSaid = useRef("");
  /** What was cut off, for "go on". */
  const cutOff = useRef("");
  const ear = useRef<Ear | null>(null);
  const [voiceNote, setVoiceNote] = useState("");
  const [talkOverNote, setTalkOverNote] = useState("");
  const falseStops = useRef(0);
  const waited = useRef(-1); // the turn in which "One moment" was said
  const hold = useRef(false);
  const holdTimer = useRef<number>();
  const [held, setHeld] = useState(0); // looks for news again when the moment is over
  const myTurn = useRef(false); // the person interrupted: no news until they spoke or stayed silent
  const cutIn = useRef(false); // listening because somebody talked over Atlas
  /** A meeting without a time, while Atlas waits for the time. */
  const meet = useRef<string | null>(null);
  /** What a reminder is for, while Atlas waits for its time. */
  const askTime = useRef<string | null>(null);
  /** The alert Atlas told last, until something else was asked. */
  const told = useRef<{ ip: string | null; project?: string; to?: string } | null>(null);
  /** An app that Atlas asks about before it builds. The answers stay on this computer. */
  const draft = useRef<Draft | null>(null);
  /** An order that names a document, while Atlas asks which one is meant. */
  const papers = useRef<{ order: Held; list: DocumentRecord[] } | null>(null);
  /** A question back about a coding order. What is said next is the answer to it. */
  const asked = useRef<{ said: string; question: string } | null>(null);
  const codeNext = useRef<CodeWork | null>(null); // a corrected coding task
  const pc = useRef<ComputerInfo | null>(null); // what this computer offers
  const looking = useRef(false);
  const goingDown = useRef(0); // until then "cancel" means the shutdown
  const files = useRef<{ list: FoundFile[]; then?: "open" | "recycle" } | null>(null); // "the second one"
  const next = useRef<ProjectWish | null>(null); // a corrected change
  /** Several orders, one after the other. A question in between is answered first; a mistake stops the rest. */
  const todo = useRef<{ steps: string[]; at: number } | null>(null);
  const left = useRef<string[]>([]); // what an interruption or a mistake left over, for "go on"
  const afterBuild = useRef<{ id: string; steps: string[] } | null>(null); // goes on when the app is ready
  const [plan, setPlan] = useState<{ steps: string[]; at: number } | null>(null); // the same, for the screen
  const chosen = useRef<FoundFile | null>(null); // the file that was found last: "make a dashboard from it"
  const about = useAbout(me.id);
  const lastResp = useRef<AskResponse | null>(null);
  const book = useNotebook(me.id);
  const news = useNews();
  /** Something that waits for a yes. With `until` (the computer) only a clear yes as the very next words counts, for a short
   *  time. With `voice` (an app) a spoken yes is enough, and `more` takes a correction; without it
   *  (block an address, delete the notes) only the button counts. `go`: the yes leads to more questions, not to a last word. */
  const [pending, setPendingState] = useState<{ label: string; run: () => Promise<string>; go?: (mine: number) => Promise<void>; voice?: boolean; until?: number; /** Only a clear yes counts, and only until then. */ clearUntil?: number; /** Why it must be clear, when it is not code. */ clearWhy?: string; /** "Yes, from my leave document": yes and more words. */ yesAnd?: (words: string) => Held; /** `all`: the sentence with its "no" in front. */ more?: (words: string, all: string) => void; change?: (words: string) => Promise<void> | undefined } | null>(null);
  const pendingRef = useRef(pending);
  /** The ref changes at once: what runs before the next render must not see an old question. */
  const setPending = (p: typeof pending) => {
    pendingRef.current = p;
    setPendingState(p);
  };
  const mainBtn = useRef<HTMLButtonElement>(null);
  const path = useRef(pathname);
  path.current = pathname;

  const voice = useVoice({
    onFinal: (text) => void onHeard(text),
    onUnsure: (text) => void onUnsure(text),
    real: api.local?.voiceSay && linked() ? (text, id, speed, signal) => api.local!.voiceSay!(text, id, speed, { signal }) : undefined,
    onRealWorks: () => setVoiceNote(""),
    onRealFailed: (e) => setVoiceNote(`${e instanceof ApiError && e.message && e.code !== "local_unreachable" ? e.message : "The real voice did not answer."} Atlas speaks with its other voice.`),
  });
  const { state: atlasState } = useAtlasVoice();
  const v = useRef(voice);
  v.current = voice;

  const listen = useCallback((as: "listening" | "waiting" = "listening") => {
    if (!alive.current) return;
    if (typed.current) {
      setPhase("paused");
      const at = document.activeElement; // never pull the cursor out of another field
      if (!v.current.prefs.dictation || !at || at === document.body || box.current?.contains(at)) lineBox.current?.focus();
      return;
    }
    setPhase(as);
    v.current.listen();
  }, []);

  const call = () => v.current.prefs.callMe;
  const who = () => addressOf(call(), me.display_name);

  /** Now the person: news waits for a moment, else they talk to a microphone that closes again. */
  function holdNews() {
    window.clearTimeout(holdTimer.current);
    hold.current = patience.hold > 0;
    if (hold.current)
      holdTimer.current = window.setTimeout(() => {
        hold.current = false;
        if (alive.current) setHeld((n) => n + 1);
      }, patience.hold);
  }

  /** Says it, or shows it when no voice works: an answer never ends in silence. */
  async function aloud(text: string, mine: number) {
    const ok = await v.current.speak(text).catch(() => false);
    if (!ok && alive.current && mine === turn.current) setUnheard(true);
  }

  async function say(text: string, mine: number) {
    if (!alive.current || mine !== turn.current) return;
    lastSaid.current = text;
    cutOff.current = "";
    // Typed: the answers of several orders stay below each other, else only the last one could be read
    const more = typed.current && !!todo.current && todo.current.at > 1;
    setSaying((was) => (more && was ? `${was}\n${text}` : text));
    setBusy("");
    setUnheard(false);
    if (typed.current && v.current.prefs.dictation) {
      setPhase("speaking");
      await aloud(text, mine);
      if (!alive.current || mine !== turn.current) return;
    }
    if (typed.current) {
      await new Promise((r) => setTimeout(r, 0)); // the question that belongs to it is on the screen now
      if (!alive.current || mine !== turn.current) return;
      if (todo.current && !waiting()) return nextStep(mine);
      return listen();
    }
    setPhase("speaking");
    const unwatch = v.current.prefs.talkOver ? ear.current?.watch(() => mine === turn.current && talkedOver(), () => atlasVoiceSounds() || !!window.speechSynthesis?.speaking) : undefined;
    await aloud(text, mine);
    unwatch?.();
    if (!alive.current || mine !== turn.current) return;
    if (todo.current && !waiting()) return nextStep(mine);
    holdNews();
    listen();
  }

  /** Atlas asked something and needs the answer first. */
  const waiting = () => !!(pendingRef.current || draft.current || papers.current || asked.current || files.current || askTime.current || meet.current);
  function nextStep(mine: number): Promise<void> | void {
    const p = todo.current;
    if (!p || p.at >= p.steps.length) {
      todo.current = null;
      setPlan(null);
      if (!typed.current) holdNews(); // the list is done: the person speaks first
      return listen();
    }
    const step = p.steps[p.at];
    todo.current = { ...p, at: p.at + 1 };
    setPlan(todo.current);
    setHeard(step);
    setPhase("thinking");
    return attend(step, mine, true);
  }
  function runSteps(steps: string[], mine: number) {
    setSaying("");
    left.current = [];
    chosen.current = null; // a file from an earlier sentence does not belong to these orders
    todo.current = { steps, at: 0 };
    return nextStep(mine);
  }
  /** Ends a list of orders early. Returns what was not done. */
  function dropSteps(): string[] {
    const p = todo.current;
    todo.current = null;
    setPlan(null);
    const rest = p ? p.steps.slice(p.at) : [];
    if (rest.length) left.current = rest;
    return rest;
  }
  /** After a no, or when something new is said: the rest is gone, also for "go on". */
  function noMore() {
    dropSteps();
    left.current = [];
  }
  /** Something did not work: the orders after it may depend on it, so they are not done. */
  function fail(text: string, mine: number) {
    const rest = dropSteps();
    return say(rest.length ? `${text} So I did not go on with: ${rest.join(", ")}. Say go on if you still want that.` : text, mine);
  }
  /** Would these words alone be an order? Questions about documents are none. */
  function isStep(t: string): boolean {
    const cmd = talkCommand(t, nav);
    if (cmd) return !["no", "repeat", "go-on", "remember-or-ask"].includes(cmd.do);
    return !!(computerWish(withoutLead(t), pc.current) || siteWish(withoutLead(t), sitesNow() ?? []) || projectWish(withoutLead(t), buildsNow().projects ?? []));
  }

  /** Somebody talks while Atlas speaks: be quiet at once and listen. */
  function talkedOver() {
    if (phaseRef.current !== "speaking") return;
    turn.current += 1;
    if (!waiting()) dropSteps();
    cutOff.current = v.current.stopSpeaking();
    cutIn.current = true;
    myTurn.current = true;
    silent.current = 0;
    listen();
  }

  /** The box in this panel and the one on the home screen. */
  const sendSoon = useRef(0);
  useEffect(() => () => window.clearTimeout(sendSoon.current), []);
  function typeIn(text: string) {
    window.clearTimeout(sendSoon.current);
    const q = text.trim().slice(0, MAX_Q);
    if (!q) return;
    if (phaseRef.current === "thinking") askHandler()?.cancel();
    setQuiet(true);
    v.current.cancelListening();
    cutOff.current = v.current.stopSpeaking() || cutOff.current;
    const mine = ++turn.current;
    silent.current = 0;
    setHeard(q);
    setPhase("thinking");
    void attend(q, mine, false);
  }
  useEffect(() => {
    const w = typedNow();
    if (!w) return;
    const t = window.setTimeout(() => {
      typedDone(w.n);
      typeIn(w.text);
    }, 0);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [words]);

  async function command(cmd: TalkCommand, mine: number): Promise<void> {
    const reply = (t: string) => say(courtesy(t, call()), mine);
    const sorry = (t: string) => fail(courtesy(t, call()), mine);
    const plainly = (t: string) => say(t, mine);
    switch (cmd.do) {
      case "stop":
        return onClose();
      case "pause":
        return pause();
      case "no":
        noMore();
        holdOrder(null);
        if (!pendingRef.current) return reply("Okay.");
        setPending(null);
        return reply("Okay, I did nothing.");
      case "security": {
        const checked = await within(refreshAlerts(api), SIDE_MS);
        told.current = null;
        if (!checked) return reply("I could not check the security alerts. Try again in a minute.");
        return plainly(alertsNow().length ? spokenAlerts(alertsNow()) : dry("calm", spokenAlerts([]), call()));
      }
      case "show":
        if (told.current?.project) return openApp(told.current.project, mine);
        setBig(false);
        navigate(told.current?.to ?? "/admin/security");
        return reply(told.current?.to ? "Here it is." : "Here is the Security page.");
      case "block": {
        // "it" is the alert Atlas just told. Else only a single address is clear enough.
        const ips = [...new Set(alertsNow().map((x) => x.ip).filter(Boolean))];
        const ip = told.current ? told.current.ip : ips.length === 1 ? ips[0] : null;
        if (!ip) return reply(told.current ? "That alert has no address to block. Say show me." : ips.length ? "There is more than one address. Choose it on the Security page. Say show me." : "There is no address to block right now.");
        setPending({ label: `Block the address ${ip} for 24 hours?`, run: async () => (await api.ai.blockAddress(ip, 24), "Blocked for 24 hours. You can undo it on the Security page.") });
        return reply("Other people behind the same address would be blocked too. Press Yes on the screen if you are sure.");
      }
      case "remind": {
        const before = askTime.current;
        askTime.current = null;
        let r = parseReminder(cmd.text);
        // only the time was missing before: "in ten minutes" now completes the first sentence
        if (r && before && r.what === "your reminder") r = { ...r, what: before };
        if (!r) {
          if (!before) askTime.current = cmd.text.replace(/^.*?\bremind me\b\s*(to|about|that)?\s*/i, "").slice(0, 200) || "your reminder";
          return reply(before ? "I still did not understand the time. Say the whole sentence again, starting with remind me." : "I did not understand the time. Say when, for example: in ten minutes. Or: on Friday at 9.");
        }
        if (!book.addReminder({ what: r.what, at: r.at })) return reply("Your reminder list is full. Delete some first.");
        if (!book.kept()) return reply(`Your browser did not let me save that. I will only remind you ${formatWhen(r.at)} if this page stays open.`);
        return reply(`Okay. I will remind you ${formatWhen(r.at)}: ${r.what}. Keep Atlas open for that.${r.guessed ? ` If you mean ${r.guessed === "am" ? "the evening" : "the morning"}, delete it in the list and say the time with ${r.guessed === "am" ? "p m" : "a m"}.` : ""}`);
      }
      case "remember-or-ask":
        return reply("Is that a note or a question? For a note say: note that, and then the words. For a question, leave out the word remember.");
      case "remember":
        if (cmd.text.length < 2) return reply("Say it in one sentence, for example: remember that the audit is on Friday.");
        if (!book.addNote(cmd.text)) return reply("Your notes are full. Delete some first.");
        if (!book.kept()) return reply("Your browser did not let me save that. It is gone when this page closes.");
        return reply("I noted that on this device.");
      case "notes": {
        const all = [...book.notes.map((n) => n.text), ...book.reminders.map((r) => `${formatWhen(r.at)}, ${r.what}`)];
        return reply(all.length ? `You asked me to remember: ${all.slice(0, 8).join(". ")}.` : "I have no notes for you.");
      }
      case "forget":
        setPending({ label: "Delete all your notes and reminders?", run: async () => (book.clear(), book.kept() ? "I forgot everything." : "Your browser did not let me delete them. They can come back when this page is opened again.") });
        return reply("Press Yes on the screen if you are sure.");
      case "open-app": {
        const local = api.local;
        if (!local) return sorry("Atlas Fixer is not set up on this computer.");
        const no = await local.openApp(cmd.name).then(() => "", async (e: unknown) => {
          if (!(e instanceof ApiError) || e.code !== "not_allowed") return e instanceof ApiError ? e.message : "I could not open that.";
          const names = await local.apps().catch(() => [] as string[]);
          return names.length ? `${cmd.name} is not on your list. I can open: ${names.slice(0, 6).join(", ")}.` : "Your list of programs is empty. The guide shows how to add one.";
        });
        return no ? sorry(no) : reply(`Opening ${cmd.name}.`);
      }
      case "briefing":
        return plainly(await soon(api.ai.briefing()).then((b) => (alertsNow().length ? `${spokenAlerts(alertsNow())} ` : "") + (spokenBriefing(b) === "Nothing needs your attention." ? dry("nothing", spokenBriefing(b), call()) : spokenBriefing(b)), () => "I could not load the briefing. Try again in a minute."));
      case "stats":
        return plainly(await soon(api.ai.adminStats(7)).then(spokenStats, () => "I could not load the numbers. Try again in a minute."));
      case "documents":
        return reply(await soon(api.ai.briefing()).then((b) => `Atlas answers from ${b.documents === 1 ? "1 document" : `${b.documents} documents`}.`, () => "I could not count the documents. Try again in a minute."));
      case "repeat":
        return plainly(lastSaid.current || "I have not said anything yet.");
      case "full":
        return plainly(lastResp.current?.answer ? cleanForSpeech(lastResp.current.answer) : "There is no answer to read yet.");
      case "sources":
        return plainly(spokenSources(lastResp.current));
      case "help":
        return plainly(HELP);
      case "go-on": {
        const rest = cutOff.current;
        const more = left.current;
        left.current = [];
        const kept = heldOrder(me.id);
        if (kept && rest) {
          left.current = more;
          return plainly(rest);
        }
        if (kept) {
          if (more.length) todo.current = { steps: more, at: 0 }; // first the app, then what was said after it
          return onOrder(kept, mine);
        }
        if (more.length) {
          if (!rest) return runSteps(more, mine);
          todo.current = { steps: more, at: 0 }; // first the rest of the sentence, then the other orders
        }
        return rest ? plainly(rest) : reply("There is nothing left to say.");
      }
      case "full-screen":
        setBig(true);
        return reply("Full screen.");
      case "small":
        setBig(false);
        return reply("As before.");
      case "build":
        return onOrder({ user: me.id, wish: { title: cmd.title, what: cmd.what, server: cmd.server }, from: cmd.from ?? null, tech: cmd.tech ?? "" }, mine);
      case "my-app": {
        // Asked for an app that exists or is being made: its progress, or an offer to open it. Never a new build.
        if (linked()) await within(refreshProjects(api), 3000);
        if (mine !== turn.current || !alive.current) return;
        const b = buildsNow();
        const same = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "") === cmd.name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
        const app = cmd.name ? b.projects?.find((p) => same(p.title) || same(p.name)) : undefined;
        if (b.building && (!app || same(b.building.title))) return reply(`${progress(b.building)} I will tell you when it is ready.`);
        // After a failed build "the dashboard" is that one: say why, and offer no older app in its place
        const found = app ?? (cmd.name || b.failed ? undefined : b.projects?.[0]);
        if (!found) return plainly(b.failed || (cmd.name ? `I found no app called ${cmd.name}. Say: my apps.` : "I have not built anything yet."));
        told.current = { ip: null, project: found.name };
        setPending({ voice: true, label: `Open “${found.title}”?`, run: async () => (await api.local!.openProject!(found.name), `Opening ${found.title}.`) });
        return reply(`${found.title} is ready. Shall I open it?`);
      }
      case "projects": {
        const no = await whyNotBuild(api);
        const all = buildsNow().projects;
        if (!all) return reply(no);
        return plainly(all.length ? `You have ${all.length === 1 ? "one app" : `${all.length} apps`}: ${all.slice(0, 6).map((p) => p.title).join(", ")}. Say open, and the name.` : "I have not built anything yet. Say: build me a sales dashboard.");
      }
      case "build-status": {
        const b = buildsNow();
        if (b.building) return reply(progress(b.building));
        const last = b.failed ? null : b.projects?.[0];
        if (last) told.current = { ip: null, project: last.name };
        return plainly(b.failed || (last ? `Nothing is being built. The last one is ${last.title}. ${checkedLine(last.checks, last.problems)} Say open it.` : "Nothing is being built."));
      }
      case "build-stop":
        if (!buildsNow().building) return reply("Nothing is being built.");
        afterBuild.current = null;
        setBusy("Stopping the build");
        return reply(await stopBuild(api).then((is) => ({ stopped: "I stopped. Nothing was saved on this computer.", finished: "It had already ended before I could stop it.", asked: "I asked it to stop. It has not confirmed that yet. Ask me again in a minute: is it ready?" })[is], () => "I got no clear answer, so I cannot say that it stopped. Try the button on the home screen."));
      case "about": {
        const l = about.likes.map((x) => x.text);
        return reply(l.length ? `You told me: ${l.slice(0, 8).join(". ")}.` : "You told me no preferences yet. Say, for example: I prefer charts in rupees.");
      }
      case "prefer":
        if (!about.addLike(cmd.text)) return reply("I know enough preferences. Delete one on the home screen first.");
        return reply("I will keep that in mind when I build something for you. You see it on the home screen.");
      case "routines":
        return plainly(about.routines.length ? `You have ${about.routines.length === 1 ? "one routine" : `${about.routines.length} routines`}. ${about.routines.slice(0, 5).map((r) => `When you say ${r.phrase}: ${r.steps.join(", ")}`).join(". ")}.` : "You have no routines yet. Say, for example: when I say good night, lock my computer.");
      case "watch":
        if (!api.local?.addSite) return sorry("Atlas Fixer is not set up on this computer.");
        return api.local.addSite(cmd.name, cmd.url).then(
          async (list) => {
            takeSites(list);
            const now = await checkSites(api, cmd.name).catch(() => []);
            return reply(`I watch ${cmd.name} from now on. ${spokenSites(now.filter((s) => s.name === cmd.name))}`);
          },
          (e: unknown) => sorry(e instanceof ApiError && e.message && e.code !== "local_unreachable" ? e.message : "Atlas Fixer does not answer. Start it on this computer."),
        );
      case "unwatch": {
        const hit = siteWish(`check ${cmd.text}`, sitesNow() ?? []);
        if (!hit || hit === "all" || "unknown" in hit || !api.local?.removeSite) return reply(`I do not watch ${cmd.text}.`);
        const list = await api.local.removeSite(hit.name).catch((e: unknown) => (e instanceof ApiError && e.message && e.code !== "local_unreachable" ? e.message : "Atlas Fixer does not answer, so I still watch it."));
        if (typeof list === "string") return sorry(list);
        takeSites(list);
        return reply(`I stopped watching ${hit.name}.`);
      }
      case "drop-routine": {
        const r = about.routines.find((x) => x.phrase === phraseOf(cmd.text));
        if (!r) return reply(`I know no routine called ${cmd.text}.`);
        setPending({ voice: true, label: `Delete the routine “${r.phrase}”?`, run: async () => (about.remove(r.id), "Deleted.") });
        return reply(`Shall I delete the routine ${r.phrase}?`);
      }
      case "tasks": {
        setBusy("Working on your tasks");
        const r = await api.ai.askTasks(cmd.text.slice(0, MAX_Q), todayIso()).catch((e: unknown) => tasksOff(e) ?? (e instanceof ApiError && e.message ? e.message : "I could not reach your tasks. Look at your list before you say it again."));
        tasksChanged(); // the Tasks page can be open behind this window. Also after Stop and after an error: the server may have done it
        if (mine !== turn.current || !alive.current) return;
        setBusy("");
        if (typeof r === "string") return sorry(r);
        const lines = replyLines(r);
        if (r.confirm.length) {
          const what = r.confirm.map((t) => t.title).join(", ");
          const n = r.confirm.length;
          setPending({
            voice: true,
            clearUntil: Date.now() + 60_000,
            clearWhy: "Deleting cannot be undone",
            label: `Delete ${n === 1 ? "the task" : `these ${n} tasks`}: ${what}?`,
            run: async () => {
              await deleteTasks(api, r.confirm).finally(tasksChanged);
              return n === 1 ? "Deleted." : `Deleted ${n} tasks.`;
            },
          });
          return reply([...lines, `Shall I delete ${n === 1 ? what : `these ${n} tasks: ${what}`}?`].join(" "));
        }
        const shown = r.trouble ? [] : (r.tasks ?? []);
        const more = shown.length > 5 ? [`And ${shown.length - 5} more on the Tasks page.`] : [];
        return (r.trouble && !r.actions.length ? sorry : reply)([...lines, ...shown.slice(0, 5).map((t) => `${taskWords(t)}.`), ...more].join(" "));
      }
      case "today": {
        const end = new Date().setHours(24, 0, 0, 0);
        const due = book.reminders.filter((r) => r.at < end);
        const day = linked() && api.local?.day ? await within(api.local.day(false), 25_000) : null;
        const cal = day ? spokenDay(day) : "";
        if (cal) return plainly(`${cal}${due.length ? ` Reminders: ${due.slice(0, 8).map((r) => `${r.what}, ${formatWhen(r.at)}`).join(". ")}.` : ""}`);
        return reply(due.length ? `Today: ${due.slice(0, 8).map((r) => `${r.what}, ${formatWhen(r.at)}`).join(". ")}.` : "You have no reminders for today.");
      }
      case "tomorrow": {
        if (!linked() || !api.local?.day) return sorry("For that Atlas Fixer must run on your computer.");
        const day = await api.local.day(true).catch((e: unknown) => (e instanceof ApiError && e.message ? e.message : "I could not read your calendar."));
        if (typeof day === "string") return sorry(day);
        return plainly(day.on ? spokenDay(day, true) : "I do not know your calendar yet. At the computer, run: python -m atlas_fixer calendar add.");
      }
      case "look": {
        const local = api.local;
        if (!local?.askScreen) return sorry("Atlas Fixer is not set up on this computer.");
        setPending({ until: Date.now() + 30_000, label: "Send one picture of your screen to Claude?", run: () => {
          looking.current = true; // the person goes to another window now: that must not end this
          return local.askScreen!(cmd.text, true).finally(() => (looking.current = false));
        } });
        return plainly("I will send one picture of your screen to Claude. Close what is private first. After your yes you have four seconds to bring the right window to the front. Shall I?");
      }
      case "type": {
        const local = api.local;
        if (!cmd.where) return reply("Where? Say it like this: type hello team in Word.");
        if (!local?.typeText) return sorry("Atlas Fixer is not set up on this computer.");
        setPending({ until: Date.now() + 30_000, label: `Type this in ${cmd.where}: “${cmd.text}”`, run: () => local.typeText!(cmd.text, cmd.where, true) });
        return plainly(`I will type this in ${cmd.where}: ${cmd.text.slice(0, 200)}. Shall I?`);
      }
      case "mail": {
        const local = api.local;
        if (!cmd.text) return reply("Say it in one sentence, for example: write a mail to Raj that the report comes tomorrow.");
        if (!local?.draftMail) return sorry("Atlas Fixer is not set up on this computer.");
        setBusy("Writing the mail");
        setPhase("thinking");
        const to = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.exec(cmd.text)?.[0] ?? "";
        const d = await local.draftMail(cmd.text).catch((e: unknown) => (e instanceof ApiError && e.message ? (e.code === "local_unreachable" ? "Atlas Fixer does not answer. Start it on this computer." : e.message) : "That did not work."));
        if (mine !== turn.current || !alive.current) return;
        if (typeof d === "string") return sorry(d);
        setPending({
          voice: true,
          label: `${d.subject}\n\n${d.text}`,
          run: async () => {
            window.open(`mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(d.subject)}&body=${encodeURIComponent(d.text.replace(/\r?\n/g, "\r\n"))}`, "_self");
            return "I asked your browser to open it in your mail program. Nothing is sent: read it, then send it yourself.";
          },
        });
        if (typed.current) return plainly("Here is the mail. Shall I open it in your mail program?");
        return plainly(`${d.subject}. ${d.text.replace(/\s+/g, " ").slice(0, 500)} Shall I open it in your mail program?`);
      }
      case "repairs":
        if (api.local?.pilot && linked()) await within(refreshPilot(api), 3000);
        return plainly(spokenPilot(pilotNow()));
      case "lookup":
      case "database":
      case "account":
      case "backup": {
        const local = api.local;
        if (!linked() || viaServer()) return sorry("For that, Atlas Fixer must run on this computer.");
        if (!local?.lookup) return sorry("This Atlas Fixer is too old for that. Update it, then start it again.");
        setBusy({ lookup: "Looking on the internet", database: "Asking the database", account: "Reading", backup: "Making a copy of the database" }[cmd.do]);
        setPhase("thinking");
        const work = async (): Promise<string> => {
          if (cmd.do === "lookup") return (await local.lookup!(cmd.text)).say;
          if (cmd.do === "backup") return (await local.backupNow!(), "The copy of the database is made and checked.");
          if (cmd.do === "database") {
            const a = await local.askDatabase!(cmd.text);
            const first = a.table.length > 1 || a.columns.length > 1 ? a.table.slice(0, 5).map((r) => r.join(", ")).join(". ") : "";
            return `${a.say} ${first}`.trim();
          }
          if (cmd.do === "account" && cmd.text === "deploys") {
            const on = (await local.accounts!()).filter((a) => a.on && (a.id === "render" || a.id === "vercel"));
            if (!on.length) return "Neither Render nor Vercel is connected. Say open my accounts.";
            return (await Promise.all(on.map((a) => local.readAccount!(a.id).then((r) => r.say, (e: unknown) => `${a.name}: ${e instanceof ApiError && e.message ? e.message : "it did not answer."}`)))).join(" ");
          }
          const r = await local.readAccount!((cmd as { text: string }).text);
          return `${r.say} ${r.rows.slice(0, 5).map((x) => (x.note && cmd.do === "account" && cmd.text === "gmail" ? `${x.title}, from ${x.note.replace(/\s*<[^>]*>/, "")}` : x.title)).join(". ")}`.trim();
        };
        const out = await work().catch((e: unknown) => ({ bad: e instanceof ApiError && e.message ? e.message : "That did not work." }));
        if (mine !== turn.current || !alive.current) return;
        return typeof out === "string" ? plainly(out) : sorry(out.bad);
      }
      case "hub":
        setBig(false);
        openHub(cmd.tab);
        return reply("It is on the screen.");
      case "meeting": {
        const m = parseMeeting(cmd.text);
        if (m) return onMeeting(m);
        meet.current = cmd.text; // the answer to "when" belongs to it, and stays here too
        return reply("When? Say, for example: tomorrow at 4 for 30 minutes.");
      }
      case "call-me":
        v.current.setPrefs({ callMe: cmd.as });
        await new Promise((r) => setTimeout(r, 0));
        return reply(cmd.as === "none" ? "Okay, no titles." : "Of course.");
      case "new-chat":
        onNewChat();
        return reply(dry("new-chat", "New chat.", call()));
      case "go":
        setBig(false); // else the page opens behind the full screen
        navigate(cmd.to);
        return reply(`Opening ${cmd.label}.`);
      case "theme":
        onTheme(cmd.theme);
        return reply(dry(cmd.theme, cmd.theme === "dark" ? "Dark mode." : "Light mode.", call()));
      case "slower":
      case "faster": {
        const rate = Math.min(1.6, Math.max(0.6, round(v.current.prefs.rate + (cmd.do === "faster" ? 0.2 : -0.2))));
        v.current.setPrefs({ rate });
        await new Promise((r) => setTimeout(r, 0)); // speak() reads the new speed after this render
        return plainly(dry(cmd.do, "Is this better?", call()));
      }
      case "british": {
        if (atlasVoiceSupported()) {
          v.current.setPrefs({ engine: "atlas" });
          void loadAtlasVoice(true);
          await new Promise((r) => setTimeout(r, 0));
          return reply("At your service.");
        }
        const b = britishVoice(v.current.voices);
        if (!b) return reply("This browser has no British voice. Edge has the most voices.");
        v.current.setPrefs({ voiceURI: b.voiceURI });
        await new Promise((r) => setTimeout(r, 0));
        return reply("At your service.");
      }
      case "time":
        return reply(`It is ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`);
      case "date":
        return reply(`Today is ${new Date().toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}.`);
      case "wake-on":
        setWake(true);
        return reply("I will wait. Say hey Atlas when you need me.");
      case "wake-off":
        setWake(false);
        return reply("Okay.");
      case "search-all":
      case "search-in": {
        const h = await onAskPage();
        if (!h) return reply("The Ask page did not open.");
        if (cmd.do !== "search-in") {
          h.searchIn(null);
          return reply("Searching all documents.");
        }
        const title = h.searchIn(cmd.name);
        return title ? reply(`Searching only in ${title}.`) : sorry(`I found no single document called ${cmd.name}.`);
      }
    }
  }

  const openApp = (name: string, mine: number): Promise<void> =>
    api.local!.openProject!(name).then(
      () => say(courtesy(`Opening ${buildsNow().projects?.find((p) => p.name === name)?.title ?? "it"}.`, call()), mine),
      (e: unknown) => fail(e instanceof ApiError && e.message ? e.message : "I could not open it.", mine),
    );
  /** Each build gets a chat of its own, with its progress and its result in it. */
  function buildChat(buildId: string, title: string) {
    const chat = chats.startChat(title, true);
    chats.add(chat, { kind: "build", id: newId(), buildId, title });
    setBig(false); // the chat is on the page
    navigate("/ask");
  }
  /** What Atlas says when a build has begun. Orders that came after it wait until the app is ready. */
  function begun(text: string): string {
    const rest = dropSteps();
    left.current = [];
    afterBuild.current = rest.length ? { id: buildsNow().building?.id ?? "", steps: rest } : null;
    // Through the server (a phone) the chat gets the step and the minutes, not the files
    const said = viaServer() ? text.replace("each step and file", "the step and the minutes") : text;
    return rest.length ? `${said} Then I go on with: ${rest.join(", ")}. Keep Talk open for that.` : said;
  }

  async function onSites(w: NonNullable<ReturnType<typeof siteWish>>, mine: number): Promise<void> {
    if (!api.local?.checkSites) return fail("Atlas Fixer is not set up on this computer.", mine);
    if (w !== "all" && "unknown" in w) return say(`I do not watch ${w.unknown}. Say watch, and its address.`, mine);
    setBusy("Looking at your sites");
    setPhase("thinking");
    try {
      const list = await checkSites(api, w === "all" ? undefined : w.name);
      if (list.some((s) => s.up === false)) told.current = { ip: null, to: "/ask" };
      return say(courtesy(spokenSites(w === "all" ? list : list.filter((s) => s.name === w.name)), call()), mine);
    } catch (e) {
      return fail(e instanceof ApiError && e.status === 404 ? "Your Atlas Fixer is too old for this. Update it, then start it again." : e instanceof ApiError && e.message && e.status === 403 && e.code !== "local_token" ? e.message : "Atlas Fixer does not answer. Start it on this computer.", mine);
    }
  }

  /** "Build me ...": can it be built now, from which document, and then the questions. */
  async function onOrder(o: Held, mine: number): Promise<void> {
    const no = await whyNotBuild(api);
    if (mine !== turn.current || !alive.current) return;
    if (no) {
      if (buildsNow().building) return fail(courtesy(no, call()), mine);
      holdOrder(o);
      return fail(courtesy(`${no} I kept your order. When that is done, say: go on.`, call()), mine);
    }
    holdOrder(null);
    if (!o.from) return toDraft(o, undefined, mine);
    if (viaServer()) return fail("From here I cannot send a document to your computer. Say it again at the computer.", mine);
    setBusy("Looking for the document");
    setPhase("thinking");
    const docs = await soon(api.ai.listDocuments()).catch(() => null);
    if (mine !== turn.current || !alive.current) return;
    if (!docs) return fail("I could not open the list of documents, so I built nothing. Try again in a minute.", mine);
    const hit = pickDocument(docs, o.from, `${o.wish.title} ${o.wish.what}`, askHandler()?.chosen?.() ?? null);
    if (hit.one) return fromDocument(o, hit.one, mine);
    if (!hit.ask?.length) return fail("There is no document that I can read yet. Upload it on the Documents page, then say it again.", mine);
    papers.current = { order: o, list: hit.ask.slice(0, 8) };
    return whichPaper(mine);
  }
  const whichPaper = (mine: number) => say(`Which document should I use? ${papers.current!.list.map((d) => d.title).join(". ")}. Say its name, or: the first one.`, mine);
  async function fromDocument(o: Held, d: DocumentRecord, mine: number): Promise<void> {
    setBusy(`Reading ${d.title}`);
    setPhase("thinking");
    const paper = await soon(readPaper(api, d)).catch(() => null);
    if (mine !== turn.current || !alive.current) return;
    if (!paper) return fail(`I could not read ${d.title}, so I built nothing.`, mine);
    return toDraft(o, paper, mine);
  }
  async function toDraft(o: Held, document: Draft["document"], mine: number): Promise<void> {
    // A file that was found just before: in the same sentence, or when the words point to it
    const file = !document && chosen.current && (todo.current || meansFile(o.wish.what)) ? chosen.current : null;
    chosen.current = null;
    const columns = file ? ((await api.local?.fileColumns?.(file.id).catch(() => [])) ?? []) : [];
    if (mine !== turn.current || !alive.current) return;
    draft.current = { ...newDraft(o.wish, file ? { ...file, columns } : undefined, document), ...(o.tech ? { tech: o.tech } : {}), ...(o.wish.server ? { server: true } : {}) };
    return askNext(mine);
  }
  /** It sounds like an order, but a part was misheard or is missing. */
  function isItAnOrder(o: Held, mine: number): Promise<void> {
    if (!o.wish.title) return onOrder(o, mine); // it asks "What should I build?"
    const label = `Do you want me to build “${o.wish.title}”${o.from ? ` from ${o.from.replace(/^my\b/i, "your")}` : ""}?`;
    const yesAnd = (words: string): Held => {
      const c = correctTech(words, o.tech);
      const from = readOrder(`build me an app ${c.rest}`)?.from;
      const wish = { ...o.wish, server: o.wish.server || c.server };
      return from ? { ...o, tech: c.tech, from, wish } : { ...o, tech: c.tech, wish: { ...wish, what: [o.wish.what, c.rest].filter(Boolean).join(". ") } };
    };
    setPending({ voice: true, label, run: async () => "", go: (now) => onOrder(o, now), yesAnd });
    return say(label, mine);
  }

  /** Where an Angular or React app is built. Asked before the plan, so that the person hears where the code goes. */
  async function buildPlace(): Promise<BuildPlace> {
    if (!api.local?.buildPlace) return { ready: false, repo: "", why: "This Atlas Fixer is too old for that." };
    setBusy("Looking at GitHub");
    setPhase("thinking");
    const at = await within(api.local.buildPlace(), 20_000);
    setBusy("");
    return at ?? { ready: false, repo: "", why: "Atlas Fixer is too old for that, or GitHub does not answer." };
  }
  /** The next question about a new app, or the plan with a Yes button. */
  async function askNext(mine: number): Promise<void> {
    const d = draft.current!;
    if (d.next !== "yes") return say(QUESTIONS[d.next], mine);
    const stack = d.tech ? STACKS[d.tech] : undefined;
    const place = stack ? await buildPlace() : null;
    if (mine !== turn.current || !alive.current) return; // stopped, or something else was said
    draft.current = null;
    const likes = likesLine(me.id);
    const paper = d.document;
    const there = stack && place?.ready ? { stack, upload: place.repo } : null;
    const noServer = d.server ? "I cannot build the server part (.NET, Java or a database): the app runs in the browser only, without a server" : "";
    const kind = there
      ? `It will be a real ${d.tech} app. Its code${paper ? ", with facts of your document," : ""} goes to the private GitHub repository ${there.upload}, where GitHub tests and builds it. ${place!.why ? `${place!.why} ` : ""}${d.file || /\b(?:own file|excel|xlsx?|csv)\b/i.test(d.data) ? "It can open CSV files, not Excel files. " : ""}To keep everything on this computer, say: a simple page`
      : d.tech
        ? `It will not be in ${d.tech}: ${(place?.why || "I can build Angular, React, or a simple page").replace(/[.\s]+$/, "")}. I build a simple page that opens without installing anything`
        : "";
    const how = [noServer, kind].filter(Boolean).join(". ");
    setPending({
      voice: true,
      more: (words, all) => {
        const c = correctTech(!SIMPLE.test(words) && SIMPLE.test(all) ? all : words, d.tech ?? ""); // "no GitHub": its "no" is only in `all`
        draft.current = { ...d, tech: c.tech, server: d.server || c.server, extra: [d.extra, c.rest].filter(Boolean).join(". ").slice(0, 1000) };
      },
      label: `Build “${d.title}”${there ? "" : " on this computer"}? ${[d.what, how, d.data ? `Data: ${d.data}` : paper ? `Made from ${paper.part ? "the first part of " : ""}your document “${paper.title}”. That text goes to the AI that Atlas Fixer uses: Claude gets it over the internet, a local model keeps it on this computer` : d.file ? `For your file ${d.file.name}. From it the AI gets the name and ${d.file.columns?.length ? `only these words: ${d.file.columns.join("; ")}` : "nothing else"}` : "Starts with example data", d.extra, likes && "Your preferences are used too"].filter(Boolean).join(". ")}.`.replace(/\.\.$/, "."),
      run: async () => {
        const id = await startBuild(api, { title: d.title, what: d.what, data: d.data, extra: [d.extra, likes].filter(Boolean).join(". ").slice(0, 1000), ...(d.file ? { file: d.file.id } : {}), ...(paper ? { document: paper.text, document_title: paper.title.slice(0, 300) } : {}), ...there }, d.title);
        buildChat(id, d.title);
        return begun("I have started. The new chat shows each step and file. I will tell you when it is ready.");
      },
    });
    return say(`Here is the plan for ${d.title}: ${d.what.slice(0, 160)}${d.extra ? `. Also: ${d.extra.slice(0, 160)}` : ""}. ${d.file ? `It is made for your file ${d.file.name}. ${d.file.columns?.length ? "The A I gets only its column names. They are on the screen." : "I found no column names in it."} ` : ""}${paper ? `It is made from ${paper.part ? "the first part of " : ""}your document ${paper.title}. ` : ""}${how ? `${how}. ` : ""}Shall I build it?`, mine);
  }

  /** While something takes a while, Atlas says so instead of being silent. Call the result when it is there: it ends the lines and waits for the one being said. */
  function meanwhile(mine: number): () => Promise<unknown> {
    let moment: Promise<unknown> = Promise.resolve();
    const still = () => mine === turn.current && phaseRef.current === "thinking";
    const tell = (text: string) => {
      if (still() && !readsOnly()) moment = moment.then(() => (still() ? v.current.speak(text).catch(() => false) : undefined));
    };
    const slow = window.setTimeout(() => {
      if (waited.current === mine) return; // said once already for this question
      waited.current = mine;
      tell(waitLine(call()));
    }, patience.wait);
    const again = window.setInterval(() => tell("This takes longer than usual. I am still looking."), patience.again);
    return () => {
      window.clearTimeout(slow);
      window.clearInterval(again);
      return moment;
    };
  }

  /** Free words. "done": dealt with here. "ask": a question for the documents. "unknown": no AI could tell. `reply`: the answer to a question of Atlas. */
  async function onWork(words: string, mine: number, reply?: { said: string; question: string }, reserve = false, forPc = false): Promise<"done" | "ask" | "unknown"> {
    setBusy("Working out what you want");
    setPhase("thinking");
    const quiet = meanwhile(mine);
    const u = await understand(api, words);
    await quiet();
    if (mine !== turn.current || !alive.current) return "done"; // stopped meanwhile
    setBusy("");
    if ("no" in u) {
      // `reserve`: the word rules have an order to fall back on, when no AI could tell
      if (!reply && u.code !== "secret" && !u.sure && (reserve || !soundsLikeCode(words))) return "unknown";
      // The order is still there and the person can answer once more. Not when the program for it is missing: then the next sentence is a new one
      if (reply && !u.sure && !["off", "phone", "old"].includes(u.code)) asked.current = reply;
      await fail(u.no, mine); // never a line from a document as the answer to a coding order
      return "done";
    }
    switch (u.do) {
      case "ask":
        return "ask";
      case "command": {
        const c = fromAi(u, nav, words);
        if (!c) return "ask";
        if (forPc && c.do === "open-app") return "unknown"; // control of the computer opens it, not only the own list
        await command(c, mine);
        return "done";
      }
      case "question":
        asked.current = { said: words, question: u.question };
        await say(u.question, mine);
        return "done";
      case "build": {
        const own = words.replace(/^You asked me: .*$/gm, ""); // "Angular or React?" was Atlas, not the person
        await onOrder({ user: me.id, wish: { title: u.title, what: u.what, server: u.server ?? serverInTalk(words) }, from: u.from && !noDocument(u.from) ? u.from : null, tech: u.tech || techInTalk(own) }, mine);
        return "done";
      }
      case "change": {
        if (!buildsNow().projects) await within(refreshProjects(api), 3000);
        if (mine !== turn.current || !alive.current) return "done";
        const project = buildsNow().projects?.find((p) => p.name === u.project);
        await (project ? ownApp({ do: "change", project, change: u.what.replace(/[.\s]+$/, "") }, mine) : fail("I found no app with that name. Say: my apps.", mine));
        return "done";
      }
      case "code":
        await onCode(u, mine);
        return "done";
    }
  }
  /** A coding task in a project: the plan, a Yes, then the job in the chat. The change is read and approved there, as always. */
  function onCode(w: CodeWork, mine: number): Promise<void> {
    const repo = w.repo;
    if (!repo) return fail("I know none of your projects yet. Choose Code on the Ask page, write the address of the project there and start the first task. After that you can say it here.", mine);
    const full = repo.slice("https://github.com/".length);
    const task = w.what.replace(/[.\s]+$/, "");
    setPending({
      voice: true,
      clearUntil: Date.now() + 5 * 60_000,
      more: (words) => void (codeNext.current = { ...w, what: `${w.what.replace(/[.\s]+$/, "")}. ${words}`.slice(0, 2000) }),
      label: `Do this in ${full}${w.branch ? `, branch ${w.branch}` : ""}? ${task}. Atlas Fixer runs the tests of this project on this computer: say yes only when you trust it. You see the change first, and nothing is pushed before you approve it.`,
      run: async () => {
        setBig(false); // the job is on the page
        const h = await onAskPage();
        if (!h?.code) return "The Ask page did not open, so I started nothing.";
        const no = await h.code({ task: w.what, repo, branch: w.branch });
        if (no) throw new ApiError({ status: 0, code: "not_begun", message: `I started nothing. ${no}` });
        return "I have started. You see every step in the chat. When the change is ready, read it there and approve it. Nothing is pushed before that.";
      },
    });
    return say(`In ${full} I will do this: ${task.slice(0, 240)}${task.length > 240 ? ". The rest is on the screen" : ""}. Its tests run on this computer, so say yes only if you trust it. Shall I start?`, mine);
  }

  async function ownApp(w: ProjectWish, mine: number): Promise<void> {
    if (w.do === "open") return openApp(w.project.name, mine);
    const no = await whyNotBuild(api);
    if (mine !== turn.current || !alive.current) return; // something else was said meanwhile: this plan must not take its place
    if (no) return fail(no, mine);
    if (w.do === "undo") {
      setPending({
        voice: true,
        more: () => void (next.current = w), // anything else: ask again
        label: `Go back to the version of “${w.project.title}” before the last change?`,
        run: async () => (await api.local!.undoProject!(w.project.name), await refreshProjects(api).catch(() => {}), `${w.project.title} is as it was before.`),
      });
      return say(`Shall I go back to the version of ${w.project.title} before the last change?`, mine);
    }
    const place = w.project.stack ? await buildPlace() : null;
    if (mine !== turn.current || !alive.current) return;
    if (place && !place.ready) return fail(`${w.project.title} is built on GitHub, and that is not possible now. ${place.why}`, mine);
    const how = place ? ` Its code goes to the private GitHub repository ${place.repo} again.` : "";
    setPending({
      voice: true,
      more: (words) => void (next.current = { ...w, change: `${w.change}. ${words}`.slice(0, 2000) }),
      label: `Change “${w.project.title}”? ${w.change}.${how} The version before is kept.`,
      run: async () => (buildChat(await startBuild(api, { project: w.project.name, change: w.change, ...(place ? { upload: place.repo } : {}) }, w.project.title), w.project.title), begun("I have started. The new chat shows each step and file. I will tell you when it is ready.")),
    });
    return say(`I will change ${w.project.title}: ${w.change.slice(0, 200)}.${how} Shall I?`, mine);
  }

  /** Something for this computer: at once, or after a yes when unsaved work could be lost. */
  async function onComputer(w: ComputerWish, mine: number): Promise<void> {
    const local = api.local;
    if (!local?.computerDo) return fail("Atlas Fixer is not set up on this computer.", mine);
    setBusy("Working on this computer");
    setPhase("thinking");
    const run = (action: ComputerWish["action"], name: string, yes = false) => local.computerDo!(action, name, yes);
    const failed = (e: unknown) => (e instanceof ApiError && e.message ? (e.code === "local_unreachable" ? "Atlas Fixer does not answer. Start it on this computer." : e.message) : "That did not work.");
    if (!pc.current?.on && local.computer) pc.current = await within(local.computer(), 3000); // it may have been switched on a moment ago
    if (mine !== turn.current || !alive.current) return; // stopped meanwhile
    if (pc.current && !pc.current.on) return fail("Control of this computer is off. The guide shows how to switch it on, at the computer.", mine);
    if (w.ask) {
      setPending({
        until: Date.now() + 30_000,
        label: w.ask,
        run: () =>
          run(w.action, w.name, true).then((r) => {
            if (w.action === "shutdown" || w.action === "restart") goingDown.current = Date.now() + 32_000;
            return r.say;
          }),
      });
      return say(w.ask, mine);
    }
    try {
      const r = await run(w.action, w.name);
      if (w.action === "cancel-shutdown") goingDown.current = 0;
      if (mine !== turn.current || !alive.current) return; // stopped meanwhile: ask nothing, open nothing
      if (!r.files?.length) return w.action === "find-file" ? fail(r.say, mine) : say(courtesy(r.say, call()), mine);
      if (r.files.length === 1) chosen.current = r.files[0];
      if (r.files.length === 1 && !w.then && todo.current) return say(`I found ${r.files[0].name}, in ${r.files[0].folder}.`, mine);
      if (r.files.length === 1 && w.then) return onFile(r.files[0], w.then, mine);
      files.current = { list: r.files, then: w.then };
      return say(`I found ${r.files.length === 1 ? "one file" : `${r.files.length} files`}: ${r.files.map((f) => `${f.name}, in ${f.folder}`).join(". ")}. Say, for example: the first one.`, mine);
    } catch (e) {
      return fail(failed(e), mine);
    }
  }
  async function onFile(f: FoundFile, then: "open" | "recycle" | undefined, mine: number): Promise<void> {
    if (then === "recycle") return onComputer({ action: "recycle-file", name: f.id, ask: `Move ${f.name} from ${f.folder} to the Recycle Bin?` }, mine);
    return onComputer({ action: "open-file", name: f.id }, mine);
  }

  async function onAskPage() {
    if (path.current !== "/ask") navigate("/ask");
    return waitForAsk();
  }

  /** The browser stopped before it was sure of the words. A question is still answered; a yes or no must be clear. */
  function onUnsure(text: string) {
    if (!alive.current || !["listening", "waiting"].includes(phaseRef.current)) return;
    if (phaseRef.current === "waiting" || !waiting()) return onHeard(text);
    const mine = ++turn.current;
    silent.current = 0;
    return say(courtesy("I did not hear that to the end, so I did nothing.", call()) + " Please say it again.", mine);
  }
  /** Whatever goes wrong on the way, the person is told. Nothing is claimed about what was done. */
  async function attend(q: string, mine: number, own: boolean): Promise<void> {
    try {
      await handle(q, mine, own);
    } catch (e) {
      console.error(e);
      await fail("Something went wrong, so I cannot say that this was done. Please check, then try again.", mine);
    }
  }

  async function onHeard(text: string) {
    const from = phaseRef.current;
    if (!alive.current || (from !== "listening" && from !== "waiting")) return;
    let q = text.trim();
    const called = afterWakeWord(q);
    if (from === "waiting") {
      if (called === null) return listen("waiting"); // not for Atlas: dropped, never shown or sent
      q = called;
    }
    silent.current = 0;
    cutIn.current = false;
    myTurn.current = false;
    const mine = ++turn.current;
    q = q.slice(0, MAX_Q);
    setHeard(q);
    if (!q) {
      if (!waiting()) noMore();
      return say(courtesy("Yes?", call()), mine);
    }
    // Not "listening" any more, before anything is waited for: else the silence rule opens the microphone again, and news
    // takes the turn, so that the question is dropped without a word.
    setPhase("thinking");
    return attend(q, mine, false);
  }

  /** One sentence of the person, or one order out of several (`own`). */
  function onMeeting(m: Meeting) {
    const when = `${m.title}, ${formatWhen(m.at)}, ${m.minutes} minutes`;
    setPending({ voice: true, label: when, run: async () => {
      saveMeeting(m);
      return "I gave the meeting file to your browser to download. It is not in your calendar yet: open the file, and your calendar program asks you to save it.";
    }, change: (words) => {
      const n = changeMeeting(m, words);
      return n ? onMeeting(n) : undefined;
    } });
    return say(`${when}. Shall I make it?`, turn.current);
  }

  async function handle(q: string, mine: number, own: boolean): Promise<void> {
    let cmd = talkCommand(q, nav);
    let known = false; // the AI said already that it is a question
    const same = !!cmd && ["go-on", "pause", "repeat"].includes(cmd.do);
    if (!own && !same) left.current = []; // "go on" is only for what was just said
    if (Date.now() < goingDown.current && /^(?:(?:hey )?atlas[, ]+)?(?:no|stop|cancel|abort|wait|don'?t|do not)\b/i.test(q)) {
      return onComputer({ action: "cancel-shutdown", name: "" }, mine);
    }
    const waits = pendingRef.current;
    if (waits?.until) {
      // Whatever is said now, the question is over. So a "yes" to something else later cannot start it.
      setPending(null);
      if (clearYes(q) && Date.now() < waits.until) {
        pendingRef.current = waits;
        return confirmYes();
      }
      noMore(); // another answer than yes: the orders after it are not done either
      if (verdict(q) === "no") return say(courtesy("Okay, I did nothing.", call()), mine);
      if (Date.now() < waits.until && verdict(q) === "yes") return say("For the computer I need a clear yes, so I did nothing. Say it again, then say yes.", mine);
      if (clearYes(q)) return say("That took too long, so I did nothing. Say it again.", mine);
    }
    if (waits?.voice && !(cmd && ["pause", "repeat", "help", "stop", "time", "date"].includes(cmd.do))) {
      // Yes, no, or a correction. Everything said now is about this plan, so nothing of it goes to the server.
      const v2 = verdict(q);
      if (v2 === "yes" && waits.clearUntil) {
        if (Date.now() > waits.clearUntil) return setPending(null), say("That was too long ago, so I did nothing. Say it again.", mine);
        if (!clearYes(q) && !(!waits.clearWhy && /^start(?: it)?[.!]?$/i.test(q))) return say(`${waits.clearWhy ?? "This runs code on your computer"}, so I need a clear yes. Say yes, or no.`, mine); // "right" is what people say to each other
      }
      if (v2 === "yes") return confirmYes();
      setPending(null); // for the computer: other words mean no, and are handled as usual below
      if (v2 === "no") return noMore(), say(courtesy("Okay, I did nothing.", call()), mine);
      if (waits.yesAnd && !/\?\s*$/.test(q) && /^(?:yes|yeah|yep|sure|ok|okay|from|based|using|with|for)\b/i.test(q)) return onOrder(waits.yesAnd(v2.more), mine);
      if (waits.change) return waits.change(v2.more) ?? say(courtesy("I did not understand that, so I made no meeting. Say the whole meeting again.", call()), mine);
      if (waits.more) {
        waits.more(v2.more, q);
        const w2 = next.current;
        next.current = null;
        const c2 = codeNext.current;
        codeNext.current = null;
        if (c2) return onCode(c2, mine);
        return w2 ? ownApp(w2, mine) : askNext(mine);
      }
    }
    if (meet.current !== null) {
      const first = meet.current;
      meet.current = null;
      if (verdict(q) === "no") return noMore(), say(courtesy("Okay, no meeting.", call()), mine);
      if (cmd?.do === "meeting") return command(cmd, mine);
      if (!cmd && !/\?|^(?:what|how|when|which|who|where|why|does|do|is|are|can|may|should)\b/i.test(q)) {
        const m = parseMeeting(`${first} ${/^\d/.test(q) ? `at ${q}` : q}`);
        return m ? onMeeting(m) : say(courtesy("I still did not understand the time. Say the whole meeting again.", call()), mine);
      }
    }
    if (papers.current && !(cmd && ["pause", "repeat", "help"].includes(cmd.do))) {
      const { order, list } = papers.current;
      if (verdict(q) === "no" || cmd?.do === "stop") {
        papers.current = null;
        noMore();
        return say(courtesy("Okay, I build nothing.", call()), mine);
      }
      const w2 = withoutLead(q);
      const other = !!cmd || /\?\s*$/.test(q) || /^(?:what|how|when|which|who|where|why|does|do|did|is|are|may|should)\b/i.test(w2);
      const at = pick(w2, list.length);
      const one = other ? undefined : at ? list[at.at] : list.length === 1 && verdict(q) === "yes" ? list[0] : pickDocument(list, w2, "", null).one;
      if (one) {
        papers.current = null;
        return fromDocument(order, one, mine);
      }
      if (!other) return whichPaper(mine);
      papers.current = null; // something else was said: that is done instead
    }
    if (asked.current && !(cmd && ["pause", "repeat", "help"].includes(cmd.do))) {
      const a = asked.current;
      asked.current = null;
      if (verdict(q) === "no" || cmd?.do === "stop") {
        noMore();
        return say(courtesy("Okay, I did nothing.", call()), mine);
      }
      // Another question or a quick order is done instead; everything else is the answer ("yes, build a new app", "I prefer charts")
      if ((!cmd || ["build", "prefer"].includes(cmd.do)) && !/\?\s*$/.test(q)) {
        if ((await onWork(`${a.said.slice(0, 1100)}\nYou asked me: ${a.question}\nMy answer: ${q}`, mine, a)) === "done") return;
        cmd = null; // a question for the documents after all: with the first sentence, not only the answer
        known = true;
        q = `${a.said.split("\n")[0]}. ${q}`.slice(0, MAX_Q);
      }
    }
    if (draft.current && !(cmd && ["pause", "repeat", "help"].includes(cmd.do))) {
      // An answer to Atlas' question about a new app: it stays on this computer, whatever it sounds like
      if (/^(cancel|stop|never mind|forget it|stop it|cancel it)[.!]?$/i.test(q)) {
        draft.current = null;
        noMore();
        return say(courtesy("Okay, I build nothing.", call()), mine);
      }
      const d = draft.current;
      const c = correctTech(q, d.tech ?? "");
      // Only "in Angular": that is no answer to the question, so it is asked again. After "Anything else?" it is enough.
      const now = { ...d, tech: c.tech, server: d.server || c.server };
      draft.current = c.rest || d.next === "extra" ? answer(now, c.rest || "no") : now;
      return askNext(mine);
    }
    if (!cmd && !buildsNow().projects && linked()) await within(refreshProjects(api), 1500); // Atlas Fixer was started after this page
    if (mine !== turn.current || !alive.current) return;
    const which = files.current && pick(withoutLead(q), files.current.list.length);
    if (files.current && which) {
      const { list, then } = files.current;
      files.current = null;
      chosen.current = list[which.at];
      if (todo.current && !which.then && !then) return say(`Okay, ${list[which.at].name}.`, mine); // it is for the next order
      return onFile(list[which.at], which.then ?? then, mine);
    }
    if (!own && !same && !askTime.current) {
      files.current = null;
      noMore(); // something new was said
    }
    if ((!cmd || cmd.do === "open-app") && !pc.current?.on && api.local?.computer && linked()) {
      setPhase("thinking");
      pc.current = await within(api.local.computer(), 1500); // it may have been switched on after Talk was opened
      if (mine !== turn.current || !alive.current) return;
    }
    if (!own && !askTime.current) {
      // Routines and several orders at once. All of this is understood here; nothing of it goes to the server.
      const mineOnly = routineWish(q, isStep);
      if (mineOnly) {
        const { phrase, steps } = mineOnly;
        if (!steps.length) return say("I did not understand every part of that. Say, for example: when I say good night, lock my computer.", mine);
        const no = whyNotRoutine(phrase, steps);
        if (no) return say(no, mine);
        const old = about.routines.some((r) => r.phrase === phrase);
        setPending({ voice: true, label: `When you say “${phrase}”: ${steps.join(", ")}.${old ? " This replaces the one you have." : ""}`, run: async () => about.saveRoutine(phrase, steps) || `Okay. Say ${phrase}, and I do it.` });
        return say(`When you say ${phrase}, I will do this: ${steps.join(", ")}. Shall I keep that?`, mine);
      }
      const r = routineFor(me.id, q);
      if (r) return runSteps(r.steps, mine);
      const steps = splitSteps(withoutLead(q), isStep);
      // "Stop. What is the notice period?" is one question, not an order to close
      if (steps.length > 1 && !steps.slice(0, -1).some((s) => ["stop", "pause"].includes(talkCommand(s, nav)?.do ?? ""))) return runSteps(steps, mine);
    }
    const site = cmd ? null : siteWish(withoutLead(q), sitesNow() ?? []);
    if (site) return onSites(site, mine);
    if (!cmd || cmd.do === "open-app") {
      const w = computerWish(withoutLead(q), pc.current);
      // The own list (apps.json) goes first for "open X on my computer"
      const listed = cmd?.do === "open-app" && !pc.current?.on;
      if (w && !listed) {
        // A guess ("start fresh" is no program): an AI decides first. When it has nothing else for it, it is the computer's after all
        if (w.guess && canUnderstand(api)) {
          if ((await onWork(q, mine, undefined, true, true)) === "done") return;
          if (mine !== turn.current || !alive.current) return;
        }
        files.current = null;
        return onComputer(w, mine);
      }
    }
    const app = cmd ? null : projectWish(withoutLead(q), buildsNow().projects ?? []);
    if (app) return ownApp(app, mine);
    // An order for this computer that cannot be done right now: said here, before any AI is asked
    const cannot = () => fail(`I cannot do “${q}” right now. Is Atlas Fixer running, and control of this computer on?`, mine);
    const forPc = own && !cmd && !ATLAS.test(q.toLowerCase()) && /^(?:open|close|start|launch|find|lock|mute|unmute|volume|turn|take|play|shut|restart|delete)\b/i.test(q);
    if (forPc && !canUnderstand(api)) return cannot();
    if (!cmd && !askTime.current && !known && /\b(?:computer|laptop|pc)[.!?\s]*$/i.test(q) && appOrder(q)) return fail("I cannot do that on this computer. Is control of this computer switched on?", mine);
    let decided = known; // an AI said that it is a question
    // A fixed "build me ..." too: it may be an app that exists, work in a project, or no software at all
    if (cmd?.do === "build" && !askTime.current && canUnderstand(api)) {
      const what = await onWork(q, mine, undefined, !askFirst(q));
      if (what === "done") return;
      if (what === "ask") {
        cmd = null; // "write a program for the annual day" is a text
        decided = true;
      }
    }
    if (!cmd && !askTime.current && !decided) {
      // Said here, and never sent to the documents: they would answer with a line that has nothing to do with it
      const order = readOrder(q);
      // No fixed command: an AI decides what is wanted. `order` is only used when none could
      const what = (canUnderstand(api) || !order?.sure) && worthAsking(api, q) ? await onWork(q, mine, undefined, !!order?.sure && !askFirst(q)) : "unknown";
      if (what === "done") return;
      decided = what === "ask";
      if (order && what !== "ask") {
        const o: Held = { user: me.id, wish: order.wish, from: order.from, tech: order.tech };
        return order.sure ? onOrder(o, mine) : isItAnOrder(o, mine);
      }
      if (!decided && appOrder(q)) {
        const no = buildsNow().projects ? "" : await whyNotBuild(api);
        if (mine !== turn.current || !alive.current) return;
        return fail(no || (/\b(?:computer|laptop|pc)$/i.test(q.replace(/[.!?\s]+$/, "")) ? "I cannot do that on this computer. Is control of this computer switched on?" : "I found no app with that name. Say: my apps."), mine);
      }
    }
    if (askTime.current && cmd?.do !== "remind") {
      // The words after "when?" belong to a private reminder: they stay here too
      if (!cmd || cmd.do === "remember") cmd = { do: "remind", text: `remind me ${q}` };
      else askTime.current = null;
    }
    if (forPc && !cmd) return cannot(); // never a question for the documents
    setPhase("thinking");
    // Not for somebody who chose a model on this computer, and not when the AI of the server has just failed
    if (!cmd && !decided && maybeCommand(q) && !staysHere() && (!api.ai.understand || serverCan(api))) {
      cmd = await soon(api.ai.command(q.slice(0, 200), nav.map((n) => n.label))).then((r) => fromAi(r, nav, q), () => null);
      if (mine !== turn.current || !alive.current) return;
    }
    if (cmd) return command(cmd, mine);
    if (q.length < 3) return say(courtesy("I did not catch that.", call()) + " Please say it again.", mine);
    told.current = null;
    const h = await onAskPage();
    if (mine !== turn.current || !alive.current) return;
    // An answer is only spoken after its sources were checked. When that takes a while, Atlas says so instead of being silent.
    const quiet = meanwhile(mine);
    let giveUp = 0;
    const late = new Promise<"late">((r) => (giveUp = window.setTimeout(() => r("late"), patience.giveUp)));
    const resp = h ? await Promise.race([h.ask(q).catch(() => "failed" as const), late]) : ("failed" as const);
    window.clearTimeout(giveUp);
    if (resp === "late" && mine === turn.current) h?.cancel();
    await quiet();
    if (mine !== turn.current) return;
    if (resp === "stopped") return pause(); // the person did something else on the page: say nothing, microphone off
    if (resp === "late") return fail("I got no answer for a long time, so I stopped. Please ask again.", mine);
    if (resp === "failed") setBig(false);
    if (resp === "failed") return fail(h ? "That did not work. The reason is on the screen." : "The page for questions did not open, so I did not ask. Please try again.", mine);
    lastResp.current = resp;
    const rest = restOfAnswer(resp);
    if (rest) setBig(false); // "The rest is on the screen"
    await say(readsOnly() && (resp.refused || cleanForSpeech(resp.answer ?? "")) ? "The answer is on the page." : spokenAnswer(resp), mine);
    if (rest && !cutOff.current && lastResp.current === resp) cutOff.current = rest; // for "go on"
  }

  // Heard nothing: listen once more, then switch the microphone off instead of leaving it open.
  const was = useRef(false);
  useEffect(() => {
    let again: number | undefined;
    if (was.current && !voice.listening) {
      const p = phaseRef.current;
      if (p === "listening" || p === "waiting") {
        silent.current += 1;
        myTurn.current = false;
        if (cutIn.current) {
          // Atlas stopped, but nobody said a word. Twice: it probably hears itself in the speakers.
          cutIn.current = false;
          falseStops.current += 1;
          if (falseStops.current >= 2) {
            setTalkOverNote("Atlas stopped twice although nobody spoke. It may hear itself. Talking over it is off until you open Talk again. Headphones help.");
          }
        }
        if (voice.error) {
          hold.current = false; // no microphone: an alert is still told
          setPhase("paused");
        }
        else if (p === "waiting" || (wakeRef.current && silent.current >= MAX_SILENT)) {
          setPhase("waiting");
          again = window.setTimeout(() => phaseRef.current === "waiting" && listen("waiting"), 300);
        } else if (silent.current >= MAX_SILENT) setPhase("paused");
        else listen();
      }
    } else if (!voice.listening && voice.error && phaseRef.current !== "paused" && !typed.current) {
      hold.current = false;
      setPhase("paused"); // it never started
    }
    was.current = voice.listening;
    return () => window.clearTimeout(again);
  }, [voice.listening, voice.error, listen]);

  // Speaks first: an alert or a due reminder is said as soon as nobody is talking. Never while paused.
  useEffect(() => {
    const idle = typed.current ? v.current.prefs.dictation && phase === "paused" && !line : phase === "listening" || phase === "waiting";
    if (!idle || voice.interim || myTurn.current || hold.current) return;
    if (phaseRef.current === "speaking" || phaseRef.current === "thinking") return; // the screen is one step behind: do not cut in
    if (todo.current) return; // first the orders that were given
    if ((pendingRef.current?.until ?? 0) > Date.now() || pendingRef.current?.voice || draft.current || papers.current || asked.current) return; // a question is open: news waits, so that nobody says yes to the wrong thing
    const n = nextToSay();
    if (!n) return;
    setPhase("speaking");
    said(n.id);
    if (n.alert || n.to) told.current = { ip: n.ip ?? null, to: n.to };
    else if (n.project) told.current = { ip: null, project: n.project };
    const mine = ++turn.current;
    silent.current = 0;
    v.current.cancelListening();
    const rest = afterBuild.current && n.id === `build-${afterBuild.current.id}` ? afterBuild.current.steps : [];
    if (rest.length) afterBuild.current = null;
    if (rest.length && n.project) todo.current = { steps: rest, at: 0 }; // "make a dashboard, and open it"
    if (rest.length && !n.project) return void say(`${callOut(who(), n.text)} So I did not go on with: ${rest.join(", ")}.`, mine);
    void say(`${callOut(who(), n.text)}${rest.length ? "" : n.project ? " Say open it." : !n.alert ? "" : n.ip ? " Say show me, or block it." : " Say show me."}`, mine);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, voice.interim, voice.listening, news, pending, line, held]);

  // A question about the computer goes away by itself, so that news can be told again
  useEffect(() => {
    if (!pending?.until) return;
    const t = window.setTimeout(() => {
      if (pendingRef.current !== pending) return;
      setPending(null);
      noMore(); // nobody answered: the orders after it are not done
    }, pending.until - Date.now());
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);

  async function confirmYes() {
    const p = pendingRef.current;
    if (!p) return;
    setPending(null);
    (v.current.prefs.dictation && typed.current ? lineBox : mainBtn).current?.focus();
    const mine = ++turn.current;
    v.current.stopSpeaking();
    v.current.cancelListening();
    setPhase("thinking");
    if (p.go) return p.go(mine);
    setBusy("Working on it");
    let ok = true;
    const text = await p.run().catch((e: unknown) => ((ok = false), e instanceof ApiError && e.message ? (e.code === "local_unreachable" ? "Atlas Fixer does not answer. Start it on this computer." : e.message) : "I got no clear answer, so I cannot say that this was done. Please check before you try again."));
    void refreshAlerts(api);
    void (ok ? say(text, mine) : fail(text, mine));
  }

  /** A soft sound, then a greeting with what needs attention. Facts that take longer than two seconds are left out. */
  async function start(mine: number) {
    audio();
    chime();
    if (v.current.prefs.engine === "real") void loadAtlasVoice(false); // the second voice, if it was downloaded before
    // The first time it is downloaded (92 MB, once). Nobody waits for that: until it is there a deep voice of the browser speaks.
    const [, , brief, prs] = await Promise.all([
      v.current.prefs.engine === "atlas"
        ? within(autoLoad().then((ready) => ready && prepareLines(me.display_name)), VOICE_MS) // the greeting is made while the facts load
        : null,
      within(refreshAlerts(api), GREET_MS),
      within(api.ai.briefing(), GREET_MS),
      api.local?.openPrs ? within(api.local.openPrs(), GREET_MS) : null,
    ]);
    if (api.local?.computer && linked()) void api.local.computer().then((x) => (pc.current = x), () => {});
    const today = new Date().setHours(24, 0, 0, 0);
    const kept = heldOrder(me.id);
    const alerts = alertsNow().length; // one that was not told yet follows in full, when nobody asks anything first
    await say(startLine(who(), {
      alerts,
      reminders: book.reminders.filter((r) => r.at > Date.now() && r.at < today).length,
      // Short, so that the person can speak soon. "What's new" tells the rest.
      prs: alerts ? null : (prs?.open ?? null),
      overdue: alerts ? 0 : (brief?.overdue.count ?? 0),
    }) + (kept ? ` I still have your order${kept.wish.title ? ` for ${kept.wish.title}` : " to build an app"}. Say: go on.` : ""), mine);
  }

  function setBig(on: boolean) {
    setFull(on);
    if (on) void box.current?.requestFullscreen?.().catch(() => {}); // refused without a click: it still fills the window
    else if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }
  // The rest of the page cannot be reached while Talk fills the screen
  useEffect(() => {
    if (!full) return;
    const others: HTMLElement[] = [];
    for (let el: HTMLElement | null = box.current; el && el !== document.body; el = el.parentElement)
      for (const x of el.parentElement?.children ?? []) if (x !== el && x instanceof HTMLElement && !x.hasAttribute("inert")) others.push(x);
    others.forEach((x) => x.setAttribute("inert", ""));
    const left = () => !document.fullscreenElement && setFull(false);
    document.addEventListener("fullscreenchange", left);
    return () => {
      others.forEach((x) => x.removeAttribute("inert"));
      document.removeEventListener("fullscreenchange", left);
    };
  }, [full]);
  // The microphone for "talk over it" is open only while Atlas listens, thinks or speaks. Paused means: every microphone is off.
  const wantEar = voice.prefs.talkOver && !talkOverNote && phase !== "paused" && !quiet;
  useEffect(() => {
    if (!wantEar) return;
    let wanted = true;
    let mineEar: Ear | null = null;
    void openEar(audio()).then((e) => {
      if (!wanted) return e?.close(); // paused or closed while the browser still asked for permission
      mineEar = e;
      ear.current = e;
    });
    return () => {
      wanted = false;
      mineEar?.close();
      if (ear.current === mineEar) ear.current = null;
    };
  }, [wantEar]);
  const fullRef = useRef(full);
  fullRef.current = full;

  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    alive.current = true;
    const opener = document.activeElement as HTMLElement | null;
    stopSpeaking(); // a "Read aloud" that is still running
    (typed.current && v.current.prefs.dictation ? lineBox : mainBtn).current?.focus();
    if (typed.current && v.current.prefs.dictation) {
      audio();
      const mine = turn.current;
      const own = v.current.prefs.engine === "browser" ? null : v.current.prefs.engine === "atlas" ? autoLoad() : loadAtlasVoice(false);
      if (typedNow() === null) void Promise.resolve(v.current.prefs.engine === "atlas" ? within(own!, VOICE_MS) : null).then(() => say(`${greet(who())}.`, mine));
    } else if (!typed.current) void start(turn.current);
    const hide = () => {
      if (document.hidden && !v.current.prefs.behind && !looking.current) pause();
    };
    const key = (e: KeyboardEvent) => {
      if (fullRef.current && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") return setBig(false); // "Quick actions" opens on the page, not behind Talk
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector("[role=dialog]")) {
        if (fullRef.current) setBig(false);
        else closeRef.current();
      }
    };
    document.addEventListener("visibilitychange", hide);
    document.addEventListener("keydown", key, true);
    return () => {
      if (phaseRef.current === "thinking") askHandler()?.cancel();
      alive.current = false;
      turn.current += 1;
      document.removeEventListener("visibilitychange", hide);
      document.removeEventListener("keydown", key, true);
      v.current.cancelListening();
      v.current.stopSpeaking();
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
      if (opener?.isConnected) opener.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function pause() {
    const asked = !!pendingRef.current?.until;
    if (asked) setPending(null);
    if (phaseRef.current === "thinking") askHandler()?.cancel();
    turn.current += 1;
    if (asked) noMore();
    else if (!draft.current) dropSteps();
    setPhase("paused");
    v.current.cancelListening();
    cutOff.current = v.current.stopSpeaking() || cutOff.current;
  }
  function main() {
    if (phase === "listening" || phase === "waiting") return pause();
    if (typed.current && v.current.prefs.dictation && phase !== "paused") {
      pause(); // only quiet: the microphone belongs to the dictation program
      lineBox.current?.focus();
      return;
    }
    if (phase === "thinking") askHandler()?.cancel();
    const mine = ++turn.current;
    silent.current = 0;
    setQuiet(false);
    if (pendingRef.current?.until) {
      setPending(null);
      pendingRef.current = null;
      noMore();
    }
    if (phase !== "paused" && !waiting()) dropSteps();
    if (phase === "paused" && draft.current) return void askNext(mine); // the question again: nobody remembers it after a break
    if (phase === "paused" && papers.current) return void whichPaper(mine);
    if (phase === "paused" && asked.current) return void say(asked.current.question, mine);
    myTurn.current = phase === "speaking";
    holdNews(); // they tapped to say something
    if (v.current.prefs.engine === "atlas") void autoLoad(); // Talk was opened with typed words
    cutOff.current = v.current.stopSpeaking() || cutOff.current;
    listen();
  }

  const button = { listening: "Pause", waiting: "Pause", thinking: "Stop and ask something else", speaking: "Interrupt", paused: "Start listening" }[phase];
  return (
    <section ref={box} className={`talk talk-${phase}${full ? " talk-full" : ""}${quiet ? " talk-quiet" : ""}`} aria-label="Talk with Atlas">
      <button type="button" className="icon-btn talk-big" aria-label={full ? "Leave full screen" : "Full screen"} title={full ? "Leave full screen (Escape)" : "Full screen"} onClick={() => setBig(!full)}>
        {full ? <IconShrink /> : <IconExpand />}
      </button>
      <button type="button" className="icon-btn talk-close" aria-label="End talk" title="End talk (Escape)" onClick={onClose}>
        <IconClose />
      </button>
      <TalkOrb level={() => (phaseRef.current === "listening" ? (ear.current?.level() ?? 0) : phaseRef.current === "speaking" ? voiceLevel() : 0)} big={full} mood={phase === "paused" ? (quiet ? "calm" : "off") : phase === "waiting" ? "calm" : phase} />
      {full && <TalkNumbers reminders={book.reminders.length} />}
      <p className="talk-state" role="status">
        {(phase === "thinking" && busy) || (quiet && phase === "paused" ? "Atlas" : quiet && phase === "thinking" ? "Working on it" : LABEL[phase])}
      </p>
      <p className="talk-heard talk-more">{(phase !== "waiting" && voice.interim) || heard || "Ask a question, or say “help”."}</p>
      {unheard && (
        <p className="small" role="alert">
          Atlas could not say this aloud, so here it is to read.
        </p>
      )}
      {(full || quiet || unheard) && saying && <p className={full ? "talk-caption" : "talk-says"}>{saying}</p>}
      {plan && plan.steps.length > 1 && (
        <ol className="talk-plan talk-more" aria-label="What Atlas does now">
          {plan.steps.map((s, i) => (
            <li key={i} className={i < plan.at - 1 ? "is-done" : undefined} aria-current={i === plan.at - 1 ? "step" : undefined}>
              {s}
            </li>
          ))}
        </ol>
      )}
      <LiveWork steps={trail} busy={phase === "thinking"} />
      {voiceNote && voice.prefs.engine === "real" && <p className="talk-more small">{voiceNote}</p>}
      {talkOverNote && <p className="talk-more small">{talkOverNote}</p>}
      {voice.error && (
        <p className="field-error talk-more" role="alert">
          {voice.error}
        </p>
      )}
      {pending && (
        <div className="talk-ask" role="group" aria-label="Confirm">
          <p role="alert">{pending.label}</p>
          <button type="button" className="btn btn-primary" onClick={() => void confirmYes()}>
            Yes
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setPending(null);
              noMore();
              mainBtn.current?.focus();
            }}
          >
            No
          </button>
        </div>
      )}
      <form
        className="talk-type"
        onSubmit={(e) => {
          e.preventDefault();
          if (line.length > MAX_Q) return;
          typeIn(line);
          setLine("");
        }}
      >
        <label htmlFor="talk-line" className="sr-only">
          Type to Atlas
        </label>
        <input id="talk-line" ref={lineBox} value={line} maxLength={voice.prefs.dictation ? 5000 : MAX_Q} autoComplete="off" placeholder={quiet && voice.prefs.dictation ? "Click here, then speak with Wispr Flow" : "Or type it here"} onChange={(e) => {
          const text = e.target.value;
          // A dictation program writes many letters at once; a hand writes one. Then it is sent after a short rest.
          const spoken = quiet && voice.prefs.dictation && text.length <= MAX_Q && text.length - line.length > 1;
          window.clearTimeout(sendSoon.current);
          setLine(text);
          if (spoken)
            sendSoon.current = window.setTimeout(() => {
              typeIn(text);
              setLine("");
            }, 1200);
        }} />
        {line.length > MAX_Q && (
          <p className="field-error" role="alert">
            That is {line.length} letters. {MAX_Q} fit in one message. Nothing was sent: make it shorter.
          </p>
        )}
      </form>
      <div className="talk-main">
        {(talkSupported() || phase === "thinking") && (
          <button type="button" ref={mainBtn} className={pending || quiet ? "btn talk-second" : "btn btn-primary"} onClick={main}>
            {quiet && phase === "paused" ? "Talk instead" : button}
          </button>
        )}
      </div>
      {!quiet && book.notes.length + book.reminders.length > 0 && (
        <details className="talk-more">
          <summary>Notes and reminders ({book.notes.length + book.reminders.length})</summary>
          <ul className="talk-notes small">
            {book.reminders.map((r) => (
              <li key={r.id}>
                <span>
                  {r.what}, {formatWhen(r.at)}
                </span>
                <button type="button" className="link-btn" aria-label={`Delete the reminder ${r.what}`} onClick={() => book.remove(r.id)}>
                  Delete
                </button>
              </li>
            ))}
            {book.notes.map((n) => (
              <li key={n.id}>
                <span>{n.text}</span>
                <button type="button" className="link-btn" aria-label={`Delete the note ${n.text}`} onClick={() => book.remove(n.id)}>
                  Delete
                </button>
              </li>
            ))}
          </ul>
          <p className="muted small">Kept in this browser only. Anyone who uses this browser profile could read them.</p>
        </details>
      )}
      <details className="talk-more">
        <summary>Voice and commands</summary>
        <RealVoiceSettings voice={voice} />
        <AtlasVoiceSettings voice={voice} />
        <label className="check">
          <input type="checkbox" checked={voice.prefs.dictation} onChange={(e) => {
            voice.setPrefs({ dictation: e.target.checked });
            if (!e.target.checked) return;
            if (phaseRef.current !== "paused") pause();
            setQuiet(true);
            lineBox.current?.focus();
          }} />
          I speak with Wispr Flow
        </label>
        <p className="muted small">Wispr Flow is your own program: it writes what you say into the box. Atlas then sends it after a second, answers aloud, and keeps its own microphone off.</p>
        {(voice.prefs.engine === "browser" || atlasState === "failed" || !atlasVoiceSupported()) && <div className="field">
          <label htmlFor="talk-voice">Voice</label>
          <select id="talk-voice" value={voice.prefs.voiceURI ?? ""} onChange={(e) => voice.setPrefs({ voiceURI: e.target.value || null })}>
            <option value="">Best voice of this browser</option>
            {voice.voices.map((x) => (
              <option key={x.voiceURI} value={x.voiceURI}>
                {x.name}
              </option>
            ))}
          </select>
        </div>}
        <div className="field">
          <label htmlFor="talk-rate">Speed: {voice.prefs.rate.toFixed(1)}</label>
          <input id="talk-rate" type="range" min={0.6} max={1.6} step={0.1} value={voice.prefs.rate} onChange={(e) => voice.setPrefs({ rate: Number(e.target.value) })} />
        </div>
        <label className="check">
          <input type="checkbox" checked={wake} onChange={(e) => setWake(e.target.checked)} />
          Wait for “Hey Atlas” when it is quiet
        </label>
        <label className="check">
          <input type="checkbox" checked={voice.prefs.behind} onChange={(e) => voice.setPrefs({ behind: e.target.checked })} />
          Keep listening when another window is in front
        </label>
        <p className="muted small">Needed to control the computer by voice. Your browser then hears everything said near it until you pause or end Talk.</p>
        <p className="muted small">While it waits, the microphone stays on for as long as this tab is open in front.</p>
        <p className="muted small">Your browser turns speech into text. Chrome and Edge send the sound to their maker to do that. Atlas gets only the text.</p>
        <p className="small">You can say:</p>
        <ul className="small">
          <li>“What’s new” or “Status report”</li>
          <li>“Are we safe”, “Show me”, “Block it”</li>
          <li>“Remind me in ten minutes to call Raj”</li>
          <li>“Remember that the audit is on Friday”, “My notes”</li>
          <li>“Open documents”, “Open users”, “New chat”</li>
          <li>“Build me a sales dashboard”, “Add a filter to the sales dashboard”, “Undo the change in the sales dashboard”</li>
          <li>“Open Chrome, volume up, and then what’s new”: several things in one sentence</li>
          <li>“When I say good night, lock my computer”, “My routines”</li>
          <li>“What is on today”, “My meetings tomorrow”, “Put a meeting with Raj tomorrow at 4 in my calendar”</li>
          <li>“What is this error on my screen”, “Type hello team in Word”, “Write a mail to Raj about the delay”</li>
          <li>“What did you repair”, “Show me everything you can do”, “Are you healthy”</li>
          <li>“Are my sites up”, “Is Talent Pool up”</li>
          <li>“I prefer charts in rupees”, “What do you know about me”</li>
          <li>“Open Chrome”, “Open youtube”, “Find my budget file”, “Volume up”, “Take a screenshot”</li>
          <li>“Close Word”, “Lock my computer”, “How is my computer”</li>
          <li>“Open notepad on my computer” (needs Atlas Fixer)</li>
          <li>“Search only in travel policy”, “Search everywhere”</li>
          <li>“Where is that from”, “Read it all”, “Repeat”</li>
          <li>“Slower”, “Faster”, “British voice”, “Dark mode”</li>
          <li>“Go on”, “Full screen”, “Small screen”</li>
          <li>“Call me sir”, “Call me ma’am”, “Call me by my name”</li>
          <li>“Pause”, “Stop”</li>
        </ul>
      </details>
      {!heard && (
        <p className="talk-note muted small">Your browser turns speech into text. Chrome and Edge send the sound to their maker to do that. Atlas gets only the text.</p>
      )}
    </section>
  );
}
