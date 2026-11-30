from pathlib import Path
import hashlib
import json
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import seed


def tree_hashes(root):
    return {
        path.relative_to(root).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in sorted(root.rglob("*"))
        if path.is_file()
    }


def test_seed_twice_counts_equal(tmp_path):
    out = tmp_path / "out"
    assert seed.main(["--env", "local", "--out", str(out)]) == 0
    first_counts = json.loads((out / "local" / "counts.json").read_text(encoding="utf-8"))
    first_hashes = tree_hashes(tmp_path)

    assert seed.main(["--env", "local", "--out", str(out)]) == 0
    second_counts = json.loads((out / "local" / "counts.json").read_text(encoding="utf-8"))
    assert second_counts == first_counts
    assert tree_hashes(tmp_path) == first_hashes

    assert first_counts["people"] == 16
    assert first_counts["leave_balances"] == 32
    assert first_counts["documents"] == 8
    assert first_counts["poisoned_documents"] == 3

    people = json.loads((out / "local" / "people.json").read_text(encoding="utf-8"))
    assert all(person["email"].endswith("@example.com") for person in people)

    documents = json.loads((out / "local" / "documents.json").read_text(encoding="utf-8"))
    formats = {}
    for document in documents:
        formats[document["format"]] = formats.get(document["format"], 0) + 1
    assert formats == {"txt": 2, "md": 2, "pdf": 2, "docx": 2}

    assert seed.main(["--env", "prod", "--out", str(out)]) == 2
    assert seed.main(["--env", "prod", "--i-know", "--out", str(out)]) == 0
    prod_counts = json.loads((out / "prod" / "counts.json").read_text(encoding="utf-8"))
    assert prod_counts["poisoned_documents"] == 0
    assert json.loads((out / "prod" / "poisoned_documents.json").read_text(encoding="utf-8")) == []
