import { randomUUID, timingSafeEqual, createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { GitLab } from "@estate-monitor/providers";
import { neon } from "@neondatabase/serverless";
import { Store } from "./store.ts";
import { tick } from "./tick.ts";

/** Longer than the function may run, so a live tick never loses its lease. */
const LEASE_SECONDS = 600;

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const digest = (text: string) => createHash("sha256").update(text).digest();

export function isAuthorised(header: string | undefined, secret: string | undefined): boolean {
  // Without this, an unset secret would accept the literal header "Bearer undefined".
  if (!secret || secret.length < 16 || !header) return false;
  return timingSafeEqual(digest(header), digest(`Bearer ${secret}`));
}

/** Tells the outside monitor we ran. If these stop, it emails the owner. */
async function checkIn(status: "ok" | "error"): Promise<void> {
  const url = process.env["SENTRY_CRON_URL"];
  if (!url) return;
  try {
    const target = new URL(url);
    target.searchParams.set("status", status);
    await fetch(target, { signal: AbortSignal.timeout(5000) });
  } catch {
    console.error("cron check-in failed");
  }
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const send = (status: number, body: object) => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  };
  if (!isAuthorised(req.headers.authorization, process.env["CRON_SECRET"])) {
    send(401, { ok: false });
    return;
  }
  try {
    const sql = neon(required("DATABASE_URL"));
    const store = new Store((text, params) => sql.query(text, params));
    const holder = randomUUID();
    if (!(await store.acquireLease("tick", holder, LEASE_SECONDS))) {
      send(200, { ok: true, skipped: "another tick is running" });
      return;
    }
    try {
      const summary = await tick({
        store,
        git: new GitLab(required("GITLAB_TOKEN")),
        configProject: required("CONFIG_PROJECT"),
        healthSecret: process.env["HEALTH_SECRET"],
        now: () => new Date(),
        sleep: async (ms) => {
          await sleep(ms);
        },
      });
      // Details can name sites, so they go to the private log and never into the response.
      for (const problem of summary.problems) console.error(problem);
      const ok = summary.problems.length === 0;
      await checkIn(ok ? "ok" : "error");
      const { sites, checks, failing, problems } = summary;
      send(200, { ok, sites, checks, failing, problems: problems.length });
    } finally {
      await store.releaseLease("tick", holder);
    }
  } catch (error) {
    console.error(error);
    await checkIn("error");
    if (!res.headersSent) send(500, { ok: false });
  }
}
