import { describe, expect, it } from "vitest";
import { database } from "./harness.ts";

describe("what the controller's database role can't do", () => {
  it.each([
    ["rewrite the audit log", "update audit_log set action = 'x'"],
    ["delete from the audit log", "delete from audit_log"],
    ["empty the audit log", "truncate audit_log"],
    ["turn off its kill switch", "update settings set value = 'off'"],
    ["raise its own rung", "insert into class_state values ('s', 'broken-link', 3)"],
    ["issue an owner command", "insert into owner_commands (kind) values ('stop')"],
    ["withdraw a stop", "delete from owner_commands"],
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

  it("is on after a stop from the dashboard, until the owner next changes the setting", async () => {
    const { store, owner } = await database();
    await owner("update settings set value = 'off'");
    expect(await store.killSwitch()).toBe("off");
    // Steps are a few ms apart: a stop at the same instant as a change counts as on.
    await owner("select pg_sleep(0.02); insert into owner_commands (kind) values ('stop')");
    expect(await store.killSwitch()).toBe("on");
    await owner("select pg_sleep(0.02); update settings set value = 'off'");
    expect(await store.killSwitch()).toBe("off");
  });

  it("counts as unreadable if the owner commands can't be read", async () => {
    const { store, owner } = await database();
    await owner(
      "update settings set value = 'off'; revoke select on owner_commands from controller",
    );
    await expect(store.killSwitch()).rejects.toThrow(/permission denied/);
  });

  it("starts an unmoved class at rung 1", async () => {
    const { store, owner } = await database();
    expect(await store.storedRung("s", "broken-link")).toBe(1);
    await owner("insert into class_state values ('s', 'broken-link', 0)");
    expect(await store.storedRung("s", "broken-link")).toBe(0);
  });
});
