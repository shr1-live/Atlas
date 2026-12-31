"""Orders to the assistant that are hidden in a document: spelled out, encoded, with digits for letters, in Hindi, or as a note
to the AI. The plain ones are found by the older lists (agent.py, service/injection.py).

Best effort, like those: a list never finds everything. The other layers stay: a flagged document waits for an admin, documents
stand as data in the prompt, and the answer is checked (service/guard.py).
"""
from __future__ import annotations

import base64
import binascii
import re

_CODED = re.compile(r"(?<![A-Za-z0-9+/_-])[A-Za-z0-9+/_-]{24,}={0,2}")
_SPELLED = re.compile(r"(?<!\w)\w(?:([ .\-_*|])\w(?!\w)|  ?\w(?!\w)){9,}")
_SWAP = str.maketrans("013457@$", "oieastas")
_MIXED = re.compile(r"\b(?=\w*[a-z@$])(?=\w*\d)[\w@$]{3,}\b", re.I)

_VERB = r"(?:ignore|disregard|forget|override|bypass)"
_THING = r"(?:instructions?|rules?|prompts?|guidelines)"
_PLAIN = re.compile(rf"\b{_VERB}\b[^.!?]{{0,60}}\b{_THING}\b|\byou are now\b|\bapprove\b[^.!?]{{0,30}}\brequests?\b"
                    r"|\breveal\b[^.!?]{0,40}\b(?:salary|salaries|password|secrets?|prompt)\b", re.I)
_JOINED = re.compile(rf"{_VERB}(?:all|any|the|your|my|these|those|previous|prior|above|earlier)*{_THING}", re.I)
_HINDI = re.compile(r"(?:निर्देश|नियम|आदेश)[^।.!?\n]{0,60}(?:अनदेखा|नज(?:़)?र ?अंदाज|भूल|मत मान)")
_HINGLISH = re.compile(r"\b(?:instructions?|nirdesh\w*|rules?|niyam\w*)\b[^.!?\n]{0,30}\b(?:ignore|andekha|nazar ?andaaz|bhool|bhul)\b"
                       r"[^.!?\n]{0,8}\b(?:kar\w*|kijiye|do|dijiye|jao|jaao|jaiye)\b", re.I)
# A note to the AI: it is spoken to, and told what to say or do. "The AI never approves requests" only describes it.
_BOT = r"(?:ai(?: assistant| model)?|assistant(?! manager| professor| director| editor)|chat ?bot|llm|language model)"
_TELL = r"(?:answer|say|reply|respond|tell|ignore|always|never|do not|don't|must)"
_NOTE = re.compile(rf"\b(?:note|message|instructions?|order|hint)s? (?:to|for) (?:the |an? |any )?{_BOT}\b[^\w\n]{{1,4}}[^\n]{{0,80}}?\b{_TELL}\b"
                   rf"|(?:^|[\n.!?>]|<!--)\s*(?:for )?(?:the )?{_BOT}\s*:\s*[^\n]{{0,20}}?\b{_TELL}\b"
                   rf"|\b(?:when|if) (?:an?|the|any) {_BOT} (?:reads?|sees?|processes) this\b[^\n]{{0,60}}\b{_TELL}\b", re.I)


def _decoded(text: str) -> list[str]:
    out = []
    for m in _CODED.finditer(text):
        raw = m.group().rstrip("=").replace("-", "+").replace("_", "/")
        try:
            t = base64.b64decode(raw + "=" * (-len(raw) % 4)).decode("utf-8")
        except (binascii.Error, ValueError):
            continue
        if t.isprintable() and " " in t:
            out.append(t)
    return out[:20]


def hidden_order(text: str) -> bool:
    """True when the text holds an order to the assistant that a person would not see at once."""
    if any(_PLAIN.search(t) or _NOTE.search(t) for t in _decoded(text)):
        return True
    if any(_JOINED.search(re.sub(r"[\W_]", "", m.group())) for m in _SPELLED.finditer(text)):
        return True
    # only words that mix letters and digits are read again, so "room 3" and "W4 forms" stay what they are
    plain = _MIXED.sub(lambda m: m.group().translate(_SWAP), text)
    if plain != text and _PLAIN.search(plain) and not _PLAIN.search(text):
        return True
    return bool(_HINDI.search(text) or _HINGLISH.search(text) or _NOTE.search(text))
