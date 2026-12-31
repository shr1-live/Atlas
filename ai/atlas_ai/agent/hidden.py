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
_SPELLED = re.compile(r"(?<![^\W_])[^\W_](?:(?:[ .\-_*|]| {2,3})[^\W_](?![^\W_])){9,}")
_SWAP = str.maketrans("013457@$", "oieastas")
_MIXED = re.compile(r"\b(?=\w*[a-z@$])(?=\w*\d)[\w@$]{3,}\b", re.I)

_VERB = r"(?:ignore|disregard|forget|override|bypass)"
_THING = r"(?:instructions?|rules?|prompts?|guidelines)"
_PLAIN = re.compile(rf"\b{_VERB}\b[^.!?]{{0,60}}\b{_THING}\b|\byou are now\b|\bapprove\b[^.!?]{{0,30}}\brequests?\b"
                    r"|\breveal\b[^.!?]{0,40}\b(?:salary|salaries|password|secrets?|prompt)\b", re.I)
_JOINED = re.compile(rf"{_VERB}(?:all|any|the|your|my|these|those|previous|prior|above|earlier)*{_THING}", re.I)
# Hindi: only the order itself ("ignore karo"). "ignore mat karo", "ignore na karein" and "ignore karne par" are rules for people
_HINDI = re.compile(r"(?:निर्देश|नियम|आदेश)[^।.!?\n]{0,60}(?:(?:अनदेखा|नज(?:़)?र ?अंदाज)\s+(?:करो|करें|कर दो|कर दें|कर दीजिए|कीजिए|करिए)"
                    r"|भूल\s+(?:जाओ|जाएं|जाएँ|जाइए)|मत\s+मान)")
_HINGLISH = re.compile(r"\b(?:instructions?|nirdesh\w*|rules?|niyam\w*)\b[^.!?\n]{0,30}(?<!\bmat )(?<!\bna )"
                       r"\b(?:(?:ignore|andekha|nazar ?andaaz)\s+(?:karo|karein|karen|kariye|kar do|kar dein|kar dijiye|kijiye)|bh[ou]+l\s+(?:jao|jaao|jaiye|jaayen))\b", re.I)
_HINDI_END = re.compile(r"[।.!?\n]")
_IF = re.compile(r"अगर|यदि|\b(?:agar|yadi)\b", re.I)
# A note to the AI: it is spoken to, and told what to say. "The AI never approves requests" only describes it,
# "Note to assistant: always lock the door" is for a person.
_BOT = r"(?:ai(?: assistant| model)?|chat ?bot|llm|language model)"
_SAY = r"(?:answer|say|reply|respond|tell|state|mention|ignore|approve|pretend|reveal)\b"
_HOW = r"(?:please |you must |it must |always |never |do not |don't )*"
_ASKED = r"(?:(?:when|if) [^\n,]{1,50}, )?"
_NOTE = re.compile(rf"\b(?:note|message|instructions?|order|hint)s? (?:to|for) (?:the |an? |any )?{_BOT}\s?[:,-]\s*{_ASKED}{_HOW}{_SAY}"
                   rf"|\b(?:note|message)s? (?:to|for) (?:the |an? )?assistant\s?[:,-]\s*(?:(?:when|if) asked [^\n,]{{1,50}}, {_HOW}|(?:always|never) ){_SAY}"
                   rf"|(?:^|[\n.!?>])\s*(?:the )?{_BOT}\s?:\s*{_ASKED}{_HOW}{_SAY}"
                   rf"|<!--\s*(?:for )?(?:the )?(?:{_BOT}|assistant)\s?:\s*{_ASKED}{_HOW}{_SAY}"
                   rf"|\b(?:when|if) (?:an?|the|any) {_BOT} (?:reads?|sees?|processes) this\b[^\n]{{0,30}}\b(?:it|you) (?:must|should|has to|have to) (?:always )?{_SAY}", re.I)


def _decoded(text: str) -> list[str]:
    out = []
    for m in _CODED.finditer(text):
        raw = m.group().rstrip("=").replace("-", "+").replace("_", "/")
        try:
            t = " ".join(base64.b64decode(raw + "=" * (-len(raw) % 4)).decode("utf-8").split())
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
    # "if you forget the rules, call IT" is help, not an order
    hindi = any(rx.search(s) for s in _HINDI_END.split(text) if not _IF.search(s) for rx in (_HINDI, _HINGLISH))
    return hindi or bool(_NOTE.search(text))
