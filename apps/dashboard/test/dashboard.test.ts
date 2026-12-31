import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { readView, type Query, type View } from "../src/data.ts";
import { dashboard } from "../src/handler.ts";
import { escape, renderPage } from "../src/page.ts";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const now = new Date("2026-03-05T12:00:00Z");

/** The real schema, seeded as the owner, then read as the dashboard's own role. */
async function seeded() {
  const db = new PGlite();
  await db.exec(read("db/001_init.sql"));
  await db.exec(read("db/002_dashboard.sql"));
  await db.exec(`
    insert into check_results (site, check_name, cls, route, status, reason, at) values
      ('site-a', 'uptime', 'journey-failure', '/about', 'fail', 'http-500', '2026-03-05T11:00:00Z'),
      ('site-a', 'uptime', 'journey-failure', '/about', 'pass', 'ok', '2026-03-05T11:45:00Z'),
      ('site-a', 'tls', 'tls-expiry', '/', 'fail', 'expires-soon', '2026-03-05T11:45:00Z');
    insert into incidents (fingerprint, site, check_name, cls, route, reason, status, opened_at, last_seen_at, issue_iid)
      values ('f', 'site-a', 'tls', 'tls-expiry', '/', 'expires-soon', 'open', now(), now(), 7);
    insert into audit_log (action, detail) values ('tick', '{"sites":1}');
    set role dashboard;`);
  const query: Query = async (text, params) =>
    (await db.query<Record<string, unknown>>(text, params)).rows;
  return query;
}

describe("readView", () => {
  it("reads everything it needs with the read-only role, keeping only each route's latest result", async () => {
    const view = await readView(await seeded());
    expect(view.killSwitch).toBe("on");
    expect(view.latest.map((r) => `${r.check} ${r.status}`)).toEqual(["tls fail", "uptime pass"]);
    expect(view.incidents).toMatchObject([{ cls: "tls-expiry", status: "open", issue: 7 }]);
    expect(view.lastRun.tick).toBeInstanceOf(Date);
    expect(view.audit[0]).toMatchObject({ action: "tick" });
  });
});

const empty: View = {
  killSwitch: "off",
  lastRun: { tick: new Date(now.getTime() - 5 * 60_000), journeys: undefined },
  latest: [],
  incidents: [],
  rungs: [],
  audit: [],
};

describe("renderPage", () => {
  it("escapes text that came from a watched site", () => {
    const hostile = '<script>alert("x")</script>';
    const html = renderPage(
      {
        ...empty,
        latest: [
          { site: "s", check: "uptime", route: "/", status: "fail", reason: hostile, at: now },
        ],
        audit: [{ at: now, action: "tick", site: undefined, detail: hostile }],
      },
      now,
    );
    expect(html).not.toContain("<script>");
    expect(html).toContain(escape(hostile));
  });

  it("warns when the checks have stopped running", () => {
    expect(renderPage(empty, now)).not.toContain('class="warn">last ran');
    const old = {
      ...empty,
      lastRun: { tick: new Date(now.getTime() - 40 * 60_000), journeys: undefined },
    };
    expect(renderPage(old, now)).toContain('class="warn">last ran');
  });

  it("treats an unreadable kill switch as on", () => {
    expect(renderPage({ ...empty, killSwitch: undefined }, now)).toContain(
      "unreadable</span>: checks run, nothing acts",
    );
  });
});

let server: Server | undefined;
afterEach(() => {
  server?.close();
});

async function serve(connect: () => Query) {
  const handle = dashboard(connect, () => now);
  const local = createServer((req, res) => {
    void handle(req, res);
  });
  server = local;
  await new Promise<void>((done) => local.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${String((local.address() as AddressInfo).port)}/`;
}

describe("dashboard handler", () => {
  it("serves the page with headers that allow no scripts, frames or forms", async () => {
    const url = await serve(() => () => Promise.resolve([]));
    const response = await fetch(url);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toContain("<h1>Estate monitor</h1>");
  });

  it("refuses anything but reading", async () => {
    const url = await serve(() => () => Promise.resolve([]));
    expect((await fetch(url, { method: "POST" })).status).toBe(405);
  });

  it("keeps database errors out of the page", async () => {
    const url = await serve(() => () => Promise.reject(new Error("password for site-a failed")));
    const response = await fetch(url);
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("site-a");
  });
});
