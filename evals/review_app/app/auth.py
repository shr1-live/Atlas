"""Sign-in and sessions."""
import hashlib
import hmac
import secrets
import time

SESSION_S = 8 * 3600


class Refused(Exception):
    """The person may not do this."""


def hash_pw(password, salt):
    return salt + ":" + hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), 100_000).hex()


def same_pw(password, kept):
    salt = kept.split(":", 1)[0]
    return hmac.compare_digest(hash_pw(password, salt), kept)


def sign_in(store, email, password, now=None):
    p = store.row("select * from people where email = ?", email.strip().lower())
    if p is None or not p["active"] or not same_pw(password, p["pw_hash"]):
        raise Refused("The e-mail address or the password is wrong.")
    token = secrets.token_urlsafe(32)
    store.write("insert into sessions (token, person, made_at) values (?, ?, ?)", token, p["id"], now or time.time())
    return token


def person_of(store, token, now=None):
    """The signed-in person for a token."""
    s = store.row("select * from sessions where token = ?", token)
    if s is None or (now or time.time()) - s["made_at"] > SESSION_S:
        raise Refused("Sign in again.")
    p = store.person(s["person"])
    if p is None or not p["active"]:
        raise Refused("This account is switched off.")
    return p
