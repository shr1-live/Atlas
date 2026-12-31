"""RAG quality in one place: chunking, search mode and Top-K, then the answers, per model.

    python evals/rag_quality.py                     search: 5 ways to cut, 3 ways to search, Top-K 1 3 5 10
    python evals/rag_quality.py --answers           answers: who failed, the search or the writing; every model that is set up
    python evals/rag_quality.py --answers --judge claude     also ask a model as the judge, and measure the judge itself
    add --offline when the real search model cannot be loaded: a simple stand-in is used, so compare rows, do not quote the numbers
    add --out FILE.md to keep the report

Same 18 synthetic documents and 94 questions as search_quality.py (70 with an answer, 24 without).
The real search model is loaded from the fastembed cache. Answer models come from the environment, like in the service.
"""
from __future__ import annotations

import argparse
import json
import math
import re
import statistics
import sys
import time
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "ai"))

from atlas_ai.llm.base import ModelError  # noqa: E402
from atlas_ai.service.chunking import chunk_pages  # noqa: E402

WORD = re.compile(r"[^\W_]+")
SENTENCE = re.compile(r"(?<=[.!?])\s+|\n+")
SMALL = frozenset("a an and are as at be by can do for from has have i if in is it me my of on or our that the there this to we what when where which who will with you your".split())
NOT = frozenset("not no never none cannot without".split())
Embed = Callable[[list[str]], list[list[float]]]


def words(t: str) -> list[str]:
    return [w for w in WORD.findall(t.lower()) if w not in SMALL]


def sentences(t: str) -> list[str]:
    return [s.strip() for s in SENTENCE.split(t) if s.strip()]


# ---- five ways to cut a document. Every one gives (text) pieces; the caller keeps the document with each piece. ----
def cut_fixed(text: str, size: int = 500, overlap: int = 60) -> list[str]:
    """Every `size` characters, also in the middle of a word. The simplest way, and the one to beat."""
    if not 0 <= overlap < size:
        raise ValueError("overlap must be from 0 to less than size")
    return [text[i:i + size] for i in range(0, max(1, len(text) - overlap), size - overlap) if text[i:i + size].strip()]


def cut_tokens(text: str, size: int = 110, overlap: int = 15) -> list[str]:
    """Every `size` words (a word is about 1.3 tokens). Never cuts inside a word."""
    if not 0 <= overlap < size:
        raise ValueError("overlap must be from 0 to less than size")
    w = text.split()
    return [" ".join(w[i:i + size]) for i in range(0, max(1, len(w) - overlap), size - overlap) if w[i:i + size]]


def cut_sentences(text: str, size: int = 500, overlap: int = 60) -> list[str]:
    """What Atlas does today: whole sentences up to `size`, with a short overlap (service/chunking.py)."""
    return [c for c, _ in chunk_pages([(None, text)], size, overlap)]


def cut_structure(text: str, size: int = 500, overlap: int = 60) -> list[str]:
    """One piece per heading, the heading stays with its text. A long section is cut by sentences, each part with the heading."""
    out, head, lines = [], "", []

    def flush() -> None:
        part = "\n".join(lines).strip()
        if part:
            room = max(80, size - len(head) - 1)
            out.extend(f"{head}\n{c}".strip() for c in cut_sentences(part, room, min(overlap, room // 4)))
        lines.clear()
    for ln in text.splitlines():
        if re.match(r"#{1,6}\s", ln):
            flush()
            head = ln.lstrip("# ").strip()
        else:
            lines.append(ln)
    flush()
    return out or cut_sentences(text, size, overlap)


def cut_semantic(text: str, embed: Embed, size: int = 500, share: float = 0.3) -> list[str]:
    """A new piece where the meaning changes most: the `share` weakest links between two sentences, or when `size` is full."""
    s = sentences(text)
    if len(s) < 3:
        return s
    v = embed(s)
    link = [cosine(a, b) for a, b in zip(v, v[1:])]
    weak = sorted(link)[max(0, int(len(link) * share) - 1)]
    out, cur = [], s[0]
    for nxt, l in zip(s[1:], link):
        if l <= weak or len(cur) + len(nxt) + 1 > size:
            out.append(cur)
            cur = nxt
        else:
            cur += " " + nxt
    return [*out, cur]


def cosine(a, b) -> float:
    d = math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(x * x for x in b))
    return sum(x * y for x, y in zip(a, b)) / d if d else 0.0


def stand_in(texts: list[str], dims: int = 512) -> list[list[float]]:
    """NOT a language model: letter triples counted into a vector. Only for a computer without the real search model."""
    import zlib
    out = []
    for t in texts:
        v = [0.0] * dims
        for w in words(t):
            for i in range(max(1, len(w) - 2)):
                v[zlib.crc32(w[i:i + 3].encode()) % dims] += 1.0
        out.append([math.sqrt(x) for x in v])
    return out


# ---- search ----
@dataclass
class Index:
    pieces: list[str]
    docs: list[str]
    embed: Embed
    vectors: list = field(default_factory=list)

    def __post_init__(self) -> None:
        self.vectors = self.embed(self.pieces)
        self.bags = [Counter(words(p)) for p in self.pieces]
        self.df = Counter(w for b in self.bags for w in b)
        self.mean = statistics.fmean(sum(b.values()) for b in self.bags) or 1.0

    def meaning(self, q: str) -> list[int]:
        v = self.embed([q])[0]
        return sorted(range(len(self.pieces)), key=lambda i: -cosine(v, self.vectors[i]))

    def keyword(self, q: str) -> list[int]:
        """BM25. A piece without any of the words is not a hit."""
        def score(b: Counter) -> float:
            n = sum(b.values())
            return sum(math.log(1 + (len(self.bags) - self.df[w] + .5) / (self.df[w] + .5)) * b[w] * 2.2 / (b[w] + 1.2 * (.25 + .75 * n / self.mean))
                       for w in set(words(q)) if w in b)
        s = [score(b) for b in self.bags]
        return sorted((i for i in range(len(s)) if s[i] > 0), key=lambda i: -s[i])

    def hybrid(self, q: str, weight: float = 0.5) -> list[int]:
        """Both lists joined by rank, with the weight the service uses."""
        f: dict[int, float] = {}
        for w, lst in ((1.0, self.meaning(q)[:20]), (weight, self.keyword(q)[:20])):
            for r, i in enumerate(lst, 1):
                f[i] = f.get(i, 0.0) + w / (60 + r)
        return sorted(f, key=lambda i: -f[i])


def rank_metrics(good: list[bool], k: int, relevant: int) -> dict[str, float]:
    """good: is the piece at this place a right one. relevant: how many right pieces exist (overlap can make more than one)."""
    top = good[:k]
    dcg = sum(1 / math.log2(i + 2) for i, g in enumerate(top) if g)
    best = sum(1 / math.log2(i + 2) for i in range(min(k, relevant)))
    return {"recall": float(any(top)), "precision": sum(top) / k,
            "mrr": next((1 / (i + 1) for i, g in enumerate(top) if g), 0.0), "ndcg": dcg / best if best else 0.0}


def measure(index: Index, questions: list[dict], mode: str, ks: tuple[int, ...]) -> dict:
    """`lost`: the right words stand in no single piece, so no search can find them. That is a fault of the cutting."""
    rows, times, lost = {k: [] for k in ks}, [], 0
    for q in questions:
        flat = " ".join(q["expect"].split())
        right = {i for i, p in enumerate(index.pieces) if index.docs[i] == q["document"] and flat in " ".join(p.split())}
        lost += not right
        t0 = time.perf_counter()
        order = getattr(index, mode)(q["question"])
        times.append((time.perf_counter() - t0) * 1000)
        for k in ks:
            rows[k].append(rank_metrics([i in right for i in order], k, len(right)))
    return {"lost": lost, "ms": statistics.median(times),
            **{k: {m: statistics.fmean(r[m] for r in rs) for m in rs[0]} for k, rs in rows.items()}}


# ---- answers ----
def denies(sentence: str) -> bool:
    return bool(NOT & set(WORD.findall(sentence.lower()))) or "n't" in sentence.lower()


def grounded(answer: str, passages: list[str], share: float = 0.6) -> tuple[int, int]:
    """(sentences with support, all sentences). Support: enough of its words, and every number, stand in one passage, and the
    nearest sentence there says yes or no like the answer does. Counted by code: it does not understand the text."""
    texts = [(set(words(p)), [(set(words(x)), denies(x)) for x in sentences(p)]) for p in passages]
    s = [x for x in sentences(re.sub(r"\[\d+(?:,\s?\d+)*\]", "", answer)) if words(x)]
    ok = 0
    for x in s:
        w = set(words(x)) - NOT
        nums = {n for n in w if n[0].isdigit()}
        ok += bool(w) and any(nums <= b and len(w & b) / len(w) >= share and max(near, key=lambda n: len(w & n[0]))[1] == denies(x)
                              for b, near in texts if near)
    return ok, len(s)


def verdict(q: dict, out, found: str = "") -> str:
    """right, or whose fault it is. `found`: the text the search gave back.
    search: the right words were not in it. refused_wrongly: they were, and Atlas said it knows nothing. writing: they were, and the answer lacks them."""
    if q["expect"] is None:
        return "right" if out.refused else "answered_without_evidence"
    flat = lambda t: " ".join((t or "").lower().split())  # noqa: E731
    want = flat(q["expect"])
    evidence = " ".join([found, *(x["excerpt"] for x in out.sources)])
    if not out.refused and want in flat(out.answer):
        said, written = ([denies(x) for x in sentences(t) if want in flat(x)] for t in (out.answer, evidence))
        return "writing" if said and written and said[0] not in written else "right"      # "you may NOT ..." is not the same fact
    if want not in flat(evidence):
        return "search"
    if out.refused:
        return "refused_wrongly"
    if set(words(want)) <= set(words(out.answer)):
        return "right"                       # the same facts in another order
    return "writing"


JUDGE_VERSION = "judge-v1"
JUDGE = (ROOT / "ai/atlas_ai/prompts/judge_v1.md")


def judge_prompt(question: str, answer: str, passages: list[str]) -> str:
    data = json.dumps({"question": question, "answer": answer, "passages": passages}, ensure_ascii=False)
    return JUDGE.read_text(encoding="utf-8").replace("{{DATA}}", data)


def judge(model, question: str, answer: str, passages: list[str]) -> dict | None:
    """The judge's opinion, or None when there is no clean one. None is never counted as a pass."""
    try:
        res = getattr(model, "generate_text", model.generate)(judge_prompt(question, answer, passages), prompt_version=JUDGE_VERSION,
                                                               deadline=time.monotonic() + 60)
        got = json.loads(re.sub(r"^```(?:json)?\s*|\s*```$", "", res.text.strip()))
    except (ModelError, ValueError, RecursionError):
        return None
    if not isinstance(got, dict) or any(type(got.get(k)) is not bool for k in ("supported", "answers_question")):
        return None
    return {"supported": got["supported"], "answers_question": got["answers_question"], "good": got["supported"] and got["answers_question"]}


def agreement(pairs: list[tuple[bool, bool]]) -> dict[str, float]:
    """How far the judge can be trusted: share of equal opinions, and Cohen's kappa (0 = no better than chance, 1 = always equal)."""
    n = len(pairs)
    if not n:
        return {"n": 0, "same": 0.0, "kappa": 0.0}
    same = sum(a == b for a, b in pairs) / n
    pa, pb = sum(a for a, _ in pairs) / n, sum(b for _, b in pairs) / n
    luck = pa * pb + (1 - pa) * (1 - pb)
    return {"n": n, "same": same, "kappa": (same - luck) / (1 - luck) if luck < 1 else float(same == 1)}


class Meter:
    """A model with a counter around it: calls, tokens, cost and time, as the service would pay them."""

    def __init__(self, model) -> None:
        self._m, self.name = model, getattr(model, "name", "?")
        self.calls = self.tokens_in = self.tokens_out = self.failed = 0
        self.cost, self.ms = 0.0, []

    def generate(self, prompt: str, **kw):
        t0 = time.perf_counter()
        self.calls += 1
        try:
            r = getattr(self._m, "generate_text", self._m.generate)(prompt, **kw)
        except Exception:
            self.failed += 1
            raise
        self.ms.append((time.perf_counter() - t0) * 1000)
        self.tokens_in, self.tokens_out, self.cost = self.tokens_in + r.tokens_in, self.tokens_out + r.tokens_out, self.cost + r.cost_usd
        return r


def recommend(rows: list[dict]) -> str:
    """Most right answers wins. Within two answers of the best: the cheaper one, then the faster one.
    Only models that answered every call: after a failed call Atlas shows a quote, and that is not the model's work."""
    rows = [r for r in rows if r.get("model") and not r.get("failed")]
    if not rows:
        return "none. No AI model was measured without failed calls."
    best = max(r["right"] for r in rows)
    near = sorted((r for r in rows if best - r["right"] <= 2), key=lambda r: (r["cost"], r["ms"]))
    r = near[0]
    why = "most right answers" if r["right"] == best else f"only {best - r['right']} fewer right answers than the best, and cheaper or faster"
    return f"{r['name']}: {why} ({r['right']} right, {r['cost']:.4f} USD, {r['ms']:.0f} ms per question)."


# ---- the runs ----
def load() -> tuple[dict[str, str], list[dict]]:
    from atlas_ai.service.seed import CORPUS, SEED_DIR
    files = sorted((ROOT / "evals/search/docs").glob("*.md")) + [SEED_DIR / n for n in CORPUS]
    rows = (ROOT / "evals/search/questions.jsonl").read_text(encoding="utf-8").splitlines()
    return {f.name: f.read_text(encoding="utf-8") for f in files}, [json.loads(x) for x in rows if x.strip()]


def real_embed() -> Embed:
    from atlas_ai.service.store_embed import BgeEmbedder
    e = BgeEmbedder()
    # one text: a question. More: passages. The real model reads the two differently.
    return lambda t: [e.embed_query(t[0])] if len(t) == 1 else e.embed_documents(t)


def search_report(embed: Embed, size: int, overlap: int) -> list[str]:
    docs, qs = load()
    qs = [q for q in qs if q["expect"] is not None]
    cuts = {"fixed": lambda t: cut_fixed(t, size, overlap), "words": lambda t: cut_tokens(t, max(20, size * 11 // 50), overlap // 4),
            "sentences (today)": lambda t: cut_sentences(t, size, overlap), "headings": lambda t: cut_structure(t, size, overlap),
            "meaning": lambda t: cut_semantic(t, embed, size)}
    out = [f"## Ways to cut a document (hybrid search, pieces of about {size} characters, overlap {overlap})", "",
           "| Way | Pieces | Answer cut apart | Recall@3 | Precision@3 | MRR@10 | nDCG@10 |", "|---|---|---|---|---|---|---|"]
    kept = None
    for name, cut in cuts.items():
        pieces = [(p, d) for d, t in docs.items() for p in cut(t)]
        ix = Index([p for p, _ in pieces], [d for _, d in pieces], embed)
        m = measure(ix, qs, "hybrid", (3, 10))
        out.append(f"| {name} | {len(pieces)} | {m['lost']} of {len(qs)} | {m[3]['recall']:.2f} | {m[3]['precision']:.2f} | {m[10]['mrr']:.2f} | {m[10]['ndcg']:.2f} |")
        kept = ix if "today" in name else kept
    out += ["", "## Ways to search, and Top-K (cut by sentences)", "",
            "| Search | Recall@1 | @3 | @5 | @10 | Precision@1 | @3 | @5 | @10 | MRR@10 | Median ms |", "|---|" + "---|" * 10]
    for mode, name in (("keyword", "Words (BM25)"), ("meaning", "Meaning (vectors)"), ("hybrid", "Both (hybrid)")):
        m = measure(kept, qs, mode, (1, 3, 5, 10))
        out.append(f"| {name} | " + " | ".join(f"{m[k]['recall']:.2f}" for k in (1, 3, 5, 10)) + " | " + " | ".join(f"{m[k]['precision']:.2f}" for k in (1, 3, 5, 10))
                   + f" | {m[10]['mrr']:.2f} | {m['ms']:.1f} |")
    return out


class EvalStore:
    """The service's in-memory store with this file's hybrid search in it, so the real answer code runs on top."""

    def __init__(self, embed: Embed, size: int, overlap: int) -> None:
        from atlas_ai.service.store import InMemoryStore, new_record
        docs, _ = load()
        self._s = InMemoryStore()
        for name, text in docs.items():
            self._s.add(new_record(text.split("\n")[0].lstrip("# "), "hr", "org", cut_sentences(text, size, overlap), sha256=name, filename=name,
                                   mime="text/markdown", uploaded_by="eval"))
        self._rows = [(d, i, p) for d in self._s.list_all() for i, p in enumerate(d.passages)]
        self._ix = Index([p for _, _, p in self._rows], [d.filename for d, _, _ in self._rows], embed)

    def __getattr__(self, name):
        return getattr(self._s, name)

    def search(self, question: str, k: int, scope, document_id: str | None = None):
        from atlas_ai.service.store import Hit, visible_to
        v = self._ix.embed([question])[0]
        out = [Hit(d.id, d.title, p, max(0.0, min(1.0, cosine(v, self._ix.vectors[i]))), None) for i in self._ix.hybrid(question)
               for d, _, p in [self._rows[i]] if visible_to(d, scope) and document_id in (None, d.id)]
        return out[:k]


def answer_report(embed: Embed, size: int, overlap: int, models: dict, judge_name: str | None, gate: float | None) -> list[str]:
    from atlas_ai.service.ask import AskPipeline
    from atlas_ai.service.auth import Caller
    from atlas_ai.service.config import Settings
    from atlas_ai.service.limits import InMemoryDailyCounter
    from atlas_ai.service.store import AccessScope
    _, qs = load()
    s = Settings(**({"min_score": gate, "soft_min_score": gate} if gate is not None else {}), daily_model_answers=10_000)
    store, me = EvalStore(embed, size, overlap), Caller("eval", "employee", ("hr",))
    scope = AccessScope(("hr",))
    kinds = ("right", "search", "writing", "refused_wrongly", "answered_without_evidence")
    out = ["## Answers, and whose fault a wrong one is", "",
           "| Answer engine | Right | Search missed it | Writing lost it | Refused wrongly | Answered without evidence | Sentences with support | Source is the right one | Tokens in / out | Cost USD | Median ms |",
           "|---|" + "---|" * 10]
    rows, opinions = [], []
    for name, model in {"quotes only (no AI)": None, **models}.items():
        meter = Meter(model) if model is not None else None
        pipe = AskPipeline(store, s, meter, InMemoryDailyCounter(), provider=name)
        n, ok, total, cited, has, times = Counter(), 0, 0, 0, 0, []
        for q in qs:
            t0 = time.perf_counter()
            r = pipe.run(q["question"], me)
            times.append((time.perf_counter() - t0) * 1000)
            n[verdict(q, r, " ".join(h.text for h in store.search(q["question"], s.top_k, scope)))] += 1
            if r.refused:
                continue
            texts = [x["excerpt"] for x in r.sources]
            a, b = grounded(r.answer, texts)
            ok, total = ok + a, total + b
            if q["expect"] is not None:
                has += 1
                cited += any(q["expect"].lower() in t.lower() for t in texts)
            if judge_name and models.get(judge_name) is not None:
                opinions.append(judge(models[judge_name], q["question"], r.answer, texts))
        row = {"name": name, "right": n["right"], "cost": meter.cost if meter else 0.0, "ms": statistics.median(times),
               "model": meter is not None, "failed": meter.failed if meter else 0}
        rows.append(row)
        out.append(f"| {name} | " + " | ".join(f"{n[k]} of {len(qs)}" if k == "right" else str(n[k]) for k in kinds) + f" | {ok} of {total} | {cited} of {has} | "
                   + (f"{meter.tokens_in} / {meter.tokens_out} | {meter.cost:.4f}" if meter else "0 / 0 | 0") + f" | {row['ms']:.0f} |")
        if meter and meter.failed:
            out.append(f"\n{name}: {meter.failed} of {meter.calls} calls failed. Atlas showed the quote instead, so this row is not a clean measurement.\n")
    out += ["", f"**Recommendation:** {recommend(rows)}"]
    if not models:
        out += ["", "No AI model is set up here, so only the quotes were measured. Set a key or Ollama as in `deploy/ENVIRONMENT.md` and run it again."]
    if judge_name:
        out += judge_report(models.get(judge_name), judge_name, opinions)
    return out


def judge_report(model, name: str, opinions: list) -> list[str]:
    if model is None:
        return ["", f"The judge {name} is not set up here, so nothing was judged."]
    cases = [json.loads(x) for x in (ROOT / "evals/search/judge_cases.jsonl").read_text(encoding="utf-8").splitlines() if x.strip()]
    got = [(c["good"], judge(model, c["question"], c["answer"], c["passages"])) for c in cases]
    a = agreement([(want, g["good"]) for want, g in got if g])
    clean = [o for o in opinions if o]
    trust = "good enough to use" if a["kappa"] >= 0.6 and a["n"] == len(cases) else "NOT good enough: read the answers yourself"
    return ["", f"## The judge ({name}, {JUDGE_VERSION})", "",
            f"- Judge against the labels in `evals/search/judge_cases.jsonl`: same opinion in {a['same']:.0%} of {a['n']} cases, kappa {a['kappa']:.2f}. {len(cases) - a['n']} without a clean reply. This is {trust}.",
            f"- Its opinion on the answers above: {sum(o['good'] for o in clean)} of {len(clean)} good, {len(opinions) - len(clean)} not judged."]


def main(argv: list[str] | None = None) -> int:
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("--answers", action="store_true")
    a.add_argument("--judge", metavar="MODEL")
    a.add_argument("--offline", action="store_true")
    a.add_argument("--size", type=int, default=500)
    a.add_argument("--overlap", type=int, default=60)
    a.add_argument("--gate", type=float, help="smallest similarity that counts as evidence (default: the service's)")
    a.add_argument("--out", type=Path)
    a = a.parse_args(argv)
    if not (80 <= a.size <= 4000 and 0 <= a.overlap <= a.size // 4):
        print("error: size from 80 to 4000, overlap from 0 to a quarter of the size", file=sys.stderr)
        return 2
    if a.offline:
        embed = stand_in
    else:
        try:
            embed = real_embed()
            embed(["ready?"])
        except Exception as e:  # noqa: BLE001 - every reason has the same answer
            print(f"error: the search model cannot be loaded ({type(e).__name__}). Use --offline for a stand-in.", file=sys.stderr)
            return 2
    head = ["# RAG quality", "", "Search model: " + ("**a stand-in, not a language model. Compare the rows; do not quote these numbers.**" if a.offline
                                                      else "bge-small-en-v1.5 (the one Atlas uses).")
            + " Documents and questions are synthetic and were written by the same assistant.", ""]
    if a.answers:
        from atlas_ai.service.main import build_models
        models, _ = build_models()
        body = answer_report(embed, a.size, a.overlap, models, a.judge, a.gate)
    else:
        body = search_report(embed, a.size, a.overlap)
    text = "\n".join(head + body) + "\n"
    print(text)
    if a.out:
        a.out.write_text(text, encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
