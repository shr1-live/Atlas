"""Messages to people. `send` is the mail server in production; tests put their own function here."""
import logging

log = logging.getLogger("leave")
TRIES = 3


def send(address, words):
    raise OSError("no mail server")


def tell(store, person_id, words):
    """True when the message went out. A mail server that is down never stops the work that was done before."""
    p = store.person(person_id)
    if p is None or not p["active"]:
        return False
    for n in range(TRIES):
        try:
            send(p["email"], words)
            return True
        except OSError:
            log.warning("message not sent, try %s", n + 1)
    return False
