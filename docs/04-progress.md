---
title: "estate-monitor: progress"
date: 2026-12-17
---

# Progress

| Slice | Status |
|---|---|
| Design | Accepted 2026-12-17 |
| Foundations | Done |
| 1. Watch | In progress: checks, incidents, state store, schedule and issue opening running on both pilots. Browser journeys running every 3 hours. Deploy drift built, not yet deployed. Error source still to do |
| 2. Tell | In progress: push notifications, dashboard and owner commands built, not yet deployed |
| 3. Fix | Not started |
| 4. Release | Not started |
| 5. Record | Not started |

Every incident class on every site is at rung 1 or below. The controller runs every 15 minutes with the kill switch off, so it can open and comment on issues and nothing more.

## Waiting on the owner

| Item | Blocks |
|---|---|
| Health endpoint on Site B, being built in that site's own repo, then its secret and config line | Conversion check on Site B |
| Confirm the error-tracking account has no payment card | Being sure the trial ends at no cost |
| Commit Site A's form-submit line in the private config | Checking the form posts where it should |
| Add `deploy-drift: { ceiling: 1 }` to a site's policy, if drift should open issues there | Drift issues. Until then results are only recorded |
| Close D-09 (deployment and secret isolation) on both pilots | Slice 3 |
| Create the Claude API key for the workspace, once slice 3 names the setting | Slice 3 |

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
- **2026-12-17:** browser journeys released. Site A's conversion check turned on and passing. A separate read-only token for build sessions verified. The owner overrode D-07: developers keep merge rights on `dev`, and `main` stays the human gate.
- **2026-12-21:** D-07 override recorded. Tests now prove that merging to `dev` is refused below rung 3 and whenever any input can't be read, and that the Git provider has no merge call yet. The dedicated Claude workspace with its spending limit exists.
- **2026-12-21:** browser journeys confirmed in the sandbox: three runs, all four pages passing on both pilots. The form-submit line for Site A is ready in the private config.
- **2026-12-21:** deploy drift check built. Once a day it compares each site's integration and production branches through the Git host, read-only, and fails when an unreleased change has waited longer than the site's `deploy_drift_days` (30 by default). Merges back from production that change no files don't count. Tried by hand, read-only, on both pilots: Site A has nothing waiting, and Site B has months of unreleased work, which is already known. Neither policy lists `deploy-drift`, so results are recorded and no issue is opened.
- **2026-12-22:** push notifications built (D-04). The controller sends a push with no site names or details when it opens or reopens an issue, and at most once a day when it has problems of its own. Nothing is sent until a topic is set. ntfy.sh limits each sending address to 250 messages a day, and Vercel's addresses are shared, so a push could be refused. The outside cron monitor's email stays the backstop.
- **2026-12-22:** read-only dashboard built as plain pages rendered on the server, by the owner's choice over Next.js. It shows each site's latest checks, open and recent incidents, stored rungs, the kill switch and the audit log. Its database role can only read, which tests prove against the real schema. It sends no scripts, and text from watched sites is escaped. Access is through Vercel Authentication on every URL.
- **2026-12-31:** owner commands. The dashboard can press stop and acknowledge an open incident, and nothing else: the schema refuses any other command, and a stop can't be backdated or withdrawn. A stop holds until the owner next changes the kill switch setting in the database, so the dashboard can never restart the system. The controller reads stops with the kill switch before every action, and an unreadable commands table counts as on. Commands are refused unless they come from the dashboard's own page, which tests prove in a real Chrome both ways. Acknowledging only marks the incident on the dashboard for now; the controller doesn't change what it does.
