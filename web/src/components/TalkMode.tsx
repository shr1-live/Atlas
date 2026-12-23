import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { AskResponse } from "../api";
import type { NavItem } from "../App";
import { useApp } from "../context";
import { greeting, spokenBriefing } from "../lib/briefing";
import { cleanForSpeech, stopSpeaking } from "../lib/speech";
import { afterWakeWord, spokenAnswer, spokenSources, spokenStats, talkCommand, type TalkCommand } from "../lib/talk";
import { askHandler, waitForAsk } from "../lib/talkState";
import { useVoice } from "../voice/useVoice";
import { britishVoice } from "../voice/voices";
import { IconClose } from "./Icons";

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
const HELP = "Ask me anything about your documents. You can also say: what's new. Status report. Open documents. New chat. Search only in, and a document name. Where is that from. Read it all. Slower, or faster. Dark mode. Or stop.";
const round = (n: number) => Math.round(n * 10) / 10;

/** One closed contour line: a circle with a slow wobble, a little different for each ring. */
function ring(r: number, i: number): string {
  const p: string[] = [];
  for (let a = 0; a < 360; a += 6) {
    const t = (a * Math.PI) / 180;
    const w = r * (1 + 0.055 * Math.sin(3 * t + i * 0.9) + 0.035 * Math.sin(5 * t - i * 1.3));
    p.push(`${(w * Math.cos(t)).toFixed(1)} ${(w * Math.sin(t)).toFixed(1)}`);
  }
  return `M${p.join("L")}Z`;
}

/**
 * Hands-free talk, for admins: Atlas listens, answers aloud, then listens again, on every page. A question goes through the
 * Ask page like a typed one, so the answer, sources, refusals and limits are the same. Commands only open things or change how
 * Atlas speaks; none deletes, sends or approves. The microphone is off while Atlas thinks or speaks (else it hears itself).
 */
export function TalkMode({ nav, onTheme, onNewChat, onClose }: { nav: NavItem[]; onTheme: (t: "light" | "dark") => void; onNewChat: () => void; onClose: () => void }) {
  const { api, me } = useApp();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [phase, setPhaseState] = useState<Phase>("listening");
  const phaseRef = useRef<Phase>("listening");
  const setPhase = (p: Phase) => {
    phaseRef.current = p;
    setPhaseState(p);
  };
  const [heard, setHeard] = useState("");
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
  const lastResp = useRef<AskResponse | null>(null);
  const mainBtn = useRef<HTMLButtonElement>(null);
  const path = useRef(pathname);
  path.current = pathname;

  const voice = useVoice({ onFinal: (text) => void onHeard(text) });
  const v = useRef(voice);
  v.current = voice;

  const listen = useCallback((as: "listening" | "waiting" = "listening") => {
    if (!alive.current) return;
    setPhase(as);
    v.current.listen();
  }, []);

  async function say(text: string, mine: number) {
    if (!alive.current || mine !== turn.current) return;
    lastSaid.current = text;
    setPhase("speaking");
    await v.current.speak(text);
    if (alive.current && mine === turn.current) listen();
  }

  async function command(cmd: TalkCommand, mine: number): Promise<void> {
    const reply = (t: string) => say(t, mine);
    switch (cmd.do) {
      case "stop":
        return onClose();
      case "pause":
        return pause();
      case "briefing":
        return reply(await api.ai.briefing().then(spokenBriefing, () => "I could not load the briefing. Try again in a minute."));
      case "stats":
        return reply(await api.ai.adminStats(7).then(spokenStats, () => "I could not load the numbers. Try again in a minute."));
      case "documents":
        return reply(await api.ai.briefing().then((b) => `Atlas answers from ${b.documents === 1 ? "1 document" : `${b.documents} documents`}.`, () => "I could not count the documents. Try again in a minute."));
      case "repeat":
        return reply(lastSaid.current || "I have not said anything yet.");
      case "full":
        return reply(lastResp.current?.answer ? cleanForSpeech(lastResp.current.answer) : "There is no answer to read yet.");
      case "sources":
        return reply(spokenSources(lastResp.current));
      case "help":
        return reply(HELP);
      case "new-chat":
        onNewChat();
        return reply("New chat.");
      case "go":
        navigate(cmd.to);
        return reply(`Opening ${cmd.label}.`);
      case "theme":
        onTheme(cmd.theme);
        return reply(cmd.theme === "dark" ? "Dark mode." : "Light mode.");
      case "slower":
      case "faster": {
        const rate = Math.min(1.6, Math.max(0.6, round(v.current.prefs.rate + (cmd.do === "faster" ? 0.2 : -0.2))));
        v.current.setPrefs({ rate });
        await new Promise((r) => setTimeout(r, 0)); // speak() reads the new speed after this render
        return reply("Is this better?");
      }
      case "british": {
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
        return reply(title ? `Searching only in ${title}.` : `I found no single document called ${cmd.name}.`);
      }
    }
  }

  async function onAskPage() {
    if (path.current !== "/ask") navigate("/ask");
    return waitForAsk();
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
    const mine = ++turn.current;
    q = q.slice(0, MAX_Q);
    setHeard(q);
    if (!q) return say("Yes?", mine);
    const cmd = talkCommand(q, nav);
    setPhase("thinking");
    if (cmd) return command(cmd, mine);
    if (q.length < 3) return listen();
    const h = await onAskPage();
    if (mine !== turn.current || !alive.current) return;
    const resp = h ? await h.ask(q).catch(() => "failed" as const) : ("failed" as const);
    if (mine !== turn.current) return;
    if (resp === "stopped") return pause(); // the person did something else on the page: say nothing, microphone off
    if (resp === "failed") return say("That did not work. The reason is on the screen.", mine);
    lastResp.current = resp;
    return say(spokenAnswer(resp), mine);
  }

  // Heard nothing: listen once more, then switch the microphone off instead of leaving it open.
  const was = useRef(false);
  useEffect(() => {
    let again: number | undefined;
    if (was.current && !voice.listening) {
      const p = phaseRef.current;
      if (p === "listening" || p === "waiting") {
        silent.current += 1;
        if (voice.error) setPhase("paused");
        else if (p === "waiting" || (wakeRef.current && silent.current >= MAX_SILENT)) {
          setPhase("waiting");
          again = window.setTimeout(() => phaseRef.current === "waiting" && listen("waiting"), 300);
        } else if (silent.current >= MAX_SILENT) setPhase("paused");
        else listen();
      }
    } else if (!voice.listening && voice.error && phaseRef.current !== "paused") setPhase("paused"); // it never started
    was.current = voice.listening;
    return () => window.clearTimeout(again);
  }, [voice.listening, voice.error, listen]);

  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    alive.current = true;
    const opener = document.activeElement as HTMLElement | null;
    stopSpeaking(); // a "Read aloud" that is still running
    mainBtn.current?.focus();
    void say(`${greeting(me.display_name)}. What do you need?`, turn.current);
    const hide = () => {
      if (document.hidden) pause();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector("[role=dialog]")) closeRef.current();
    };
    document.addEventListener("visibilitychange", hide);
    document.addEventListener("keydown", key);
    return () => {
      if (phaseRef.current === "thinking") askHandler()?.cancel();
      alive.current = false;
      turn.current += 1;
      document.removeEventListener("visibilitychange", hide);
      document.removeEventListener("keydown", key);
      v.current.cancelListening();
      v.current.stopSpeaking();
      if (opener?.isConnected) opener.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function pause() {
    if (phaseRef.current === "thinking") askHandler()?.cancel();
    turn.current += 1;
    setPhase("paused");
    v.current.cancelListening();
    v.current.stopSpeaking();
  }
  function main() {
    if (phase === "listening" || phase === "waiting") return pause();
    if (phase === "thinking") askHandler()?.cancel();
    turn.current += 1;
    silent.current = 0;
    v.current.stopSpeaking();
    listen();
  }

  const button = { listening: "Pause", waiting: "Pause", thinking: "Stop and ask something else", speaking: "Interrupt", paused: "Start listening" }[phase];
  return (
    <section className={`talk talk-${phase}`} aria-label="Talk with Atlas">
      <button type="button" className="icon-btn talk-close" aria-label="End talk" title="End talk (Escape)" onClick={onClose}>
        <IconClose />
      </button>
      {/* The mark's yellow pin with contour lines around it, like a hill on a map: they move while Atlas listens or speaks */}
      <svg className="talk-orb" viewBox="-100 -100 200 200" aria-hidden="true">
        {[34, 48, 62, 76, 90].map((r, i) => (
          <path key={r} style={{ animationDelay: `${i * -0.35}s` }} d={ring(r, i)} />
        ))}
        <circle r="15" />
      </svg>
      <p className="talk-state" role="status">
        {LABEL[phase]}
      </p>
      <p className="talk-heard talk-more">{(phase !== "waiting" && voice.interim) || heard || "Ask a question, or say “help”."}</p>
      {voice.error && (
        <p className="field-error talk-more" role="alert">
          {voice.error}
        </p>
      )}
      <div className="talk-main">
        <button type="button" ref={mainBtn} className="btn btn-primary" onClick={main}>
          {button}
        </button>
      </div>
      <details className="talk-more">
        <summary>Voice and commands</summary>
        <div className="field">
          <label htmlFor="talk-voice">Voice</label>
          <select id="talk-voice" value={voice.prefs.voiceURI ?? ""} onChange={(e) => voice.setPrefs({ voiceURI: e.target.value || null })}>
            <option value="">Best voice of this browser</option>
            {voice.voices.map((x) => (
              <option key={x.voiceURI} value={x.voiceURI}>
                {x.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="talk-rate">Speed: {voice.prefs.rate.toFixed(1)}</label>
          <input id="talk-rate" type="range" min={0.6} max={1.6} step={0.1} value={voice.prefs.rate} onChange={(e) => voice.setPrefs({ rate: Number(e.target.value) })} />
        </div>
        <label className="check">
          <input type="checkbox" checked={wake} onChange={(e) => setWake(e.target.checked)} />
          Wait for “Hey Atlas” when it is quiet
        </label>
        <p className="muted small">While it waits, the microphone stays on for as long as this tab is open in front.</p>
        <p className="muted small">Your browser turns speech into text. Chrome and Edge send the sound to their maker to do that. Atlas gets only the text.</p>
        <p className="small">You can say:</p>
        <ul className="small">
          <li>“What’s new” or “Status report”</li>
          <li>“Open documents”, “Open users”, “New chat”</li>
          <li>“Search only in travel policy”, “Search everywhere”</li>
          <li>“Where is that from”, “Read it all”, “Repeat”</li>
          <li>“Slower”, “Faster”, “British voice”, “Dark mode”</li>
          <li>“Pause”, “Stop”</li>
        </ul>
      </details>
      {!heard && (
        <p className="talk-note muted small">Your browser turns speech into text. Chrome and Edge send the sound to their maker to do that. Atlas gets only the text.</p>
      )}
    </section>
  );
}
