import { describe, expect, it } from "vitest";
import { isDue, siteSchema, type CheckName } from "../src/index.ts";

const site = siteSchema.parse({
  id: "s",
  name: "S",
  url: "https://example.com",
  repo: { provider: "gitlab", project: "g/p", app_dir: "web" },
  uptime: { static_path: "/about" },
  heartbeat: { latest_path: "/latest", expected: "0 9 * * 1,4", grace_minutes: 180 },
  mail_domain: "example.com",
});
const now = new Date("2026-03-05T12:15:00Z");
const ago = (hours: number, status: "pass" | "fail" = "pass") => ({
  at: new Date(now.getTime() - hours * 3_600_000),
  status,
});

describe("isDue", () => {
  it.each<[CheckName, number, boolean]>([
    ["uptime", 0.01, true],
    ["tls", 23, false],
    ["tls", 24, true],
    ["mail-dns", 24 * 6, false],
    ["mail-dns", 24 * 7, true],
    ["drift", 23, false],
    ["drift", 24, true],
  ])("%s, last passed %d hours ago: %s", (check, hours, expected) => {
    expect(isDue(check, site, ago(hours), now)).toBe(expected);
  });

  it("looks at a failing check again within the hour", () => {
    expect(isDue("tls", site, ago(0.5, "fail"), now)).toBe(false);
    expect(isDue("tls", site, ago(1, "fail"), now)).toBe(true);
  });

  it("asks for the heartbeat once per publish window, after the grace period", () => {
    expect(isDue("heartbeat", site, ago(24), now)).toBe(true);
    expect(isDue("heartbeat", site, ago(0.1), now)).toBe(false);
    expect(isDue("heartbeat", site, ago(24), new Date("2026-03-05T11:00:00Z"))).toBe(false);
  });

  it("skips checks the site doesn't have", () => {
    const bare = { ...site };
    delete bare.heartbeat;
    delete bare.mail_domain;
    for (const check of ["heartbeat", "mail-dns", "conversion"] as const) {
      expect(isDue(check, bare, undefined, now)).toBe(false);
    }
  });
});
