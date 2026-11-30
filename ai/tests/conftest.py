"""Put the ai/ folder on sys.path so `atlas_ai` imports without PYTHONPATH (CI runs from root)."""
import sys
from pathlib import Path

AI_DIR = str(Path(__file__).resolve().parents[1])
if AI_DIR not in sys.path:
    sys.path.insert(0, AI_DIR)
