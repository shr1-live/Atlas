Owner: shr1-live (repo owner)
Last updated: 2026-12-24
Update when: `web/src/lib/steps.ts`, `web/src/lib/about.ts`, `web/src/lib/sites.ts`, `web/src/lib/day.ts`, `fixer/atlas_fixer/agenda.py`, `desk.py`, `phone.py`, `fixer/atlas_fixer/sites.py` or `fixer/atlas_fixer/columns.py` changes.

# What Atlas does for you

For admins. There is no extra page. Everything is on the **home screen**: type it into the one box, or press "Talk to Atlas" and say it. A "+" on the screen writes the beginning of the sentence for you.

## Several things in one sentence

"Open Chrome and Excel, volume up, and then what's new."

- Atlas does them in this order and shows the list.
- Something that could lose your work still asks first. The rest waits for your answer.
- If one thing does not work, Atlas stops and says what is left. Say **"go on"** if you still want the rest.
- If you say no, press Pause or interrupt, the rest is not done.
- After a reminder, a note, a web search or "build me ...", the word "and" belongs to your sentence. Say **"and then"** to start a new thing.

"Find the sales file, make a dashboard, and open it" works too. Atlas builds the app for the columns of your file, and opens it when it is ready. Keep Talk open for that. Then press "Open Excel or CSV" in the app and choose your file.

**What the AI gets from your file:** its name and the names of its columns. Atlas shows these words before you say yes. Look at them: if your file has no header row, the first row could be data. When Atlas is not sure, it uses nothing.

"Find the ... file" and "find the ... sheet" search your computer when computer control is on.

## Routines

"When I say good night, lock my computer and pause the music." Atlas says it back and keeps it after your yes.
Then say "good night". "My routines" reads them. "Delete the good night routine" removes one.

A good first one: "When I say good morning, what's new and are my sites up and what is on today and open Outlook". Routines are buttons on the home screen.

## Your web sites

Say "watch my-shop.vercel.app as Shop". Then ask "Is Talent Pool up?" or "Are my sites up?". Atlas also tells you by itself when a site goes down and when it is back.

- Atlas Fixer on your computer looks at them. When your computer is off, nobody looks.
- Every 5 minutes. A Render service only once an hour: every look wakes it up and uses its free hours.
- "Down" means: no answer, a wrong certificate, or an error of the server (500 and higher), two times in a row. When your own internet is gone, Atlas says nothing about the site.
- Only public https addresses, without a password and without a question mark. The page content is not read.

## What Atlas knows about you

"I prefer charts in rupees." Atlas gives this to the AI on your computer when it builds a new app. "What do you know about me" reads the list.
"Remember that ..." is still a private note. Notes go to no AI.

## Your day

"What is on today?", "My meetings tomorrow". Atlas also tells you ten minutes before a meeting starts.

Give Atlas your calendar once, at the computer:

```
cd fixer
python -m atlas_fixer calendar add
```

It asks for the private ICS address and does not show it while you paste. Where to find it: Google Calendar, Settings, your calendar, "Secret address in iCal format". Outlook on the web: Settings, Calendar, Shared calendars, "Publish a calendar", ICS. A company can switch this off.

The address is like a password. It stays in the folder of Atlas Fixer. The page never gets it. No AI gets your meetings. Atlas can only read. What it cannot understand it counts and tells you, so you look there yourself.

## Mails

"Put a meeting with Raj tomorrow at 4 in my calendar." Atlas says the day and time back. After your yes it downloads a meeting file. Open it, and your calendar program asks you to save it. Nobody is invited, and nothing leaves your browser.

"Write a mail to raj@example.com that the report comes tomorrow." Claude on your computer writes it. Atlas reads it to you. After your yes it opens in your mail program. **You send it.** Atlas does not read your inbox.

## Your screen, and typing

These need `computer on` (see `docs/COMPUTER-VOICE.md`) and ask every time.

- "What is this error on my screen?" After your yes you have four seconds to bring the right window to the front. Then one picture of your main screen goes to Claude, and is deleted after the answer. **Close what is private first**: customer data, passwords, mails.
- "Type hello team in Word." Word must be open. Atlas types and never presses Enter, so nothing is sent. It does not type into a terminal, a password program or a sign-in window, and not what looks like a password or a card number.

## From your phone

Open Atlas in the browser of your phone. "Add to Home screen" makes it an app. Then you can: ask if your sites are up, start building an app and see the team work, hear your day, change the sound, and lock your computer. Not: open files, see the screen, type, or shut down.

Set it up once:

1. On the computer write `.atlas-fixer/chat.json`: `{"server": "https://<your-ai>.onrender.com", "phone": ["-"]}`. If the file is there already for Teams, only add `"phone": ["-"]`. Start Atlas Fixer again, then do step 4 of `docs/CHAT-FIX.md` (the key in Render).
2. On the phone say or type "are my sites up". Atlas answers with your user id.
3. Write it into `chat.json` on the computer in place of the `-`: `"phone": ["<your user id>"]`. Start Atlas Fixer again.

Being an admin of Atlas is not enough: only people in that list are obeyed. Your words go through the Atlas server for this. They are kept in memory for at most five minutes and are not logged. The first answer can take 15 seconds.

There are no messages on a closed phone. For that, use Teams or Slack.

## Where it is kept

Routines and preferences: in this browser only. The list of sites: `sites.json` in the folder of Atlas Fixer. Orders that Atlas understands are not sent to the Atlas server. A sentence that it does not understand is treated like a question and goes there.

Not tested yet: a real microphone, Windows (screen, typing), a real calendar address, a real phone, a build from a real file with the real Claude.
