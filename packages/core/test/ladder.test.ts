import { describe, expect, it } from "vitest";
import {
  ACTION_RUNG,
  effectiveRung,
  killSwitchState,
  may,
  policySchema,
  type Authority,
  type Rung,
} from "../src/index.ts";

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

// Merge rights on `dev` are not withheld by the Git host (D-07 override), so this is the fence.
describe("merging to the integration branch", () => {
  const rungs: Rung[] = [0, 1, 2, 3];
  const switches: Authority["killSwitch"][] = ["off", "on", undefined];

  it("needs rung 3", () => {
    expect(ACTION_RUNG["merge-to-integration"]).toBe(3);
  });

  it("is refused for every combination below rung 3, and whenever anything can't be read", () => {
    for (const ceiling of rungs)
      for (const storedRung of [...rungs, undefined])
        for (const killSwitch of switches)
          for (const policy of [policyWith(ceiling), undefined]) {
            const allowed =
              killSwitch === "off" && policy !== undefined && storedRung === 3 && ceiling === 3;
            const auth = { policy, storedRung, killSwitch };
            expect(may("merge-to-integration", "broken-link", auth), JSON.stringify(auth)).toBe(
              allowed,
            );
          }
  });
});

describe("killSwitchState", () => {
  const changed = new Date("2026-03-01T10:00:00Z");
  const before = new Date("2026-03-01T09:00:00Z");
  const after = new Date("2026-03-01T11:00:00Z");

  it("follows the database setting when there is no stop", () => {
    expect(killSwitchState("on", changed, undefined)).toBe("on");
    expect(killSwitchState("off", changed, undefined)).toBe("off");
  });

  it("is on after a stop from the dashboard, until the owner next changes the setting", () => {
    expect(killSwitchState("off", changed, after)).toBe("on");
    expect(killSwitchState("off", changed, changed)).toBe("on");
    expect(killSwitchState("off", changed, before)).toBe("off");
  });

  it("can't be turned off by a stop being old when the setting is on", () => {
    expect(killSwitchState("on", changed, before)).toBe("on");
  });

  it.each([
    ["a missing setting", undefined, changed, undefined],
    ["an odd setting", "maybe", changed, undefined],
    ["a non-string setting", 0, changed, undefined],
  ])("reads %s as unreadable", (_, setting, at, stop) => {
    expect(killSwitchState(setting, at, stop)).toBeUndefined();
  });

  it.each([
    ["an unreadable change time", undefined, after],
    ["an invalid change time", new Date(Number.NaN), before],
    ["an invalid stop time", changed, new Date(Number.NaN)],
  ])("fails closed with %s", (_, at, stop) => {
    expect(killSwitchState("off", at, stop)).toBe("on");
  });
});
