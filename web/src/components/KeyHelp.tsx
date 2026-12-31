import { useEffect, useState } from "react";
import { useApp } from "../context";
import { KEY_REFUSED } from "../lib/refusals";

/** Google's code words (ai/atlas_ai/llm/gemini.py, why_refused) in plain words, and what to do. */
const REASONS: [RegExp, string][] = [
  [/KEY_REPORTED_LEAKED/, "Google blocked this key because it was seen in a public place. Make a new key."],
  [/PROJECT_DENIED/, "Google does not let the project of this key use Gemini. Make a new key in a new project."],
  [/SERVICE_DISABLED/, "Gemini is not switched on for the project of this key. Switch on “Generative Language API” there, or make the key in Google AI Studio."],
  [/API_KEY_SERVICE_BLOCKED/, "This key is limited to other Google services. Allow “Generative Language API” for it, or make a new key in Google AI Studio."],
  [/REFERRER_BLOCKED|IP_ADDRESS_BLOCKED|ANDROID_APP_BLOCKED|IOS_APP_BLOCKED/, "This key only works from certain web sites or addresses, and the Atlas server is not one of them. Remove that limit from the key."],
  [/API_KEY_INVALID|UNAUTHENTICATED/, "Google does not know this key. It was deleted, or not copied completely. Make a new key."],
];
export const keyReason = (why: string) => REASONS.find(([re]) => re.test(why))?.[1] ?? "";

/** The AI key was refused. An admin gets the reason and the way to repair it; everybody else is told to ask an admin. */
export function KeyHelp() {
  const { api, me } = useApp();
  const admin = me.role === "admin";
  const [why, setWhy] = useState("");
  const [works, setWorks] = useState(false); // an old answer in the chat, and the key was not refused since
  useEffect(() => {
    if (!admin) return;
    const c = new AbortController();
    Promise.resolve()
      .then(() => api.ai.llmStatus({ signal: c.signal }))
      .then((s) => {
        if (c.signal.aborted) return;
        setWhy(s?.providers?.find((p) => p.why)?.why ?? "");
        setWorks(!!s?.providers?.find((p) => p.id === "gemini")?.available);
      })
      .catch(() => {});
    return () => c.abort();
  }, [api, admin]);
  if (!admin) return <p className="notice notice-warning">{KEY_REFUSED}</p>;
  if (works) return <p className="notice notice-warning">The AI key was refused for this answer, but not since then. Ask again.</p>;
  return (
    <div className="notice notice-warning key-help">
      <p>
        <b>The AI key of Atlas was refused.</b> {keyReason(why) || "Until it works, Atlas can only quote your documents."}
      </p>
      <ol>
        <li>
          Make a key in{" "}
          <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">
            Google AI Studio
          </a>
          .
        </li>
        <li>In Render, open the service of the Atlas AI, then Environment, and put it in GEMINI_API_KEY.</li>
        <li>Save. Render starts the service again; ask your question after two minutes.</li>
      </ol>
      {why && <p className="small">Answer of Google: {why}</p>}
    </div>
  );
}
