import { describe, expect, it } from "vitest";
import { judgeDrift } from "../src/index.ts";

const now = new Date("2026-03-31T12:00:00Z");
const daysAgo = (days: number, merge = false) => ({
  at: new Date(now.getTime() - days * 86_400_000),
  merge,
});

describe("judgeDrift", () => {
  it("passes when nothing is waiting", () => {
    expect(judgeDrift({ changed: false, commits: [] }, 30, now).status).toBe("pass");
  });

  it("ignores commits that change no files, such as merges back from production", () => {
    expect(judgeDrift({ changed: false, commits: [daysAgo(90, true)] }, 30, now).status).toBe(
      "pass",
    );
  });

  it("fails once the oldest unreleased change is older than the limit", () => {
    expect(judgeDrift({ changed: true, commits: [daysAgo(29, true)] }, 30, now).status).toBe(
      "pass",
    );
    expect(judgeDrift({ changed: true, commits: [daysAgo(31, true)] }, 30, now)).toEqual({
      status: "fail",
      reason: "unreleased",
    });
  });

  it("dates a change from its merge, not from when its commits were written", () => {
    const commits = [daysAgo(40), daysAgo(10, true)];
    expect(judgeDrift({ changed: true, commits }, 30, now).status).toBe("pass");
  });

  it("falls back to the oldest commit when nothing was merged", () => {
    expect(judgeDrift({ changed: true, commits: [daysAgo(5), daysAgo(40)] }, 30, now).status).toBe(
      "fail",
    );
  });

  it("fails rather than passes when a date can't be read", () => {
    const commits = [{ at: new Date("not a date"), merge: true }];
    expect(judgeDrift({ changed: true, commits }, 30, now)).toEqual({
      status: "fail",
      reason: "unreadable",
    });
  });
});
