"""The plain-function pipeline (ticket A-005): state merging, routing by mode, the evidence gate. A stub lab replaces the database."""
import pytest

from app import graph
from app.engine import Hit, Timing


class StubLab:
    def __init__(self, hits):
        self.hits, self.calls = hits, []

    def search(self, question, mode, k, flt):
        self.calls.append((mode, k, flt))
        return self.hits, Timing()

    def similarity(self, question, text):
        return 0.9


def _hit(sem):
    return Hit(chunk_id="c", doc_id="d", title="t", text="t", metadata={}, score=sem, sem=sem)


def test_routes_to_the_requested_mode_and_passes_the_gate():
    lab = StubLab([_hit(0.8)])
    out = graph.run(graph.build(lab), "annual leave", mode="semantic", k=2, min_score=0.5)
    assert lab.calls == [("semantic", 2, None)]
    assert out["enough_evidence"] is True
    assert out["trace"][0].startswith("plan:") and out["trace"][-1].startswith("gate:")


def test_low_similarity_means_not_enough_evidence():
    out = graph.run(graph.build(StubLab([_hit(0.2)])), "q", mode="hybrid", min_score=0.5)
    assert out["enough_evidence"] is False


def test_auto_filter_reads_region_and_year_from_the_question():
    lab = StubLab([_hit(0.9)])
    out = graph.run(graph.build(lab), "holidays in Germany in 2025", mode="keyword", auto_filter=True)
    assert out["applied_filter"] == {"$and": [{"region": "Germany"}, {"year": 2025}]}


def test_unknown_mode_raises_and_input_is_not_changed():
    pipe = graph.build(StubLab([]))
    state = {"question": "q", "mode": "nope", "k": 3, "filter": None, "min_score": 0.0, "auto_filter": False, "trace": []}
    with pytest.raises(KeyError):
        pipe.invoke(state)
    assert state["trace"] == []
