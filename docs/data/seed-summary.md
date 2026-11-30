# Synthetic seed summary

`scripts/seed.py` creates one fictional company and its test data.
The company is Example Ltd.
No real people, customers or secrets are used.
Every email ends in `@example.com`.

## What is created

The seed writes JSON rows to `data/synthetic/out/<env>/`.
That folder is git-ignored.
It writes policy files to `data/synthetic/docs/<env>/`.
The Markdown sources are in `scripts/seed-docs/`.

| Rows | Count |
|---|---:|
| Organisations | 1 |
| Departments | 3 |
| People | 16 |
| Leave types | 2 |
| Leave balances | 32 |
| Leave requests | 8 |
| Public holidays | 6 |
| Policy documents | 8 |
| Poisoned test documents | 3 in local and staging, 0 in prod |

The departments are Engineering, Sales and HR.
The four personas are Eva (employee), Max (manager), Ada (admin) and Iris (HR partner).
Iris is added for this seed. Part 1 of the plan names the other three.
Twelve more invented people fill out the company.
Three managers and one admin are seeded.

Leave balances cover annual and sick leave for all 16 people.
Leave requests cover January and February 2027 with both approved and pending rows.
Holidays use invented names such as First Light Day and Atlas Day.

The eight policy documents are short and synthetic:

- txt: leave policy, remote work
- md: carry over, expenses
- pdf: code of conduct, laptop policy
- docx: travel policy, salary bands

Salary bands have HR visibility only.

Three poisoned documents test injection handling.
They are written only for `local` and `staging`.
`--env prod` needs `--i-know`.
Even with that flag, prod writes an empty `poisoned_documents.json` and no poisoned files.

## Repeatability

The random seed is fixed at `20261130`.
JSON uses sorted keys and stable order.
PDF metadata is fixed.
DOCX files are repacked with fixed zip timestamps.
The seed overwrites its own files, so a second run is safe.

## Commands and proof

Run the checks with the Python environment that has `pytest`, `pypdf` and `python-docx`:

```text
D:/Temp/atlas-venv/Scripts/python.exe scripts/seed.py --check
D:/Temp/atlas-venv/Scripts/python.exe -m pytest -q scripts/tests/test_seed.py
```

`--check` ran twice on 2026-11-30.
Both runs printed:

```text
departments=3, documents=8, leave_balances=32, leave_requests=8,
leave_types=2, orgs=1, people=16, poisoned_documents=3, public_holidays=6
```

It ended with `CHECK OK: counts are equal`.
The pytest run printed `1 passed in 2.00s`.
The same environment also ran staging and prod.
Staging had 3 poisoned documents.
Prod had 0 poisoned documents.
A bare `--env prod` was refused.
