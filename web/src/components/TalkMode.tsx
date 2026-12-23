import { useCallback, useEffect, useRef, useState } from "react";
import type { AskResponse, Briefing } from "../api";
import { spokenBriefing } from "../lib/briefing";
import { canSpeak, getRecognition, stopSpeaking } from "../lib/speech";
import { spokenAnswer, talkCommand } from "../lib/talk";
import { useVoice } from "../voice/useVoice";
import { IconClose } from "./Icons";

export const talkSupported = () => getRecognition() !== null && canSpeak();

type Phase = "listening" | "thinking" | "speaking" | "paused";
const LABEL: Record<Phase, string> = {
  listening: "Listening. Ask your question.",
  thinking: "Looking in your documents",
  speaking: "Speaking",
  paused: "Paused. The microphone is off.",
};
/** After this many silent rounds the microphone goes off by itself. */
const MAX_SILENT = 2;
const MAX_Q = 500;

/**
 * Hands-free talk: Atlas listens, answers aloud, then listens again. Every question goes through the same `ask` as typing,
 * so the answer, its sources and the refusal rules are the same, and the words are in the chat. The microphone is off while
 * Atlas thinks or speaks (else it would hear itself); one button interrupts it.
 */
export function TalkMode({ ask, cancel, briefing, onClose }: {
  ask: (question: string) => Promise<AskResponse | null>;
  cancel: () => void;
  briefing: () => Promise<Briefing>;
  onClose: () => void;
}) {
  const [phase, setPhaseState] = useState<Phase>("listening");
  const phaseRef = useRef<Phase>("listening");
  const setPhase = (p: Phase) => {
    phaseRef.current = p;
    setPhaseState(p);
  };
  const [heard, setHeard] = useState("");
  const alive = useRef(true);
  const turn = useRef(0); // a newer turn (an interruption) makes the older one stop
  const silent = useRef(0);
  const lastSaid = useRef("");
  const mainBtn = useRef<HTMLButtonElement>(null);

  const voice = useVoice({ onFinal: (text) => void onHeard(text) });
  const v = useRef(voice);
  v.current = voice;
  const fn = useRef({ ask, cancel, briefing, onClose });
  fn.current = { ask, cancel, briefing, onClose };

  const listen = useCallback(() => {
    if (!alive.current) return;
    setPhase("listening");
    v.current.listen();
  }, []);

  async function say(text: string, mine: number) {
    if (!alive.current || mine !== turn.current) return;
    lastSaid.current = text;
    setPhase("speaking");
    await v.current.speak(text);
    if (alive.current && mine === turn.current) listen();
  }

  async function onHeard(text: string) {
    if (!alive.current || phaseRef.current !== "listening") return;
    silent.current = 0;
    const mine = ++turn.current;
    const q = text.trim().slice(0, MAX_Q);
    setHeard(q);
    const cmd = talkCommand(q);
    if (cmd === "stop") return fn.current.onClose();
    if (cmd === "repeat" && lastSaid.current) return say(lastSaid.current, mine);
    setPhase("thinking");
    if (cmd === "briefing") {
      const words = await fn.current.briefing().then(spokenBriefing, () => "I could not load the briefing. Try again in a minute.");
      return say(words, mine);
    }
    if (q.length < 3) return listen();
    const resp = await fn.current.ask(q).catch(() => null);
    return say(resp ? spokenAnswer(resp) : "That did not work. The reason is on the screen.", mine);
  }

  // Heard nothing: listen once more, then switch the microphone off instead of leaving it open.
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !voice.listening && phaseRef.current === "listening") {
      silent.current += 1;
      if (voice.error || silent.current >= MAX_SILENT) setPhase("paused");
      else listen();
    }
    was.current = voice.listening;
  }, [voice.listening, voice.error, listen]);

  useEffect(() => {
    alive.current = true;
    stopSpeaking(); // a "Read aloud" that is still running
    mainBtn.current?.focus();
    listen();
    const hide = () => {
      if (document.hidden) pause();
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      alive.current = false;
      document.removeEventListener("visibilitychange", hide);
      v.current.stopSpeaking();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function pause() {
    if (phaseRef.current === "thinking") fn.current.cancel();
    turn.current += 1;
    setPhase("paused");
    v.current.stopSpeaking();
    v.current.stopListening();
  }
  function main() {
    if (phase === "listening") return pause();
    if (phase === "thinking") fn.current.cancel();
    turn.current += 1;
    silent.current = 0;
    v.current.stopSpeaking();
    listen();
  }

  const button = { listening: "Pause", thinking: "Stop and ask something else", speaking: "Interrupt", paused: "Start listening" }[phase];
  return (
    <section
      className={`talk talk-${phase}`}
      aria-label="Talk with Atlas"
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <span className="talk-bars" aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
        <span />
      </span>
      <div className="talk-text">
        <p className="talk-state" role="status">
          {LABEL[phase]}
        </p>
        <p className="talk-heard">{voice.interim || heard || "Say “what's new” for your briefing, or “stop” to end."}</p>
        {voice.error && (
          <p className="field-error" role="alert">
            {voice.error}
          </p>
        )}
      </div>
      <div className="talk-actions">
        <button type="button" ref={mainBtn} className="btn btn-primary" onClick={main}>
          {button}
        </button>
        <button type="button" className="icon-btn" aria-label="End talk" title="End talk" onClick={onClose}>
          <IconClose />
        </button>
      </div>
      <p className="talk-note muted small">Your browser turns speech into text. Chrome and Edge send the sound to their maker to do that. Atlas gets only the text.</p>
    </section>
  );
}
