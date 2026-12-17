---
title: "estate-monitor: progress"
date: 2026-12-17
---

# Progress

| Slice | Status |
|---|---|
| Design | Accepted 2026-12-17 |
| Foundations | Done |
| 1. Watch | In progress: checks, incidents, state store, schedule and issue opening built, not yet deployed. Browser journeys and error source still to do |
| 2. Tell | Not started |
| 3. Fix | Not started |
| 4. Release | Not started |
| 5. Record | Not started |

Every incident class on every site is at rung 1 or below. Nothing is deployed and nothing acts on a real site yet.

## Waiting on the owner

| Item | Blocks |
|---|---|
| Set up the database and controller, following `05-setup.md` | Running slice 1 for real |
| Create the dedicated Claude workspace with a $30 monthly limit | Slice 3 |
| Set "allowed to merge" on `dev` to Maintainers in both pilots (D-07) | Slice 3 |

## Carried forward

- **Retest the error-tracking API on or after 2027-01-01.** The account exists and its API works, but it is on a trial of a paid plan until 2026-12-31, so this doesn't yet prove the free plan allows it (D-06).
- Confirm on a real GitLab project that quoted text can't run as a quick action. Issues currently contain only our own words, so nothing depends on this yet.
- A CI check for private identifiers (threat T11). Its word list is itself private, so it has to come from a repository secret.

## Log

- **2026-12-17:** bot identity verified. It can push branches, and is refused on workflow files and on direct pushes to `dev`. Architecture and all twelve decisions accepted.
- **2026-12-17:** workspace, config schemas and rung logic added, with tests that every unreadable input fails closed.
- **2026-12-17:** private config repo created, and the bot's read-only role on it confirmed. Uptime, conversion, heartbeat, TLS and mail DNS checks added, with incident confirmation, dedupe and safe quoting of untrusted text. Run once by hand against both pilots. The conversion check is tested locally only, because neither pilot has the health endpoint yet.
- **2026-12-17:** controller built: a 15-minute tick, Postgres state with a restricted role, and issue opening behind the policy, stored rung and kill switch. Tests run the real SQL as that role. New class `tls-expiry`, capped at rung 1.
