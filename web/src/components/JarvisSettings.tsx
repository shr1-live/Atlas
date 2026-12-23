import { CALL_ME, type CallMe } from "../lib/butler";
import { audio, cancelJarvis, JARVIS_VOICES, jarvisSupported, loadJarvis, MODEL_MB, useJarvis } from "../voice/jarvis";
import type { UseVoice } from "../voice/useVoice";

/** The Jarvis voice, how Atlas calls the person, and talking over it. */
export function JarvisSettings({ voice }: { voice: UseVoice }) {
  const { state, progress, why } = useJarvis();
  const { prefs, setPrefs } = voice;
  const on = prefs.engine === "jarvis";
  const get = async () => {
    audio(); // from this click, so that the browser allows sound
    if (await loadJarvis(true)) setPrefs({ engine: "jarvis" });
  };
  return (
    <>
      {jarvisSupported() && (
        <div className="field jarvis">
          <span className="field-label">Jarvis voice</span>
          {on && state === "ready" ? (
            <button type="button" className="btn btn-small" onClick={() => setPrefs({ engine: "browser" })}>
              Use the browser voice instead
            </button>
          ) : state === "loading" || state === "checking" ? (
            <>
              <progress max={1} value={state === "loading" ? progress : undefined} aria-label="Loading the Jarvis voice" />
              <p className="small muted">{progress > 0 && progress < 1 ? `${Math.round(progress * 100)} percent of ${MODEL_MB} MB` : "Getting it ready"}</p>
              <button type="button" className="btn btn-small" onClick={cancelJarvis}>
                Cancel
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn btn-primary btn-small" onClick={() => void get()}>
                {state === "ready" ? "Use the Jarvis voice" : `Get the Jarvis voice (${MODEL_MB} MB, once)`}
              </button>
              <p className="small muted">A calm British voice that runs on this computer. What Atlas says is not sent anywhere.</p>
            </>
          )}
          {state === "failed" && (
            <p className="field-error" role="alert">
              The Jarvis voice did not load ({why}). Atlas uses the browser voice. Check your connection and try again.
            </p>
          )}
        </div>
      )}
      {on && (
        <>
          <div className="field">
            <label htmlFor="jarvis-voice">Jarvis speaks as</label>
            <select id="jarvis-voice" value={prefs.jarvisVoice} onChange={(e) => setPrefs({ jarvisVoice: e.target.value })}>
              {JARVIS_VOICES.map((v) => (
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
