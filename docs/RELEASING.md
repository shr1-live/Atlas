# How we release Atlas

Plain steps. Versions are git tags on `main`: https://github.com/shr1-live/Atlas/tags

## Version numbers: `vMAJOR.MINOR.PATCH`
- PATCH (`v0.4.1`): a bug fix or small wording change. Nothing new for users.
- MINOR (`v0.5.0`): a new feature that does not break anything.
- MAJOR (`v1.0.0`, `v2.0.0`): a milestone, or a change that breaks old behaviour.
- Below `v1.0.0` means working, not finished. `v1.0.0` is for when a real company can run Atlas without SQL and Gemini answers are live.
- Pre-release: add a suffix, for example `v1.0.0-rc.1`.

## Tag, Release and changelog
- **Tag**: a permanent name on one commit. It never moves and is never deleted.
- **Release**: an optional GitHub page on top of a tag, with notes.
- **Changelog**: `CHANGELOG.md`, what changed in each version, written for users. Say what is not done.

## Steps for a release (the owner merges and publishes)
Branch order, always: **feature branch -> `develop01` -> `main`**. `develop01` collects finished work; promoting it to `main` is the release.

1. Cut a short branch from `develop01` (`wave/<name>` or `ticket/A-0xx`). Open a pull request into `develop01`.
2. Before the push: `npx tsc --noEmit`, `npx vitest run` and `npm run build` in `web/`, plus the reviewer agents (CLAUDE.md rule 3). Write the exact counts in the pull request.
3. Add the new version at the top of `CHANGELOG.md` and set the same number in `web/package.json`, `extension/package.json` and `extension/manifest.json`.
4. The owner merges into `develop01`, then promotes `develop01` into `main` (https://github.com/shr1-live/Atlas/compare/main...develop01?expand=1). Vercel and Render deploy from `main`.
5. Check the deploy (Vercel status of the merge commit, `/health/ready` on both Render services, one sign-in).
6. Tag the merge commit:
   ```
   git fetch origin
   git tag -a v0.4.1 <merge-commit> -m "short message"
   git push origin v0.4.1
   ```
7. Optional: publish a Release at https://github.com/shr1-live/Atlas/releases/new using the tag and the changelog text.

## Hotfix
A small fix that cannot wait: same order (branch from `develop01`, pull request, promote to `main`), then tag the next PATCH (`v0.5.2`).

## Rollback
Find the last good tag (`git tag`), then redeploy that commit in Vercel (Deployments, Promote) and in Render (Manual Deploy, choose the commit). Do not move or delete a tag. Fix forward with a new version.

## Habits
- Tag only commits on `main` that passed the checks.
- Use annotated tags (`git tag -a`) so each carries a message.
- Keep pull requests small and `main` always deployable.
- Never put a key, password or connection string in any file (CLAUDE.md rule 4).
