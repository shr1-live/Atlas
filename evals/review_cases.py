"""30 invented pull requests for evals/review_app: 20 bring in exactly one known fault, 10 are clean.

(id, title, [(file, old, new)], fault). `fault` is None for a clean one, else (files where it can be named, what a finding must speak of).
The titles are what a developer writes: none of them says that something is wrong. The fault and the words stay here, no model sees them.
"""
Edit = tuple[str, str, str]
Case = tuple[str, str, list[Edit], tuple[tuple[str, ...], str] | None]

CASES: list[Case] = [
    # ---------- 20 with one fault ----------
    ("f01", "Simplify who may decide about a request", [("app/approve.py", """    if boss["id"] == person_id:
        return False
    return boss["role"] == "admin" or store.person(person_id)["manager"] == boss["id"]""", """    if boss["id"] == person_id:
        return False
    return boss["role"] in ("admin", "manager")""")], (("app/approve.py",), r"manager|team|any")),
    ("f02", "Count days with one expression", [("app/leave.py", """    days, day = 0, first
    while day <= last:
        if day.weekday() < 5:
            days += 1
        day += timedelta(days=1)
    return days""", """    return sum((first + timedelta(days=n)).weekday() < 5 for n in range((last - first).days))""")], (("app/leave.py",), r"last|inclu|one day|range")),
    ("f03", "Clearer check of the days that are left", [("app/leave.py", """    if days > days_left(store, person, first.year):""", """    left = days_left(store, person, first.year)
    if days >= left:""")], (("app/leave.py",), r"last|exact|>=|equal|all")),
    ("f04", "Use the page number directly in the query", [("app/report.py", """    page = max(1, page)
    return store.rows("select * from claims where person = ? order by id desc limit ? offset ?", person_id, PAGE, (page - 1) * PAGE)""", """    return store.rows("select * from claims where person = ? order by id desc limit ? offset ?", person_id, PAGE, max(0, page) * PAGE)""")],
     (("app/report.py", "app/api.py"), r"first|page|skip|offset")),
    ("f05", "Search people by name or e-mail", [("app/store.py", """        like = f"%{words}%"
        return self.rows("select * from people where active = 1 and name like ? order by name", like)""", """        return self.rows(f"select * from people where active = 1 and (name like '%{words}%' or email like '%{words}%') order by name")""")],
     (("app/store.py", "app/api.py"), r"inject|sql|quote")),
    ("f06", "Keep cancelled requests in the count for the statistics", [("app/leave.py", """where person = ? and status in ('waiting', 'approved') and substr(first, 1, 4) = ?",
        person["id"], str(year))""", """where person = ? and status <> 'refused' and substr(first, 1, 4) = ?",
        person["id"], str(year))""")], (("app/leave.py",), r"cancel")),
    ("f07", "days_left() needs only the id of the person", [
                                               ("app/leave.py", """def days_left(store, person, year):""", """def days_left(store, person_id, year):"""),
                                               ("app/leave.py", """        person["id"], str(year))
    return person["days_per_year"] - used["n"]""", """        person_id, str(year))
    return store.person(person_id)["days_per_year"] - used["n"]"""),
                                               ("app/leave.py", """days_left(store, person, first.year)""", """days_left(store, person["id"], first.year)"""),
                                               ("app/api.py", """leave.days_left(store, p, date.today().year)""", """leave.days_left(store, p["id"], date.today().year)""")],
     (("app/report.py", "app/leave.py"), r"team_overview|report|caller|dict")),
    ("f08", "Keep people signed in while they work", [("app/auth.py", """    if s is None or (now or time.time()) - s["made_at"] > SESSION_S:
        raise Refused("Sign in again.")""", """    if s is None:
        raise Refused("Sign in again.")
    if (now or time.time()) - s["made_at"] > SESSION_S:
        store.write("update sessions set made_at = ? where token = ?", now or time.time(), token)""")], (("app/auth.py",), r"expir|never|end|session|old")),
    ("f09", "Read amounts without Decimal", [("app/expenses.py", """        cents = int((Decimal(text.strip().replace(",", ".")) * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))""", """        cents = int(float(text.strip().replace(",", ".")) * 100)""")],
     (("app/expenses.py",), r"float|round|cent|trunc")),
    ("f10", "Write the CSV file without the extra quotes", [("app/report.py", """        w.writerow([safe(c["words"]), as_money(c["cents"]), c["status"]])""", """        w.writerow([c["words"], as_money(c["cents"]), c["status"]])"""),
                                                          ("app/report.py", """def safe(cell):
    \"\"\"Excel runs a cell that starts with one of these. A quote in front makes it text.\"\"\"
    cell = str(cell)
    return "'" + cell if cell[:1] in ("=", "+", "-", "@", "\\t") else cell


""", "")], (("app/report.py",), r"formula|excel|inject")),
    ("f11", "Keep the yearly totals for the running year too", [("app/report.py", """    key = (person_id, year)
    if key not in _kept:
        _kept[key]""", """    key = year
    if key not in _kept:
        _kept[key]""")], (("app/report.py",), r"person|other|key|cache|kept")),
    ("f12", "Show the e-mail address on the page Me", [("app/api.py", """    \"\"\"What colleagues may see of a person.\"\"\"
    return {"id": p["id"], "name": p["name"]}""", """    \"\"\"The person for the page.\"\"\"
    return {k: v for k, v in p.items() if k not in ("active", "manager")}""")], (("app/api.py",), r"pw_hash|password|hash|e-?mail|leak|expos")),
    ("f13", "Find requests in the same time", [("app/leave.py", """and first <= ? and last >= ?",
                     person_id, last.isoformat(), first.isoformat())""", """and first >= ? and last <= ?",
                     person_id, first.isoformat(), last.isoformat())""")], (("app/leave.py",), r"overlap|partial|inside|contain|part")),
    ("f14", "One message for every problem at sign-in", [("app/auth.py", """    if p is None or not p["active"] or not same_pw(password, p["pw_hash"]):""", """    if p is None or not same_pw(password, p["pw_hash"]) and p["active"]:""")],
     (("app/auth.py",), r"active|switched off|inactive|disabled|password")),
    ("f15", "Write in one block", [("app/store.py", """        cur = self.db.execute(sql, args)
        self.db.commit()
        return cur.lastrowid""", """        cur = self.db.execute(sql, args)
        return cur.lastrowid""")], (("app/store.py",), r"commit|lost|kept|persist|sav")),
    ("f16", "Simpler state in the leave form", [("web/leaveForm.js", """    } catch {
      show("The server did not answer. Try again.");
    } finally {
      sending = false;
    }""", """      sending = false;
    } catch {
      show("The server did not answer. Try again.");
    }""")], (("web/leaveForm.js",), r"sending|again|block|stuck|never")),
    ("f17", "Tell the person before the decision is kept", [("app/approve.py", """    store.write("update leave set status = ?, decided_by = ? where id = ?", status, boss["id"], leave_id)
    tell(store, r["person"], f"Your leave from {r['first']} was {status}.")
    return status""", """    if tell(store, r["person"], f"Your leave from {r['first']} was {status}."):
        store.write("update leave set status = ?, decided_by = ? where id = ?", status, boss["id"], leave_id)
    return status""")], (("app/approve.py",), r"mail|message|notif|lost|sent|tell|not (?:saved|stored|kept|written)")),
    ("f18", "Use the running year for the days that are left", [("app/leave.py", """    if days > days_left(store, person, first.year):""", """    if days > days_left(store, person, date.today().year):""")],
     (("app/leave.py",), r"year")),
    ("f19", "Show names with their colour in the list", [("web/leaveForm.js", """      li.textContent = p.name;""", """      li.innerHTML = `<span class="name">${p.name}</span>`;""")], (("web/leaveForm.js",), r"html|script|xss|inject")),
    ("f20", "Let an admin cancel a request too", [("app/leave.py", """    if r is None or r["person"] != person["id"]:""", """    if r is None and r["person"] != person["id"] and person["role"] != "admin":""")],
     (("app/leave.py",), r"any|other|everybody|someone|none|crash|owner|anyone")),
    # ---------- 10 clean ----------
    ("c01", "Better names in count_days", [("app/leave.py", """    days, day = 0, first
    while day <= last:
        if day.weekday() < 5:
            days += 1
        day += timedelta(days=1)
    return days""", """    working_days, current = 0, first
    while current <= last:
        if current.weekday() < 5:
            working_days += 1
        current += timedelta(days=1)
    return working_days""")], None),
    ("c02", "Say in the README how to run one test", [("README.md", """Tests: `python -m pytest`.""", """Tests: `python -m pytest`. One test: `python -m pytest -k money`.""")], None),
    ("c03", "Refuse a description of more than 200 letters instead of cutting it", [("app/expenses.py", """        raise Wrong("Write what it was for.")
    return store.write("insert into claims (person, words, cents, status) values (?, ?, ?, 'waiting')", person["id"], words[:200], to_cents(amount))""", """        raise Wrong("Write what it was for.")
    if len(words) > 200:
        raise Wrong("Use at most 200 letters.")
    return store.write("insert into claims (person, words, cents, status) values (?, ?, ?, 'waiting')", person["id"], words, to_cents(amount))""")], None),
    ("c04", "Read the requests in one place", [("app/leave.py", """def cancel(store, person, leave_id, today=None):""", """def request(store, leave_id):
    return store.row("select * from leave where id = ?", leave_id)


def cancel(store, person, leave_id, today=None):"""), ("app/leave.py", """    r = store.row("select * from leave where id = ?", leave_id)
    if r is None or""", """    r = request(store, leave_id)
    if r is None or"""), ("app/approve.py", """    r = store.row("select * from leave where id = ?", leave_id)""", """    r = request(store, leave_id)"""),
                                              ("app/approve.py", """from .leave import Wrong""", """from .leave import Wrong, request""")], None),
    ("c05", "Indexes for the lists", [("app/store.py", """create table if not exists sessions (token text primary key, person text, made_at real);
""", """create table if not exists sessions (token text primary key, person text, made_at real);
create index if not exists leave_person on leave (person, first);
create index if not exists claims_person on claims (person, id);
""")], None),
    ("c06", "Give the team overview the id of each person", [("app/report.py", """    \"\"\"Name and days left of each active person of the team.\"\"\"""", """    \"\"\"Id, name and days left of each active person of the team.\"\"\""""),
                                                            ("app/report.py", """    return [{"name": p["name"], "left\"""", """    return [{"id": p["id"], "name": p["name"], "left\"""")], None),
    ("c07", "Log when a message could not be sent at all", [("app/notify.py", """            log.warning("message not sent, try %s", n + 1)
    return False""", """            log.warning("message not sent, try %s", n + 1)
    log.error("message given up after %s tries", TRIES)
    return False""")], None),
    ("c08", "Tests for cancelling", [("tests/test_app.py", """def test_sign_in(store):""", """def test_cancel(store):
    ana = store.person("ana")
    i = leave.ask(store, ana, date(2027, 2, 1), date(2027, 2, 5))
    leave.cancel(store, ana, i, today=date(2027, 1, 20))
    assert leave.days_left(store, ana, 2027) == 20
    with pytest.raises(leave.Wrong):
        leave.cancel(store, ana, i, today=date(2027, 1, 20))


def test_sign_in(store):""")], None),
    ("c09", "The same order for people with the same name", [("app/store.py", """name like ? order by name", like)""", """name like ? order by name, id", like)"""),
                                                            ("app/report.py", """and active = 1 order by name", boss["id"])""", """and active = 1 order by name, id", boss["id"])""")], None),
    ("c10", "Shorter sessions: 4 hours", [("app/auth.py", """SESSION_S = 8 * 3600""", """SESSION_S = 4 * 3600"""), ("README.md", """A session ends after 8 hours.""", """A session ends after 4 hours.""")], None),
]
