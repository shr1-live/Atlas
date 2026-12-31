import { useEffect, useState } from "react";
import { ApiError } from "../api/errors";
import type { RealVoiceInfo } from "../api/types";
import { useApp } from "../context";
import { LOCAL_DEFAULT_URL, savedLocalUrl } from "../lib/localAgent";
import { useLinked, viaServer } from "../lib/linked";
import { audio } from "../voice/atlasVoice";
import type { UseVoice } from "../voice/useVoice";

/** The human-sounding voice: the person's own ElevenLabs account. The key is in Atlas Fixer, never here. */
export function RealVoiceSettings({ voice }: { voice: UseVoice }) {
  const { api } = useApp();
  const here = useLinked() && !viaServer();
  const [info, setInfo] = useState<RealVoiceInfo | null>(null);
  const [why, setWhy] = useState("");
  const [n, setN] = useState(0);
  const { prefs, setPrefs } = voice;
  const on = prefs.engine === "real";
  useEffect(() => {
    if (!here || !api.local?.voice) return;
    const stop = new AbortController();
    api.local.voice({ signal: stop.signal }).then(
      (x) => (setInfo(x), setWhy("")),
      (e: unknown) => !stop.signal.aborted && setWhy(e instanceof ApiError && e.status !== 404 && e.message ? e.message : "This Atlas Fixer is too old for it. Update it."),
    );
    return () => stop.abort();
  }, [api, here, n]);
  if (!api.local?.voice) return null;
  const first = info?.voices[0]?.id;
  return (
    <div className="field">
      <span className="field-label">Real voice (ElevenLabs)</span>
      {!here ? (
        <p className="small muted">This works on the computer where Atlas Fixer runs.</p>
      ) : why ? (
        <p className="field-error" role="alert">{why}</p>
      ) : !info ? (
        <p className="small muted">Looking for your voices</p>
      ) : !info.on ? (
        <p className="small">
          Not connected yet. Give your ElevenLabs key to{" "}
          <a href={`${savedLocalUrl() || LOCAL_DEFAULT_URL}/setup`} target="_blank" rel="noreferrer">
            the page on this computer
          </a>
          , not here. Then press Check again.
        </p>
      ) : !first ? (
        <p className="small">Your ElevenLabs account shows no ready-made voices.</p>
      ) : (
        <>
          {on && (
            <select aria-label="Real voice" value={prefs.realVoice} onChange={(e) => setPrefs({ realVoice: e.target.value })}>
              {info.voices.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.about ? `${x.name} (${x.about})` : x.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className={on ? "btn btn-small" : "btn btn-primary btn-small"}
            onClick={() => {
              audio(); // from this click, so that the browser allows sound
              setPrefs(on ? { engine: "browser" } : { engine: "real", realVoice: info.voices.some((x) => x.id === prefs.realVoice) ? prefs.realVoice : first });
            }}
          >
            {on ? "Stop using the real voice" : "Use the real voice"}
          </button>
          {info.left !== null && <p className="small muted">{info.left.toLocaleString("en-IN")} credits left this month.</p>}
        </>
      )}
      {here && (!info?.on || why) && (
        <button type="button" className="btn btn-small" onClick={() => setN(n + 1)}>
          Check again
        </button>
      )}
      <p className="small muted">Everything Atlas says aloud is then sent to ElevenLabs, also your meetings, reminders and words from documents. The free plan is for private use only.</p>
    </div>
  );
}
