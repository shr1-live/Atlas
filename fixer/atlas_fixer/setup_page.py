"""http://127.0.0.1:8787/setup: keys, calendar, control of the computer, chat and phone, without a command line.

This page comes from Atlas Fixer itself and only this computer can open it. So a key goes from the keyboard into the Fixer folder, and the
Atlas web page never sees it. The web page cannot read or send this form either: there is no permission for other origins here, every
form carries a one-time word of this run, and it is only taken when the browser says that it comes from this very page.
"""
from __future__ import annotations

import hmac
import html
import json
import re
import secrets
from pathlib import Path
from urllib.parse import parse_qs

from . import agenda, computer, connections, store, voice
from .chat import FILE as CHAT_FILE, KEY_FILE, ChatError, _key, read_config
from .security import ValidationError, validate_repo

MAX_FORM = 20_000
CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
_STYLE = """:root{color-scheme:light dark;--bg:#eef2fb;--panel:#fff;--ink:#101a33;--soft:#51607f;--line:#d3dcef;--main:#2348c9;--on:#fff;--bad:#b3261e}
@media(prefers-color-scheme:dark){:root{--bg:#0b1226;--panel:#131d38;--ink:#e8eeff;--soft:#a2b0d3;--line:#28365f;--main:#8fb0ff;--on:#0b1226;--bad:#ff9d94}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.55 "Segoe UI",system-ui,sans-serif}
main{max-width:720px;margin:0 auto;padding:40px 20px 80px}h1{font-size:30px;margin:0 0 6px}h2{font-size:20px;margin:0}
section{background:var(--panel);border-radius:14px;padding:22px 24px;margin-top:18px}p{margin:8px 0}.soft{color:var(--soft);font-size:15px}
label{display:block;font-weight:600;margin:14px 0 4px}input,textarea{width:100%;font:inherit;padding:10px 12px;border:1px solid var(--line);border-radius:9px;background:var(--bg);color:inherit}
textarea{min-height:92px}button{font:inherit;font-weight:600;margin:14px 8px 0 0;padding:10px 18px;border:0;border-radius:9px;background:var(--main);color:var(--on);cursor:pointer}
details{margin-top:10px}summary{cursor:pointer;font-weight:600}button.quiet{background:transparent;color:var(--main);box-shadow:inset 0 0 0 1px var(--line)}:focus-visible{outline:3px solid var(--main);outline-offset:2px}
.say{border-left:4px solid var(--main);padding:12px 16px;background:var(--panel);border-radius:0 10px 10px 0;margin-top:18px}.say.bad{border-color:var(--bad)}code{word-break:break-all}a{color:var(--main)}"""


class SetupPage:
    def __init__(self, server) -> None:
        self.srv, self.home = server, server.cfg.home
        self.word = secrets.token_urlsafe(24)

    # ---- what is shown
    def show(self, say: str = "", bad: bool = False) -> bytes:
        e, on = html.escape, computer.is_on(self.home)
        has_key, has_cal = self.srv.voice.key() is not None, (self.home / "calendar.json").is_file()
        chat = self._chat_now()

        def form(do: str, inside: str) -> str:
            return f'<form method="post" action="/setup" autocomplete="off"><input type="hidden" name="word" value="{self.word}"><input type="hidden" name="do" value="{do}">{inside}</form>'
        back = next((o for o in self.srv.cfg.allowed_origins if o.startswith("https://")), "")
        key = ""
        if (self.home / KEY_FILE).is_file():
            key = f"<details><summary>Show the value for ATLAS_FIXER_KEY in Render</summary><p><code>{e((self.home / KEY_FILE).read_text('utf-8').strip())}</code></p><p class=soft>Copy it into Render yourself. Do not send it to anybody.</p></details>"
        body = f"""<h1>Atlas on this computer</h1><p class=soft>This page comes from your own computer. What you type here stays on it.</p>
{f'<p class="say{" bad" if bad else ""}" role="{"alert" if bad else "status"}">{e(say)}</p>' if say else ''}
<section><h2>Control of this computer</h2><p>{'On. Atlas may open programs, type and change the volume when you say so.' if on else 'Off.'}</p>
<p class=soft>Anyone who can talk to your open Atlas page can use it. Atlas asks before it closes something, types, or looks at the screen.</p>
{form('computer-off', '<button class=quiet>Switch it off</button>') if on else form('computer-on', '<button>Switch it on</button>')}</section>
<section><h2>Real voice</h2><p>{'Your ElevenLabs key is saved.' if has_key else 'Make a free account at elevenlabs.io and an API key with the rights Text to Speech, Voices (read) and User (read).'}</p>
{form('voice-remove', '<button class=quiet>Remove the key</button>') if has_key else form('voice', '<label for=k>ElevenLabs key</label><input id=k name=key type=password required><button>Save the key</button>')}</section>
<section><h2>Your calendar</h2><p>{'Your calendar is connected. Atlas can read it, not change it.' if has_cal else 'In Google Calendar or Outlook, copy the private address in iCal (ICS) form.'}</p>
{form('calendar-remove', '<button class=quiet>Remove the calendar</button>') if has_cal else form('calendar', '<label for=c>Private ICS address</label><input id=c name=ics type=password required><button>Connect the calendar</button>')}</section>
{self._accounts(form)}
<section><h2>Quality, Teams, Slack and your phone</h2><p>{e(chat['say'])}</p>
{form('chat', f'''<label for=s>Address of the Atlas AI service (on Render)</label><input id=s name=server value="{e(chat['server'], quote=True)}" placeholder="https://your-ai-service.onrender.com" required>
<label for=r>Projects for Quality and for repairs from a chat, one per line</label><textarea id=r name=projects placeholder="shop = https://github.com/you/shop">{e(chat['projects'])}</textarea>
<label for=q>Names of the projects where the QA person may say “Let Atlas fix it”, one per line</label><textarea id=q name=fixes placeholder="shop">{e(chat['fixes'])}</textarea>
<p class=soft>Empty: Quality only reads. With a name here, an AI changes a copy of the code and the tests of that project run on this computer. So write only projects here whose QA person you trust with that. Atlas opens a pull request and never merges it.</p>
<label for=f>Atlas user ids that may use the phone, one per line</label><textarea id=f name=phone>{e(chat['phone'])}</textarea><button>Save</button>''')}{key}</section>
{f'<p><a href="{e(back, quote=True)}">Back to Atlas</a></p>' if back else ''}"""
        return f'<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Atlas on this computer</title><style>{_STYLE}</style><main>{body}</main></html>'.encode()

    def _accounts(self, form) -> str:
        """Gmail, Jira, Figma, database, Render, Vercel. A key that is saved is never shown again."""
        e, out = html.escape, []
        try:
            have = self.srv.links.view()
        except connections.ConnectionFailed:                 # the file is damaged: connecting again repairs it
            have = [{"id": k, "name": n, "on": False} for k, (n, _) in connections.KINDS.items()]
            out.append("<p class=soft>The saved keys could not be read. Connect the accounts again.</p>")
        for x in have:
            fields = "".join(f'<label for="{x["id"]}-{f}">{e(label)}</label><input id="{x["id"]}-{f}" name="{f}"{" type=password" if secret else ""} required>' for f, label, secret in connections.KINDS[x["id"]][1])
            out.append(f"<details><summary>{x['name']}: {'connected' if x['on'] else 'not connected'}</summary>" + (form(f"off-{x['id']}", "<button class=quiet>Remove the key</button>") if x["on"] else form(f"link-{x['id']}", fields + "<button>Connect</button>")) + "</details>")
        return ("<section><h2>Your other accounts</h2><p>Atlas only reads there. It changes nothing.</p><p class=soft>Each key goes only to the service it belongs to. Use a key that may only read, when the service offers one.</p>"
                + "".join(out) + "</section>")

    def _chat_now(self) -> dict:
        try:
            c = read_config(self.home)
        except ChatError as e:
            return {"say": str(e), "server": "", "projects": "", "fixes": "", "phone": ""}
        if not c:
            return {"say": "Not set up yet. Atlas then takes orders like “@Atlas fix this” and orders from your phone, and reviews merged pull requests on the Quality page.", "server": "", "projects": "", "fixes": "", "phone": ""}
        state = self.srv.chat.state if self.srv.chat else "not started"
        return {"say": f"Set up. Now: {state}.", "server": c["server"], "projects": "\n".join(f"{n} = {p['repo']}" for n, p in c["projects"].items()),
                "fixes": "\n".join(n for n, p in c["projects"].items() if p.get("quality_fix") is True), "phone": "\n".join(c["phone"])}

    # ---- what is saved
    def take(self, raw: bytes) -> tuple[str, bool]:
        """(what to say, is it bad). The caller has checked where the form comes from."""
        try:
            f = {k: v[0] for k, v in parse_qs(raw.decode("utf-8"), keep_blank_values=True, max_num_fields=10).items()}
        except (ValueError, UnicodeDecodeError):
            return "That form could not be read.", True
        if not hmac.compare_digest(f.get("word", "").encode(), self.word.encode()):
            return "This page was open for too long. It is fresh now: please do it again.", True
        do = f.get("do")
        if do in ("computer-on", "computer-off"):
            computer.switch(self.home, do == "computer-on")
            return ("Atlas may control this computer now." if do == "computer-on" else "Control of this computer is off."), False
        if do == "voice":
            ok, say = voice.save(self.home, f.get("key", "").strip())
            return say, not ok
        if do == "voice-remove":
            store.forget(self.home, "voice.json")
            return "The key is removed.", False
        if do == "calendar":
            ok, say = agenda.save(self.home, f.get("ics", "").strip())
            return say, not ok
        if do == "calendar-remove":
            store.forget(self.home, "calendar.json")
            return "The calendar is removed.", False
        if do and do.split("-", 1)[0] in ("link", "off") and do.split("-", 1)[-1] in connections.KINDS:
            kind = do.split("-", 1)[1]
            try:
                if do.startswith("off-"):
                    self.srv.links.remove(kind)
                    return f"{connections.KINDS[kind][0]} is removed.", False
                return f"{connections.KINDS[kind][0]} is connected. {self.srv.links.save(kind, f)}", False
            except connections.ConnectionFailed as err:
                return err.message, True
        if do == "chat":
            return self._save_chat(f)
        return "I do not know that button.", True

    def _save_chat(self, f: dict) -> tuple[str, bool]:
        file = self.home / CHAT_FILE
        try:
            old = json.loads(file.read_text("utf-8-sig")) if file.is_file() else {}
        except (OSError, ValueError):
            old = {}
        had = old.get("projects") if isinstance(old, dict) and isinstance(old.get("projects"), dict) else {}
        had = {_key(n): p for n, p in had.items() if isinstance(p, dict)}          # the page shows "Talent Pool" as "talentpool"
        fixes = {_key(x) for x in f.get("fixes", "").splitlines() if x.strip()}
        projects = {}
        for line in f.get("projects", "").splitlines():
            if not line.strip():
                continue
            name, _, repo = (x.strip() for x in line.partition("="))
            try:
                if not re.fullmatch(r"[\w .-]{2,40}", name) or validate_repo(repo, [])[0] != "github":
                    raise ValidationError("bad_repo", "")
            except ValidationError:
                return f"I do not understand the line “{line.strip()[:80]}”. Write it like: shop = https://github.com/you/shop", True
            projects[name] = {**had.get(_key(name), {}), "repo": repo, "quality_fix": _key(name) in fixes}         # other settings of a project stay
        if unknown := fixes - {_key(n) for n in projects}:
            return f"“{sorted(unknown)[0][:40]}” may be fixed by Atlas, but it is not in the list of projects above. Nothing was changed.", True
        new = {**(old if isinstance(old, dict) else {}), "server": f.get("server", "").strip().rstrip("/"), "projects": projects, "phone": [x.strip() for x in f.get("phone", "").splitlines() if x.strip()]}
        if new.get("default") not in projects:
            new.pop("default", None)
        before = file.read_bytes() if file.is_file() else None
        self.home.mkdir(parents=True, exist_ok=True)
        tmp = file.with_suffix(".new")
        tmp.write_text(json.dumps(new, ensure_ascii=False, indent=1), "utf-8")
        store.replace(tmp, file)
        try:
            read_config(self.home)
        except ChatError:
            if before is None:
                file.unlink(missing_ok=True)
            else:
                file.write_bytes(before)
            return "That did not fit together. The address must begin with https://, and there must be a project or a phone. Nothing was changed.", True
        self.srv.start_chat()
        return "Saved. Now put the value below into Render as ATLAS_FIXER_KEY, if it is not there yet.", False
