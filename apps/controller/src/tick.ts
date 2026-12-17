import {
  CHECKS,
  fingerprint,
  isConfirmed,
  isDue,
  may,
  nextTransition,
  type CheckResult,
  type Policy,
} from "@estate-monitor/core";
import type { GitProvider } from "@estate-monitor/providers";
import { loadEstate } from "./config.ts";
import { markerFor, renderIssue, renderRecovered, renderReturned } from "./issue.ts";
import { probesFor, type Probe } from "./probes.ts";
import type { Incident, Store } from "./store.ts";

const CONFIRM = { failures: 2, spanMs: 60_000 };
const RECHECK_AFTER_MS = 61_000;
const KEEP_RESULTS_MS = 30 * 24 * 60 * 60 * 1000;

export interface TickDeps {
  store: Store;
  git: GitProvider;
  configProject: string;
  healthSecret: string | undefined;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  probes?: typeof probesFor;
}

export interface TickSummary {
  sites: number;
  checks: number;
  failing: number;
  problems: string[];
}

interface Watched {
  siteId: string;
  project: string;
  policy: Policy | undefined;
  probe: Probe;
}

export async function tick(deps: TickDeps): Promise<TickSummary> {
  const { store, git, now } = deps;
  const estate = await loadEstate(git, deps.configProject);
  const problems = [...estate.problems];
  /** Runs one unit of work. A failure is reported and never stops the rest. */
  const guard = async (work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      problems.push(error instanceof Error ? error.message : "unknown error");
    }
  };

  const due: Watched[] = [];
  for (const { site, policy } of estate.sites) {
    for (const check of CHECKS) {
      await guard(async () => {
        if (!isDue(check, site, await store.lastRun(site.id, check), now())) return;
        for (const probe of (deps.probes ?? probesFor)(site, check, deps.healthSecret)) {
          due.push({ siteId: site.id, project: site.repo.project, policy, probe });
        }
      });
    }
  }

  const runAll = (batch: Watched[]) =>
    Promise.all(
      batch.map(async (watched) => {
        const at = now();
        const outcome = await watched.probe.run(at);
        const { check, route, cls } = watched.probe;
        const result: CheckResult = {
          site: watched.siteId,
          check,
          cls: cls(outcome),
          route,
          ...outcome,
          at,
        };
        await guard(() => store.saveResult(result));
        return { watched, result };
      }),
    );

  let latest = await runAll(due);
  const failed = latest.filter(({ result }) => result.status === "fail");
  if (failed.length > 0) {
    // Look again before telling anyone, so one blip is never an incident.
    await deps.sleep(RECHECK_AFTER_MS);
    const again = await runAll(failed.map(({ watched }) => watched));
    latest = [...latest.filter(({ result }) => result.status === "pass"), ...again];
  }

  const audit = (action: string, site: string, detail: object) =>
    store.audit({ action, site, configVersion: estate.version, detail });

  /** Reads every limit afresh, immediately before acting. */
  const allowed = async ({ siteId, policy }: Watched, cls: CheckResult["cls"]) =>
    may("open-issue", cls, {
      policy,
      storedRung: await store.storedRung(siteId, cls),
      killSwitch: await store.killSwitch(),
    });

  async function ensureIssue(watched: Watched, incident: Incident, result: CheckResult) {
    if (!(await allowed(watched, result.cls))) return false;
    const marker = markerFor(incident);
    const issue =
      (await git.findIssue(watched.project, marker)) ??
      (await git.createIssue(watched.project, renderIssue(incident, result)));
    await store.linkIssue(incident.id, issue.iid);
    await audit("issue-opened", watched.siteId, { incident: incident.id, issue: issue.iid });
    return true;
  }

  async function settle({ watched, result }: { watched: Watched; result: CheckResult }) {
    const { siteId, project } = watched;
    if (result.status === "pass") {
      for (const incident of await store.openIncidents(result)) {
        await store.closeIncident(incident.id, result.at);
        await audit("incident-recovered", siteId, { incident: incident.id });
        if (incident.issueIid !== undefined && (await allowed(watched, result.cls))) {
          await git.comment(project, incident.issueIid, renderRecovered(result.at));
        }
      }
      return;
    }

    const key = fingerprint({ ...result, signature: result.check });
    const known = await store.incident(key);
    const transition = nextTransition({
      previous: known?.closedAt
        ? { status: "closed", closedAt: known.closedAt }
        : known && { status: "open" },
      confirmed: isConfirmed(await store.recentResults(result), CONFIRM),
      passing: false,
      now: result.at,
    });
    if (transition === "none" || transition === "recover") return;

    const incident = await store.saveIncident(key, result, transition === "open");
    let acted = false;
    if (incident.issueIid === undefined) {
      // Also covers an incident that opened while acting wasn't allowed, or a failed earlier try.
      acted = await ensureIssue(watched, incident, result);
    } else if (transition === "reopen" && (await allowed(watched, result.cls))) {
      await git.comment(project, incident.issueIid, renderReturned(result));
      acted = true;
    }
    if (transition !== "update") {
      const { check, route, cls, reason } = result;
      const detail = { incident: incident.id, check, route, cls, reason, acted };
      await audit(`incident-${transition}`, siteId, detail);
    }
  }

  // One at a time, so two failures on one site can't race each other.
  for (const item of latest) await guard(() => settle(item));
  await guard(() => store.prune(new Date(now().getTime() - KEEP_RESULTS_MS)));

  const summary: TickSummary = {
    sites: estate.sites.length,
    checks: latest.length,
    failing: latest.filter(({ result }) => result.status === "fail").length,
    problems,
  };
  await store.audit({ action: "tick", configVersion: estate.version, detail: summary });
  return summary;
}
