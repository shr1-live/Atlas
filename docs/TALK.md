Owner: shr1-live (repo owner)
Last updated: 2026-12-31
Update when: `web/src/components/TalkMode.tsx` or `web/src/lib/talk.ts` changes.

# Talk with Atlas (admins only)

Open it from the sidebar, the button in the question box, or Ctrl+K. Use Chrome or Edge. The button is hidden in browsers that cannot listen.

## The voice, and how fast it is

- The Atlas voice (British, calm) speaks in Talk. It is loaded once, 92 MB, and then runs in your browser. Over mobile data and on phones it is loaded only when you ask for it under "Voice and commands". Until then a deep voice of the browser speaks.
- It needs a computer with some power. If the first words take longer than 10 seconds, the browser voice says them. When that happens twice in a row, or the computer is measured as too slow, the browser voice stays until the page is loaded again.
- After Atlas has spoken, alerts wait 4 seconds so that you can begin. If you say nothing, they are told.
- A question needs two steps: an AI decides what you want, then the documents are searched and the answer is written and checked. Only then it is spoken. With a free server that is asleep, the first answer is much slower.
- Without a working AI key, Atlas reads out quotes from the documents. That sounds fixed, because it is.

## What you can say

| Say | What happens |
|---|---|
| Any question | Atlas answers aloud and names the document. The answer is also in the chat |
| "And for part-time staff?" | It uses your last question |
| "What's new" | Your briefing |
| "Status report" | Questions asked, answered and refused in 7 days |
| "Open documents", "Open users" ... | Opens that page |
| "Search only in travel policy", "Search everywhere" | Chooses the document |
| "Where is that from", "Read it all", "Repeat" | About the last answer |
| "Slower", "Faster", "British voice", "Dark mode", "New chat" | Changes that |
| "Pause", "Stop" | Microphone off; end |

## New: Atlas helps and watches

| Say | What happens |
|---|---|
| "Are we safe" | Tells the security alerts. See `docs/SECURITY-WATCH.md` |
| "Show me", "Block it" | Opens the Security page; asks you to press Yes before it blocks |
| "Remind me in ten minutes to call Raj", "Remind me on Friday at 9 to ...", "... on December 28 at 2 pm" | Reminds you while Atlas is open. If it was closed, it tells you when you open it again. If the time is not clear, Atlas asks again. It cannot repeat a reminder every day |
| "Remember that the audit is on Friday", "My notes", "Forget everything" | Notes in this browser only, in your own words. A sentence that starts like a note or a reminder is never sent to the server or the AI. You can see and delete each one |
| "Open notepad on my computer" | Opens a program from your own list (below) |
| Free words, for example "take me to my files" | The AI picks one command from a fixed list. Needs a working AI key. It is asked at most 60 times a day |

Atlas speaks first when a new alert or reminder comes, if talk is open and not paused. The message also shows on the page.

### Your list of programs

Atlas Fixer must run on your computer (`docs/LOCAL-AGENT.md`). Create the file `apps.json` in the folder `.atlas-fixer` in your user folder:

```json
{
  "notepad": ["C:\\Windows\\notepad.exe"],
  "reports": "D:\\Reports"
}
```

A list starts that program with exactly these words. A single text opens that folder. The web page can only send a name, so it can never start something that is not in your file.

## A real voice (ElevenLabs)

This is the voice that sounds like a person. It uses **your own** ElevenLabs account and works on the computer where Atlas Fixer runs.

1. Make a free account at elevenlabs.io. Under **API keys** make a key with the rights **Text to Speech**, **Voices (read)** and **User (read)**. The last one is only for showing your credits.
2. Open `http://127.0.0.1:8787/setup` on your computer and save the key there (or in the `fixer` folder: `python -m atlas_fixer voice add`, and paste it with the right mouse button). You do not see it while you paste. Never put it in a chat, a page or a file.
3. Hear it at once: `python -m atlas_fixer voice try`, or with a name, for example `voice try Daniel`. One try costs about 60 credits.
4. Restart Atlas Fixer. In Atlas: Talk, **Voice and commands**, **Use the real voice**. British men are first in the list.

What to know:

- The free plan has 10,000 credits a month: about 20 minutes of speech with the fast model that Atlas uses. It is for private use, not for business, and shared recordings must name ElevenLabs. Prices and limits can change: see elevenlabs.io/pricing.
- Everything Atlas says aloud then goes to ElevenLabs, also your meetings, reminders and words from documents.
- No credits or no internet: Atlas says the same sentence with its other voice, tells you why, and tries the real voice again after some minutes.
- Only ready-made voices are offered. No copy of a film actor or another real person.
- Remove it: `python -m atlas_fixer voice remove`.

## Speak with Wispr Flow

Wispr Flow is a program of its own. It writes what you say into the box where the cursor is. The free plan slows down after about 2,000 words a week on Windows.

1. Install Wispr Flow from wisprflow.ai and sign in.
2. In Atlas: Talk, **Voice and commands**, tick **I speak with Wispr Flow**.
3. Hold the Wispr Flow keys and speak. The words appear in the box, Atlas sends them after about a second, and answers aloud. The microphone of Atlas stays off.

Atlas cannot start Wispr Flow for you, and "Hey Atlas" does not work in this mode. Text that you paste yourself is sent too, also a "yes" to a question. More than 500 letters are not sent: Atlas tells you.

## The Atlas voice

Open Talk, **Voice and commands**, **Get the Atlas voice** (92 MB, once). It is a calm British voice from a free model (Kokoro). It is **not** the voice of the film actor.

- It runs in your browser. What Atlas says is not sent anywhere. If it cannot run, Atlas uses the browser voice.
- The first words need a moment. On a slow computer there are short pauses between sentences.
- You choose: the voice (George, Daniel, Fable, Lewis), the light computer sound (off unless you tick it), and how Atlas calls you: sir, ma'am, your name, or nothing.
- Atlas speaks an answer only after its sources were checked. If that takes long, it says "One moment, sir."

| Say or do | What happens |
|---|---|
| Talk while Atlas speaks | It stops at once and listens. Your first word can get lost. Works best with headphones: with loud speakers Atlas may hear itself. After two false stops it turns this off by itself |
| "Go on" | It continues with the sentence that was cut |
| "Full screen", or the button in the corner | Big rings and live numbers: alerts, reminders, open pull requests, questions, documents. Escape makes it small again |
| "Call me sir", "Call me ma'am", "Call me by my name" | Changes how it calls you |
| "Atlas, ..." | Works like "Atlas, ..." |

Open pull requests are counted only for the projects in `chat.json` (`docs/CHAT-FIX.md`), when Atlas Fixer runs.

## Good to know

- Nothing can be deleted, blocked, sent or approved by voice alone. You press Yes on the screen.
- While Atlas speaks, no speech is turned into text. With "Stop when I talk over it" on, your browser only measures how loud the microphone is; that sound is not recorded or sent.
- After two quiet rounds the microphone goes off, unless you turned on "Wait for Hey Atlas". Then it stays on while the tab is in front. Words that are not for Atlas are dropped.
- Chrome and Edge send the sound to Google or Microsoft to make text. Do not use it for secret talks.
- Talk is hidden for other people. It gives an admin no extra rights: every question uses the normal access rules.
