import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { siteSchema, type Site } from "@estate-monitor/core";
import { checkConversion, checkHeartbeat, checkUptime } from "../src/index.ts";

const servers: Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

/** Serves `handler` locally. The schema insists on https, so the URL is set after parsing. */
async function siteFor(handler: RequestListener) {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const site = siteSchema.parse({
    id: "s",
    name: "S",
    url: "https://example.com",
    repo: { provider: "gitlab", project: "g/p", app_dir: "web" },
    uptime: { static_path: "/about", max_latency_ms: 2000 },
  });
  return { ...site, url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}` };
}

const json =
  (body: string, status = 200): RequestListener =>
  (_, res) => {
    res.writeHead(status, { "content-type": "application/json" }).end(body);
  };

describe("checkUptime", () => {
  it("passes on 200 and reports the status otherwise", async () => {
    expect((await checkUptime(await siteFor(json("{}")))).status).toBe("pass");
    expect((await checkUptime(await siteFor(json("{}", 503)))).reason).toBe("http-503");
  });

  it("reports an unreachable site", async () => {
    const site = await siteFor(json("{}"));
    for (const server of servers) server.close();
    expect((await checkUptime(site)).reason).toBe("unreachable");
  });
});

describe("checkConversion", () => {
  const check = (site: Site) => checkConversion(site, "/health", "s3cret");

  it.each([
    ['{"ok":true}', "ok"],
    ['{"ok":false}', "not-configured"],
    ['{"ok":"yes"}', "unreadable"],
    ["<html>", "unreadable"],
    [`{"ok":true,"pad":"${"x".repeat(70_000)}"}`, "unreadable"],
  ])("judges %.30s as %s", async (body, reason) => {
    expect((await check(await siteFor(json(body)))).reason).toBe(reason);
  });

  it("doesn't follow a redirect, which could leak the secret", async () => {
    const seen: (string | undefined)[] = [];
    const site = await siteFor((req, res) => {
      seen.push(req.url);
      res.writeHead(302, { location: "/elsewhere" }).end();
    });
    expect((await check(site)).reason).toBe("http-302");
    expect(seen).toEqual(["/health"]);
  });
});

describe("checkHeartbeat", () => {
  const now = new Date("2026-03-05T12:00:00Z");
  const run = async (body: string) =>
    checkHeartbeat(
      {
        ...(await siteFor(json(body))),
        heartbeat: { latest_path: "/latest", expected: "0 9 * * 1,4", grace_minutes: 180 },
      },
      now,
    );

  it.each([
    ['{"publishDate":"2026-03-05"}', "ok"],
    ['{"publishDate":"Thu Mar 5"}', "ok"],
    ['{"publishDate":"2026-03-02"}', "missed"],
    ['{"publishDate":null}', "unreadable"],
  ])("judges %s as %s", async (body, reason) => {
    expect((await run(body)).reason).toBe(reason);
  });
});
