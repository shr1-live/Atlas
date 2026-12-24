Owner: shr1-live (repo owner)
Last updated: 2026-12-24
Update when: `fixer/atlas_fixer/computer.py` or `web/src/lib/computer.ts` changes.

# Control your computer by voice

For admins, on Windows, with Atlas Fixer running. **Off until you switch it on at the computer:**

```
cd fixer
python -m atlas_fixer computer on
```

`computer off` switches it off again. The web page cannot switch it on.

Then open **Talk with Atlas**, open "Voice and commands", and tick **Keep listening when another window is in front**. Without it Atlas pauses as soon as another window covers it.

| Say | What happens |
|---|---|
| "Open Chrome", "Open Excel" | A program in your Start menu, Store apps too (Calculator, Settings) |
| "Open YouTube", "Open example dot com" | A website |
| "Search the web for cheap phones" | A web search |
| "Find my budget file", then "the second one" or "delete the second one" | Finds files by name in Desktop, Documents, Downloads, Pictures, Videos and Music, and opens one |
| "Open my downloads folder" | A folder |
| "Volume up", "Mute the sound", "Next song", "Pause the music" | Sound |
| "Take a screenshot", "Show my desktop", "Lock my computer" | As it says |
| "How is my computer?" | Free disk space, memory, battery |
| "Close Word", "Shut down the computer", "Restart", "Put the computer to sleep", "Delete the file budget" | **Atlas asks first. You answer "yes" by voice** |

**How to say yes.** For the computer only a clear "yes", "confirm", "go ahead" or "do it" counts, as the very next words, within 30 seconds. "Okay thanks" or "right" does nothing. Anything else you say ends the question.

**"my" means your computer.** "Find my budget file" searches your computer. "Open the leave policy" is about the documents in Atlas.

## What it does not do, on purpose

- No passwords, no payments, no commands, no admin rights. Typing and looking at the screen only after a yes, each time (`docs/ASSISTANT.md`).
- No deleting for good. A file goes to the Recycle Bin.
- "Close" asks the program to close, so it can still ask you to save. If you close the browser that Atlas is open in, Atlas closes too; the question says so.
- A shutdown waits 30 seconds: say "cancel". It does not force programs to close, so a program with unsaved work can hold it up. Save first anyway.
- "Mute" and "Pause" press one key, like on your keyboard: the same key turns the sound on again.
- It never opens program or script files that a search finds.

The reason: a microphone hears everybody in the room, and a video too. A wrong word must not cost you your work or your money.

## Good to know

- An order that Atlas knows as one for the computer stays in your browser and on your computer. A sentence it does not know is treated like any other question and goes to the Atlas server. The browser still turns speech into text (see `docs/TALK.md`).
- Your own names for programs (`apps.json`) work as before while computer control is off.

Not tested yet: a real Windows computer, a real microphone.
