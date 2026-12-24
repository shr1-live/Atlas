import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../api/errors";
import { speakReal, type RealVoice } from "./eleven";
import { jarvisStatus, speakJarvis, stopJarvis } from "./jarvis";
import { bestVoice, chunkForSpeech, rankVoices } from "./voices";
import { readPrefs, writePrefs, type VoicePrefs } from "./prefs";
import { dictationErrorMessage, getRecognition } from "../lib/speech";

export { readPrefs, DEFAULT_PREFS, type VoicePrefs } from "./prefs";

/**
 * Voice assistant: speech in (Web Speech recognition) and natural speech out.
 * Speech out uses the server's neural voice when it is set up, otherwise the most natural voice
 * the browser has. Settings stay in this browser (localStorage), never on a server.
 */
interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}

function recognitionCtor(): (new () => RecognitionLike) | null {
  return getRecognition() as unknown as (new () => RecognitionLike) | null;
}

export interface UseVoice {
  canListen: boolean;
  canSpeak: boolean;
  listening: boolean;
  speaking: boolean;
  interim: string;
  error: string | null;
  voices: SpeechSynthesisVoice[];
  current: SpeechSynthesisVoice | null;
  prefs: VoicePrefs;
  setPrefs: (p: Partial<VoicePrefs>) => void;
  listen: () => void;
  stopListening: () => void;
  cancelListening: () => void;
  speak: (text: string) => Promise<void>;
  /** Returns what was not said yet (whole sentences), so "go on" can continue. */
  stopSpeaking: () => string;
}

export function useVoice(opts: {
  lang?: string;
  onFinal: (text: string) => void;
  serverTts?: (text: string, voice?: string) => Promise<Blob | null>;
  serverAvailable?: boolean;
  real?: RealVoice;
  /** The real voice could not speak; another one says it. */
  onRealFailed?: (e: unknown) => void;
  onRealWorks?: () => void;
}): UseVoice {
  const lang = opts.lang ?? (typeof navigator !== "undefined" ? navigator.language : "en-US") ?? "en-US";
  const synth = typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null;
  const [prefs, setPrefsState] = useState<VoicePrefs>(readPrefs);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<RecognitionLike | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const onFinalRef = useRef(opts.onFinal);
  onFinalRef.current = opts.onFinal;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  useEffect(() => {
    if (!synth) return;
    const load = () => setVoices(rankVoices(synth.getVoices(), lang));
    load();
    synth.addEventListener?.("voiceschanged", load);
    return () => synth.removeEventListener?.("voiceschanged", load);
  }, [synth, lang]);

  const setPrefs = useCallback((p: Partial<VoicePrefs>) => {
    setPrefsState((old) => {
      const next = { ...old, ...p };
      writePrefs(next);
      return next;
    });
  }, []);

  const current = bestVoice(voices, lang, prefs.voiceURI);

  const stopListening = useCallback(() => {
    recRef.current?.stop();
  }, []);

  /** Microphone off now; what was heard so far is dropped. */
  const cancelListening = useCallback(() => {
    const rec = recRef.current;
    recRef.current = null;
    rec?.abort();
    setListening(false);
    setInterim("");
  }, []);

  const listen = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor) {
      setError("This browser has no speech recognition. Try Chrome or Edge.");
      return;
    }
    synth?.cancel();
    audioRef.current?.pause();
    setError(null);
    const rec = new Ctor();
    rec.lang = lang;
    rec.continuous = false;
    rec.interimResults = true;
    let finalText = "";
    // Browsers can report an old recogniser late: only the current one may change anything.
    const mine = () => recRef.current === rec;
    rec.onresult = (e) => {
      if (!mine()) return;
      let live = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript;
        else live += r[0].transcript;
      }
      setInterim((finalText + " " + live).trim());
    };
    rec.onerror = (e) => {
      if (!mine()) return;
      if (e.error === "no-speech") return; // hands-free: silence is not an error
      setError(dictationErrorMessage(e.error));
    };
    rec.onend = () => {
      if (!mine()) return;
      setListening(false);
      setInterim("");
      recRef.current = null;
      const t = finalText.trim();
      if (t) onFinalRef.current(t);
    };
    const old = recRef.current;
    recRef.current = rec;
    old?.abort();
    try {
      rec.start();
      setListening(true);
    } catch {
      recRef.current = null;
      setListening(false);
      setError("Voice input could not start.");
    }
  }, [lang, synth]);

  const optsRef = useRef(opts);
  optsRef.current = opts;
  const turn = useRef(0);
  const restUntil = useRef({ at: 0, voice: "" }); // after a failure the real voice is left alone for a while: no waiting before every sentence
  const now = useRef<{ parts: string[]; said: number } | null>(null); // what the browser voice is saying
  const stopSpeaking = useCallback(() => {
    turn.current += 1;
    const rest = stopJarvis() || (now.current?.parts.slice(now.current.said).join(" ") ?? "");
    now.current = null;
    synth?.cancel();
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setSpeaking(false);
    return rest;
  }, [synth]);

  const speak = useCallback(
    async (text: string) => {
      let clean = text.trim();
      if (!clean) return;
      stopSpeaking();
      const p = prefsRef.current;
      if (p.engine === "server" && opts.serverAvailable && opts.serverTts) {
        const blob = await opts.serverTts(clean);
        if (blob) {
          const url = URL.createObjectURL(blob);
          const audio = new Audio(url);
          audio.playbackRate = p.rate;
          audioRef.current = audio;
          setSpeaking(true);
          await new Promise<void>((resolve) => {
            audio.onended = audio.onerror = () => resolve();
            audio.play().catch(() => resolve());
          });
          URL.revokeObjectURL(url);
          setSpeaking(false);
          return;
        }
      }
      if (p.engine === "real" && optsRef.current.real && (Date.now() > restUntil.current.at || restUntil.current.voice !== p.realVoice)) {
        setSpeaking(true);
        const mine = ++turn.current;
        const unsaid = await speakReal(clean, { get: optsRef.current.real, voice: p.realVoice, speed: p.rate, failed: (e) => {
          const code = e instanceof ApiError ? e.code : "late";
          restUntil.current = { at: Date.now() + (code === "busy" ? 10_000 : code === "used_up" ? 1_800_000 : 120_000), voice: p.realVoice };
          optsRef.current.onRealFailed?.(e);
        } });
        if (mine !== turn.current) return; // stopped meanwhile
        setSpeaking(false);
        if (!unsaid) return optsRef.current.onRealWorks?.();
        clean = unsaid;
      }
      if (p.engine === "jarvis" || (p.engine === "real" && jarvisStatus().state === "ready")) {
        setSpeaking(true);
        const unsaid = await speakJarvis(clean, { voice: p.jarvisVoice, speed: p.rate, robot: p.robot });
        setSpeaking(false);
        if (!unsaid) return;
        clean = unsaid;
      }
      if (!synth) return;
      const voice = bestVoice(synth.getVoices(), lang, p.voiceURI);
      const parts = chunkForSpeech(clean);
      const mine = { parts, said: 0 };
      now.current = mine;
      setSpeaking(true);
      await new Promise<void>((resolve) => {
        parts.forEach((part, i) => {
          const u = new SpeechSynthesisUtterance(part);
          if (voice) u.voice = voice;
          u.lang = voice?.lang ?? lang;
          u.rate = p.rate;
          u.pitch = 1;
          u.onend = u.onerror = () => {
            mine.said = i + 1;
            if (i === parts.length - 1 || now.current !== mine) resolve();
          };
          synth.speak(u);
        });
        if (!parts.length) resolve();
      });
      if (now.current === mine) now.current = null;
      setSpeaking(false);
    },
    [lang, opts.serverAvailable, opts.serverTts, stopSpeaking, synth],
  );

  useEffect(() => () => {
    const rec = recRef.current;
    recRef.current = null;
    rec?.abort();
    stopJarvis();
    synth?.cancel();
  }, [synth]);

  return {
    canListen: recognitionCtor() !== null,
    canSpeak: synth !== null || !!opts.serverAvailable,
    listening,
    speaking,
    interim,
    error,
    voices,
    current,
    prefs,
    setPrefs,
    listen,
    stopListening,
    cancelListening,
    speak,
    stopSpeaking,
  };
}
