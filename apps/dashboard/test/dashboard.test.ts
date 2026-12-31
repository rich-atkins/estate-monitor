import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { parseCommand, readView, type IncidentRow, type Query, type View } from "../src/data.ts";
import { dashboard } from "../src/handler.ts";
import { escape, renderPage } from "../src/page.ts";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const now = new Date("2026-03-05T12:00:00Z");

/** The real schema, seeded as the owner, then read as the dashboard's own role. */
async function seeded(extra = "") {
  const db = new PGlite();
  for (const file of ["db/001_init.sql", "db/002_dashboard.sql", "db/003_owner_commands.sql"]) {
    await db.exec(read(file));
  }
  await db.exec(`
    insert into check_results (site, check_name, cls, route, status, reason, at) values
      ('site-a', 'uptime', 'journey-failure', '/about', 'fail', 'http-500', '2026-03-05T11:00:00Z'),
      ('site-a', 'uptime', 'journey-failure', '/about', 'pass', 'ok', '2026-03-05T11:45:00Z'),
      ('site-a', 'tls', 'tls-expiry', '/', 'fail', 'expires-soon', '2026-03-05T11:45:00Z');
    insert into incidents (fingerprint, site, check_name, cls, route, reason, status, opened_at, last_seen_at, issue_iid)
      values ('f', 'site-a', 'tls', 'tls-expiry', '/', 'expires-soon', 'open', now(), now(), 7);
    insert into audit_log (action, detail) values ('tick', '{"sites":1}');
    ${extra}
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
    expect(view.stoppedAt).toBeUndefined();
  });

  it("shows a stop from the dashboard as on, until the owner next changes the setting", async () => {
    const query = await seeded("update settings set value = 'off';");
    expect((await readView(query)).killSwitch).toBe("off");
    await query(`insert into owner_commands (kind) values ('stop')`);
    const view = await readView(query);
    expect(view.killSwitch).toBe("on");
    expect(view.stoppedAt).toBeInstanceOf(Date);
  });

  it("marks an incident acknowledged until it next opens", async () => {
    const query = await seeded();
    expect((await readView(query)).incidents[0]?.acknowledged).toBe(false);
    await query(`insert into owner_commands (kind, incident_id) values ('acknowledge', 1)`);
    expect((await readView(query)).incidents[0]?.acknowledged).toBe(true);
  });
});

describe("parseCommand", () => {
  it.each([
    ["command=stop", { kind: "stop" }],
    ["command=acknowledge&incident=12", { kind: "acknowledge", incident: 12 }],
  ])("reads %s", (body, command) => {
    expect(parseCommand(body)).toEqual(command);
  });

  it.each([
    "",
    "command=resume",
    "command=stop&incident=1",
    "command=acknowledge",
    "command=acknowledge&incident=0",
    "command=acknowledge&incident=-1",
    "command=acknowledge&incident=1;drop table incidents",
    "command=acknowledge&incident=99999999999999999999",
  ])("refuses %j", (body) => {
    expect(parseCommand(body)).toBeUndefined();
  });
});

const empty: View = {
  killSwitch: "off",
  stoppedAt: undefined,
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

  it("offers stop only while the system can act", () => {
    expect(renderPage(empty, now)).toContain('name="command" value="stop"');
    expect(renderPage({ ...empty, killSwitch: "on" }, now)).not.toContain('value="stop"');
    expect(renderPage({ ...empty, killSwitch: undefined }, now)).not.toContain('value="stop"');
  });

  it("offers acknowledge on open incidents that haven't been acknowledged", () => {
    const incident: IncidentRow = {
      id: 4,
      site: "s",
      check: "uptime",
      cls: "journey-failure",
      route: "/",
      reason: "http-500",
      status: "open",
      openedAt: now,
      lastSeenAt: now,
      closedAt: undefined,
      timesOpened: 1,
      issue: undefined,
      acknowledged: false,
    };
    const html = (i: IncidentRow) => renderPage({ ...empty, incidents: [i] }, now);
    expect(html(incident)).toContain('name="incident" value="4"');
    expect(html({ ...incident, acknowledged: true })).not.toContain('name="incident"');
    expect(html({ ...incident, status: "closed", closedAt: now })).not.toContain('name="incident"');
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
  it("serves the page with headers that allow no scripts or frames, and forms only to itself", async () => {
    const url = await serve(() => () => Promise.resolve([]));
    const response = await fetch(url);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(response.headers.get("content-security-policy")).toContain("form-action 'self'");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toContain("<h1>Estate monitor</h1>");
  });

  it("refuses methods other than reading and commands", async () => {
    const url = await serve(() => () => Promise.resolve([]));
    expect((await fetch(url, { method: "PUT" })).status).toBe(405);
    expect((await fetch(url, { method: "DELETE" })).status).toBe(405);
  });

  const post = (url: string, body: string, headers: Record<string, string>) =>
    fetch(url, {
      method: "POST",
      body,
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    });
  const sameSite = (url: string) => ({
    origin: new URL(url).origin,
    "sec-fetch-site": "same-origin",
  });

  it("saves a command from its own page with the dashboard's role, then goes back to the page", async () => {
    const query = await seeded("update settings set value = 'off';");
    const url = await serve(() => query);
    const response = await post(url, "command=stop", sameSite(url));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/");
    expect((await readView(query)).killSwitch).toBe("on");
  });

  it.each([
    ["no origin headers", {}],
    ["no fetch metadata", { origin: "ORIGIN" }],
    ["another site", { origin: "https://elsewhere.example", "sec-fetch-site": "cross-site" }],
    [
      "another site claiming same-origin",
      { origin: "https://elsewhere.example", "sec-fetch-site": "same-origin" },
    ],
    ["a sibling subdomain", { origin: "ORIGIN", "sec-fetch-site": "same-site" }],
  ])("refuses a command with %s", async (_, headers: Record<string, string>) => {
    const saved: string[] = [];
    const url = await serve(() => (text) => {
      saved.push(text);
      return Promise.resolve([]);
    });
    const origin = new URL(url).origin;
    const fixed = Object.fromEntries(
      Object.entries(headers).map(([k, v]) => [k, v === "ORIGIN" ? origin : v]),
    );
    expect((await post(url, "command=stop", fixed)).status).toBe(403);
    expect(saved).toEqual([]);
  });

  it.each([
    ["an unknown command", "command=resume", "application/x-www-form-urlencoded"],
    [
      "an oversized body",
      `command=stop&x=${"a".repeat(2000)}`,
      "application/x-www-form-urlencoded",
    ],
    ["the wrong content type", "command=stop", "text/plain"],
  ])("refuses %s", async (_, body, type) => {
    const saved: string[] = [];
    const url = await serve(() => (text) => {
      saved.push(text);
      return Promise.resolve([]);
    });
    expect((await post(url, body, { ...sameSite(url), "content-type": type })).status).toBe(400);
    expect(saved).toEqual([]);
  });

  it("keeps database errors out of the page", async () => {
    const url = await serve(() => () => Promise.reject(new Error("password for site-a failed")));
    const response = await fetch(url);
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("site-a");
  });
});
