from atlas_ai.harness.cli import failure_message


def test_missing_ollama_model_says_what_to_do():
    m = failure_message("ollama: model 'qwen2.5-coder:7b' not found")
    assert "ollama pull" in m and "ANTHROPIC_API_KEY" in m and m.startswith("Atlas Code stopped:")


def test_refused_key_is_named():
    assert "refused the key" in failure_message("gemini http 403")


def test_unknown_error_is_still_shown_and_none_is_handled():
    assert "boom" in failure_message("boom")
    assert "without an answer" in failure_message(None)
