import {
  checkConversion,
  checkHeartbeat,
  checkMailDns,
  checkTls,
  checkUptime,
  judgeDrift,
  type Journey,
  type Outcome,
} from "@estate-monitor/checks";
import type { CheckName, IncidentClass, Site } from "@estate-monitor/core";
import type { GitProvider } from "@estate-monitor/providers";

export interface Probe {
  check: CheckName;
  route: string;
  cls: (outcome: Outcome) => IncidentClass;
  run: (now: Date) => Promise<Outcome>;
}

export interface ProbeTools {
  healthSecret: string | undefined;
  /** Runs a journey in an isolated browser. Only the journeys endpoint has one. */
  walk?: (journey: Journey) => Promise<Outcome>;
  /** Read-only use here: comparing branches. */
  git?: GitProvider;
}

/** Turns a site's config into the checks it needs. */
export function probesFor(site: Site, check: CheckName, tools: ProbeTools): Probe[] {
  const { healthSecret, walk, git } = tools;
  const { heartbeat, mail_domain } = site;
  switch (check) {
    case "uptime":
      return [
        {
          check,
          route: site.uptime.static_path,
          cls: () => "journey-failure",
          run: () => checkUptime(site),
        },
      ];
    case "conversion":
      return site.conversion_paths.flatMap(({ page, health }) => {
        if (!health) return [];
        if (!healthSecret) throw new Error("HEALTH_SECRET is not set");
        return [
          {
            check,
            route: page,
            cls: ({ reason }: Outcome) =>
              reason === "not-configured" ? "env-missing-in-prod" : "journey-failure",
            run: () => checkConversion(site, health, healthSecret),
          },
        ];
      });
    case "heartbeat":
      if (!heartbeat) return [];
      return [
        {
          check,
          route: heartbeat.latest_path,
          cls: () => "pipeline-missed-run",
          run: (now) => checkHeartbeat({ ...site, heartbeat }, now),
        },
      ];
    case "tls":
      return [
        { check, route: "/", cls: () => "tls-expiry", run: (now) => checkTls(site.url, now) },
      ];
    case "mail-dns":
      if (!mail_domain) return [];
      return [
        { check, route: mail_domain, cls: () => "mail-dns", run: () => checkMailDns(mail_domain) },
      ];
    case "journey": {
      if (!walk) throw new Error("No browser is available for journeys");
      const pages = new Map<string, string | undefined>([["/", undefined]]);
      for (const { page, submits } of site.conversion_paths) pages.set(page, submits);
      return [...pages].map(([page, submits]) => ({
        check,
        route: page,
        cls: () => "journey-failure",
        run: () => walk({ url: site.url, page, submits }),
      }));
    }
    case "drift": {
      if (!git) throw new Error("No Git host is available for the drift check");
      const { project, integration_branch: to, production_branch: from } = site.repo;
      return [
        {
          check,
          route: `${to} -> ${from}`,
          cls: () => "deploy-drift",
          run: async (now) =>
            judgeDrift(await git.unreleased(project, from, to), site.deploy_drift_days, now),
        },
      ];
    }
  }
}
