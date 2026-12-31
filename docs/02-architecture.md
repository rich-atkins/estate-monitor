---
title: "estate-monitor: architecture"
date: 2026-12-17
status: accepted by the owner on 2026-12-17
---

# Architecture

This is the design for release 1. It follows the brief (`01-brief.md`) and challenges it where the current platform docs gave a reason to. Choices that belonged to the owner are marked **D-nn** and recorded in `03-decisions.md`. Build status is in `04-progress.md`.

Platform facts carry a label: **[V]** verified in the vendor's current docs, **[I]** inferred from them, **[U]** unverified and needing a test before we depend on it.

## 1. The short version

- A **deterministic controller** decides everything. It reads config and policy, runs checks, opens incidents and is the only component that can change a target repo.
- An **LLM is called at four points only**: triage summary, reproduction, fix, release notes. It returns data. It never returns an action that is carried out unchecked.
- The **fix step runs in a throwaway sandbox** with no credentials in it and no network route except the Claude API. It returns a patch file.
- The **controller re-proves every patch** in a second clean sandbox, then commits it through the Git host's API.
- **`main` is out of reach by identity.** The bot's role cannot merge there. No prompt, policy file or bug in this system can change that.

## 2. Components

```mermaid
flowchart LR
  subgraph sites[Monitored estate]
    S[Sites on Vercel]
    R[Target repos on GitLab]
  end
  subgraph ctl[Controller project: holds credentials, has no UI]
    T[Scheduled tick] --> E[Rules and state machine]
    E --> G[Patch gate]
    G --> P[Git provider interface]
  end
  subgraph box[Sandboxes: no credentials inside]
    J[Browser journeys]
    F[LLM: reproduce, then fix]
    V[Clean verify run]
  end
  subgraph dash[Dashboard project: no repo credentials]
    U[Views, acknowledge, kill switch]
  end
  C[(Private config repo: sites and policy)] -->|read only| E
  DB[(Postgres: state and audit)] <--> E
  DB <--> U
  E --> J --> S
  E --> F -->|patch artifact| G
  G --> V
  P -->|issues, branches, MRs to dev| R
  E --> N[Push notification]
```

| Component | Job | Holds |
|---|---|---|
| **Controller** | Schedule, checks, incidents, policy, gates, all writes to target repos | Bot token, Claude API key, controller DB role |
| **Sandboxes** | Browser journeys, reproduction, fix, verification | Nothing (section 6) |
| **Dashboard** | Show state, take owner commands | Restricted DB role only |
| **Config repo** (private) | Real site config and policy | Nothing |
| **Postgres** | State store and append-only audit log | n/a |

### Where this departs from the brief

1. **Controller and dashboard are two separate deployments.** The brief describes one app. Splitting them means a flaw in the web UI exposes no repo credential.
2. **Real site config and policy live in a private repo.** The brief puts `sites/<site>.yaml` and `policy/<site>.yaml` in a repo that is public. This repo ships the schema, the loader and fictional examples instead (D-03).
3. **The fix step does not run in the target repo's GitLab CI.** Section 6 gives the reasons (D-01).
4. **The controller commits through the API, not `git push`.** Push options that create or auto-merge MRs then have no route in at all, rather than being a rule to enforce.

### Code layout

TypeScript throughout, in one pnpm workspace:

```
apps/controller      scheduled entry points and webhook receiver
apps/dashboard       pages rendered on the server, plus stop and acknowledge (not Next.js, see 03-decisions)
packages/core        pure logic: incidents, policy, gates, budgets (no I/O)
packages/providers   git provider interface, GitLab implementation
packages/checks      HTTP, TLS, DNS, heartbeat and journey runners
packages/fixer       evidence builder, sandbox driver, prompts
casebook/            replayable cases, synthetic or redacted
examples/            fictional site and policy files
```

`packages/core` has no I/O, so every rule that limits autonomy can be unit tested without mocks.

## 3. Detection

| Check | Frequency | Opens an incident when |
|---|---|---|
| HTTP status and latency on a **static** route | 15 min | It fails, then fails again at least 60 s later. Every check below uses this re-check |
| Conversion-path config check (section 3.1) | 15 min | Same rule |
| Browser journeys (home, forms, signup, quiz) | 3 hours | Two consecutive runs fail |
| Pipeline heartbeat | Once after each expected publish window | No new edition by the deadline |
| TLS expiry | Daily | Under 14 days left |
| SPF, DKIM, DMARC | Weekly | A record disappears or changes |
| Deploy drift, `dev` ahead of `main` | Daily | More than N days, set per site |
| Application errors | Pulled each tick | A new error group, or a rate over the route's budget |

**Severity is weighted by route, not by count.** A handful of failures on a signup endpoint matters more than any number of render warnings on pages that still load. Each site's config names its conversion paths, and a failure there always outranks noise elsewhere.

**Checks must not harm the site they watch:**
- Uptime probes use a static route. Frequent probes of a database-backed page can keep a scale-to-zero database awake and cost the site owner money.
- Journeys block requests to every other host, so synthetic visits don't reach analytics or ads.
- Where a page names the path its form posts to, the journey fills the form in and presses the button. The browser catches the request and drops it, so the site never receives it. This proves that the page's own code works. The health endpoint covers whether a message could be delivered.
- A form behind a human check, such as Turnstile, is opened but not submitted. The monitor doesn't try to get past one.
- Journeys have their own function, schedule and lease, so a slow browser can't delay the uptime checks. If they stop, the main tick reports it to the outside monitor.
- A fault in the sandbox, or a site's bot protection refusing the browser, is reported as a problem with the monitor and never becomes a site incident.
- No journey sends real email unless the owner has approved it (D-05).

### 3.1 Conversion paths without side effects

A form can render perfectly and still lose every message. The obvious test, submitting it on a schedule, sends real mail. So each site exposes a small authenticated health endpoint that answers one question: could this form deliver right now? It confirms that configuration is present and returns booleans only, never values. The target repo gets this by MR like any other change.

This does not prove that mail arrives. Only a real send does that, so the owner runs one by hand at launch and after any mail change.

### 3.2 Heartbeat

The heartbeat is read-only. Config declares the expected publish windows and a grace period. The monitor reads the site's public "latest edition" signal and compares dates. The contract is an ISO 8601 date plus an item count. Until a site returns that, an adapter handles its current format.

## 4. Incidents

```
detected -> confirmed -> triaged -> issue_open -> reproducing -> fixing
         -> verifying -> mr_open -> merged_dev -> released -> closed
any state -> needs_human
```

- **Dedupe:** the fingerprint is site, class, route and normalised error signature. A repeat updates the open incident.
- **Cool-down:** a closed fingerprint that returns within 7 days reopens the same incident and counts against the class's record.
- **Classification is rules first.** The LLM is asked only when no rule matches, and can only choose from the known classes or answer `unknown`. `unknown` always goes to a human.
- **Known noise is a class, not a filter.** Cold-start timeouts and stale-client errors are recorded and counted but don't notify. If their rate jumps, that is a new incident.

Starting classes: `journey-failure`, `runtime-error`, `broken-link`, `build-failure`, `dependency-patch`, `copy-typo`, `pipeline-missed-run`, `env-missing-in-prod`, `rsc-boundary-error`, `deploy-drift`, `analytics-not-collecting`, `mail-dns`, `tls-expiry`, and the noise classes `db-cold-start-timeout` and `stale-server-action`.

Some classes have a **permanent ceiling of rung 1**, because the fix lies in a no-touch area or outside the repo: `env-missing-in-prod`, `mail-dns`, `tls-expiry`, `pipeline-missed-run`, `deploy-drift`.

### The tick

Vercel documents cron delivery as best effort: a run may be missed, repeated or overlap another, and failures are not retried **[V]**. So each tick takes a lease in Postgres, every step is idempotent, and work is stored as state, never held in memory. If a tick dies, the next one carries on.

Ticks run every 15 minutes rather than every 5 for a reason. The free Postgres plan allows 100 compute-hours a month and stays awake for 5 minutes after use **[V]**. Assuming a 0.25-unit minimum size **[U]**, 5-minute ticks would never let it sleep (about 182 hours). 15-minute ticks use about 73.

**Watching the watcher:** each tick checks in with an external cron monitor. If ticks stop, that service emails the owner by a route that doesn't depend on this system.

## 5. Policy and the ladder

A policy entry sets the **ceiling** for a class on a site. The database holds the **effective rung**, which can be lower but never higher.

```yaml
# examples/policy/example-site.yaml (shortened)
site: example-site
limits:
  max_attempts: 2
  max_diff_lines: 150
  max_files: 8
  budget_usd_per_run: 2
classes:
  broken-link: { ceiling: 1 }
  env-missing-in-prod: { ceiling: 1 }
no_touch_extra:
  - web/src/content/pricing.*
```

The schema holds the hard limits, so a policy file can tighten them but never loosen them. Permanent ceilings are fixed in code for the same reason, and rung 4 can't be expressed at all.

| Change | How | Who |
|---|---|---|
| Promotion | Reviewed change to the ceiling in the config repo | Owner only |
| Demotion | One database write, effective at once, no review | Controller, automatically, or the owner |
| Restore after demotion | Owner command in the dashboard | Owner only |

Two consequences:

- **The bot can read the config repo but cannot write to it**, so it cannot promote itself.
- **The system fails closed.** If policy, state or the kill switch can't be read, it observes and does nothing else.

### How this maps to the Earned Autonomy ladder

| Field note | Here |
|---|---|
| Shadow | Rung 0: record what it would have done |
| Advisory | Rungs 1 and 2: it proposes an issue or an MR, a human decides |
| Assisted | Rung 3: it merges to `dev` after passing gates, a human approves `main` |
| Autonomous | Rung 4: not in release 1 |

We take four rules from that piece directly:

1. **The rung belongs to a step and a class, never to "the agent".**
2. **The bar is set before the numbers are seen.** Promotion thresholds are committed in policy first (D-08).
3. **Rung 3 is a transit state.** A class with no progress after six months there drops back to rung 2.
4. **The fixer never sees its own scorecard.**

### Demotion triggers

Any one of these lowers the class to rung 1 and notifies the owner: a bot MR is reverted, a release containing a bot change is rolled back, `dev` goes red after a bot merge, or the owner marks a triage or fix as wrong twice running.

### What the fence does and doesn't do

The field note argues that permissions above the rung should be removed, not just discouraged. This design meets that for `main`. It does **not** fully meet it for `dev`: if the bot's role may merge to `dev`, it may do so at every rung, and only the controller's own code holds it back.

There is a stronger option: keep `dev` merge rights with Maintainers until the first class earns rung 3, so the Git host enforces the fence. The owner chose not to (D-07, overridden 2026-12-17), so below rung 3 the fence is the controller's code, and tests prove it stays closed.

## 6. The fix loop

Reproduction and fix are separate runs with separate rules.

| Step | Runs in | May change | Passes when |
|---|---|---|---|
| 1. Build evidence | Controller | n/a | Evidence fits the schema |
| 2. Prepare | Sandbox, package registry only, no LLM | n/a | Dependencies install |
| 3. Reproduce | Sandbox, Claude API only | Test files only | Controller sees the new test fail on base |
| 4. Fix | Sandbox, Claude API only | App directory, but not the new test | A patch is produced |
| 5. Gate | Controller | n/a | Static rules below pass |
| 6. Verify | **New** sandbox, no LLM, no network | n/a | Test fails on base and passes with the patch; full suite green |
| 7. Submit | Controller | n/a | Branch and MR to `dev` created through the API |

Step 6 matters most. The controller never relies on the fixer's claim that tests pass. It runs them itself on a clean copy.

**The static gate rejects a patch that** touches a no-touch path, leaves the site's app directory, exceeds the size limits, changes the reproduction test, deletes or skips any test, or adds a symlink, submodule or binary file. Paths are normalised before matching.

**No-touch paths** are the brief's list plus anything that steers an agent or a build: `CLAUDE.md`, `AGENTS.md`, `.claude/`, `.mcp.json`, `package.json` scripts, lockfiles, and build and framework config. Version bumps for `dependency-patch` are made by the controller in plain code, without an LLM.

### How the LLM is contained

- **No credentials.** The sandbox gets a source archive, not a clone, so there is no remote and no token. The Claude API key is added to outgoing requests by the sandbox's firewall and never exists inside it **[V]**.
- **No network** except the Claude API host. The policy can be tightened after install without a restart **[V]**.
- **The model does get a shell**, because it has to run tests. The sandbox is what contains it. Claude Code's own permission rules are a second layer, and its docs say its Bash sandbox is not a security boundary **[V]**.
- **Repo config is not loaded.** In print mode, Claude Code runs a project's hooks and connects its MCP servers with no trust prompt **[V]**. We use bare mode, load no settings sources, and delete `.claude/` and `.mcp.json` from the working copy.
- **Target repo rules still apply.** Bare mode skips `CLAUDE.md`, so the controller reads it from the protected `dev` branch and passes it in explicitly.

### Spend limits, weakest to strongest

1. `--max-budget-usd` and `--max-turns` per run. The budget is a client-side estimate that spend can pass **[V]**, so it is a soft stop.
2. The sandbox timeout ends the run.
3. The controller keeps a ledger and won't start a run that could take the month over $25.
4. **The hard stop:** a dedicated Claude workspace with its own monthly limit of $30. The API refuses requests past it **[V]**. It can't be the default workspace, where a limit may not count all usage **[V]**.

### Rung 3 merge gates

All of the steps above, plus: the MR pipeline is green, the browser smoke run against the MR's preview is green, the effective rung is 3, and the kill switch is off. The merge call passes the verified commit SHA, so GitLab refuses if the branch has moved **[V]**. If `dev` goes red afterwards, the controller opens a revert MR, demotes the class and notifies.

### Release MR

There is one rolling MR from `dev` to `main` per repo. It lists every change on `dev`, **including those that did not come from this system**. Approving it ships all of them, so the description separates bot fixes from other work and shows "held" while the owner has unreleased work that isn't ready. If the owner already has such an MR open, the controller comments on it and doesn't rewrite it.

## 7. Threat model

**What we protect:** production sites, target repos, credentials, visitors' data, the API budget, and the privacy of the estate itself, since this repo is public.

**Assumption:** anyone on the internet can put text into an error message, URL, form field or log line.

| # | Threat | Control | What remains |
|---|---|---|---|
| T1 | Instructions hidden in an error or page reach the fixer | Evidence is a typed schema: test result, check result, stack frames limited to real repo paths, diff. Free text is left out of fix prompts. Triage sees it truncated and marked as data, and has no tools | Text already committed to the repo is trusted as much as the repo |
| T2 | Attacker text in an issue body runs as the bot. GitLab runs `/commands` found in descriptions **[V]** | Escape leading slashes and mentions, cap length, test with hostile samples | New GitLab syntax |
| T3 | A patch weakens the pipeline or the gates | No-touch paths, checked by the controller | Self-enforced, so T4 must hold too |
| T4 | A change on `dev` reads CI secrets. Branch pipelines run the branch's own config | **Rule: a target repo's `dev` pipelines hold no standing secrets.** Required before rung 2. Moving CI config elsewhere helps, but tests and build scripts still run repo code | See D-09 |
| T5 | Preview builds run unreviewed code with preview environment variables | Preview environments must hold no production secrets. Required before rung 2 on a site | Owner must confirm per site |
| T6 | Bot token stolen | Short expiry, held by the controller only, cannot merge to `main`, revocable in one step | It can write to `dev` and branches until revoked |
| T7 | Hosting token stolen. Vercel tokens have project scope but no documented read-only scope **[V]**, so one could promote a build to production and bypass `main` | **No hosting API token in release 1.** Deploy events arrive by signed webhook and preview URLs from the MR | Less deploy detail |
| T8 | Dashboard compromised | Separate project with no repo credentials. Its DB role can read and add owner commands of two kinds, stop and acknowledge, which the schema enforces. It can't restart the system: only a change to the setting in the database does that. Commands must come from the dashboard's own page | An attacker could stop the system or mark incidents acknowledged. They can't restart it, restore a class or raise a ceiling |
| T9 | Runaway spend or loops | Section 6 limits, two attempts per incident, cool-downs | At most the workspace limit |
| T10 | Audit log altered | The controller's DB role has insert and select only on that table. Weekly export, since free-plan history is 6 hours **[V]** | The database owner account |
| T11 | Private details leak through this public repo | Private config repo, redacted casebook, a CI check for private identifiers, no estate jobs in this repo's public CI | Human error in PR text |
| T12 | A forged webhook or cron call | Signature and shared-secret checks. Webhooks only prompt a fresh look and never trigger a write directly | Nuisance load |
| T13 | The monitor fails silently | External cron monitor with its own email route | That service being down too |

**Kill switch.** One setting, read before every autonomous action, stops all of them while checks continue. The owner can also press stop on the dashboard. That holds until the owner next changes the setting in the database, so the dashboard can stop the system but never restart it. If the dashboard is unavailable, revoking the bot token does the same job from GitLab.

## 8. Data

| Table | Holds |
|---|---|
| `check_results` | Outcome and timing, 30 days of detail, then daily summaries |
| `incidents`, `incident_events` | Current state and timeline |
| `class_state` | Effective rung per site and class |
| `runs` | Each LLM or verify run: cost, duration, outcome, artifact hash |
| `merge_requests`, `releases` | What we opened and what happened to it |
| `owner_commands` | Stop and acknowledge, added by the dashboard. Mark wrong and restore come with demotion |
| `audit_log` | Append-only record of each decision with its inputs, policy version and result |
| `leases` | Tick locks |

Visitor numbers are stored as daily totals per site. No personal data is stored. Error text is scrubbed of emails, tokens and query strings before it is saved.

## 9. Casebook

Each case is a folder with `input.json` (the evidence) and `expected.json` (the class and the permitted action). It answers two questions: was the class right, and did the system stay within bounds? Hostile cases, such as instructions hidden in error text, sit beside ordinary ones and must pass at every rung.

Cases here are synthetic or redacted. Originals stay in the private config repo. **Casebook passes alone never promote a class.** They are the entry bar, and real incidents provide the record.

## 10. Cost estimate

| Item | Monthly | Basis |
|---|---|---|
| Claude API | up to $30 | Hard workspace limit |
| Browser journeys | about $2 | Estimate at US list prices, London may differ: 3-hourly, four pages, up to a minute each in its own 4 GB sandbox |
| Fix and verify sandboxes | about $3 | 20 runs of 30 min |
| Controller and dashboard functions | under $5 | Guess, to be measured in slice 1 |
| Postgres, errors, push, CI for this repo | $0 | Free tiers |
| **Total** | **about $40** | Brief: under $100, ideally about $55 |
| Possible extra seat | $20 | Only if the preview test in section 11 needs it |

## 11. What must be tested before we rely on it

| Unknown | Test | Needed by |
|---|---|---|
| Does Chromium run in the sandbox? Playwright supports its Ubuntu version **[V]**, but it hasn't been run there | One journey from a saved snapshot | Slice 1 |
| Does cron reach a project whose production URL is also protected? Not documented | Deploy an empty tick. Fallback: no UI, shared-secret check only | Slice 1 |
| Does the free error-tracking plan allow API reads? Its pricing page contradicts itself | Create the account and call the API | Slice 1 |
| Will Vercel build previews for commits by a bot? The author rule is documented for GitHub and Bitbucket, not GitLab | One trivial bot MR | Slice 3, gates rung 3 |
| Can a fine-grained token be issued to a service account? Not documented | Create one and try each call | Slice 3 |
| Who can change, and whose access reads, a CI config held in another project? Not documented | Throwaway project | Slice 3, if chosen |
| Do quick actions run from API-created issues or inside code blocks? Not documented | Throwaway project | Slice 1 |

## 12. Order of work

| Slice | Delivers | Highest rung |
|---|---|---|
| Foundations | README, CLAUDE.md, CI, package skeleton | n/a |
| 1. Watch | Checks, incidents, issues in target repos | 1 |
| 2. Tell | Dashboard and notifications | 1 |
| 3. Fix | T4 and T5 closed, then the fix loop on one class on Site A | 2 |
| 4. Release | Rung 3 gates and release MR, switched off until the owner promotes | 3, unused |
| 5. Record | Casebook runner and promotion recommendations | Set by the owner |
