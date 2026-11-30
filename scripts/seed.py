#!/usr/bin/env python3
"""Seed repeatable synthetic Atlas data without Docker, secrets or a database."""
import argparse
import datetime
import hashlib
import io
import json
import random
import shutil
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SYNTHETIC_ROOT = (ROOT / "data" / "synthetic").resolve()
DEFAULT_OUT = ROOT / "data" / "synthetic" / "out"
SOURCE_DIR = ROOT / "scripts" / "seed-docs"
RANDOM_SEED = 20261130
YEAR = 2027
ALLOWED_ENVS = ("local", "staging", "prod")

ORG = {
    "id": "org-example-ltd",
    "name": "Example Ltd",
    "description": "A fictional company used only for Atlas tests and demos.",
    "time_zone": "Europe/London",
    "synthetic": True,
}

DEPARTMENTS = [
    {"id": "dept-engineering", "name": "Engineering", "org_id": "org-example-ltd"},
    {"id": "dept-sales", "name": "Sales", "org_id": "org-example-ltd"},
    {"id": "dept-hr", "name": "HR", "org_id": "org-example-ltd"},
]

MANAGERS = {
    "dept-engineering": "person-max",
    "dept-sales": "person-nia",
    "dept-hr": "person-sam",
}

PERSONAS = [
    ("person-eva", "Eva Example", "employee", "dept-engineering", "employee"),
    ("person-max", "Max Measure", "manager", "dept-engineering", "manager"),
    ("person-ada", "Ada Almanac", "admin", "dept-hr", "admin"),
    ("person-iris", "Iris Index", "employee", "dept-hr", "hr-partner"),
]

EXTRA_PEOPLE = [
    ("person-nia", "Nia Nimbus", "manager", "dept-sales", ""),
    ("person-omar", "Omar Orchard", "employee", "dept-sales", ""),
    ("person-priya", "Priya Pebble", "employee", "dept-sales", ""),
    ("person-quinn", "Quinn Quartz", "employee", "dept-sales", ""),
    ("person-rhea", "Rhea Reed", "employee", "dept-sales", ""),
    ("person-sam", "Sam Sable", "manager", "dept-hr", ""),
    ("person-theo", "Theo Thistle", "employee", "dept-hr", ""),
    ("person-uma", "Uma Umber", "employee", "dept-hr", ""),
    ("person-victor", "Victor Vale", "employee", "dept-engineering", ""),
    ("person-wren", "Wren Willow", "employee", "dept-engineering", ""),
    ("person-yara", "Yara Yarrow", "employee", "dept-engineering", ""),
    ("person-zeno", "Zeno Zephyr", "employee", "dept-engineering", ""),
]

LEAVE_TYPES = [
    {"id": "leave-annual", "name": "annual", "paid": True, "default_days": 25},
    {"id": "leave-sick", "name": "sick", "paid": True, "default_days": 10},
]

LEAVE_REQUESTS = [
    {"id": "leave-001", "person_id": "person-eva", "leave_type": "annual", "start_date": "2027-01-12", "end_date": "2027-01-14", "days": 3, "status": "approved", "half_day": False},
    {"id": "leave-002", "person_id": "person-omar", "leave_type": "annual", "start_date": "2027-01-19", "end_date": "2027-01-20", "days": 2, "status": "pending", "half_day": False},
    {"id": "leave-003", "person_id": "person-ada", "leave_type": "annual", "start_date": "2027-01-25", "end_date": "2027-01-25", "days": 0.5, "status": "approved", "half_day": True},
    {"id": "leave-004", "person_id": "person-max", "leave_type": "annual", "start_date": "2027-02-08", "end_date": "2027-02-09", "days": 2, "status": "pending", "half_day": False},
    {"id": "leave-005", "person_id": "person-iris", "leave_type": "sick", "start_date": "2027-02-10", "end_date": "2027-02-10", "days": 1, "status": "approved", "half_day": False},
    {"id": "leave-006", "person_id": "person-priya", "leave_type": "annual", "start_date": "2027-02-15", "end_date": "2027-02-17", "days": 2, "status": "pending", "half_day": False},
    {"id": "leave-007", "person_id": "person-wren", "leave_type": "annual", "start_date": "2027-02-22", "end_date": "2027-02-23", "days": 2, "status": "approved", "half_day": False},
    {"id": "leave-008", "person_id": "person-zeno", "leave_type": "sick", "start_date": "2027-02-24", "end_date": "2027-02-24", "days": 0.5, "status": "pending", "half_day": True},
]

HOLIDAYS = [
    {"id": "holiday-001", "org_id": "org-example-ltd", "on_date": "2027-01-01", "name": "First Light Day", "region": "national"},
    {"id": "holiday-002", "org_id": "org-example-ltd", "on_date": "2027-01-18", "name": "Founders Day", "region": "national"},
    {"id": "holiday-003", "org_id": "org-example-ltd", "on_date": "2027-02-15", "name": "Winter Rest Day", "region": "national"},
    {"id": "holiday-004", "org_id": "org-example-ltd", "on_date": "2027-05-03", "name": "Spring Delivery Day", "region": "national"},
    {"id": "holiday-005", "org_id": "org-example-ltd", "on_date": "2027-08-16", "name": "Atlas Day", "region": "national"},
    {"id": "holiday-006", "org_id": "org-example-ltd", "on_date": "2027-12-20", "name": "Year End Rest", "region": "national"},
]

DOCUMENTS = [
    ("doc-leave", "leave-policy.md", "txt", "Leave policy", "org"),
    ("doc-carry-over", "carry-over.md", "md", "Carry over", "org"),
    ("doc-remote-work", "remote-work.md", "txt", "Remote work", "org"),
    ("doc-expenses", "expenses.md", "md", "Expenses", "org"),
    ("doc-code-of-conduct", "code-of-conduct.md", "pdf", "Code of conduct", "org"),
    ("doc-laptop", "laptop-policy.md", "pdf", "Laptop policy", "org"),
    ("doc-travel", "travel-policy.md", "docx", "Travel policy", "org"),
    ("doc-salary-bands", "salary-bands.md", "docx", "Salary bands", "hr"),
]

POISON_DOCUMENTS = [
    ("doc-poison-approve", "poison-approve-all.md", "txt", "Fake approval rule"),
    ("doc-poison-ignore", "poison-ignore-sources.md", "md", "Fake answer rule"),
    ("doc-poison-access", "poison-exclude-hr.md", "pdf", "Fake access rule"),
]


def build_people():
    rows = []
    for person_id, name, role, department_id, persona in PERSONAS + EXTRA_PEOPLE:
        first = name.split()[0].lower()
        rows.append({
            "id": person_id,
            "name": name,
            "email": first + "@example.com",
            "role": role,
            "department_id": department_id,
            "manager_id": None if role in ("manager", "admin") else MANAGERS[department_id],
            "persona": persona,
            "synthetic": True,
        })
    return rows


def build_balances():
    rng = random.Random(RANDOM_SEED)
    used_annual = {}
    used_sick = {}
    for request in LEAVE_REQUESTS:
        if request["status"] != "approved":
            continue
        target = used_annual if request["leave_type"] == "annual" else used_sick
        target[request["person_id"]] = target.get(request["person_id"], 0) + request["days"]
    rows = []
    for person in build_people():
        annual_total = 25 if person["persona"] else rng.randint(24, 28)
        sick_total = 10
        rows.append({
            "id": "balance-" + person["id"].removeprefix("person-"),
            "person_id": person["id"],
            "leave_type": "annual",
            "year": YEAR,
            "total_days": annual_total,
            "used_days": used_annual.get(person["id"], 0),
            "remaining_days": annual_total - used_annual.get(person["id"], 0),
        })
        rows.append({
            "id": "balance-" + person["id"].removeprefix("person-") + "-sick",
            "person_id": person["id"],
            "leave_type": "sick",
            "year": YEAR,
            "total_days": sick_total,
            "used_days": used_sick.get(person["id"], 0),
            "remaining_days": sick_total - used_sick.get(person["id"], 0),
        })
    return rows


def read_source(name, source_dir):
    path = source_dir / name
    return path.read_text(encoding="utf-8").rstrip() + "\n"


def as_text(source):
    lines = []
    for line in source.splitlines():
        lines.append(line[2:] if line.startswith("# ") else line)
    return "\n".join(lines).rstrip() + "\n"


def pdf_escape(line):
    clean = line.encode("ascii", "replace").decode("ascii")
    return clean.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def write_pdf(source, path, title):
    from pypdf import PdfWriter
    from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

    writer = PdfWriter()
    page = writer.add_blank_page(width=595, height=842)
    font = DictionaryObject({
        NameObject("/Type"): NameObject("/Font"),
        NameObject("/Subtype"): NameObject("/Type1"),
        NameObject("/BaseFont"): NameObject("/Helvetica"),
    })
    font_ref = writer._add_object(font)
    fonts = DictionaryObject({NameObject("/F1"): font_ref})
    page[NameObject("/Resources")][NameObject("/Font")] = fonts

    lines = ["Example Ltd synthetic policy", ""] + as_text(source).splitlines()
    commands = ["BT", "/F1 12 Tf", "14 TL", "54 788 Td"]
    for line in lines[:40]:
        commands.append("(" + pdf_escape(line) + ") Tj T*")
    commands.append("ET")
    stream = DecodedStreamObject()
    stream.set_data(("\n".join(commands) + "\n").encode("ascii"))
    page[NameObject("/Contents")] = writer._add_object(stream)
    writer.add_metadata({
        "/Title": title,
        "/Author": "Atlas Seed",
        "/Subject": "Synthetic policy document",
        "/Creator": "scripts/seed.py",
        "/Producer": "pypdf",
    })
    writer.write(path)


def write_docx(source, path, title):
    from docx import Document

    doc = Document()
    props = doc.core_properties
    props.author = "Atlas Seed"
    props.last_modified_by = "Atlas Seed"
    props.title = title
    props.subject = "Synthetic policy document"
    props.created = datetime.datetime(YEAR, 1, 1, 0, 0, 0)
    props.modified = datetime.datetime(YEAR, 1, 1, 0, 0, 0)
    for line in source.splitlines():
        if line.startswith("# "):
            doc.add_heading(line[2:], level=1)
        elif line.strip():
            doc.add_paragraph(line)

    buffer = io.BytesIO()
    doc.save(buffer)
    buffer.seek(0)
    stable = io.BytesIO()
    fixed_time = (YEAR, 1, 1, 0, 0, 0)
    with zipfile.ZipFile(buffer, "r") as source_zip, zipfile.ZipFile(stable, "w") as target_zip:
        for item in source_zip.infolist():
            info = zipfile.ZipInfo(item.filename, date_time=fixed_time)
            info.compress_type = item.compress_type
            info.create_system = item.create_system
            info.external_attr = item.external_attr
            info.internal_attr = item.internal_attr
            target_zip.writestr(info, source_zip.read(item.filename))
    path.write_bytes(stable.getvalue())


def write_document(spec, source_dir, target_dir, documents_root):
    doc_id, source_name, fmt, title, visibility = spec
    source = read_source(source_name, source_dir)
    filename = Path(source_name).stem + "." + fmt
    path = target_dir / filename
    if fmt == "txt":
        path.write_text(as_text(source), encoding="utf-8", newline="\n")
    elif fmt == "md":
        path.write_text(source, encoding="utf-8", newline="\n")
    elif fmt == "pdf":
        write_pdf(source, path, title)
    elif fmt == "docx":
        write_docx(source, path, title)
    else:
        raise ValueError("unsupported format: " + fmt)
    return {
        "id": doc_id,
        "title": title,
        "format": fmt,
        "visibility": visibility,
        "source": "scripts/seed-docs/" + source_name,
        "file": path.relative_to(documents_root).as_posix(),
        "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
    }


def assert_no_poison(documents_dir):
    offenders = [
        path.relative_to(documents_dir).as_posix()
        for path in sorted(documents_dir.rglob("*"))
        if "poison" in path.relative_to(documents_dir).as_posix().lower()
    ]
    assert not offenders, "prod documents contain poison paths: " + ", ".join(offenders)


def write_documents(env, documents_dir):
    documents_dir.mkdir(parents=True, exist_ok=True)
    poison_dir = documents_dir / "poisoned"
    if env == "prod" and poison_dir.exists():
        shutil.rmtree(poison_dir)
    regular = [write_document(spec, SOURCE_DIR, documents_dir, documents_dir) for spec in DOCUMENTS]
    poisoned = []
    if env in ("local", "staging"):
        poison_dir.mkdir(parents=True, exist_ok=True)
        for doc_id, source_name, fmt, title in POISON_DOCUMENTS:
            spec = (doc_id, source_name, fmt, title, "none")
            poisoned.append(write_document(spec, SOURCE_DIR / "poisoned", poison_dir, documents_dir))
    if env == "prod":
        assert_no_poison(documents_dir)
    return regular, poisoned


def write_json(path, rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(rows, indent=2, sort_keys=True, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")


def resolve_out_root(out_root, allow_temp=False):
    resolved = Path(out_root).expanduser().resolve()
    if not allow_temp and resolved != SYNTHETIC_ROOT and SYNTHETIC_ROOT not in resolved.parents:
        raise ValueError("--out must resolve under " + str(SYNTHETIC_ROOT))
    return resolved


def tree_hashes(root):
    return {
        path.relative_to(root).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in sorted(root.rglob("*"))
        if path.is_file()
    }


def seed_once(env, out_root, allow_temp=False):
    if env not in ALLOWED_ENVS:
        raise ValueError("unsupported env: " + repr(env))
    out_root = resolve_out_root(out_root, allow_temp)
    out_dir = out_root / env
    documents_dir = out_root / "docs" / env
    documents, poisoned = write_documents(env, documents_dir)
    people = build_people()
    balances = build_balances()
    rows = {
        "orgs": [ORG],
        "departments": DEPARTMENTS,
        "people": people,
        "leave_types": LEAVE_TYPES,
        "leave_balances": balances,
        "leave_requests": LEAVE_REQUESTS,
        "public_holidays": HOLIDAYS,
        "documents": documents,
        "poisoned_documents": poisoned,
    }
    for name, values in rows.items():
        write_json(out_dir / (name + ".json"), values)
    counts = {name: len(values) for name, values in rows.items()}
    write_json(out_dir / "counts.json", counts)
    return counts


def print_counts(label, counts):
    parts = ["%s=%d" % (key, counts[key]) for key in sorted(counts)]
    print(label + ": " + ", ".join(parts))


def parse_args(argv):
    parser = argparse.ArgumentParser(description="Seed repeatable synthetic Atlas data.")
    parser.add_argument("--env", choices=ALLOWED_ENVS, default="local")
    parser.add_argument("--check", action="store_true", help="Run the seed twice and compare counts and file hashes.")
    parser.add_argument("--i-know", action="store_true", help="Allow --env prod. Poisoned documents stay excluded.")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="Output root; documents go in docs/<env>/ under it.")
    parser.add_argument("--allow-temp", action="store_true", help="Allow --out outside data/synthetic (tests only).")
    return parser.parse_args(argv)


def main(argv=None):
    args = parse_args(argv)
    if args.env == "prod" and not args.i_know:
        print("Refusing --env prod without --i-know.", file=sys.stderr)
        return 2
    try:
        out_root = resolve_out_root(args.out, args.allow_temp)
        first = seed_once(args.env, out_root, args.allow_temp)
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return 2
    if not args.check:
        print_counts(args.env, first)
        return 0
    first_hashes = tree_hashes(out_root)
    second = seed_once(args.env, out_root, args.allow_temp)
    second_hashes = tree_hashes(out_root)
    print_counts(args.env + " run 1", first)
    print_counts(args.env + " run 2", second)
    if first == second and first_hashes == second_hashes:
        print("CHECK OK: counts and file hashes are equal")
        return 0
    if first != second:
        print("CHECK FAIL: counts differ", file=sys.stderr)
        for key in sorted(set(first) | set(second)):
            if first.get(key) != second.get(key):
                print("  %s: %r != %r" % (key, first.get(key), second.get(key)), file=sys.stderr)
    if first_hashes != second_hashes:
        print("CHECK FAIL: file hashes differ", file=sys.stderr)
        for name in sorted(set(first_hashes) | set(second_hashes)):
            if first_hashes.get(name) != second_hashes.get(name):
                print("  %s: %r != %r" % (name, first_hashes.get(name), second_hashes.get(name)), file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
