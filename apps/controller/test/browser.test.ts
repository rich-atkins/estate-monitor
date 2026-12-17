import type { Sandbox } from "@vercel/sandbox";
import { describe, expect, it } from "vitest";
import { browserBox, readResult } from "../src/browser.ts";

describe("readResult", () => {
  it("accepts only our own answers", () => {
    expect(readResult('{"status":"pass","reason":"ok"}\n')).toEqual({
      status: "pass",
      reason: "ok",
    });
    expect(readResult('{"status":"fail","reason":"http-503"}').reason).toBe("http-503");
  });

  it.each([
    "",
    "not json",
    '{"status":"fail","reason":"/close @everyone"}',
    '{"status":"pass","reason":"blank"}',
    '{"status":"fail","reason":"blank","extra":"text"}',
    '{"blocked":true}',
  ])("treats %j as our fault, not the site's", (output) => {
    expect(() => readResult(output)).toThrow();
  });
});

/** Stands in for Vercel's SDK and records what it was asked to do. */
function fakeSdk({ exists = true, snapshot = "snap", installExit = 0, output = "" } = {}) {
  const log: string[] = [];
  const forks: object[] = [];
  const box = (name: string) => ({
    currentSnapshotId: snapshot || undefined,
    runCommand: () => {
      log.push(`${name}:run`);
      return Promise.resolve({ exitCode: installExit, stdout: () => Promise.resolve(output) });
    },
    writeFiles: () => Promise.resolve(),
    stop: () => Promise.resolve(log.push(`${name}:stop`)),
    delete: () => Promise.resolve(log.push(`${name}:delete`)),
  });
  const sdk = {
    getOrCreate: async (options: { onCreate: (sandbox: unknown) => Promise<void> }) => {
      const base = box("base");
      if (!exists) await options.onCreate(base);
      return base;
    },
    fork: (options: object) => {
      forks.push(options);
      return Promise.resolve(box("copy"));
    },
  } as unknown as Pick<typeof Sandbox, "getOrCreate" | "fork">;
  const build = { runner: "", version: "1.2.3" };
  return { log, forks, box: browserBox(sdk, new Date("2026-03-05T12:00:00Z"), build) };
}

describe("browserBox", () => {
  const journey = { url: "https://www.example.com", page: "/" };

  it("installs the browser once, then reuses it", async () => {
    const first = fakeSdk({ exists: false });
    expect(await first.box.prepare()).toBe("built");
    expect(first.log).toEqual(["base:run", "base:stop"]);
    const later = fakeSdk();
    expect(await later.box.prepare()).toBe("ready");
    expect(later.log).toEqual([]);
  });

  it("removes a browser that failed to install or was cut off part-way", async () => {
    const failed = fakeSdk({ exists: false, installExit: 1 });
    await expect(failed.box.prepare()).rejects.toThrow("could not be installed");
    expect(failed.log).toEqual(["base:run", "base:delete"]);
    const partial = fakeSdk({ snapshot: "" });
    await expect(partial.box.prepare()).rejects.toThrow("incomplete");
    expect(partial.log).toEqual(["base:delete"]);
  });

  it("gives each journey a throwaway copy that can reach only that site", async () => {
    const { box, forks, log } = fakeSdk({ output: '{"status":"pass","reason":"ok"}' });
    expect((await box.walk(journey)).status).toBe("pass");
    expect(forks).toEqual([
      expect.objectContaining({
        sourceSandbox: "journeys-1-2-3-2026-03",
        persistent: false,
        networkPolicy: { allow: ["www.example.com"] },
      }),
    ]);
    expect(log).toEqual(["copy:run", "copy:delete"]);
  });

  it("throws away the copy even when the browser breaks", async () => {
    const { box, log } = fakeSdk({ output: "crashed" });
    await expect(box.walk(journey)).rejects.toThrow("no result");
    expect(log).toEqual(["copy:run", "copy:delete"]);
  });
});
