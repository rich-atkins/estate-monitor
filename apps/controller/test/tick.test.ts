import { describe, expect, it } from "vitest";
import { probesFor } from "../src/probes.ts";
import { tick, type TickDeps } from "../src/tick.ts";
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

  it("pushes once when it opens an issue, and not while the fault carries on", async () => {
    const w = await world();
    await w.owner(acting);
    const pushes: string[] = [];
    w.deps.notify = ({ message }) => {
      pushes.push(message);
      return Promise.resolve();
    };
    await w.tick(down, down);
    w.advance(15 * MINUTES);
    await w.tick(down, down);
    expect(pushes).toEqual(["1 new or returning incident. Details are on the dashboard."]);
  });

  it("doesn't push about an incident it isn't allowed to act on", async () => {
    const w = await world();
    const pushes: string[] = [];
    w.deps.notify = ({ message }) => {
      pushes.push(message);
      return Promise.resolve();
    };
    await w.tick(down, down);
    expect(pushes).toEqual([]);
  });

  it("pushes about its own problems at most once a day", async () => {
    const w = await world();
    let pushes = 0;
    w.deps.notify = () => {
      pushes += 1;
      return Promise.resolve();
    };
    w.git.files.set("sites/broken.yaml", "id: [");
    await w.tick();
    w.advance(15 * MINUTES);
    await w.tick();
    expect(pushes).toBe(1);
    w.advance(DAY);
    await w.tick();
    expect(pushes).toBe(2);
  });

  it("reports a failed push as a problem and carries on", async () => {
    const w = await world();
    await w.owner(acting);
    w.deps.notify = () => Promise.reject(new Error("ntfy failed: 429"));
    const summary = await w.tick(down, down);
    expect(summary.problems).toEqual(["ntfy failed: 429"]);
    expect(w.git.issues).toHaveLength(1);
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
    [
      "the owner pressed stop on the dashboard",
      "insert into owner_commands (kind) values ('stop')",
    ],
    ["owner commands can't be read", "revoke select on owner_commands from controller"],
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

describe("browser journeys", () => {
  const journeys = (w: Awaited<ReturnType<typeof world>>, walk: TickDeps["walk"]) =>
    tick({ ...w.deps, probes: probesFor, ...(walk && { walk }) }, ["journey"]);

  it("opens the home page and each conversion page, and submits the form where one is named", async () => {
    const w = await world();
    const seen: object[] = [];
    const summary = await journeys(w, (journey) => {
      seen.push(journey);
      return Promise.resolve(ok);
    });
    expect(summary).toMatchObject({ checks: 2, failing: 0, problems: [] });
    expect(seen).toEqual([
      { url: "https://www.example.com", page: "/", submits: undefined },
      { url: "https://www.example.com", page: "/contact", submits: "/api/contact" },
    ]);
  });

  it("reports a broken browser as our problem and never as an incident", async () => {
    const w = await world();
    await w.owner(acting);
    const summary = await journeys(w, () =>
      Promise.reject(new Error("The browser gave no result")),
    );
    expect(summary).toMatchObject({ checks: 0, failing: 0 });
    expect(summary.problems).toHaveLength(2);
    expect(w.git.issues).toEqual([]);
    expect(await w.actions()).toEqual(["journeys"]);
  });

  it("looks again within the hour if any page failed, and after three hours if none did", async () => {
    const w = await world();
    const broken = (page: string) =>
      Promise.resolve(page === "/" ? ({ status: "fail", reason: "blank" } as const) : ok);
    expect((await journeys(w, ({ page }) => broken(page))).failing).toBe(1);
    w.advance(60 * MINUTES);
    expect((await journeys(w, () => Promise.resolve(ok))).checks).toBe(2);
    w.advance(60 * MINUTES);
    expect((await journeys(w, () => Promise.resolve(ok))).checks).toBe(0);
    w.advance(120 * MINUTES);
    expect((await journeys(w, () => Promise.resolve(ok))).checks).toBe(2);
  });

  it("has the main tick report journeys that stop running", async () => {
    const w = await world();
    await journeys(w, () => Promise.resolve(ok));
    w.advance(7 * 60 * MINUTES);
    expect((await w.tick(ok)).problems).toEqual([]);
    w.advance(2 * 60 * MINUTES);
    expect((await w.tick(ok)).problems).toEqual(["Browser journeys have stopped running"]);
  });
});
