---
title: "estate-monitor: progress"
date: 2026-12-17
---

# Progress

| Slice | Status |
|---|---|
| Design | Accepted 2026-12-17 |
| Foundations | In progress |
| 1. Watch | Not started |
| 2. Tell | Not started |
| 3. Fix | Not started |
| 4. Release | Not started |
| 5. Record | Not started |

Every incident class on every site is at rung 1 or below. Nothing is deployed and nothing acts on a real site yet.

## Waiting on the owner

| Item | Blocks |
|---|---|
| Create the private config repo, with read-only access for the bot (D-03) | Slice 1 on real sites |
| Create the error-tracking account, so its API can be tested (D-06) | Slice 1 error checks |
| Create the dedicated Claude workspace with a $30 monthly limit | Slice 3 |
| Set "allowed to merge" on `dev` to Maintainers in both pilots (D-07) | Slice 3 |
| Commit this repo's CI workflow, which the bot can't push | Required status checks |

## Log

- **2026-12-17:** bot identity verified. It can push branches, and is refused on workflow files and on direct pushes to `dev`. Architecture and all twelve decisions accepted.
