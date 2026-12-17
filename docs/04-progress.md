---
title: "estate-monitor: progress"
date: 2026-12-17
---

# Progress

| Slice | Status |
|---|---|
| Design | Accepted 2026-12-17 |
| Foundations | Done |
| 1. Watch | In progress: checks, incidents, state store, schedule and issue opening running on both pilots. Browser journeys built, not yet deployed. Error source and deploy drift still to do |
| 2. Tell | Not started |
| 3. Fix | Not started |
| 4. Release | Not started |
| 5. Record | Not started |

Every incident class on every site is at rung 1 or below. The controller runs every 15 minutes with the kill switch off, so it can open and comment on issues and nothing more.

## Waiting on the owner

| Item | Blocks |
|---|---|
| Turn on Site A's conversion check in the private config | Spotting a form that can't send |
| Health endpoint on Site B, built in that site's own repo | Conversion check on Site B |
| Decide on a separate read-only token for build sessions | Checking live results without asking the owner |
| Confirm the error-tracking account has no payment card | Being sure the trial ends at no cost |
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
- **2026-12-17:** controller deployed. First full cycle on a real fault: a missing DMARC record was found, confirmed by a second look, reported in one issue, fixed by the owner and confirmed fixed by the bot.
- **2026-12-17:** outside cron monitor connected. Two faked failures produced one alert email, and the next real run cleared it. A controller that stops checking in altogether hasn't been tested.
- **2026-12-17:** a manual send found that Site A's contact form had no mail settings in production and still thanked visitors. Settings added and a real send confirmed. The form now shows an error when nothing is sent, and the site has a health endpoint for the conversion check.
- **2026-12-17:** browser journeys built. Each one runs in a throwaway sandbox that can reach one site and holds no credentials. Tested in a real Chrome against a local site, including proof that a submitted form never reaches the server. The built script was also run by hand from a laptop against both pilots, with nothing submitted: all four pages open, and Site A's form submits. Site B's form has a human check, so it is only opened. The sandbox itself hasn't been run yet.
