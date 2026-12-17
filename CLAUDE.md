# estate-monitor: working notes for Claude

Read `docs/01-brief.md` section 3 (non-negotiables) first. They override everything here. `docs/02-architecture.md` is the design, `docs/03-decisions.md` is what's decided, `docs/04-progress.md` is where things stand. Keep progress current in every PR.

## This repo is public

- No real site names, client names, private repo paths, identities, credential names, analytics or incident counts in code, commits, issues or PR text. Say "Site A" and "Site B".
- Real site and policy files never go in `examples/`. They belong in the private config repo.
- Casebook cases are synthetic or redacted.

## Scope

- Work only in this repo. Don't change code in a pilot site's repo unless the owner asks for it in the current session. Write up site bugs privately and tell the owner, who routes them.
- The controller's Git host token is for the deployed controller only. Never use it for build work, reads included.
- Read config by key name only, such as `git config --list --name-only`. Never print whole config or environment files.

## Branches and identity

- Feature branch, then PR to `dev`. The owner merges. Never push to `dev` or `main`.
- Commits, pushes and PRs use the bot identity, never a person's login or stored credentials.
- The bot can't push `.github/workflows/`. That is deliberate. Give workflow changes to the owner.

## Code

- `pnpm check` must pass before anything is pushed.
- `packages/core` has no I/O. Pass in what it needs.
- Anything that limits autonomy fails closed, and has a test proving it. "Could not read" is never treated as "no limit".
- Every new action goes in `ACTION_RUNG` and is checked with `may()` immediately before it runs.
- Check current vendor docs before relying on Claude, GitLab, Vercel or Sentry behaviour. Label claims verified, inferred or unverified.

## Ask the owner first

Anything that costs money, changes a pilot repo's CI or branch rules, sends real email, or names or brands the product.

## Writing

- British English, plain words, honest status. No em dashes.
- Don't hard-wrap Markdown. One line per paragraph, no max width.
