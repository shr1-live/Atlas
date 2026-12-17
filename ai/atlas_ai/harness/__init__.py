"""Atlas Code: a coding-agent harness (tools, permissions, hooks, sessions, verify loop).

Separate from the document-answering service in `atlas_ai.service`: it has its own CLI
(`python -m atlas_ai.harness`) and its own local server (`python -m atlas_ai.harness serve`).
See docs/ATLAS-CODE.md and docs/decisions (ADR for the harness).
"""
from .loop import Agent, RunResult
from .providers import (AnthropicProvider, GeminiProvider, OpenAICompatProvider, ProviderError,
                        ScriptedProvider, pick_provider)

__all__ = ["Agent", "RunResult", "AnthropicProvider", "GeminiProvider", "OpenAICompatProvider", "ProviderError",
           "ScriptedProvider", "pick_provider"]
