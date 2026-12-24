Owner: shr1-live (repo owner)
Last updated: 2026-12-24
Update when: `web/src/lib/steps.ts`, `web/src/lib/about.ts`, `web/src/lib/sites.ts`, `fixer/atlas_fixer/sites.py` or `fixer/atlas_fixer/columns.py` changes.

# Assistant: several things at once, routines, your sites, your taste

For admins. By voice in "Talk with Atlas", and on the **Assistant** page.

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

A good first one, on the Assistant page: *good morning*: what's new, are my sites up, my reminders today, open Outlook.

## Your web sites

Add a name and an address on the Assistant page. Then ask "Is Talent Pool up?" or "Are my sites up?". Atlas also tells you by itself when a site goes down and when it is back.

- Atlas Fixer on your computer looks at them. When your computer is off, nobody looks.
- Every 5 minutes. A Render service only once an hour: every look wakes it up and uses its free hours.
- "Down" means: no answer, a wrong certificate, or an error of the server (500 and higher), two times in a row. When your own internet is gone, Atlas says nothing about the site.
- Only public https addresses, without a password and without a question mark. The page content is not read.

## What Atlas knows about you

"I prefer charts in rupees." Atlas gives this to the AI on your computer when it builds a new app. "What do you know about me" reads the list.
"Remember that ..." is still a private note. Notes go to no AI.

## Where it is kept

Routines and preferences: in this browser only. The list of sites: `sites.json` in the folder of Atlas Fixer. Orders that Atlas understands are not sent to the Atlas server. A sentence that it does not understand is treated like a question and goes there.

Not tested yet: a real microphone, Windows, real sites, a build from a real file with the real Claude.
