import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import type { Outcome } from "@estate-monitor/checks";
import type { GitProvider } from "@estate-monitor/providers";
import { Store, type Query } from "../src/store.ts";
import { tick, type TickDeps } from "../src/tick.ts";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

export const MIGRATIONS = ["db/001_init.sql", "db/002_dashboard.sql", "db/003_owner_commands.sql"];

/** A real Postgres with the real schema. `query` runs as the restricted role, `owner` doesn't. */
export async function database() {
  const db = new PGlite();
  for (const file of MIGRATIONS) await db.exec(read(file));
  await db.exec("set role controller");
  const query: Query = async (text, params) =>
    (await db.query<Record<string, unknown>>(text, params)).rows;
  const owner = async (sql: string) => {
    await db.exec(`reset role; ${sql}; set role controller;`);
  };
  return { store: new Store(query), query, owner };
}

export class FakeGit implements GitProvider {
  files = new Map([
    ["sites/example-site.yaml", read("examples/sites/example-site.yaml")],
    ["policy/example-site.yaml", read("examples/policy/example-site.yaml")],
  ]);
  issues: { project: string; title: string; body: string }[] = [];
  comments: string[] = [];

  findIssue(_: string, marker: string) {
    const index = this.issues.findIndex((issue) => issue.body.includes(marker));
    return Promise.resolve(index < 0 ? undefined : { iid: index + 1 });
  }
  createIssue(project: string, issue: { title: string; body: string }) {
    this.issues.push({ project, ...issue });
    return Promise.resolve({ iid: this.issues.length });
  }
  comment(_: string, __: number, body: string) {
    this.comments.push(body);
    return Promise.resolve();
  }
  unreleased: GitProvider["unreleased"] = () => Promise.resolve({ changed: false, commits: [] });
  readYaml() {
    return Promise.resolve({ version: "abc", files: this.files });
  }
}

export const ok: Outcome = { status: "pass", reason: "ok" };
export const down: Outcome = { status: "fail", reason: "http-500" };

/** A world with a movable clock, where only uptime is checked and `outcomes` scripts the answers. */
export async function world() {
  const { store, query, owner } = await database();
  const git = new FakeGit();
  let clock = new Date("2026-03-05T12:00:00Z").getTime();
  const outcomes: Outcome[] = [];
  const deps: TickDeps = {
    store,
    git,
    configProject: "g/config",
    healthSecret: "s",
    now: () => new Date(clock),
    sleep: (ms) => {
      clock += ms;
      return Promise.resolve();
    },
    probes: (site, check) =>
      check === "uptime"
        ? [
            {
              check,
              route: site.uptime.static_path,
              cls: () => "journey-failure",
              run: () => Promise.resolve(outcomes.shift() ?? ok),
            },
          ]
        : [],
  };
  return {
    deps,
    store,
    query,
    owner,
    git,
    /** Runs one tick with these answers in turn, then passes. */
    tick: async (...answers: Outcome[]) => {
      outcomes.splice(0, outcomes.length, ...answers);
      return tick(deps);
    },
    advance: (ms: number) => {
      clock += ms;
    },
    actions: async () =>
      (await query("select action from audit_log where action <> 'tick' order by id")).map(
        (row) => row["action"],
      ),
  };
}
