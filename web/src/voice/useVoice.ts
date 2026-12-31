import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../api/errors";
import { speakReal, type RealVoice } from "./eleven";
import { atlasVoiceStatus, speakAtlasVoice, stopAtlasVoice } from "./atlasVoice";
import { bestVoice, chunkForSpeech, deepVoice, rankVoices } from "./voices";
import { readPrefs, writePrefs, type VoicePrefs } from "./prefs";
import { dictationErrorMessage, getRecognition } from "../lib/speech";

export { readPrefs, DEFAULT_PREFS, type VoicePrefs } from "./prefs";

/** A browser voice that has not begun after this many seconds will not begin any more. */
const NO_START_S = 12;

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
  /** false: no voice could say it (all or a part), so it must be shown. true: said, or stopped on purpose. */
  speak: (text: string) => Promise<boolean>;
  /** Returns what was not said yet (whole sentences), so "go on" can continue. */
  stopSpeaking: () => string;
}

export function useVoice(opts: {
  lang?: string;
  onFinal: (text: string) => void;
  /** Words were heard, but the browser ended before it was sure of them. */
  onUnsure?: (text: string) => void;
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
  const onUnsureRef = useRef(opts.onUnsure);
  onUnsureRef.current = opts.onUnsure;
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

  /** What the browser voice is saying. The utterances are kept: a browser may drop one nobody holds, and then never tells its end. */
  const now = useRef<{ parts: string[]; said: number; held: SpeechSynthesisUtterance[] } | null>(null);
  const listen = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor) {
      setError("This browser has no speech recognition. Try Chrome or Edge.");
      return;
    }
    now.current = null; // stopped on purpose, not a voice that broke
    synth?.cancel();
    audioRef.current?.pause();
    setError(null);
    const rec = new Ctor();
    rec.lang = lang;
    rec.continuous = false;
    rec.interimResults = true;
    let finalText = "";
    let unsure = ""; // heard after the last sure words
    let broke = false;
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
      unsure = live;
      setInterim((finalText + " " + live).trim());
    };
    rec.onerror = (e) => {
      if (!mine()) return;
      if (e.error === "no-speech") return; // hands-free: silence is not an error
      broke = true;
      setError(dictationErrorMessage(e.error));
    };
    rec.onend = () => {
      if (!mine()) return;
      setListening(false);
      setInterim("");
      recRef.current = null;
      const t = finalText.trim();
      if (t) onFinalRef.current(t);
      else if (unsure.trim() && !broke) onUnsureRef.current?.(unsure.trim());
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
  const stopSpeaking = useCallback(() => {
    turn.current += 1;
    const rest = stopAtlasVoice() || (now.current?.parts.slice(now.current.said).join(" ") ?? "");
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
    async (text: string): Promise<boolean> => {
      let clean = text.trim();
      if (!clean) return false;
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
          return true;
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
        if (mine !== turn.current) return true; // stopped meanwhile
        setSpeaking(false);
        if (!unsaid) {
          optsRef.current.onRealWorks?.();
          return true;
        }
        clean = unsaid;
      }
      if (p.engine === "atlas" || (p.engine === "real" && atlasVoiceStatus().state === "ready")) {
        setSpeaking(true);
        const unsaid = await speakAtlasVoice(clean, { voice: p.atlasVoice, speed: p.rate, robot: p.robot });
        setSpeaking(false);
        if (!unsaid) return true;
        clean = unsaid;
      }
      if (!synth) return false;
      const { voice, pitch } = deepVoice(synth.getVoices(), lang, p.voiceURI);
      const parts = chunkForSpeech(clean);
      const mine = { parts, said: 0, held: [] as SpeechSynthesisUtterance[] };
      now.current = mine;
      setSpeaking(true);
      let heard = parts.length > 0;
      let watch = 0;
      await new Promise<void>((resolve) => {
        let begun = false;
        let quiet = 0;
        // Some browsers never report a start or an end. Without this Talk would stay on "Speaking" for ever.
        watch = window.setInterval(() => {
          if (now.current !== mine) return resolve();
          quiet = begun && (synth.speaking || synth.pending) ? 0 : quiet + 1;
          if (quiet < (begun ? 3 : synth.speaking ? NO_START_S * 2 : NO_START_S)) return;
          if (!begun) heard = false;
          now.current = null;
          synth.cancel();
          resolve();
        }, 1000);
        parts.forEach((part, i) => {
          const u = new SpeechSynthesisUtterance(part);
          if (voice) u.voice = voice;
          u.lang = voice?.lang ?? lang;
          u.rate = p.rate;
          u.pitch = pitch;
          const ended = () => {
            begun = true;
            quiet = 0;
            mine.said = i + 1;
            if (i === parts.length - 1 || now.current !== mine) resolve();
          };
          u.onstart = () => {
            begun = true;
            quiet = 0;
          };
          u.onend = ended;
          u.onerror = () => {
            if (now.current === mine) heard = false; // nobody stopped it: the voice did not work
            ended();
          };
          mine.held.push(u);
          synth.speak(u);
        });
        if (!parts.length) resolve();
      });
      window.clearInterval(watch);
      if (now.current !== null && now.current !== mine) return true; // something newer speaks
      now.current = null;
      setSpeaking(false);
      return heard;
    },
    [lang, opts.serverAvailable, opts.serverTts, stopSpeaking, synth],
  );

  useEffect(() => () => {
    const rec = recRef.current;
    recRef.current = null;
    rec?.abort();
    stopAtlasVoice();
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
