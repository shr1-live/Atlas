"""Numbers that code works out, not the model.

When a question needs a sum, the model writes the calculation, never the result: {{= 3 * 450 + 120 }}. This module checks it and puts the
result in its place. Every number in it must be in the cited passages or in the question (small counts like "per 12 months" too, see PLAIN),
only + - * / % and round brackets are allowed, and the calculation is shown to the reader. Nothing is ever executed: the text is parsed.
"""
from __future__ import annotations

import ast
import re
from decimal import Decimal, DivisionByZero, InvalidOperation, localcontext

MARK = re.compile(r"\{\{=\s*([^{}]{1,200}?)\s*\}\}")
MAX_SUMS = 6
PLAIN = frozenset(Decimal(x) for x in ("1", "2", "7", "12", "52", "60", "100", "365"))       # unit changes: weeks, months, percent
_NUMBER = re.compile(r"(?<![\w.])\d[\d,]*(?:\.\d+)?")
_OPS = {ast.Add: "+", ast.Sub: "\u2212", ast.Mult: "\u00d7", ast.Div: "\u00f7"}
# Only questions that clearly ask for a new number: the normal prompt stays as it is for all others.
_NEEDS = re.compile(
    r"\b(?:in total|total (?:cost|amount|price|for|of|if)|altogether|add(?:ed)? up|sum of|calculate|work out|how much (?:would|will|do|can|is|are|does)\b[^?]*\b(?:\d|for (?:two|three|four|five|six|seven|eight|nine|ten)\b)"
    r"|how many\b[^?]*\b(?:left|remain\w*)|difference between\b[^?]*\b(?:rates?|amounts?|limits?|days|prices?|costs?)|\d+\s*(?:%|percent) of|per (?:year|month|week|day)\b[^?]*\bfor \d+"
    r"|for \d+ (?:nights?|days?|weeks?|months?|years?|people|persons|employees|km|kilomet\w+|miles?|hours?))\b", re.IGNORECASE)
RULE = ("If the answer needs a calculation, never write the result yourself. Write the calculation in its place, like {{= 3 * 450 + 120 }}, with numbers from the passages or the question only. "
        "Code works it out. Use only + - * / and brackets, and write 10% of 500 as {{= 500 * 10 / 100 }}. ")


class BadSum(ValueError):
    pass


def needs(question: str) -> bool:
    return bool(re.search(r"\d|\b(?:two|three|four|five|six|seven|eight|nine|ten)\b|total|altogether|difference|sum of|left|remain", question, re.IGNORECASE) and _NEEDS.search(question))


def numbers(text: str) -> set[Decimal]:
    words = {"two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10}
    return {Decimal(x.replace(",", "")) for x in _NUMBER.findall(text)} | {Decimal(n) for w, n in words.items() if re.search(rf"\b{w}\b", text, re.IGNORECASE)}


def _value(node: ast.AST, source: str, known: set[Decimal], depth: int = 0) -> tuple[Decimal, str]:
    if depth > 20:
        raise BadSum("too deep")
    if isinstance(node, ast.Constant) and type(node.value) in (int, float):
        n = Decimal(ast.get_source_segment(source, node) or "")          # the digits as they are written: no rounding of 0.1
        if n not in known and n not in PLAIN:
            raise BadSum("a number that is in no source")
        return n, f"{n:,}"
    if isinstance(node, ast.BinOp) and type(node.op) in _OPS:
        a, sa = _value(node.left, source, known, depth + 1)
        b, sb = _value(node.right, source, known, depth + 1)
        op = type(node.op)
        weak = (ast.Add, ast.Sub)
        if op in (ast.Mult, ast.Div) and isinstance(node.left, ast.BinOp) and isinstance(node.left.op, weak):
            sa = f"({sa})"
        if isinstance(node.right, ast.BinOp) and (op in (ast.Mult, ast.Div) and isinstance(node.right.op, weak) or op is ast.Sub and isinstance(node.right.op, weak) or op is ast.Div):
            sb = f"({sb})"
        r = a + b if op is ast.Add else a - b if op is ast.Sub else a * b if op is ast.Mult else a / b
        return r, f"{sa} {_OPS[op]} {sb}"
    raise BadSum("only + - * / and brackets")


def shown(n: Decimal) -> str:
    n = round(n, 2)
    text = f"{n:,.2f}"
    return text[:-3] if text.endswith(".00") else text


def solve(expression: str, known: set[Decimal]) -> tuple[str, str]:
    """(result, "3 x 450 = 1,350"). BadSum when it is not a plain calculation with known numbers."""
    source = re.sub(r"(?<=\d),(?=\d{3}\b)", "", expression.replace("\u00d7", "*").replace("\u00f7", "/").replace("\u2212", "-")).strip()
    source = re.sub(r"(?<![\d.])0+(?=\d)", "", source)
    try:
        tree = ast.parse(source, mode="eval")
        with localcontext() as c:
            c.prec = 40
            n, words = _value(tree.body, source, known)
            if not isinstance(tree.body, ast.BinOp) or abs(n) > Decimal(10) ** 15:
                raise BadSum("no calculation")
            exact = round(n, 2) == n
            return shown(n), f"{words} {'=' if exact else chr(0x2248)} {shown(n)}"
    except (SyntaxError, ValueError, InvalidOperation, DivisionByZero, RecursionError, MemoryError) as e:
        raise BadSum(str(e)[:80]) from None


def fill(text: str, known: set[Decimal]) -> tuple[str, list[str]]:
    """The answer with its results, and the calculations. BadSum: the whole answer must not be used."""
    sums: list[str] = []

    def put(m: re.Match) -> str:
        if len(sums) >= MAX_SUMS:
            raise BadSum("too many")
        result, words = solve(m.group(1), known)
        sums.append(words)
        return result
    out = MARK.sub(put, text)
    if "{{" in out or "}}" in out:
        raise BadSum("an open mark")
    return out, list(dict.fromkeys(sums))
