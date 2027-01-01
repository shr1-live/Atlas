Owner: shr1-live (repo owner)
Last updated: 2027-01-01
Update when: `ai/atlas_ai/service/quality.py` or `fixer/atlas_fixer/quality.py` changes.

# Quality: a guide for QA, developers and admins

Atlas looks at every pull request that is merged, tells QA what may be broken, has it fixed, and tells QA again when the fix is in. **It never merges, and it never closes a defect. People do that.**

## Start (admin, once)

1. On the computer with the code, start **Atlas Fixer**. It needs Claude and GitHub signed in.
2. On that computer open `http://127.0.0.1:8787/setup`. Write the project into the list **Projects for Quality and for repairs from a chat**.
3. If Atlas may also write fixes for it, write its name into the field below that list. **Empty means: Quality only reads.** With a name there, an AI changes a copy of the code, and the tests of that project run on this computer.
4. In Render, service atlas-ai: `ATLAS_FIXER_KEY` must be set (the same key as for "@Atlas fix this").
5. In Atlas: **Quality**, **Add a project**. Pick the project, the QA person and the people who work on it.

A project is missing? The Quality page tells an admin which projects the computer cannot use, and why.

Atlas now reads the project once. That takes some minutes. Changes that were merged before this moment are not reviewed.

## For QA

You get a message at the bell for **every** merged change, also when nothing was found.

1. Open the message. You see what changed for a user, what to try by hand, and what may be broken.
2. Open a defect. It has the file and line, the reason, and how to see it. **Not sure** means: a second look could not confirm it.
3. Decide:

| Button | What happens |
|---|---|
| Let Atlas fix it | Atlas writes the fix and opens a pull request on GitHub. Only when the owner of the computer allowed it, and the computer is connected |
| Give it to a person | The person gets a task in Team tasks, and a message |
| Not a defect | You write why. It leaves the list |

4. Somebody merges the fix on GitHub. Atlas sees it, looks at the same defect again, and tells you **fixed, ready for you**, or **still there**.
5. Test it. Close it, or open it again with a note.

**Read the pull request of Atlas before you merge it.** It says "The tests passed" or "No tests were run". When the tests failed, no pull request is opened, and the defect goes back to Found.

Atlas takes too long? **Stop this fix** brings the defect back to Found. While a merged fix is being checked, you can also test it yourself and press **It is fixed**.

Found something yourself? **Report a defect** in the project. It goes the same way.

## For developers

A defect that is given to you stands in **Team tasks**. Open it, fix it, and say **It is fixed**. With the link of your pull request, Atlas waits for its merge and checks the defect. Without a link it goes to QA at once. The task ends together with the defect; it cannot be finished in Team tasks.

## Ask the project

In a project: **Ask the project**. "Where is the leave balance worked out?" Atlas opens the code as it is today and names file and line. Everybody in the project can ask, 20 questions an hour.

## What you must know

- **The review can miss a defect.** In our test it found 20 of 20 planted faults and raised no false alarm on 10 clean changes (`evals/results/review-quality-2027-01-01.md`). Those were small changes in a small made-up app. Large changes are harder, and a very large one is read only in part; then the review says so.
- **The computer must be on.** When it is off, reviews wait and are caught up later. The page shows its state, and warns when new merges are not seen.
- **Claude can stop giving answers,** because its limit is reached or it is not signed in. The page says so. Reviews wait for up to 7 days and go on by themselves.
- Atlas writes at most 10 fixes an hour. Files with keys and passwords are taken out of the copy before the AI reads it.
- **The code stays on that computer and goes to Claude,** with the login of its owner. Atlas itself stores only the results: titles, reasons, file names, short notes and answers.
- It uses the Claude plan of that computer: 5 to 20 US cents of use for each small change, by Claude's own count. The daily limit of Atlas Fixer counts here too.
- Only the QA person, the people in the project and admins see it.
- Every step is kept with name and time. The history cannot be changed.
