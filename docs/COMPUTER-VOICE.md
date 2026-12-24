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
| "Open Chrome", "Open Excel" | Any program in your Start menu |
| "Open YouTube", "Open example dot com" | A website |
| "Search the web for cheap phones" | A web search |
| "Find my budget file", then "the second one" | Finds files by name in Desktop, Documents, Downloads, Pictures, Videos and Music, and opens one |
| "Open my downloads folder" | A folder |
| "Volume up", "Mute the sound", "Next song", "Pause the music" | Sound |
| "Take a screenshot", "Show my desktop", "Lock my computer" | As it says |
| "How is my computer?" | Free disk space, memory, battery |
| "Close Word", "Shut down the computer", "Restart", "Put the computer to sleep", "Delete the file budget" | **Atlas asks first. You answer "yes" by voice** |

## What it does not do, on purpose

- No passwords, no payments, no typing into other programs, no commands, no admin rights.
- No deleting for good. A file goes to the Recycle Bin.
- "Close" asks the program to close, so it can still ask you to save. A shutdown waits 30 seconds: say "cancel the shutdown".
- It never opens program or script files that a search finds.

The reason: a microphone hears everybody in the room, and a video too. A wrong word must not cost you your work or your money.

## Good to know

- Your words for the computer stay in your browser and on your computer. They do not go to the Atlas server. The browser still turns speech into text (see `docs/TALK.md`).
- Your own names for programs (`apps.json`) work as before while computer control is off.

Not tested yet: a real Windows computer, a real microphone.
