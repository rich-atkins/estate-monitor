import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { MIGRATIONS } from "./harness.ts";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

async function asDashboard() {
  const db = new PGlite();
  for (const file of MIGRATIONS) await db.exec(read(file));
  await db.exec(`insert into incidents (fingerprint, site, check_name, cls, route, reason, status, opened_at, last_seen_at)
    values ('f', 's', 'uptime', 'journey-failure', '/', 'http-500', 'open', now(), now())`);
  await db.exec("set role dashboard");
  return db;
}

describe("dashboard role", () => {
  it("can read what the dashboard shows", async () => {
    const db = await asDashboard();
    const tables = [
      "check_results",
      "incidents",
      "class_state",
      "settings",
      "audit_log",
      "owner_commands",
    ];
    for (const table of tables) {
      await expect(db.query(`select * from ${table} limit 1`)).resolves.toBeDefined();
    }
  });

  it("can press stop and acknowledge an incident", async () => {
    const db = await asDashboard();
    await db.exec(`insert into owner_commands (kind) values ('stop')`);
    await db.exec(`insert into owner_commands (kind, incident_id) values ('acknowledge', 1)`);
    const { rows } = await db.query("select kind from owner_commands order by id");
    expect(rows).toEqual([{ kind: "stop" }, { kind: "acknowledge" }]);
  });

  it.each([
    ["restart the system", "insert into owner_commands (kind) values ('resume')"],
    ["acknowledge nothing", "insert into owner_commands (kind) values ('acknowledge')"],
    [
      "acknowledge a missing incident",
      "insert into owner_commands (kind, incident_id) values ('acknowledge', 99)",
    ],
    [
      "attach an incident to a stop",
      "insert into owner_commands (kind, incident_id) values ('stop', 1)",
    ],
  ])("is refused by the schema if it tries to %s", async (_, sql) => {
    const db = await asDashboard();
    await expect(db.exec(sql)).rejects.toThrow(/violates/);
  });

  it.each([
    ["turn off the kill switch", "update settings set value = 'off'"],
    ["raise a rung", "insert into class_state values ('s', 'broken-link', 3)"],
    ["alter the audit log", "delete from audit_log"],
    ["add to the audit log", "insert into audit_log (action) values ('x')"],
    [
      "fake a check result",
      "insert into check_results (site, check_name, cls, route, status, reason, at) values ('s','c','x','/','pass','ok',now())",
    ],
    ["close an incident", "update incidents set status = 'closed', closed_at = now()"],
    ["take the controller's lease", "select * from leases"],
    [
      "backdate a stop",
      "insert into owner_commands (kind, issued_at) values ('stop', '2000-01-01')",
    ],
    ["withdraw a stop", "delete from owner_commands"],
    ["move a stop", "update owner_commands set issued_at = '2000-01-01'"],
    ["mark the setting changed", "update settings set changed_at = now()"],
  ])("can't %s", async (_, sql) => {
    const db = await asDashboard();
    await expect(db.exec(sql)).rejects.toThrow(/permission denied/);
  });
});
