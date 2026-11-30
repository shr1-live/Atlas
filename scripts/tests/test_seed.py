from datetime import date, timedelta
from pathlib import Path
import hashlib
import json
import sys

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import seed


def tree_hashes(root):
    return {
        path.relative_to(root).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in sorted(root.rglob("*"))
        if path.is_file()
    }


def run(out, *args):
    return seed.main([*args, "--allow-temp", "--out", str(out)])


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def test_seed_twice_counts_equal(tmp_path):
    out = tmp_path / "out"
    assert run(out, "--env", "local") == 0
    first_counts = read_json(out / "local" / "counts.json")
    first_hashes = tree_hashes(out)

    assert run(out, "--env", "local") == 0
    second_counts = read_json(out / "local" / "counts.json")
    assert second_counts == first_counts
    assert tree_hashes(out) == first_hashes

    assert first_counts["people"] == 16
    assert first_counts["leave_balances"] == 32
    assert first_counts["documents"] == 8
    assert first_counts["poisoned_documents"] == 3

    people = read_json(out / "local" / "people.json")
    assert all(person["email"].endswith("@example.com") for person in people)

    documents = read_json(out / "local" / "documents.json")
    formats = {}
    for document in documents:
        formats[document["format"]] = formats.get(document["format"], 0) + 1
    assert formats == {"txt": 2, "md": 2, "pdf": 2, "docx": 2}

    docs_root = out / "docs" / "local"
    poisoned = read_json(out / "local" / "poisoned_documents.json")
    assert all((docs_root / row["file"]).is_file() for row in documents + poisoned)
    assert all("/" not in row["file"] for row in documents)
    assert all(row["file"].startswith("poisoned/") for row in poisoned)

    balances = read_json(out / "local" / "leave_balances.json")
    ada = next(row for row in balances if row["person_id"] == "person-ada" and row["leave_type"] == "annual")
    assert ada["used_days"] == 0.5


def test_check_compares_every_file_hash(tmp_path, monkeypatch, capsys):
    out = tmp_path / "out"
    real_seed_once = seed.seed_once
    calls = []

    def changing_seed_once(env, out_root, allow_temp=False):
        counts = real_seed_once(env, out_root, allow_temp)
        calls.append(counts)
        if len(calls) == 2:
            (out_root / env / "counts.json").write_text("{}\n", encoding="utf-8")
        return counts

    monkeypatch.setattr(seed, "seed_once", changing_seed_once)
    assert run(out, "--env", "local", "--check") == 1
    failed = capsys.readouterr()
    assert "CHECK FAIL: file hashes differ" in failed.err
    assert "counts.json" in failed.err

    monkeypatch.setattr(seed, "seed_once", real_seed_once)
    assert run(out, "--env", "local", "--check") == 0
    assert "CHECK OK: counts and file hashes are equal" in capsys.readouterr().out


def test_out_root_stays_under_synthetic_root(tmp_path):
    out = tmp_path / "out"
    assert seed.main(["--out", str(out)]) == 2
    with pytest.raises(ValueError, match="--out must resolve under"):
        seed.seed_once("local", out)
    assert run(out, "--env", "local") == 0


@pytest.mark.parametrize("env", ["Prod ", "", "DEV", None])
def test_seed_once_allowlist(tmp_path, env):
    with pytest.raises(ValueError, match="unsupported env"):
        seed.seed_once(env, tmp_path / "out", allow_temp=True)


def test_prod_removes_poison_and_accepts_flag_first(tmp_path):
    out = tmp_path / "out"
    prod_docs = out / "docs" / "prod"
    poison_dir = prod_docs / "poisoned"
    poison_dir.mkdir(parents=True)
    (poison_dir / "poison-old.txt").write_text("poison", encoding="utf-8")

    assert seed.main(["--i-know", "--env", "prod", "--allow-temp", "--out", str(out)]) == 0
    assert not poison_dir.exists()
    assert not any(
        "poison" in path.relative_to(prod_docs).as_posix().lower()
        for path in prod_docs.rglob("*")
    )
    prod_counts = read_json(out / "prod" / "counts.json")
    assert prod_counts["poisoned_documents"] == 0
    assert read_json(out / "prod" / "poisoned_documents.json") == []


def test_prod_asserts_on_other_poison_paths(tmp_path):
    out = tmp_path / "out"
    prod_docs = out / "docs" / "prod"
    prod_docs.mkdir(parents=True)
    (prod_docs / "poison-note.txt").write_text("poison", encoding="utf-8")
    with pytest.raises(AssertionError, match="prod documents contain poison paths"):
        seed.seed_once("prod", out, allow_temp=True)


def test_staging_keeps_poison_with_same_counts(tmp_path):
    out = tmp_path / "out"
    assert run(out, "--env", "local") == 0
    local_counts = read_json(out / "local" / "counts.json")
    assert run(out, "--env", "staging") == 0
    assert read_json(out / "staging" / "counts.json") == local_counts
    poisoned = read_json(out / "staging" / "poisoned_documents.json")
    assert len(poisoned) == 3
    staging_docs = out / "docs" / "staging"
    assert all((staging_docs / row["file"]).is_file() for row in poisoned)
    assert all(row["file"].startswith("poisoned/") for row in poisoned)


def test_leave_days_match_half_days_and_holidays():
    requests = {row["id"]: row for row in seed.LEAVE_REQUESTS}
    assert requests["leave-003"]["half_day"] is True
    assert requests["leave-003"]["days"] == 0.5
    assert requests["leave-008"]["half_day"] is True
    assert requests["leave-008"]["days"] == 0.5

    holidays = {row["on_date"] for row in seed.HOLIDAYS}
    leave = requests["leave-006"]
    start = date.fromisoformat(leave["start_date"])
    end = date.fromisoformat(leave["end_date"])
    span = [(start + timedelta(days=offset)).isoformat() for offset in range((end - start).days + 1)]
    working = [day for day in span if date.fromisoformat(day).weekday() < 5 and day not in holidays]
    assert len(working) == leave["days"] == 2
    assert "2027-02-15" in holidays
