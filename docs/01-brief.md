---
title: estate-monitor: build brief (v1)
date: 2026-12-16
status: ready for the build session
---

# estate-monitor: build brief

> This repo is **public**. This brief contains no private operational detail. The build session also gets a private ops addendum (identities, credential locations, repo paths, known gaps) that lives outside the repo and must never be copied into it.

## 1. What this is

A monitoring and **self-healing** control plane for a small estate of Vercel-hosted web apps. It does three jobs:

1. **Watch:** health checks, user-journey checks, scheduled-pipeline heartbeats, visitor numbers, errors.
2. **Tell:** one dashboard plus notifications.
3. **Fix, with earned autonomy:** detect → reproduce with a failing test → fix on a branch → MR to `dev` → merge to `dev` → release MR `dev`→`main` → a human approves prod. Autonomy is earned **per incident class** and recorded in a policy file. The long-term goal is full autonomy, with the system calling a human only when its policy says it must.

It is meant to be a **best-practice exhibit**: the working implementation of the "Earned Autonomy" field note (dev.to/groundedarchitect/earned-autonomy-1pll). Read that piece before designing anything. Code quality, docs, tests and an honest README matter as much as features.

## 2. Pilot scope (release 1)

| Site | Shape | Scope in R1 |
|---|---|---|
| Site A (marketing site) | Next.js on Vercel, GitLab repo, no tests/CI yet | **Full loop.** Highest real risk: the contact form has never been tested live and may fail silently. |
| Site B (content product) | Next.js website on Vercel + a scheduled content pipeline on another cloud, GitLab repo | **Website: full loop.** **Pipeline: read-only heartbeat only** (did the scheduled run publish?). The pipeline code, its own ops "doctor" and its infra are out of scope. |

Later (not R1): more GitLab-hosted sites and one GitHub-hosted site. Design so adding a site is config, not code. Keep a provider interface (GitLab now, GitHub later), but don't build the GitHub provider in R1.

Each pilot repo has its own `CLAUDE.md` at its root. Read and obey it whenever you work in that repo.

## 3. Non-negotiables

1. **Merges to `main` stay a human approval, enforced by identity, not by prompt.** The system acts through a dedicated bot identity whose role can merge to `dev` but not to `main` (enforced by branch protection). Never use the owner's personal credentials in the system. Never work around a branch rule.
2. **Untrusted input never reaches the fixer raw.** Error messages, form inputs, page content, issue text and logs are attacker-controllable. The fix agent gets only structured evidence: a failing test, a stack trace with frames, a diff, a check result. Free text is quoted as data, never as instructions. Write this up as a threat model in `docs/`.
3. **No production secrets in fix jobs.** Fix jobs never see hosting, cloud, mail or analytics production credentials.
4. **The LLM fix step holds no write credential.** It produces a patch as an artifact. The **deterministic controller** validates it (no-touch paths, diff size, tests) and is the only component that pushes, opens or merges MRs. Push-time options that create or auto-merge MRs must not be reachable from the fix step.
5. **Hard limits:** per-run spend cap (`max_budget_usd` / CI timeout), max fix attempts per incident (2), max diff size, a global kill switch (one setting that stops all autonomous action), and an append-only audit log of every decision.
6. **No-touch paths** (always need a human): auth, payments/ads/consent, secrets and env handling, infrastructure, **CI configuration of the target repos**, dependency major bumps, anything outside a site's declared app directory.
7. **Changes inside a pilot repo** (adding CI, tests, Sentry) go through MRs to that repo's `dev`, following that repo's `CLAUDE.md`. They are never committed directly.
8. **Budget:** whole system < $100/month, ideally ≈ $55. Hosting and GitHub are already paid; Claude API is capped at ~$30; everything else runs on free tiers.

## 4. The ladder (encode as policy, not prose)

Policy file per site (e.g. `sites/<site>.yaml` + `policy/<site>.yaml`), versioned and reviewed like code. Each **incident class** (e.g. `broken-link`, `journey-failure`, `runtime-error`, `dependency-patch`, `build-failure`, `copy-typo`, `pipeline-missed-run`) has a current rung:

| Rung | Autonomous action | Human |
|---|---|---|
| 0 | Observe + record | — |
| 1 | Open an issue with evidence | Owner triages |
| 2 | Reproduce (failing test) + fix branch + MR to `dev` | Owner merges to dev |
| 3 | Merge to `dev` when gates pass; maintain the rolling release MR `dev`→`main` | Owner approves `main` |
| 4 | Promote to prod + watch + auto-rollback (future; needs a policy decision by the owner) | Exceptions only |

**R1 ceiling = rung 3**, starting every class at rung 1. Promotion is by the owner, recommended by the system from the track record (e.g. N clean MRs, no reverts, in that class). Demotion is automatic on a revert or a rolled-back release.

**Gates for the bot to merge to `dev` (rung 3):** the repro test fails on the base and passes on the branch; the full test suite is green; the Playwright smoke run against the MR's Vercel preview is green; the class is allowed by policy; no no-touch paths in the diff; diff within the size limit. If `dev` goes red after a bot merge → auto-open a revert MR, freeze that class, notify.

**Release MR:** one rolling MR `dev`→`main` per repo, its description kept up to date with a plain-English list of included fixes, evidence links and risk notes. The dashboard shows "ready for your approval" and the owner gets a notification.

## 5. Architecture (proposal; challenge it in `docs/02-architecture.md`)

- **Controller = deterministic.** Scheduler + rules + a queue/state store. No LLM in the control loop. "2 consecutive failures → incident", dedupe, cool-downs, policy lookups are all plain code.
- **LLM at judgment steps only:** triage summary, reproduction, fix, release-notes summary. Claude only (Claude Code in GitLab CI/CD, or the Claude Agent SDK where a hosted step fits better). Check current docs before choosing: code.claude.com/docs/en/gitlab-ci-cd, /agent-sdk/overview, /routines.
- **Detection (buy, don't build):** scheduled Playwright journeys (home renders, contact form submits, signup/quiz flows); uptime/TLS/DNS (incl. SPF/DKIM for mail domains); Sentry Developer plan (free) wired into the pilot sites; a pipeline heartbeat.
- **Insight:** GA4 Data API where GA4 already exists; Vercel Web Analytics (cookieless) elsewhere. Verify the Vercel analytics API is usable before committing to it, and fall back to GA4 if not.
- **Dashboard:** Next.js on Vercel, behind auth, single user. Views: estate overview, incidents + timeline, ladder/policy per class with track record, release MRs awaiting approval, visitors, audit log. A desktop shell (Tauri: menu-bar status + native notifications) is a later, thin addition.
- **Casebook:** every real incident becomes a replayable case (inputs + expected classification/action). The casebook is the eval that gates rung promotions.
- **Notifications:** dashboard + one push channel (owner to choose).

## 6. Work order

1. **Read:** this brief, the private ops addendum, the Earned Autonomy piece, both pilot repos' `CLAUDE.md`, the Site B doctor casebook README (for the casebook pattern), and the Claude Code GitLab CI/CD docs.
2. **Write `docs/02-architecture.md` + `docs/03-decisions.md`** (stack, state store, scheduler host, notification channel, threat model, secret/CI-config isolation). **Stop and ask the owner to choose** where there are real options.
3. **Repo foundations:** README (honest, with a "status: pilot" banner), CLAUDE.md for this repo, CI for this repo (lint/typecheck/test), required status checks once CI exists. All work via PRs to `dev`.
4. **Slice 1, Watch (rung 0–1):** site config, Playwright journeys + uptime for both pilots, pipeline heartbeat, incidents with dedupe, issues opened in the target repo.
5. **Slice 2, Tell:** dashboard (overview, incidents, visitors, audit log) + notifications.
6. **Slice 3, Fix (rung 2):** close the CI-config/secret-isolation gap from the addendum first; then the fix job (patch artifact → controller → MR to `dev`), repro-first. Start with one class on Site A.
7. **Slice 4, rung 3 + release MR,** behind the policy file, still starting at rung 1 everywhere until the owner promotes.
8. **Casebook + promotion recommendations.**

Keep `docs/04-progress.md` current. Ask the owner before: naming/branding, anything costing money, any change to a pilot repo's CI or branch rules, anything that sends real email. The repo is public, so **no secrets, private repo paths, identities, client names or analytics data in commits, issues or PR text.**

## 7. Open questions (carry into 03-decisions)

- Notification channel (task app / ntfy / email).
- Where the scheduler runs (Vercel Cron, GitLab scheduled pipelines, or a small always-on host), given GitLab Free CI-minute limits (unverified).
- Contact-form journey: it would send real mail on a schedule. Decide the sink address, the frequency, how arrival is verified (needs read access to a mailbox), and the mail provider's automated-mail rules.
- Repo/folder name alignment.
- When R1 is "done" enough to announce.
