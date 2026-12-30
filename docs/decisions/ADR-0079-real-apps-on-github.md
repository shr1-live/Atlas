# ADR-0079: Angular and React apps are written here and built on GitHub

- Status: Proposed (owner to confirm)
- Date: 2026-12-30

## Context
"Build me a dashboard" makes a simple page that opens in a browser. The owner wants Atlas to build real Angular and React apps by itself, as cheaply as possible, and asked whether confidential company software can be made this way. Such an app needs hundreds of packages from the internet and a build. The owner's computer is an office laptop: no package downloads there without a yes from the owner and IT.

## Decision
- The engine behind Atlas Fixer writes only the files in `src/`. The packages, settings and workflow come from `fixer/atlas_fixer/starters/`, with exact versions.
- The code goes to one private repository, `atlas-apps`, one branch per build. GitHub Actions installs, tests and builds it, and may only read.
- A red test or build goes back to the engine with the end of the log, at most three times. A fault of GitHub's machine does not: no code repairs that.
- The finished page comes back, is opened in a headless browser without internet, and is saved with its source.
- Simple pages stay the default. Nothing of them goes to GitHub.

## Looked at (2026-12-30)
| Choice | Cost | Why not, or why |
|---|---|---|
| **GitHub Actions, private repository** | Free allowance of $12 a month on GitHub Free, about 2,000 Linux minutes at $0.006. Without a payment method it stops instead of charging | **Taken.** Atlas Fixer already uses GitHub, and it works without a new account |
| `claude --cloud` | In the Claude plan | Tried: it starts only from a person's terminal, so Atlas cannot start it. The way back for code without a GitHub repository is not documented |
| E2B | $100 once, then paid | The free part ends. Can be hosted by a company itself |
| Vercel Sandbox | 5 CPU hours a month | One more account and key. Company use on the free plan is not stated on the pages read |
| Docker on this computer | Free for small companies; paid from 250 people or $10 million a year | Not running here, and it downloads packages to the laptop. The best choice when code may not leave the computer |
| StackBlitz WebContainers | Licence for company use | A licence is needed |

Sources: [GitHub Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions), [Claude Code on the web](https://code.claude.com/docs/en/claude-code-on-the-web), [E2B pricing](https://e2b.dev/docs/pricing), [Vercel Sandbox pricing](https://vercel.com/docs/sandbox/pricing), [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/), [WebContainers](https://webcontainers.io/enterprise).

## Consequences
- Two companies see the code: Anthropic (it writes it) and GitHub (it builds it). For company software, both must be allowed by the company, with a company Claude plan and a repository in the company's GitHub organisation (`FIXER_APPS_REPO`). See `docs/BUILD-SOFTWARE.md`.
- No own server, database, login, router or extra packages yet.
- The versions in `starters/` must be raised by hand. They are exact for the packages named there; what those need themselves can change between builds, because no lock file is taken from the engine or from a built app.
- Code that plainly uses the network or leaves the page is refused before it is sent. This is no wall against code that was written to cheat.
