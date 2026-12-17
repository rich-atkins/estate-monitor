---
title: "estate-monitor: progress"
date: 2026-12-17
---

# Progress

| Slice | Status |
|---|---|
| Design | Accepted 2026-12-17 |
| Foundations | Done |
| 1. Watch | In progress: checks and incident logic built. Scheduler, state store, issues, browser journeys and error source still to do |
| 2. Tell | Not started |
| 3. Fix | Not started |
| 4. Release | Not started |
| 5. Record | Not started |

Every incident class on every site is at rung 1 or below. Nothing is deployed and nothing acts on a real site yet.

## Waiting on the owner

| Item | Blocks |
|---|---|
| Create the error-tracking account, so its API can be tested (D-06) | Slice 1 error checks |
| Create the dedicated Claude workspace with a $30 monthly limit | Slice 3 |
| Set "allowed to merge" on `dev` to Maintainers in both pilots (D-07) | Slice 3 |
| Make the `check` job a required status check on `dev` and `main` | Nothing, but CI is advisory until then |

## Carried forward

- A CI check for private identifiers (threat T11). Its word list is itself private, so it has to come from a repository secret.

## Log

- **2026-12-17:** bot identity verified. It can push branches, and is refused on workflow files and on direct pushes to `dev`. Architecture and all twelve decisions accepted.
- **2026-12-17:** workspace, config schemas and rung logic added, with tests that every unreadable input fails closed.
- **2026-12-17:** private config repo created, and the bot's read-only role on it confirmed. Uptime, conversion, heartbeat, TLS and mail DNS checks added, with incident confirmation, dedupe and safe quoting of untrusted text. Run once by hand against both pilots. The conversion check is tested locally only, because neither pilot has the health endpoint yet.
