---
title: "estate-monitor: decisions"
date: 2026-12-17
status: accepted by the owner on 2026-12-17
---

# Decisions

Design context is in `02-architecture.md`. **[V]** means verified in the vendor's current docs, **[I]** inferred, **[U]** unverified.

## Accepted decisions

The owner accepted every recommendation on 2026-12-17. The options are kept below as the record of why. A later change gets a new dated entry here, not a silent edit.

| # | Question | Decision | Needed before |
|---|---|---|---|
| D-01 | Where does the LLM fix step run? | Isolated sandbox started by the controller | Slice 3 |
| D-02 | Where do the controller and scheduler run? | Vercel, as its own project | Slice 1 |
| D-03 | Where do real site config and policy live? | Private config repo | Slice 1 |
| D-04 | Which notification channel? | ntfy, with content-free messages | Slice 2 |
| D-05 | How is the contact form checked? | Health endpoint on a schedule, real send by hand | Slice 1 |
| D-06 | Where do application errors come from? | Sentry free plan, if its API works there | Slice 1 |
| D-07 | Should the bot keep merge rights on `dev` now? | Yes. Overridden by the owner on 2026-12-17: Developers keep merge rights on `dev`, and `main` (Maintainers only) is the human gate | Slice 3 |
| D-08 | What are the promotion bars? | The numbers below, frozen before data arrives | Slice 1 |
| D-09 | How are deployments and secrets isolated from `dev`? | No standing secrets on `dev` pipelines | Slice 3 |
| D-10 | Which Claude models? | Opus 5.5 to reproduce and fix, Haiku 5.5 to summarise | Slice 3 |
| D-11 | Where do visitor numbers come from? | Per site: GA4 where it exists, otherwise none in R1 | Slice 2 |
| D-12 | When is release 1 done? | The checklist below | Slice 4 |

---

## D-01 Fix step runtime

| Option | For | Against |
|---|---|---|
| **A. Vercel Sandbox, running Claude Code headless** (accepted) | Isolated microVM. Network deny by default, and the API key is added outside the sandbox **[V]**. Same runtime as verification and journeys | We write the driver. Small usage cost |
| B. Claude Managed Agents | Platform-enforced dollar cap per session, restricted network, no loop to host | Beta. Session history is kept until deleted. $0.08 per running hour. Verification still needs its own sandbox |
| C. GitLab CI in a separate private project | Closest to the brief, with an official integration | Integration is in beta **[V]**. Shares 400 free minutes a month across the group **[V]**. Every job carries a job token, and the API key sits in the job |
| D. GitLab CI in each target repo | Simplest to set up | As C, and anyone who can push a branch can edit the job that holds the key **[I]**. Needs a CI change in every repo |

**Why A:** it's the only option where the process running the model holds no secret at all. B is a sound fallback, and the better choice if a hard per-run cap matters more than keeping everything on one platform.

Claude Code's scheduled cloud tasks were ruled out. They run as the user's own account, support GitHub only and are a research preview **[V]**.

## D-02 Controller and scheduler host

| Option | For | Against |
|---|---|---|
| **A. Vercel cron and functions, separate project** (accepted) | Already paid for. Per-minute schedules and runs of up to 800 s on Pro **[V]** | Best-effort delivery **[V]**, handled by design. Cron is now labelled legacy in favour of "Schedules" **[V]**, so the trigger stays a thin wrapper |
| B. GitLab scheduled pipelines | Close to the target repos | 400 minutes a month for the whole group, and 24 runs a day per schedule **[V]** |
| C. GitHub Actions in this repo | Free for public repos **[V]** | Delays and dropped runs at busy times, and switched off after 60 days without activity **[V]**. Logs on a public repo are likely public **[I]**, which would expose the estate |
| D. Small always-on server | Precise and flexible | A monthly cost and a machine to patch |

**State store: Neon Postgres, free plan.** Relational data, and database roles that can make the audit log append-only. The limits are workable at 15-minute ticks. Turso was considered, but it is moving into Supabase **[V]** and its future free plan is unclear.

## D-03 Home for real config and policy

This repo is public and must not name private repos, clients or sites, so the files the brief describes can't live here with real values.

- **A. Private GitLab repo** (accepted). Versioned and reviewed like code. The bot gets read access only, so it can't raise its own ceiling.
- **B. Database, edited in the dashboard.** Quicker to change, but promotions lose their review trail and a dashboard flaw could grant autonomy.

## D-04 Notification channel

| Option | For | Against |
|---|---|---|
| **A. ntfy** (accepted) | Free, with iOS and Android apps. No personal account inside the system | Anyone who knows a topic name can read it **[V]** |
| B. Email | Universal | Needs a transactional mail provider. The current mailbox provider can't be used for automated mail |
| C. Task app | Already in daily use | Uses the owner's personal token, which breaks non-negotiable 1. Whether it would push an alert for API-created tasks is **[U]** |

With A, the topic name is long and random and treated as a secret. Messages carry no detail, for example "1 item needs your approval", with a link to the dashboard.

## D-05 Contact form check

- **A. Health endpoint on a schedule, plus one real send by hand** (accepted). Proves the configuration is present without sending anything. The owner does a real send at launch and after mail changes.
- **B. As A, plus a daily login to the mail server without sending.** Also catches an expired password. Needs a check that the provider's terms allow automated logins.
- **C. A scheduled real send to a test mailbox.** The only full proof, but it needs a different mail provider and gives the system read access to a mailbox.

The endpoint requires a secret, returns booleans only and is added by MR to each site's `dev`.

## D-06 Error source

| Option | For | Against |
|---|---|---|
| **A. Sentry, free plan** (accepted, conditional) | Grouping and readable stack traces, which the fixer needs | 5,000 errors a month **[V]**. One noisy page could use that up alone, so it needs sampling and a per-group cap. The pricing page both includes and excludes API access, so test first. Adds an SDK to each site |
| B. Vercel log drain into the controller | No site changes. $0.50 per GB **[V]** | We build grouping ourselves, and traces are less readable |
| C. Vercel log API | No site changes | One day of history, one deployment at a time, no grouping **[V]**. Needs a token that could also deploy |

If A fails its API test, fall back to B. Two further points on A: the SDK sends user identity data by default **[V]**, so that gets switched off, and known noisy errors should be fixed or filtered before it goes live.

## D-07 Merge rights on `dev`

Today the plan gives the bot merge rights on `dev` from the start, with the controller holding it back until rung 3.

- **A. Withhold until the first promotion** (accepted). Set "allowed to merge" on `dev` to Maintainers in both pilot repos. The bot can still push branches and open MRs, which is all rungs 1 and 2 need. GitLab enforces the limit, not our code. Promotion to rung 3 then includes restoring the right.
- **B. Leave as is.** Nothing to change now, but rungs 1 and 2 rest on our own code alone.

A changes pilot branch rules. The owner approved it on 2026-12-17 and makes the change as Maintainer.

### Override, 2026-12-17

The owner overrode A: Developers, the bot included, keep merge rights on `dev` in both pilots, and no pilot branch rules change. `main`, where only Maintainers can merge, stays the human gate for production.

What this means:

- Below rung 3, only the controller's own code stops the bot merging to `dev`. So that code has to be provably closed: `merge-to-integration` needs rung 3, `may()` refuses it below rung 3 and whenever any input can't be read, and the Git provider has no merge call at all today. Tests prove each of these, and the provider test fails the moment a merge call is added, so it can't arrive without its rung check.
- A stolen bot token could merge to `dev` until it is revoked (T6). It still can't reach `main`.
- D-09 is unchanged and must still be closed before slice 3, so that code merged to `dev` can't reach production secrets.

## D-08 Promotion bars

Frozen on 2026-12-17, before any data was collected:

| Step | Bar |
|---|---|
| 1 to 2 | All casebook cases for the class pass, hostile ones included. At least 3 real incidents over at least 4 weeks. At least 80% of triage marked right |
| 2 to 3 | At least 5 MRs merged by the owner without changes to the code. No reverts within 14 days of merge. Spread over at least 2 months |
| Stay at 3 | Reviewed every 3 months. Back to 2 after 6 months with no decision |

**An honest limit:** this is a small estate, and some classes may see too few incidents to reach rung 3 for a long time. The bar should not be lowered to fix that. Seeded faults test the machinery but don't count as evidence.

## D-09 Deployment and secret isolation

The principle is decided by the brief: fix jobs see no production secrets, and CI config is a no-touch path. A path check in our own code isn't enough by itself, because code merged to `dev` also runs in `dev` pipelines. Proposed rules, all required before rung 2 on a site:

1. No standing secrets are available to a target repo's `dev` pipelines.
2. Production deployment runs only from `main` or by a Maintainer.
3. Preview environments hold no production secrets.
4. "Pipelines must succeed" is switched on once the repo has CI.

Moving the CI definition into a Maintainer-only project is an optional extra layer. It is available on the free tier **[V]**, but who may change the setting and whose access reads the file are not documented, so it needs a test first.

Site-specific detail is in the private addendum and is not recorded here.

## D-10 Models

| Step | Model | Price per 1M tokens, in / out |
|---|---|---|
| Reproduce, fix | Claude Opus 5.5 | $4 / $20 |
| Triage and release summaries | Claude Haiku 5.5 | $0.10 / $0.50 |

A run is capped at $2, with two attempts per incident. An incident that uses a capped reproduction run and two capped fix runs costs about $6, so $30 covers about five of those a month. Sonnet 5.5 ($2 / $10) is the cheaper option for fixes. The casebook should settle that, not a guess.

## D-11 Visitor numbers

The source is set per site: `ga4`, `vercel` or `none`.

- **Where GA4 exists:** use its Data API. The quota is far above our needs **[V]**. Read access for a service account is **[U]**.
- **Elsewhere:** Vercel now documents API endpoints for page views **[V]**, which answers the brief's question. They need an access token, which we avoid in R1 (threat T7), and events cost $0.03 per 1,000 on Pro **[V]**. A free Viewer seat may give a safe read-only token **[U]**.
- **Recommendation:** start with `none` on sites without analytics and add it once the Viewer route is tested.

A check confirms data is actually arriving, because "enabled" and "collecting" are different things.

## D-12 When release 1 is done

1. Both pilots have been watched for 30 days, with every missed or false alarm explained.
2. A seeded fault on Site A has gone from detection to an owner-merged MR.
3. A hostile error message has been shown not to influence a fix.
4. The kill switch and automatic demotion have each been triggered on purpose and worked.
5. Rung 3 is built and tested on a sample repo. No pilot class needs to have reached it.
6. The README states what is proven and what isn't.

---

## Settled

| Decision | Basis |
|---|---|
| Bot identity can't merge to `main` | Brief, section 3 |
| LLM step returns a patch and holds no write credential | Brief, section 3 |
| Controller writes through the GitLab API only | Closes off push options entirely |
| No hosting API token in R1 | Such a token could deploy around the `main` approval |
| Hard spend stop is a dedicated Claude workspace limit | Command-line budget is an estimate **[V]** |
| TypeScript, pnpm workspace, Vitest, Playwright, Zod | Matches the pilots' stack |
| GitLab provider only, behind an interface | Brief, section 2 |
| CI workflow files in this repo are committed by the owner | The bot deliberately lacks that permission |
| Repo and folder name | Both are already `estate-monitor` |
| Dashboard is plain pages rendered on the server, not Next.js (owner, 2026-12-22) | It is the only web-facing part that holds a database login, so it gets the smallest dependency tree: one database driver, no browser scripts. A departure from the brief |
| Dashboard access is Vercel's All Deployments protection with Vercel Authentication | Free on every plan and covers production and generated URLs **[V]**. No login code of our own |
| The dashboard can stop the system but not restart it | A stop holds until the owner next changes the kill switch setting in the database. A dashboard flaw can then only make the system do less. Restarting from the dashboard would widen T8, so it is the owner's call to change |
| Dashboard commands must come from its own page | The Vercel login cookie is the only gate, and another site could make a browser send it. Each command needs a same-origin `Origin` header and fetch metadata, refused when either is missing. Vercel documents the cookie as tied to one URL **[V]**. A real browser's own post passes and another site's is refused, in tests against Chrome. The referrer policy is `same-origin`, because under `no-referrer` a browser sends `Origin: null` and every command would be refused. On Vercel, that the function sees the public host name, and that the login covers posts as well as page loads, are unverified **[U]** until the setup step that presses stop on purpose |
| Mark wrong and restore wait for demotion | Nothing lowers a stored rung yet, so there is nothing to restore |

## Where the brief's open questions went

| Brief, section 7 | Answered in |
|---|---|
| Notification channel | D-04 |
| Scheduler host and GitLab minutes | D-02. The limit is confirmed at 400 a month |
| Contact-form journey | D-05 |
| Repo and folder name | Settled |
| When R1 is done | D-12 |

## Main sources

Read on 16 and 17 December 2026.

- Earned Autonomy: dev.to/groundedarchitect/earned-autonomy-1pll
- Claude Code: code.claude.com/docs/en/ `gitlab-ci-cd`, `headless`, `cli-reference`, `permissions`, `sandboxing`, `routines`, `agent-sdk/typescript`
- Claude API: platform.claude.com/docs/en/ `api/rate-limits`, `manage-claude/workspaces`
- GitLab: docs.gitlab.com/ `ci/pipelines/compute_minutes`, `ci/pipelines/settings`, `ci/variables`, `user/project/repository/branches/protected`, `user/project/quick_actions`, `api/merge_requests`, `api/commits`
- Vercel: vercel.com/docs/ `cron-jobs`, `sandbox`, `accounts/access-tokens`, `git`, `drains`, `rest-api`
- Others: sentry.io/pricing, neon.com/docs/introduction/plans, docs.ntfy.sh, docs.github.com/actions
