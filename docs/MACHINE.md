# Machine check

Owner: shr1-live
Last updated: 2026-11-30
Update when: the disk, the tools, the cache folders or the script change.

## What the script checks

The script is `scripts/check-machine.ps1`. It only reads. It changes nothing and writes no file.

It checks:
- Free space on C: and D:.
- Free RAM.
- Tools and versions: git, dotnet (want 10), python (want 3.12), node (want 22), psql or native Postgres 16 with pgvector, gh, claude, opencode.
- Where these variables point: TEMP, TMP, PIP_CACHE_DIR, NPM_CONFIG_CACHE, NUGET_PACKAGES, HF_HOME.

It also prints the `setx` lines that move caches to `D:\dev-cache`. It does not run them. The owner runs them.

## How to run

```
powershell -File scripts/check-machine.ps1
```

Exit code is 0 if there is no FAIL. It is 1 if there is at least one FAIL.

## What each result means

- PASS: fine.
- WARN: it works, but fix it when you can. Example: a cache folder is on C:.
- FAIL: fix it before you work. Example: C: has less than 2 GB free, or git, dotnet, python or node is missing.

Disk rules for C: are FAIL under 2 GB and WARN under 10 GB.
A wrong tool version is a WARN. A missing core tool is a FAIL. A missing Postgres, gh, claude or opencode is a WARN.

## Known state today (2026-11-30)

- C: has 0 bytes free. This is the main problem.
- Biggest items on C:
  - `pagefile.sys`: 20 GB.
  - `hiberfil.sys`: 6.7 GB (needs admin to change).
  - VS Code extensions: 9.6 GB.
  - Old Visual Studio installer files in `%LOCALAPPDATA%\Temp`: about 4 GB.
- The owner frees space with Settings > System > Storage > Temporary files.
- After that, move the caches to D: with the `setx` lines the script prints.
