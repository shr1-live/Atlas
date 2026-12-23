Owner: shr1-live (repo owner)
Last updated: 2026-12-23
Update when: `ai/atlas_ai/llm/llamacpp.py` changes.

# A strongly compressed model on your own computer (llama.cpp)

Use this when a model does not run in Ollama yet, for example a 27B model squeezed to 2 bits.

1. Free the disk space first: the model file is about 7 GB, and you need about the same amount of free memory plus 2 GB.
2. Download llama.cpp for Windows from its releases page on GitHub, and the model file (`.gguf`).
3. Start it: `llama-server -m D:\models\model.gguf --port 8080 -c 8192`
4. Before you start the Atlas AI service on the same computer, set `LLAMACPP_MODEL` (any short name, it is only shown) and, to make it the default, `ATLAS_LLM=llamacpp`. Set `ATLAS_MODEL_TIMEOUT_S=120`.

The address must be this computer. The hosted Atlas on Render cannot use it.

A smaller model is often better on a normal laptop: a 7B to 9B model in Ollama answers several times faster. Try that first.

Not tested yet with a real model. The code was tested against a stand-in server.
