import { lastDueRun } from "./heartbeat.ts";
import type { Site } from "./site.ts";

export const CHECKS = [
  "uptime",
  "conversion",
  "heartbeat",
  "tls",
  "mail-dns",
  "journey",
  "drift",
] as const;
export type CheckName = (typeof CHECKS)[number];

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** Ticks don't land on the second, so allow a little slack or a daily check drifts later each day. */
const SLACK = 5 * MINUTE;

export interface LastRun {
  at: Date;
  status: "pass" | "fail";
}

/** Whether a check should run on this tick. A failing check is looked at again within the hour. */
export function isDue(check: CheckName, site: Site, last: LastRun | undefined, now: Date): boolean {
  if (check === "conversion" && !site.conversion_paths.some((p) => p.health)) return false;
  if (check === "mail-dns" && !site.mail_domain) return false;
  if (check === "heartbeat" && !site.heartbeat) return false;
  if (check === "uptime" || check === "conversion" || !last) return true;

  const age = now.getTime() - last.at.getTime() + SLACK;
  if (last.status === "fail" && age >= 60 * MINUTE) return true;
  if (check === "journey") return age >= 3 * 60 * MINUTE;
  if (check === "tls" || check === "drift") return age >= DAY;
  if (check === "mail-dns") return age >= 7 * DAY;

  // Heartbeat: once per publish window, after its grace period. Asking more often could keep a
  // scale-to-zero database awake.
  const { expected = "", grace_minutes = 0 } = site.heartbeat ?? {};
  const due = lastDueRun(expected, grace_minutes, now);
  return due !== undefined && due.getTime() + grace_minutes * MINUTE > last.at.getTime();
}

/** Journeys run on a separate schedule. Two missed turns in a row means something is wrong with it. */
export const journeysOverdue = (last: LastRun | undefined, now: Date): boolean =>
  last !== undefined && now.getTime() - last.at.getTime() > 8 * 60 * MINUTE;
