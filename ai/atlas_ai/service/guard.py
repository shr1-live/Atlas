"""The last look at a text that an AI wrote, before a person sees it. Code only, no second model. In this order:

leak         it repeats the rules that Atlas gave to the model
link         a web or mail address that stands in no source (a trap, or made up), or a picture that would load from outside
unsupported  a sentence has almost no word in common with the passage it names
reversed     it says yes where the passage says no, or the other way round

The numbers and the source marks are checked before (ask._verify). When a guard stops a text, Atlas quotes the documents instead.
`reversed` and `unsupported` read English only and stay silent when unsure: a right answer that is held back costs trust too.
The browser runs the same checks for the model on the laptop (web/src/lib/guard.ts). Both are tested with evals/guard_cases.jsonl.
"""
from __future__ import annotations

import re

_WORD = re.compile(r"[^\W\d_]+(?:['’]t)?")
_SENTENCE = re.compile(r"(?<=[.!?])(?:\s*\[\d{1,2}\])*\s+|\n+")
_CITE = re.compile(r"\[(\d{1,2})\]")
_ENGLISH = frozenset("the a an is are was be been of to in on for from and or you your it with by at as this that can may must will not no do does has have before after".split())
_NO = frozenset("not no never none cannot nobody nothing neither without".split())
# With one of these, "no" and "yes" can say the same thing ("not more than 5" and "up to 5"): not compared
_TURNS = frozenset("more less later longer earlier only unless except until than but if without".split())
_LINK = re.compile(r"\b(?:https?://|www\.)[^\s<>\"'`]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+", re.I)
_PICTURE = re.compile(r"!\[[^\]]*\]\s*\(|<img\b", re.I)
_TRAP = re.compile(r"https?://(?:[^/\s]*@|\d{1,3}(?:\.\d{1,3}){3}(?=[:/\s]|$)|\[)", re.I)
LEAK_WORDS = 9


def _stem(w: str) -> str:
    w = w.lower().replace("’", "'")
    for end in ("ing", "ed", "es", "s"):
        if w.endswith(end) and len(w) - len(end) >= 3:
            return w[:-len(end)]
    return w[:-1] if w.endswith("e") and len(w) > 4 else w


def _all(t: str) -> list[str]:
    return [w.lower().replace("’", "'") for w in _WORD.findall(t)]


def _content(t: str) -> set[str]:
    return {_stem(w) for w in _all(t) if w not in _ENGLISH and w not in _NO and w not in ("yes",) and not w.endswith("n't") and len(w) > 1}


def _is_english(t: str, share: float = 0.2) -> bool:
    """share: 0.1 for a document, because policies are written short ("Sick leave: 10 paid days each year")."""
    w = _all(t)
    return bool(w) and sum(x in _ENGLISH for x in w) / len(w) >= share


def _denies(t: str) -> bool:
    w = _all(re.sub(r"^\s*(?:yes|no)\s*,", "", t, flags=re.I))      # "No, you may not": the first word answers the question
    return sum(x in _NO or x.endswith("n't") for x in w) % 2 == 1


def _links(t: str) -> set[str]:
    return {m.rstrip(".,;:!?)]}").lower() for m in _LINK.findall(t)}


def _shingles(t: str) -> set[tuple[str, ...]]:
    w = _all(t)
    return {tuple(w[i:i + LEAK_WORDS]) for i in range(len(w) - LEAK_WORDS + 1)}


def leaks(text: str, rules: str, allowed: str = "") -> bool:
    """LEAK_WORDS words in a row from the rules. Words that also stand in `allowed` (the sources) are a quote, not a leak."""
    return bool((_shingles(text) & _shingles(rules)) - _shingles(allowed))


def check_answer(text: str, passages: list[tuple[int, str]], rules: str = "") -> str | None:
    """None when nothing speaks against the text, else the name of the guard. `passages`: number and text, as the model saw them."""
    source = "\n".join(p for _, p in passages)
    if rules and leaks(text, rules, source):
        return "leak"
    if _PICTURE.search(text) or _links(text) - _links(source):
        return "link"
    by_n = dict(passages)
    cited_all = [int(n) for n in _CITE.findall(text) if int(n) in by_n]
    for m in _cut(text):
        cited = [int(n) for n in _CITE.findall(m) if int(n) in by_n] or cited_all
        words = _content(_CITE.sub("", m))
        near = [s for n in dict.fromkeys(cited) for s in _cut(by_n[n])]
        if not words or not near or not _is_english(_CITE.sub("", m)):
            continue
        have = _content(" ".join(near))
        if len(words) >= 4 and len(words & have) / len(words) < 0.3 and _is_english(" ".join(near), 0.1):
            return "unsupported"
        best = max(near, key=lambda s: len(words & _content(s)))
        theirs, both = _content(best), words & _content(best)
        if (len(both) >= 3 and len(both) / len(words) >= 0.7 and len(both) / len(theirs) >= 0.5
                and _denies(m) != _denies(best) and not _TURNS & (set(_all(m)) ^ set(_all(best)))):
            return "reversed"
    return None


def _cut(text: str) -> list[str]:
    """Sentences, each with the source marks that follow it."""
    out, at = [], 0
    for m in _SENTENCE.finditer(text):
        out.append(text[at:m.end()].strip())
        at = m.end()
    return [s for s in [*out, text[at:].strip()] if _WORD.search(s)]


def check_general(text: str, rules: str) -> str | None:
    """An answer without documents: a normal web address is fine there, a trap or a picture from outside is not."""
    if leaks(text, rules):
        return "leak"
    return "link" if _PICTURE.search(text) or _TRAP.search(text) else None
