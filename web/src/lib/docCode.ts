import { ApiError, type Api, type DocumentRecord } from "../api";
import { documentText } from "./buildOrder";
import { buildsNow, startBuild, whyNotBuild } from "./builds";
import { viaServer } from "./linked";

/** What is asked for with one click. The builder adds its own rules: tests, no internet, the facts of the document unchanged. */
export const WHAT = [
  "Turn this document into working code, with one screen that lets a person use it.",
  "Look at what the document holds and choose what fits.",
  "Rules, limits or prices: a calculator or a checker that tells yes or no and why.",
  "Steps or a checklist: a guided form that remembers what is done.",
  "A table: a table to sort, filter and search.",
  "Code, SQL, a formula or pseudo code: a version that runs in the browser, with the original text next to it.",
  "Each rule of the document is one named function in logic.js, with a comment that names the part of the document it comes from, and it has a test.",
  "Next to each result show the rule that gave it, in the words of the document.",
].join(" ");

/** The start of the document, in order. No model is asked for this. null: it could not be read. `part`: not all of it. */
export async function readPaper(api: Api, d: DocumentRecord, signal?: AbortSignal): Promise<{ title: string; text: string; part: boolean } | null> {
  const c = await api.ai.askContext("Summarise this document", { documentId: d.id, ...(signal ? { signal } : {}) });
  if (c.refused) return null;
  const t = documentText(c.passages);
  return t.text ? { title: d.title, text: t.text, part: t.cut || d.chunk_count > c.passages.length } : null;
}

export interface Started {
  id: string;
  title: string;
  part: boolean;
}
const sorry = (message: string) => new ApiError({ status: 409, code: "no_build", message });
const READ_MS = 30_000;

/** One click on a document: its rules become a small app with tests. The click is the person's yes; the page says before where the text goes. */
export async function documentToCode(api: Api, d: DocumentRecord): Promise<Started> {
  if (viaServer()) throw sorry("From here Atlas cannot send a document to your computer. Open Atlas at the computer and click it there.");
  const no = await whyNotBuild(api);
  if (no) throw sorry(no);
  const stop = new AbortController();
  const t = setTimeout(() => stop.abort(), READ_MS);
  const paper = await readPaper(api, d, stop.signal)
    .catch((e: unknown) => {
      if (e instanceof ApiError && e.message) throw e;
      return null;
    })
    .finally(() => clearTimeout(t));
  if (!paper) throw sorry(`Atlas could not read ${d.title}, so nothing was built. Try again in a minute.`);
  // The name goes into the order itself, between quotes: it must not be able to close them
  const title = d.title.replace(/["“”]/g, "'").trim().slice(0, 60);
  await startBuild(api, { title, what: WHAT, data: "", extra: "", document: paper.text, document_title: paper.title.slice(0, 300) }, title);
  return { id: buildsNow().building?.id ?? "", title, part: paper.part };
}
