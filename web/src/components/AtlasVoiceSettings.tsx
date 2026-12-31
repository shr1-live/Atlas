import { CALL_ME, type CallMe } from "../lib/butler";
import { ATLAS_VOICES, atlasVoiceSupported, audio, cancelAtlasVoice, loadAtlasVoice, MODEL_MB, useAtlasVoice } from "../voice/atlasVoice";
import type { UseVoice } from "../voice/useVoice";

/** The Atlas voice, how Atlas calls the person, and talking over it. */
export function AtlasVoiceSettings({ voice }: { voice: UseVoice }) {
  const { state, progress, why } = useAtlasVoice();
  const { prefs, setPrefs } = voice;
  const on = prefs.engine === "atlas";
  const get = async () => {
    audio(); // from this click, so that the browser allows sound
    if (await loadAtlasVoice(true)) setPrefs({ engine: "atlas" });
  };
  return (
    <>
      {atlasVoiceSupported() && (
        <div className="field atlas-voice">
          <span className="field-label">Atlas voice</span>
          {on && state === "ready" ? (
            <p className="small muted">On. It runs on this computer. What Atlas says is not sent anywhere.</p>
          ) : state === "loading" || state === "checking" ? (
            <>
              <progress max={1} value={state === "loading" ? progress : undefined} aria-label="Loading the Atlas voice" />
              <p className="small muted">{progress > 0 && progress < 1 ? `${Math.round(progress * 100)} percent of ${MODEL_MB} MB` : "Getting it ready"}</p>
              <button type="button" className="btn btn-small" onClick={() => { cancelAtlasVoice(); if (on) setPrefs({ engine: "browser" }); /* a choice: it does not start again by itself */ }}>
                Cancel
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn btn-primary btn-small" onClick={() => void get()}>
                {state === "ready" ? "Use the Atlas voice" : `Get the Atlas voice (${MODEL_MB} MB, once)`}
              </button>
              <p className="small muted">A calm British voice that runs on this computer. What Atlas says is not sent anywhere.</p>
            </>
          )}
          {state === "failed" && (
            <p className="field-error" role="alert">
              The Atlas voice did not load ({why}). Until then a deep voice of the browser speaks. Check your connection and try again.
            </p>
          )}
        </div>
      )}
      {on && (
        <>
          <div className="field">
            <label htmlFor="atlas-speaker">Atlas speaks as</label>
            <select id="atlas-speaker" value={prefs.atlasVoice} onChange={(e) => setPrefs({ atlasVoice: e.target.value })}>
              {ATLAS_VOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>
          <label className="check">
            <input type="checkbox" checked={prefs.robot} onChange={(e) => setPrefs({ robot: e.target.checked })} />
            Light computer sound
          </label>
        </>
      )}
      <div className="field">
        <label htmlFor="call-me">Atlas calls you</label>
        <select id="call-me" value={prefs.callMe} onChange={(e) => setPrefs({ callMe: e.target.value as CallMe })}>
          {CALL_ME.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </div>
      <label className="check">
        <input type="checkbox" checked={prefs.talkOver} onChange={(e) => setPrefs({ talkOver: e.target.checked })} />
        Stop when I talk over it
      </label>
      <p className="muted small">Your browser watches how loud the microphone is while Atlas speaks. That sound is not recorded or sent. It works best with headphones.</p>
    </>
  );
}
