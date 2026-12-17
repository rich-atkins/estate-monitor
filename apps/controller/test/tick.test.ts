import { describe, expect, it } from "vitest";
import { down, ok, world } from "./harness.ts";

const MINUTES = 60_000;
const DAY = 24 * 60 * MINUTES;
const acting = "update settings set value = 'off'";

describe("tick", () => {
  it("doesn't raise an incident for one blip", async () => {
    const w = await world();
    await w.owner(acting);
    expect(await w.tick(down, ok)).toMatchObject({ sites: 1, checks: 1, failing: 0, problems: [] });
    expect(await w.actions()).toEqual([]);
    expect(w.git.issues).toEqual([]);
  });

  it("opens one issue for a lasting fault, even when its symptom changes", async () => {
    const w = await world();
    await w.owner(acting);
    await w.tick(down, down);
    w.advance(15 * MINUTES);
    const timeout = { status: "fail", reason: "timeout" } as const;
    await w.tick(timeout, timeout);
    expect(await w.actions()).toEqual(["issue-opened", "incident-open"]);
    expect(w.git.issues).toHaveLength(1);
    expect(w.git.issues[0]).toMatchObject({ project: "example-group/example-site" });
  });

  it("records but doesn't act while the kill switch is on, then catches up", async () => {
    const w = await world();
    await w.tick(down, down);
    expect(await w.actions()).toEqual(["incident-open"]);
    expect(w.git.issues).toEqual([]);
    await w.owner(acting);
    w.advance(15 * MINUTES);
    await w.tick(down, down);
    expect(w.git.issues).toHaveLength(1);
  });

  it.each([
    ["the class is demoted", "insert into class_state values ('example-site','journey-failure',0)"],
    ["the kill switch is missing", "delete from settings"],
  ])("doesn't act when %s", async (_, sql) => {
    const w = await world();
    await w.owner(`${acting}; ${sql}`);
    await w.tick(down, down);
    expect(w.git.issues).toEqual([]);
    expect(await w.actions()).toEqual(["incident-open"]);
  });

  it("keeps watching but doesn't act when the policy is unusable", async () => {
    const w = await world();
    await w.owner(acting);
    w.git.files.set("policy/example-site.yaml", "site: example-site\nclasses: nonsense");
    const summary = await w.tick(down, down);
    expect(summary).toMatchObject({ checks: 1, failing: 1 });
    expect(summary.problems).toHaveLength(1);
    expect(w.git.issues).toEqual([]);
  });

  it("comments on recovery, and reuses the issue if the fault returns within a week", async () => {
    const w = await world();
    await w.owner(acting);
    await w.tick(down, down);
    w.advance(DAY);
    await w.tick(ok);
    w.advance(DAY);
    await w.tick(down, down);
    expect(w.git.issues).toHaveLength(1);
    expect(w.git.comments).toHaveLength(2);
    expect(await w.actions()).toEqual([
      "issue-opened",
      "incident-open",
      "incident-recovered",
      "incident-reopen",
    ]);
  });

  it("opens a new issue if the fault returns later than that", async () => {
    const w = await world();
    await w.owner(acting);
    await w.tick(down, down);
    await w.tick(ok);
    w.advance(8 * DAY);
    await w.tick(down, down);
    expect(w.git.issues).toHaveLength(2);
  });

  it("doesn't open a second issue if it crashed before saving the first", async () => {
    const w = await world();
    await w.owner(acting);
    await w.tick(down, down);
    await w.query("update incidents set issue_iid = null");
    w.advance(15 * MINUTES);
    await w.tick(down, down);
    expect(w.git.issues).toHaveLength(1);
    expect((await w.query("select issue_iid from incidents"))[0]).toEqual({ issue_iid: 1 });
  });

  it("reports a Git host failure and retries on the next tick", async () => {
    const w = await world();
    await w.owner(acting);
    const create = w.git.createIssue.bind(w.git);
    w.git.createIssue = () => Promise.reject(new Error("GitLab POST failed: 503"));
    expect((await w.tick(down, down)).problems).toEqual(["GitLab POST failed: 503"]);
    w.git.createIssue = create;
    w.advance(15 * MINUTES);
    expect((await w.tick(down, down)).problems).toEqual([]);
    expect(w.git.issues).toHaveLength(1);
  });
});
