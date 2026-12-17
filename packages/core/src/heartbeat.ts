import { Cron } from "croner";

const DAY_MS = 24 * 60 * 60 * 1000;
const LOOKBACK_MS = 62 * DAY_MS;
const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const DAYS = "sun mon tue wed thu fri sat".split(" ");

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

/** The newest scheduled run whose grace period is over, in UTC. */
export function lastDueRun(cron: string, graceMinutes: number, now: Date): Date | undefined {
  const job = new Cron(cron, { timezone: "UTC", paused: true });
  const cutoff = now.getTime() - graceMinutes * 60_000;
  let due: Date | undefined;
  let next = job.nextRun(new Date(cutoff - LOOKBACK_MS));
  while (next && next.getTime() <= cutoff) {
    due = next;
    next = job.nextRun(next);
  }
  return due;
}

/**
 * Reads an edition date. The contract is ISO 8601. The fallback accepts `Wed Dec 16`, which has
 * no year, so it takes the latest matching date that isn't in the future and checks the weekday.
 */
export function parseEditionDate(value: string, now: Date): string | undefined {
  const iso = /^(\d{4}-\d{2}-\d{2})(T.*)?$/.exec(value)?.[1];
  if (iso) {
    const parsed = new Date(`${iso}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && isoDate(parsed) === iso ? iso : undefined;
  }
  const short = /^([a-z]{3}) ([a-z]{3}) (\d{1,2})$/i.exec(value);
  if (!short) return undefined;
  const weekday = DAYS.indexOf((short[1] ?? "").toLowerCase());
  const month = MONTHS.indexOf((short[2] ?? "").toLowerCase());
  const day = Number(short[3]);
  if (weekday < 0 || month < 0) return undefined;
  for (const year of [now.getUTCFullYear(), now.getUTCFullYear() - 1]) {
    const d = new Date(Date.UTC(year, month, day));
    if (d.getTime() > now.getTime()) continue;
    return d.getUTCMonth() === month && d.getUTCDay() === weekday ? isoDate(d) : undefined;
  }
  return undefined;
}

export type HeartbeatVerdict = "published" | "missed" | "unreadable" | "nothing-due";

export function judgeHeartbeat(input: {
  cron: string;
  graceMinutes: number;
  latest: string | undefined;
  now: Date;
}): HeartbeatVerdict {
  const due = lastDueRun(input.cron, input.graceMinutes, input.now);
  if (!due) return "nothing-due";
  const edition = input.latest && parseEditionDate(input.latest, input.now);
  if (!edition) return "unreadable";
  return edition >= isoDate(due) ? "published" : "missed";
}
