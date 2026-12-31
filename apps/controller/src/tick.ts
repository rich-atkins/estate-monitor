import {
  CHECKS,
  fingerprint,
  isConfirmed,
  isDue,
  journeysOverdue,
  may,
  nextTransition,
  type CheckName,
  type CheckResult,
  type Policy,
} from "@estate-monitor/core";
import type { Outcome } from "@estate-monitor/checks";
import type { GitProvider } from "@estate-monitor/providers";
import { loadEstate } from "./config.ts";
import { pushFor, type Notify } from "./notify.ts";
import { markerFor, renderIssue, renderRecovered, renderReturned } from "./issue.ts";
import { probesFor, type Probe, type ProbeTools } from "./probes.ts";
import type { Incident, Store } from "./store.ts";

const CONFIRM = { failures: 2, spanMs: 60_000 };
const RECHECK_AFTER_MS = 61_000;
const KEEP_RESULTS_MS = 30 * 24 * 60 * 60 * 1000;

/** Everything that needs no browser. */
const PLAIN_CHECKS = CHECKS.filter((check) => check !== "journey");

export interface TickDeps extends ProbeTools {
  store: Store;
  git: GitProvider;
  configProject: string;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  probes?: typeof probesFor;
  /** Pushes to the owner. Unset means there is nowhere to send to. */
  notify?: Notify | undefined;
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

export async function tick(
  deps: TickDeps,
  checks: readonly CheckName[] = PLAIN_CHECKS,
): Promise<TickSummary> {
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
    if (!checks.includes("journey")) {
      await guard(async () => {
        if (journeysOverdue(await store.lastRun(site.id, "journey"), now())) {
          throw new Error("Browser journeys have stopped running");
        }
      });
    }
    for (const check of checks) {
      await guard(async () => {
        if (!isDue(check, site, await store.lastRun(site.id, check), now())) return;
        for (const probe of (deps.probes ?? probesFor)(site, check, deps)) {
          due.push({ siteId: site.id, project: site.repo.project, policy, probe });
        }
      });
    }
  }

  const runAll = async (batch: Watched[]) => {
    const results = await Promise.all(
      batch.map(async (watched) => {
        const at = now();
        // A check that breaks on our side says nothing about the site, so it leaves no result.
        let outcome: Outcome | undefined;
        await guard(async () => {
          outcome = await watched.probe.run(at);
        });
        if (!outcome) return undefined;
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
    return results.filter((item) => item !== undefined);
  };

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

  /** A limit that can't be read counts as unreadable, so nothing acts and the rest is still recorded. */
  const read = async <T>(limit: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await limit();
    } catch (error) {
      problems.push(error instanceof Error ? error.message : "unknown error");
      return undefined;
    }
  };

  /** Reads every limit afresh, immediately before acting. */
  const allowed = async ({ siteId, policy }: Watched, cls: CheckResult["cls"]) =>
    may("open-issue", cls, {
      policy,
      storedRung: await read(() => store.storedRung(siteId, cls)),
      killSwitch: await read(() => store.killSwitch()),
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

  /** Incidents this run opened or reopened, and acted on. */
  let opened = 0;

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
    if (acted && (transition === "open" || transition === "reopen")) opened += 1;
    if (transition !== "update") {
      const { check, route, cls, reason } = result;
      const detail = { incident: incident.id, check, route, cls, reason, acted };
      await audit(`incident-${transition}`, siteId, detail);
    }
  }

  // One at a time, so two failures on one site can't race each other.
  for (const item of latest) await guard(() => settle(item));
  const { notify } = deps;
  if (notify) {
    await guard(async () => {
      const push = pushFor(opened, problems.length, await store.lastPush("problems"), now());
      if (!push) return;
      const { kind, ...message } = push;
      await notify(message);
      const detail = { kind, at: now().toISOString() };
      await store.audit({ action: "notified", configVersion: estate.version, detail });
    });
  }
  await guard(() => store.prune(new Date(now().getTime() - KEEP_RESULTS_MS)));

  const summary: TickSummary = {
    sites: estate.sites.length,
    checks: latest.length,
    failing: latest.filter(({ result }) => result.status === "fail").length,
    problems,
  };
  const action = checks.includes("journey") ? "journeys" : "tick";
  await store.audit({ action, configVersion: estate.version, detail: summary });
  return summary;
}
