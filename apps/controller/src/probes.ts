import {
  checkConversion,
  checkHeartbeat,
  checkMailDns,
  checkTls,
  checkUptime,
  type Outcome,
} from "@estate-monitor/checks";
import type { CheckName, IncidentClass, Site } from "@estate-monitor/core";

export interface Probe {
  check: CheckName;
  route: string;
  cls: (outcome: Outcome) => IncidentClass;
  run: (now: Date) => Promise<Outcome>;
}

/** Turns a site's config into the checks it needs. */
export function probesFor(site: Site, check: CheckName, healthSecret: string | undefined): Probe[] {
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
  }
}
