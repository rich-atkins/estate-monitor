---
title: "estate-monitor: setup"
date: 2026-12-17
---

# Setup

How to stand up the controller. It starts with the kill switch **on**, so it watches and records but opens no issues until you turn that off.

Keep real names, tokens and connection strings out of this repo.

## 1. Config repo

Create a **private** GitLab project and give the bot the Reporter role. Add `sites/<id>.yaml` and `policy/<id>.yaml` for each site, following `examples/`. A site with no valid policy file is watched but never acted on.

## 2. Database

1. Create a Neon project on the free plan, in London if offered, because the function runs there (`regions` in `apps/controller/build.mjs`).
2. In the SQL editor, run each file in `db/` in number order, each in full: `001_init.sql`, `002_dashboard.sql`, `003_owner_commands.sql`. Later files need the earlier ones. **On an existing database, run any new file before the code that needs it reaches production:** until 003 has run, the controller can't read the kill switch, so it opens no issues and reports a problem each run.
3. Give the controller's role a long random password: `alter role controller login password '...';`
4. Copy the **pooled** connection string and replace its user and password with `controller` and that password. Never give the controller the owner's connection string: the weaker role is what makes the audit log append-only and the kill switch out of its reach.

## 3. Controller

Create a Vercel project from this repo:

| Setting | Value |
|---|---|
| Root directory | `apps/controller` |
| Framework | Other |
| Production branch | `main` |
| Ignored build step | Only build production |

Build and install commands come from `apps/controller/vercel.json`.

Add these for **Production only**, marked sensitive:

| Variable | Value |
|---|---|
| `CRON_SECRET` | A random value, from `openssl rand -hex 32` |
| `DATABASE_URL` | The `controller` role's connection string |
| `GITLAB_TOKEN` | The bot's token |
| `CONFIG_PROJECT` | Full path of the private config project |
| `HEALTH_SECRET` | Only once a site has a health endpoint |
| `SENTRY_CRON_URL` | Check-in URL of the outside cron monitor |
| `NTFY_TOPIC` | Optional. A random ntfy.sh topic of 32 to 64 letters and digits, for example from `openssl rand -hex 24`. Anyone who knows it can read the pushes, so treat it as a secret. Unset means no pushes |
| `DASHBOARD_URL` | Optional. Opened when a push is tapped |

Give the cron monitor the schedule `*/15 * * * *` in UTC, a 10-minute margin, and an alert after two failures in a row. Use the same `HEALTH_SECRET` in the controller and in each site with a health endpoint.

Pushes never name a site, route or error. The controller sends one when it opens or reopens an issue, and once a day at most when it hits problems of its own. Subscribe to the topic in the ntfy app to receive them.

The build sets two schedules: the main tick every 15 minutes, and browser journeys hourly at seven minutes past. A site's journeys are due every three hours, or hourly while one is failing.

Journeys use Vercel Sandbox, which is billed by use. They need no extra variable or token. The first run installs the browser and checks nothing, so expect the first results an hour later. Deploy a new version before adding any new setting to the config repo, because the controller rejects settings it doesn't know.

## 4. Check it

Within 15 minutes the database should have results:

```sql
select site, check_name, route, status, reason, at from check_results order by at desc limit 20;
select at, detail from audit_log where action = 'tick' order by at desc limit 5;
```

`problems` in the second query should be empty. Journeys have their own rows, with the action `journeys`.

## 5. Dashboard

1. Check that `002_dashboard.sql` and `003_owner_commands.sql` have run (section 2), then give the dashboard's role a password: `alter role dashboard login password '...';` with a new long random password.
2. In Vercel, add a second project from this repo with **Root Directory** `apps/dashboard` and **Framework Preset** Other.
3. Before the first deploy, open **Settings > Deployment Protection**, choose **All Deployments**, and turn on **Vercel Authentication**. Without this, anyone with the link could read the page and press stop. Don't create Shareable Links, Protection Bypass for Automation or Trusted Sources for this project: each lets someone past the login.
4. Set `DATABASE_URL` to the pooled connection string with the user `dashboard` and its password. Never the owner's or the controller's.
5. Deploy, then check that a private browser window is asked to log in to Vercel, and that the page loads once you're logged in.
6. Test the stop button once, on purpose: press **Stop all action**, check the page now shows the kill switch on with "Stopped from here", then restart with the "allow actions" line in section 6. This proves on the live deployment that commands get through and that Vercel's login covers them. If pressing stop shows "Commands are only accepted from the dashboard itself", tell the build session.
7. Optionally, set the controller's `DASHBOARD_URL` to the dashboard's address, so tapping a push opens it.

The dashboard can do two things besides read: press **Stop all action**, and **Acknowledge** an open incident. Its role can't write anything else, and the schema refuses any other command, which tests prove.

## 6. Let it act

```sql
update settings set value = 'off' where key = 'kill_switch';  -- allow actions
update settings set value = 'on' where key = 'kill_switch';   -- stop everything
```

Run these as the owner in the SQL editor. The controller's role can't. If the database is out of reach, revoking the bot's token stops all writes to your repos.

A stop pressed on the dashboard holds until you next change this setting. To restart after one, run the "allow actions" line again, even if the setting already says `off`.
