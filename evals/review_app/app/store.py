"""The tables. One connection per process."""
import sqlite3

SCHEMA = """
create table if not exists people (id text primary key, name text, email text, pw_hash text, role text, manager text, active integer, days_per_year integer);
create table if not exists leave (id integer primary key, person text, first text, last text, days integer, status text, decided_by text);
create table if not exists claims (id integer primary key, person text, words text, cents integer, status text);
create table if not exists sessions (token text primary key, person text, made_at real);
"""


class Store:
    def __init__(self, path=":memory:"):
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(SCHEMA)

    def rows(self, sql, *args):
        return [dict(r) for r in self.db.execute(sql, args)]

    def row(self, sql, *args):
        found = self.rows(sql, *args)
        return found[0] if found else None

    def write(self, sql, *args):
        """Run one change and keep it. Gives the id of a new row."""
        cur = self.db.execute(sql, args)
        self.db.commit()
        return cur.lastrowid

    def person(self, person_id):
        return self.row("select * from people where id = ?", person_id)

    def find_people(self, words):
        like = f"%{words}%"
        return self.rows("select * from people where active = 1 and name like ? order by name", like)
