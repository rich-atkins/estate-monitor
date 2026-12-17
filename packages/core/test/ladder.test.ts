import { describe, expect, it } from "vitest";
import { effectiveRung, may, policySchema, type Authority, type Rung } from "../src/index.ts";

const policyWith = (ceiling: Rung) =>
  policySchema.parse({
    site: "s",
    limits: { max_attempts: 2, max_diff_lines: 100, max_files: 5, budget_usd_per_run: 2 },
    classes: { "broken-link": { ceiling } },
  });

const authority = (over: Partial<Authority> = {}): Authority => ({
  policy: policyWith(3),
  storedRung: 3,
  killSwitch: "off",
  ...over,
});

describe("effectiveRung", () => {
  it("is the lower of the policy ceiling and the stored rung", () => {
    expect(effectiveRung("broken-link", authority({ storedRung: 1 }))).toBe(1);
    expect(effectiveRung("broken-link", authority({ policy: policyWith(2) }))).toBe(2);
  });

  it("gives a class the policy doesn't list no autonomy", () => {
    expect(effectiveRung("copy-typo", authority())).toBe(0);
  });

  it.each<[string, Partial<Authority>]>([
    ["the kill switch is on", { killSwitch: "on" }],
    ["the kill switch can't be read", { killSwitch: undefined }],
    ["the policy can't be read", { policy: undefined }],
    ["the stored rung can't be read", { storedRung: undefined }],
  ])("fails closed when %s", (_, over) => {
    expect(effectiveRung("broken-link", authority(over))).toBe(0);
    expect(may("open-issue", "broken-link", authority(over))).toBe(false);
    expect(may("record", "broken-link", authority(over))).toBe(true);
  });
});

describe("may", () => {
  it("allows an action only at or above its rung", () => {
    const atTwo = authority({ storedRung: 2 });
    expect(may("open-merge-request", "broken-link", atTwo)).toBe(true);
    expect(may("merge-to-integration", "broken-link", atTwo)).toBe(false);
    expect(may("merge-to-integration", "broken-link", authority())).toBe(true);
  });
});
