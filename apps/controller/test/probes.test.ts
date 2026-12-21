import { siteSchema } from "@estate-monitor/core";
import { describe, expect, it } from "vitest";
import { probesFor } from "../src/probes.ts";
import { FakeGit } from "./harness.ts";

const site = siteSchema.parse({
  id: "s",
  name: "S",
  url: "https://example.com",
  repo: { provider: "gitlab", project: "g/p", app_dir: "web", integration_branch: "next" },
  uptime: { static_path: "/about" },
  deploy_drift_days: 7,
});

describe("drift probe", () => {
  it("compares the site's own branches and uses its limit", async () => {
    const git = new FakeGit();
    const asked: string[] = [];
    git.unreleased = (project: string, from: string, to: string) => {
      asked.push(`${project} ${from} ${to}`);
      return Promise.resolve({
        changed: true,
        commits: [{ at: new Date("2026-03-01"), merge: true }],
      });
    };
    const [probe] = probesFor(site, "drift", { healthSecret: undefined, git });
    expect(probe?.route).toBe("next -> main");
    expect(probe?.cls({ status: "fail", reason: "unreleased" })).toBe("deploy-drift");
    expect((await probe?.run(new Date("2026-03-07")))?.status).toBe("pass");
    expect((await probe?.run(new Date("2026-03-09")))?.status).toBe("fail");
    expect(asked[0]).toBe("g/p main next");
  });

  it("refuses to run without a Git host", () => {
    expect(() => probesFor(site, "drift", { healthSecret: undefined })).toThrow(/Git host/);
  });
});
