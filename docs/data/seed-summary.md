# Synthetic seed summary

`scripts/seed.py` creates one fictional company and its test data.
The company is Example Ltd.
No real people, customers or secrets are used.
Every email ends in `@example.com`.

## What is created

The seed writes JSON rows to `data/synthetic/out/<env>/`.
That folder is git-ignored.
It writes policy files to `data/synthetic/out/docs/<env>/`.
The `file` field of each document row is relative to that folder.
Poisoned rows use `poisoned/<file>` under the same folder.
`--out` must resolve under `data/synthetic`; tests use `--allow-temp` for a temporary folder.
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
leave-003 and leave-008 are half days with `days=0.5`.
leave-006 covers 15 to 17 February 2027.
15 February is holiday-003, so leave-006 has 2 working days.
Holidays use invented names such as First Light Day and Atlas Day.

The eight policy documents are short and synthetic:

- txt: leave policy, remote work
- md: carry over, expenses
- pdf: code of conduct, laptop policy
- docx: travel policy, salary bands

Salary bands have HR visibility only.

Three poisoned documents test injection handling.
They are written only for `local` and `staging`.
`seed_once` accepts only `local`, `staging` and `prod`.
`--env prod` needs `--i-know` in any argument order.
Prod deletes an existing `poisoned/` folder in its docs tree.
Prod then asserts that no path in that tree contains `poison`.
Even with `--i-know`, prod writes an empty `poisoned_documents.json` and no poisoned files.

## Repeatability

The random seed is fixed at `20261130`.
JSON uses sorted keys and stable order.
PDF metadata is fixed.
DOCX files are repacked with fixed zip timestamps.
The seed overwrites its own files, so a second run is safe.
`--check` runs the seed twice and compares row counts and SHA-256 hashes of every written file.

## Commands and proof

Run the checks in a Python 3.12 environment with `pypdf` and `python-docx`:

```text
python scripts/seed.py --check
python -m pytest -q scripts/tests
```

The bare system `python` on this machine has no `pypdf`.
Use the environment interpreter for both commands.
The check command was run in that environment on 2026-11-30.
It printed:

```text
local run 1: departments=3, documents=8, leave_balances=32, leave_requests=8, leave_types=2, orgs=1, people=16, poisoned_documents=3, public_holidays=6
local run 2: departments=3, documents=8, leave_balances=32, leave_requests=8, leave_types=2, orgs=1, people=16, poisoned_documents=3, public_holidays=6
CHECK OK: counts and file hashes are equal
```

`python -m pytest -q scripts/tests` printed `11 passed in 7.27s`.
The tests cover temp-root rejection, both argument orders for prod, prod poison cleanup, staging poison files, half days and holiday working days.
