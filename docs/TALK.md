Owner: shr1-live (repo owner)
Last updated: 2026-12-23
Update when: `web/src/components/TalkMode.tsx` or `web/src/lib/talk.ts` changes.

# Talk with Atlas (admins only)

Open it from the sidebar, the button in the question box, or Ctrl+K. Use Chrome or Edge. The button is hidden in browsers that cannot listen.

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

## New: Jarvis helps and watches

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

## The Jarvis voice

Open Talk, **Voice and commands**, **Get the Jarvis voice** (92 MB, once). It is a calm British voice from a free model (Kokoro). It is **not** the voice of the film actor.

- It runs in your browser. What Atlas says is not sent anywhere. If it cannot run, Atlas uses the browser voice.
- The first words need a moment. On a slow computer there are short pauses between sentences.
- You choose: the voice (George, Daniel, Fable, Lewis), the light computer sound, and how Atlas calls you: sir, ma'am, your name, or nothing.
- Atlas speaks an answer only after its sources were checked. If that takes long, it says "One moment, sir."

| Say or do | What happens |
|---|---|
| Talk while Atlas speaks | It stops at once and listens. Your first word can get lost. Works best with headphones: with loud speakers Atlas may hear itself. After two false stops it turns this off by itself |
| "Go on" | It continues with the sentence that was cut |
| "Full screen", or the button in the corner | Big rings and live numbers: alerts, reminders, open pull requests, questions, documents. Escape makes it small again |
| "Call me sir", "Call me ma'am", "Call me by my name" | Changes how it calls you |
| "Jarvis, ..." | Works like "Atlas, ..." |

Open pull requests are counted only for the projects in `chat.json` (`docs/CHAT-FIX.md`), when Atlas Fixer runs.

## Good to know

- Nothing can be deleted, blocked, sent or approved by voice alone. You press Yes on the screen.
- While Atlas speaks, no speech is turned into text. With "Stop when I talk over it" on, your browser only measures how loud the microphone is; that sound is not recorded or sent.
- After two quiet rounds the microphone goes off, unless you turned on "Wait for Hey Atlas". Then it stays on while the tab is in front. Words that are not for Atlas are dropped.
- Chrome and Edge send the sound to Google or Microsoft to make text. Do not use it for secret talks.
- Talk is hidden for other people. It gives an admin no extra rights: every question uses the normal access rules.
