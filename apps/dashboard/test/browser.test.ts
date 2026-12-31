import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { PGlite } from "@electric-sql/pglite";
import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readView, type Query } from "../src/data.ts";
import { dashboard } from "../src/handler.ts";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

let browser: Browser;
let server: Server;
let url: string;
let query: Query;

beforeAll(async () => {
  const db = new PGlite();
  for (const file of ["db/001_init.sql", "db/002_dashboard.sql", "db/003_owner_commands.sql"]) {
    await db.exec(read(file));
  }
  await db.exec(`
    update settings set value = 'off';
    insert into incidents (fingerprint, site, check_name, cls, route, reason, status, opened_at, last_seen_at)
      values ('f', 'site-a', 'uptime', 'journey-failure', '/', 'http-500', 'open', now(), now());
    set role dashboard;`);
  query = async (text, params) => (await db.query<Record<string, unknown>>(text, params)).rows;
  const handle = dashboard(() => query);
  server = createServer((req, res) => {
    void handle(req, res);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`;
  // Chrome is preinstalled on GitHub's runners, so CI downloads nothing.
  browser = await chromium.launch({ channel: "chrome" });
});

afterAll(async () => {
  await browser.close();
  server.close();
});

/** A real browser sends its own Origin and fetch metadata, which hand-set test headers can't prove. */
describe("the dashboard's buttons in a real browser", { timeout: 30_000 }, () => {
  it("refuses a stop posted from another site", async () => {
    const other = createServer((_, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<form method="post" action="${url}"><input type="hidden" name="command" value="stop">
        <button>Win a prize</button></form>`);
    });
    await new Promise<void>((done) => other.listen(0, "127.0.0.1", done));
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${String((other.address() as AddressInfo).port)}/`);
    const [response] = await Promise.all([
      page.waitForResponse(url),
      page.getByRole("button", { name: "Win a prize" }).click(),
    ]);
    expect(response.status()).toBe(403);
    expect((await readView(query)).killSwitch).toBe("off");
    await page.close();
    other.close();
  });

  it("acknowledges an incident, then stops the system", async () => {
    const page = await browser.newPage();
    await page.goto(url);
    await Promise.all([
      page.waitForURL(url),
      page.getByRole("button", { name: "Acknowledge" }).click(),
    ]);
    expect(await page.content()).toContain("acknowledged");
    expect((await readView(query)).incidents[0]?.acknowledged).toBe(true);

    await Promise.all([
      page.waitForURL(url),
      page.getByRole("button", { name: "Stop all action" }).click(),
    ]);
    expect(await page.content()).toContain("Stopped from here");
    expect((await readView(query)).killSwitch).toBe("on");
    await page.close();
  });
});
