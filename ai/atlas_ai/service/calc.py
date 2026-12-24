"""Numbers that code works out, not the model.

When a question needs a sum, the model writes the calculation, never the result: {{= 3 * 450 + 120 }}. This module checks it and puts the
result in its place. Every number in it must be in the cited passages or in the question. Two exceptions: dividing by 100 (percent), and 7, 12, 52, 60
or 365 when the text speaks of weeks, months, years, hours or minutes. Each calculation needs a number from a passage, and when the question gives
numbers, one of them must be used. Only + - * / and round brackets are allowed, and the calculation is shown to the reader. Nothing is ever executed: the text is parsed.
"""
from __future__ import annotations

import ast
import re
from decimal import Decimal, DivisionByZero, InvalidOperation, ROUND_HALF_UP, localcontext

MARK = re.compile(r"\{\{=\s*([^{}]{1,200}?)\s*\}\}")
MAX_SUMS = 6
_UNITS = {Decimal(7): r"week", Decimal(12): r"month|annual|year", Decimal(52): r"week", Decimal(60): r"hour|minute", Decimal(365): r"year|annual"}
_NUMBER = re.compile(r"(?<![\w.])\d[\d,]*(?:\.\d+)?")
_OPS = {ast.Add: "+", ast.Sub: "\u2212", ast.Mult: "\u00d7", ast.Div: "\u00f7"}
# Only questions that clearly ask for a new number: the normal prompt stays as it is for all others.
_N = r"(?:\d[\d,.]*|two|three|four|five|six|seven|eight|nine|ten)"
_MONEY = r"(?:cost|costs|price|pay|paid|charge|claim|reimburse\w*|get back|how much|total|amount)"
_THINGS = r"(?:nights?|days?|weeks?|months?|years?|people|persons|employees|km|kilomet\w+|miles?|hours?|trips?)"
_NEEDS = re.compile(
    rf"\b(?:in total|altogether|added? up|sum of|calculate|work out|\d+\s*(?:%|percent) of|difference between\b[^?]*\b(?:rates?|amounts?|limits?|days|prices?|costs?|allowances?)"
    rf"|{_MONEY}\b[^?]*\b{_N}[\s-]*{_THINGS}|{_N}[\s-]*{_THINGS}\b[^?]*\b{_MONEY}"
    rf"|(?:took|take|taken|used|use|spent)\b[^?]*\b{_N}\b[^?]*\b(?:left|remain\w*|still|do i have)|how many\b[^?]*\b(?:left|remain\w*)\b[^?]*\b{_N})\b", re.IGNORECASE)
RULE = ("If the answer needs a calculation, never write the result yourself. Write the calculation in its place, like {{= 3 * 450 + 120 }}, with numbers from the passages or the question only. "
        "Code works it out. Use only + - * / and brackets, and write 10% of 500 as {{= 500 * 10 / 100 }}. ")


class BadSum(ValueError):
    pass


def needs(question: str) -> bool:
    return bool(_NEEDS.search(question))


def numbers(text: str) -> set[Decimal]:
    words = {"two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10}
    return {Decimal(x.replace(",", "")) for x in _NUMBER.findall(text)} | {Decimal(n) for w, n in words.items() if re.search(rf"\b{w}\b", text, re.IGNORECASE)}


def _value(node: ast.AST, source: str, known: set[Decimal], used: set[Decimal], also: set[Decimal], depth: int = 0, divisor: bool = False) -> tuple[Decimal, str]:
    if depth > 20:
        raise BadSum("too deep")
    if isinstance(node, ast.Constant) and type(node.value) in (int, float):
        n = Decimal(ast.get_source_segment(source, node) or "")          # the digits as they are written: no rounding of 0.1
        if n not in known and n not in also and not (divisor and n == 100):
            raise BadSum("a number that is in no source")
        used.add(n)
        return n, f"{n:,}"
    if isinstance(node, ast.BinOp) and type(node.op) in _OPS:
        a, sa = _value(node.left, source, known, used, also, depth + 1)
        b, sb = _value(node.right, source, known, used, also, depth + 1, isinstance(node.op, ast.Div))
        op = type(node.op)
        weak = (ast.Add, ast.Sub)
        if op in (ast.Mult, ast.Div) and isinstance(node.left, ast.BinOp) and isinstance(node.left.op, weak):
            sa = f"({sa})"
        if isinstance(node.right, ast.BinOp) and (op in (ast.Mult, ast.Div) and isinstance(node.right.op, weak) or op is ast.Sub and isinstance(node.right.op, weak) or op is ast.Div):
            sb = f"({sb})"
        r = a + b if op is ast.Add else a - b if op is ast.Sub else a * b if op is ast.Mult else a / b
        return r, f"{sa} {_OPS[op]} {sb}"
    raise BadSum("only + - * / and brackets")


def rounded(n: Decimal) -> Decimal:
    """Two digits after the point; a very small one keeps two that say something."""
    places = 2 if n == 0 or abs(n) >= Decimal("0.01") else 1 - n.adjusted()
    return n.quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP)


def shown(n: Decimal) -> str:
    text = f"{rounded(n):,f}"
    return text[:-3] if text.endswith(".00") else text


def solve(expression: str, known: set[Decimal], also: set[Decimal] = frozenset(), used: set[Decimal] | None = None) -> tuple[str, str]:       # type: ignore[assignment]
    """(result, "3 x 450 = 1,350"). `also`: unit changes that fit the text. `used`: gets the numbers of the calculation. BadSum when it is not a plain calculation with known numbers."""
    source = re.sub(r"(?<=\d),(?=\d{3}\b)", "", expression.replace("\u00d7", "*").replace("\u00f7", "/").replace("\u2212", "-")).strip()
    source = re.sub(r"(?<![\d.])0+(?=\d)", "", source)
    try:
        tree = ast.parse(source, mode="eval")
        with localcontext() as c:
            c.prec = 40
            n, words = _value(tree.body, source, known, used if used is not None else set(), also)
            if not isinstance(tree.body, ast.BinOp) or abs(n) > Decimal(10) ** 15:
                raise BadSum("no calculation")
            exact = rounded(n) == n
            return shown(n), f"{words} {'=' if exact else chr(0x2248)} {shown(n)}"
    except (SyntaxError, ValueError, InvalidOperation, DivisionByZero, RecursionError, MemoryError) as e:
        raise BadSum(str(e)[:80]) from None


def fill(text: str, passages: str, question: str) -> tuple[str, list[str], set[Decimal]]:
    """The answer with its results, the calculations, and the numbers that were used. `passages`: the cited ones. BadSum: the whole answer must not be used."""
    sums: list[str] = []
    used: set[Decimal] = set()
    have, asked = numbers(passages), numbers(question)
    also = {n for n, unit in _UNITS.items() if re.search(rf"\b(?:{unit})", f"{passages} {question}", re.IGNORECASE)}

    def put(m: re.Match) -> str:
        if len(sums) >= MAX_SUMS:
            raise BadSum("too many")
        mine: set[Decimal] = set()
        result, words = solve(m.group(1), have | asked, also, mine)
        if not mine & have:
            raise BadSum("no number from a document")
        used.update(mine)
        sums.append(words)
        return result
    out = MARK.sub(put, text)
    if "{{" in out or "}}" in out:
        raise BadSum("an open mark")
    if sums and asked and not used & asked:
        raise BadSum("the number of the question is not used")
    return out, list(dict.fromkeys(sums)), used
