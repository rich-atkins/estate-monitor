import { describe, expect, it } from "vitest";
import { database } from "./harness.ts";

describe("what the controller's database role can't do", () => {
  it.each([
    ["rewrite the audit log", "update audit_log set action = 'x'"],
    ["delete from the audit log", "delete from audit_log"],
    ["empty the audit log", "truncate audit_log"],
    ["turn off its kill switch", "update settings set value = 'off'"],
    ["raise its own rung", "insert into class_state values ('s', 'broken-link', 3)"],
  ])("%s", async (_, sql) => {
    const { store, query } = await database();
    await store.audit({ action: "test" });
    await expect(query(sql)).rejects.toThrow(/permission denied/);
  });
});

describe("lease", () => {
  it("is held by one tick at a time, and can be taken once released or expired", async () => {
    const { store, owner } = await database();
    expect(await store.acquireLease("tick", "a", 600)).toBe(true);
    expect(await store.acquireLease("tick", "b", 600)).toBe(false);
    await store.releaseLease("tick", "b");
    expect(await store.acquireLease("tick", "b", 600)).toBe(false);
    await store.releaseLease("tick", "a");
    expect(await store.acquireLease("tick", "b", 600)).toBe(true);
    await owner("update leases set expires_at = now() - interval '1 second'");
    expect(await store.acquireLease("tick", "c", 600)).toBe(true);
  });
});

describe("limits read from the database", () => {
  it("starts with the kill switch on, and reads a missing or odd value as unreadable", async () => {
    const { store, owner } = await database();
    expect(await store.killSwitch()).toBe("on");
    await owner("update settings set value = 'maybe'");
    expect(await store.killSwitch()).toBeUndefined();
    await owner("delete from settings");
    expect(await store.killSwitch()).toBeUndefined();
  });

  it("starts an unmoved class at rung 1", async () => {
    const { store, owner } = await database();
    expect(await store.storedRung("s", "broken-link")).toBe(1);
    await owner("insert into class_state values ('s', 'broken-link', 0)");
    expect(await store.storedRung("s", "broken-link")).toBe(0);
  });
});
