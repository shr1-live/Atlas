"""Take a pushed change back with one click. Only for pull requests that Atlas made (branch atlas-fixer/...).

- not merged yet: the pull request is closed. The branch stays, so it can be opened again.
- merged: a new pull request turns the change around (git revert). The person merges it. Atlas never pushes to the main branch.
"""
from __future__ import annotations

import json
import re
import uuid
from pathlib import Path

from . import gitops
from .jobs import rm_tree
from .security import ValidationError, assert_pushable

_PR = re.compile(r"https://github\.com/([A-Za-z0-9][\w.-]{0,99}/[\w.-]{1,100})/pull/(\d{1,7})/?")


def take_back(url, workdir: Path) -> dict:
    """{"say", "url"}"""
    m = _PR.fullmatch(url.strip()) if isinstance(url, str) else None
    if not m:
        raise ValidationError("bad_pr", "That is not a pull request on GitHub.")
    slug, num = m.groups()
    folder = workdir / uuid.uuid4().hex[:12]
    home, repo = folder / "home", folder / "repo"
    folder.mkdir(parents=True)
    (folder / ".atlas-fixer-job").touch()
    try:
        pr = json.loads(gitops.gh(["pr", "view", num, "--repo", slug, "--json", "state,title,headRefName,baseRefName,mergeCommit,files,isCrossRepository,additions,deletions"], folder, home, timeout=60))
        if not str(pr.get("headRefName")).startswith("atlas-fixer/") or pr.get("isCrossRepository"):
            raise ValidationError("not_mine", "I take back only pull requests that I made myself.")
        if pr["state"] == "CLOSED":
            raise ValidationError("closed", "That pull request is closed already. Nothing of it was merged.")
        if pr["state"] == "OPEN":
            gitops.gh(["pr", "close", num, "--repo", slug, "--comment", "Taken back in Atlas."], folder, home, timeout=60)
            return {"say": "I closed the pull request. Nothing was merged.", "url": url.strip()}
        commit, base = str((pr.get("mergeCommit") or {}).get("oid") or ""), str(pr["baseRefName"])
        if not re.fullmatch(r"[0-9a-f]{40}", commit):
            raise ValidationError("no_commit", "GitHub does not say which commit it was. Use the Revert button on GitHub.")
        gitops.clone(f"https://github.com/{slug}.git", repo, home, base, lambda: False)
        g = lambda *a, **k: gitops.git(list(a), repo, home, **k)          # noqa: E731
        try:
            g("cat-file", "-e", f"{commit}^{{commit}}")
        except gitops.GitError:
            gitops.far(["fetch", "-q", "--depth", "2", "origin", commit], repo, home)
        parents = g("rev-list", "--parents", "-n", "1", commit).split()[1:]
        if not parents:
            gitops.far(["fetch", "-q", "--deepen", "50", "origin", base], repo, home)
            parents = g("rev-list", "--parents", "-n", "1", commit).split()[1:]
        want = {f["path"] for f in pr.get("files") or []}
        got = {x for x in g("diff", "--name-only", "--no-renames", "-z", f"{commit}^1", commit).split("\0") if x}
        rows = [x.split("\t")[:2] for x in g("diff", "--numstat", "-M", f"{commit}^1", commit).splitlines() if x]
        lines = tuple(sum(int(r[i]) for r in rows if r[i].isdigit()) for i in (0, 1))
        if want and (not want <= got or lines != (pr.get("additions"), pr.get("deletions"))):                   # "rebase and merge": the change is in several commits, this is only the last
            raise ValidationError("several", "This change was merged as several commits. Use the Revert button on GitHub.")
        branch = f"atlas-fixer/undo-{num}-{folder.name[:6]}"
        assert_pushable(branch)
        g("checkout", "-q", "-B", branch)
        try:
            g(*gitops.GIT_ID, "revert", "--no-edit", *(["-m", "1"] if len(parents) > 1 else []), commit)
        except gitops.GitError:
            raise ValidationError("conflict", "Later work changed the same lines, so I cannot take it back by myself. Tell me in words what should go.") from None
        gitops.git_push(slug, branch, repo, home, None)
        title = " ".join(str(pr.get("title") or "").split())[:120]
        out = gitops.gh(["pr", "create", "--repo", slug, "--head", branch, "--base", base, "--title", f"Atlas Fixer: take back #{num}", "--body-file", "-"], repo, home,
                        stdin_text=f"This takes back #{num} ({title}). The person asked for it in Atlas. The tests of this repository run on GitHub.\n")
        found = re.findall(r"https://github\.com/\S+/pull/\d+", out)
        return {"say": "It was merged already, so I opened a pull request that takes it back. Merge it when you agree.", "url": found[-1] if found else None}
    finally:
        rm_tree(folder)
