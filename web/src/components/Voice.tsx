import { useEffect, useId, useRef, useState } from "react";
import {
  appendDictation,
  canSpeak,
  dictationErrorMessage,
  getRecognition,
  speak,
  stopSpeaking,
  transcriptOf,
  useSpeaking,
  type Recognition,
} from "../lib/speech";
import { IconMic, IconSpeaker, IconStop } from "./Icons";

/**
 * Microphone button for the question box. The words heard are added after what is already typed.
 * Not shown at all when the browser has no speech recognition.
 */
export function DictateButton({
  value,
  onChange,
  onError,
  max,
  disabled,
}: {
  value: string;
  onChange: (text: string) => void;
  onError: (message: string | null) => void;
  max: number;
  disabled?: boolean;
}) {
  const [Ctor] = useState(getRecognition);
  const [listening, setListening] = useState(false);
  const rec = useRef<Recognition | null>(null);
  const latest = useRef({ value, onChange, onError });
  latest.current = { value, onChange, onError };

  // Leaving the page turns the microphone off.
  useEffect(
    () => () => {
      const r = rec.current;
      rec.current = null;
      if (r) {
        r.onresult = null;
        r.onerror = null;
        r.onend = null;
        r.abort();
      }
    },
    [],
  );

  if (!Ctor) return null;

  function start(C: NonNullable<typeof Ctor>) {
    const r = new C();
    r.continuous = false;
    r.interimResults = true;
    r.lang = navigator.language || "en";
    const before = latest.current.value;
    r.onresult = (e) => latest.current.onChange(appendDictation(before, transcriptOf(e), max));
    r.onerror = (e) => {
      const msg = dictationErrorMessage(e.error);
      if (msg) latest.current.onError(msg);
      if (rec.current === r) {
        rec.current = null;
        setListening(false);
      }
    };
    r.onend = () => {
      if (rec.current === r) {
        rec.current = null;
        setListening(false);
      }
    };
    latest.current.onError(null);
    try {
      r.start();
      rec.current = r;
      setListening(true);
    } catch {
      latest.current.onError("Dictation could not start. Try again, or type the question.");
    }
  }

  function stop() {
    const r = rec.current;
    rec.current = null;
    setListening(false);
    r?.stop(); // the last words heard still arrive and are added
  }

  return (
    <button
      type="button"
      className={listening ? "icon-btn dictate-btn is-listening" : "icon-btn dictate-btn"}
      aria-pressed={listening}
      aria-label={listening ? "Stop dictation" : "Dictate"}
      title={listening ? "Stop dictation (listening)" : "Dictate a question"}
      disabled={disabled && !listening}
      onClick={() => (listening ? stop() : start(Ctor))}
    >
      {listening ? <IconStop /> : <IconMic />}
    </button>
  );
}

/**
 * Read one answer aloud with the browser's own voice. Only one answer reads at a time.
 * Not shown when the browser cannot speak.
 */
export function ReadAloudButton({ text }: { text: string }) {
  const owner = useId();
  const [supported] = useState(canSpeak);
  const speaking = useSpeaking(owner);
  useEffect(() => () => stopSpeaking(owner), [owner]);
  if (!supported) return null;
  return (
    <button
      type="button"
      className="icon-btn"
      aria-pressed={speaking}
      aria-label={speaking ? "Stop reading" : "Read aloud"}
      title={speaking ? "Stop reading" : "Read aloud"}
      onClick={() => (speaking ? stopSpeaking(owner) : speak(owner, text))}
    >
      {speaking ? <IconStop /> : <IconSpeaker />}
    </button>
  );
}
