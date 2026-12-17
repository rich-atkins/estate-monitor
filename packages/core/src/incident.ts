import type { IncidentClass } from "./policy.ts";

export interface CheckResult {
  site: string;
  /** Stable name of the check, such as `uptime`. */
  check: string;
  cls: IncidentClass;
  route: string;
  status: "pass" | "fail";
  /** Short machine-made reason. Never raw page or error text. */
  reason: string;
  at: Date;
}

/** How much failure it takes before a human should hear about it. */
export interface ConfirmRule {
  failures: number;
  /** Minimum time between the first and last failure in the run, so one blip can't count twice. */
  spanMs: number;
}

/** True when the newest results form an unbroken run of failures that satisfies the rule. */
export function isConfirmed(results: readonly CheckResult[], rule: ConfirmRule): boolean {
  const newestFirst = [...results].sort((a, b) => b.at.getTime() - a.at.getTime());
  const firstPass = newestFirst.findIndex((r) => r.status === "pass");
  const run = firstPass === -1 ? newestFirst : newestFirst.slice(0, firstPass);
  const newest = run[0];
  const oldest = run.at(-1);
  if (!newest || !oldest || run.length < rule.failures) return false;
  return newest.at.getTime() - oldest.at.getTime() >= rule.spanMs;
}

/**
 * What makes two failures the same incident. JSON keeps the parts unambiguous.
 * `signature` is the check's name for our own checks, so one outage that shows up first as a
 * timeout and then as a 500 stays one incident. For application errors it is the error group.
 */
export function fingerprint(parts: {
  site: string;
  cls: IncidentClass;
  route: string;
  signature: string;
}): string {
  return JSON.stringify([parts.site, parts.cls, parts.route, parts.signature]);
}

export const REOPEN_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export type Transition = "none" | "open" | "update" | "reopen" | "recover";

/** What to do with a fingerprint, given the last incident that had it. */
export function nextTransition(input: {
  previous: { status: "open" } | { status: "closed"; closedAt: Date } | undefined;
  confirmed: boolean;
  passing: boolean;
  now: Date;
}): Transition {
  const { previous, confirmed, passing, now } = input;
  if (previous?.status === "open") {
    if (passing) return "recover";
    return confirmed ? "update" : "none";
  }
  if (!confirmed) return "none";
  if (!previous) return "open";
  return now.getTime() - previous.closedAt.getTime() <= REOPEN_WINDOW_MS ? "reopen" : "open";
}
