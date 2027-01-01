# Leave and expenses

A small company tool. People ask for leave and send expense claims; their manager says yes or no.

- `app/store.py`: the tables (SQLite).
- `app/auth.py`: sign-in, sessions, roles (`employee`, `manager`, `admin`).
- `app/leave.py`: counting days, the days that are left, asking and cancelling. Every weekday counts, both ends included.
- `app/approve.py`: a manager decides about requests of their own team. Nobody decides about their own request.
- `app/expenses.py`: claims and totals. Money is kept in cents as whole numbers.
- `app/report.py`: lists, pages and the CSV file for Excel.
- `app/api.py`: the routes. Each one gets the signed-in person from `auth.person_of`.
- `web/leaveForm.js`: the form in the browser.

Rules: a person may use all days that are left, also the last one. Pages start at 1. A session ends after 8 hours.
An account that was switched off cannot sign in. Tests: `python -m pytest`.
