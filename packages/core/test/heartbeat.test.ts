import { describe, expect, it } from "vitest";
import { judgeHeartbeat, lastDueRun, parseEditionDate } from "../src/index.ts";

// Mondays and Thursdays at 09:00 UTC. 2026-03-02 is a Monday.
const cron = "0 9 * * 1,4";
const judge = (latest: string | undefined, now: string) =>
  judgeHeartbeat({ cron, graceMinutes: 180, latest, now: new Date(now) });

describe("lastDueRun", () => {
  it("ignores a run still inside its grace period", () => {
    const due = (now: string) => lastDueRun(cron, 180, new Date(now))?.toISOString();
    expect(due("2026-03-05T11:59:00Z")).toBe("2026-03-02T09:00:00.000Z");
    expect(due("2026-03-05T12:00:00Z")).toBe("2026-03-05T09:00:00.000Z");
  });
});

describe("parseEditionDate", () => {
  const now = new Date("2026-01-02T12:00:00Z");
  it.each([
    ["2026-01-01", "2026-01-01"],
    ["2026-01-01T09:30:00Z", "2026-01-01"],
    ["Thu Jan 1", "2026-01-01"],
    ["Wed Dec 31", "2025-12-31"],
    ["Mon Dec 31", undefined],
    ["2026-02-30", undefined],
    ["yesterday", undefined],
  ])("reads %s as %s", (input, expected) => {
    expect(parseEditionDate(input, now)).toBe(expected);
  });
});

describe("judgeHeartbeat", () => {
  it("passes when the due edition is out and fails when it isn't", () => {
    expect(judge("2026-03-05", "2026-03-05T12:00:00Z")).toBe("published");
    expect(judge("2026-03-02", "2026-03-05T11:00:00Z")).toBe("published");
    expect(judge("2026-03-02", "2026-03-05T12:00:00Z")).toBe("missed");
  });

  it("never treats an unreadable signal as healthy", () => {
    expect(judge(undefined, "2026-03-05T12:00:00Z")).toBe("unreadable");
    expect(judge("soon", "2026-03-05T12:00:00Z")).toBe("unreadable");
  });
});
