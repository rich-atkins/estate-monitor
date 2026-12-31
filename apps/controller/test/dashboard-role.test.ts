import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

async function asDashboard() {
  const db = new PGlite();
  await db.exec(read("db/001_init.sql"));
  await db.exec(read("db/002_dashboard.sql"));
  await db.exec("set role dashboard");
  return db;
}

describe("dashboard role", () => {
  it("can read what the dashboard shows", async () => {
    const db = await asDashboard();
    for (const table of ["check_results", "incidents", "class_state", "settings", "audit_log"]) {
      await expect(db.query(`select * from ${table} limit 1`)).resolves.toBeDefined();
    }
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
  ])("can't %s", async (_, sql) => {
    const db = await asDashboard();
    await expect(db.exec(sql)).rejects.toThrow(/permission denied/);
  });
});
