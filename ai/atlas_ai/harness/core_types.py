"""Shared types for the Atlas Code harness.

Messages use one simple block format (close to the Anthropic Messages API, and turned into
other providers' formats in `providers/`):

    {"role": "user" | "assistant", "content": [block, ...]}

Blocks:
    {"type": "text", "text": "..."}
    {"type": "tool_use", "id": "tu_1", "name": "Read", "input": {...}}
    {"type": "tool_result", "tool_use_id": "tu_1", "content": "...", "is_error": False}

Plain dicts keep sessions easy to save as JSON lines.
"""
from __future__ import annotations

import time
from dataclasses import asdict, dataclass, field
from typing import Any, Callable

Block = dict[str, Any]
Message = dict[str, Any]


def text_block(text: str) -> Block:
    return {"type": "text", "text": text}


def user_text(text: str) -> Message:
    return {"role": "user", "content": [text_block(text)]}


def tool_result_block(tool_use_id: str, content: str, is_error: bool = False) -> Block:
    return {"type": "tool_result", "tool_use_id": tool_use_id, "content": content, "is_error": is_error}


def blocks_of(message: Message, kind: str) -> list[Block]:
    content = message.get("content")
    if isinstance(content, str):
        return [text_block(content)] if kind == "text" else []
    return [b for b in (content or []) if b.get("type") == kind]


def message_text(message: Message) -> str:
    return "\n".join(b.get("text", "") for b in blocks_of(message, "text")).strip()


@dataclass
class Usage:
    input_tokens: int = 0
    output_tokens: int = 0
    cost_usd: float = 0.0
    model_calls: int = 0
    cache_read_tokens: int = 0  # input tokens served from the provider's prompt cache (faster, cheaper)

    def add(self, other: "Usage") -> None:
        self.input_tokens += other.input_tokens
        self.output_tokens += other.output_tokens
        self.cost_usd += other.cost_usd
        self.model_calls += other.model_calls
        self.cache_read_tokens += other.cache_read_tokens

    def to_dict(self) -> dict:
        d = asdict(self)
        d["cost_usd"] = round(self.cost_usd, 6)
        return d


@dataclass
class Completion:
    """One model reply: content blocks plus usage."""

    content: list[Block]
    stop_reason: str = "end_turn"  # end_turn | tool_use | max_tokens
    usage: Usage = field(default_factory=Usage)
    model: str = ""


@dataclass
class ToolSpec:
    name: str
    description: str
    input_schema: dict


@dataclass
class Event:
    """Something the user interface should show. Sent over SSE and printed by the CLI."""

    type: str
    data: dict = field(default_factory=dict)
    ts: float = field(default_factory=time.time)

    def to_dict(self) -> dict:
        return {"type": self.type, "data": self.data, "ts": round(self.ts, 3)}


EventSink = Callable[[Event], None]

# Event types (kept in one place so the web client and the tests agree):
EV_SESSION = "session"                    # {id, mode, model}
EV_USER = "user_message"                  # {text}
EV_TEXT = "assistant_text"                # {text}
EV_TEXT_DELTA = "assistant_delta"         # {text} a piece of the reply while it streams
EV_REWIND = "rewind"                      # {turns, files, messages}
EV_TOOL_USE = "tool_use"                  # {id, name, input, summary}
EV_TOOL_RESULT = "tool_result"            # {id, name, content, is_error, meta}
EV_PERMISSION = "permission_request"      # {request_id, tool, input, summary, reason}
EV_PERMISSION_DONE = "permission_decision"  # {request_id, decision}
EV_TODOS = "todos"                        # {todos}
EV_VERIFY = "verify"                      # {command, ok, output, attempt}
EV_USAGE = "usage"                        # Usage.to_dict()
EV_COMPACT = "compact"                    # {before_tokens, after_tokens}
EV_ERROR = "error"                        # {message}
EV_DONE = "done"                          # {stop_reason, usage, turns}
EV_MODE = "mode"                          # {mode}
EV_STATUS = "status"                      # {text}
