import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parsePolicy, parseSite, PERMANENT_RUNG_1 } from "../src/index.ts";

const example = (path: string) =>
  readFileSync(new URL(`../../../examples/${path}`, import.meta.url), "utf8");
const site = example("sites/example-site.yaml");
const policy = example("policy/example-site.yaml");

describe("example files", () => {
  it("parse, refer to each other, and start at rung 1 or below", () => {
    const parsed = parsePolicy(policy, "policy");
    expect(parsed.site).toBe(parseSite(site, "site").id);
    for (const entry of Object.values(parsed.classes)) expect(entry.ceiling).toBeLessThanOrEqual(1);
  });
});

describe("site config", () => {
  it.each(["/web", "../other", "web/../..", "web\\..\\.."])("rejects app_dir %s", (dir) => {
    expect(() => parseSite(site.replace("app_dir: web", `app_dir: '${dir}'`), "site")).toThrow(
      /app_dir/,
    );
  });

  it("rejects plain http and unknown keys", () => {
    expect(() => parseSite(site.replace("https://", "http://"), "site")).toThrow(/url/);
    expect(() => parseSite(`${site}\ntypo_key: 1`, "site")).toThrow(/typo_key/);
  });
});

describe("policy", () => {
  it.each([...PERMANENT_RUNG_1])("never lets %s above rung 1", (cls) => {
    const raised = policy.replace("classes:", `classes:\n  ${cls}: { ceiling: 2 }`);
    const deduped =
      cls === "env-missing-in-prod"
        ? raised.replace(/\n {2}env-missing-in-prod: \{ ceiling: 1 \}/, "")
        : raised;
    expect(() => parsePolicy(deduped, "policy")).toThrow(/never go above rung 1/);
  });

  it("can't express rung 4", () => {
    expect(() =>
      parsePolicy(
        policy.replace("broken-link: { ceiling: 1 }", "broken-link: { ceiling: 4 }"),
        "policy",
      ),
    ).toThrow(/broken-link/);
  });

  it("can't loosen a hard limit", () => {
    expect(() =>
      parsePolicy(policy.replace("max_attempts: 2", "max_attempts: 3"), "policy"),
    ).toThrow(/max_attempts/);
  });

  it("rejects an unknown incident class", () => {
    expect(() => parsePolicy(policy.replace("broken-link:", "brokn-link:"), "policy")).toThrow();
  });
});
