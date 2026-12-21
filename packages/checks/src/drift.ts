import type { Outcome } from "./http.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/** What the integration branch holds that production doesn't. */
export interface Unreleased {
  /** Whether any file differs. Commits that change nothing, such as merges back from production, don't count. */
  changed: boolean;
  commits: { at: Date; merge: boolean }[];
}

/**
 * Fails when unreleased changes are older than the site allows. Age runs from the oldest merge into
 * the integration branch, which is when a change landed there. Without merges, it falls back to the
 * oldest commit, which may overstate the age by however long the work took.
 */
export function judgeDrift(unreleased: Unreleased, maxDays: number, now: Date): Outcome {
  const { changed, commits } = unreleased;
  if (!changed || commits.length === 0) return { status: "pass", reason: "ok" };
  const merges = commits.filter((commit) => commit.merge);
  const landed = Math.min(...(merges.length > 0 ? merges : commits).map(({ at }) => at.getTime()));
  if (Number.isNaN(landed)) return { status: "fail", reason: "unreadable" };
  return (now.getTime() - landed) / DAY_MS > maxDays
    ? { status: "fail", reason: "unreleased" }
    : { status: "pass", reason: "ok" };
}
