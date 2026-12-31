import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { GitLab } from "@estate-monitor/providers";
import { neon } from "@neondatabase/serverless";
import { ntfy } from "./notify.ts";
import { Store } from "./store.ts";
import type { TickDeps, TickSummary } from "./tick.ts";

/** Longer than the function may run, so a live run never loses its lease. */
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

interface Endpoint {
  /** One lease per endpoint, so a slow browser run never holds up the uptime checks. */
  lease: string;
  run: (deps: TickDeps) => Promise<TickSummary | undefined>;
  done?: (status: "ok" | "error") => Promise<void>;
}

/** A scheduled endpoint: checks the caller, takes the lease and gives nothing away in its reply. */
export function endpoint({ lease, run, done }: Endpoint) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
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
      if (!(await store.acquireLease(lease, holder, LEASE_SECONDS))) {
        send(200, { ok: true, skipped: "another run is in progress" });
        return;
      }
      try {
        const summary = await run({
          store,
          git: new GitLab(required("GITLAB_TOKEN")),
          configProject: required("CONFIG_PROJECT"),
          healthSecret: process.env["HEALTH_SECRET"],
          notify: ntfy(process.env["NTFY_TOPIC"], process.env["DASHBOARD_URL"]),
          now: () => new Date(),
          sleep: async (ms) => {
            await sleep(ms);
          },
        });
        if (!summary) {
          send(200, { ok: true });
          return;
        }
        // Details can name sites, so they go to the private log and never into the response.
        for (const problem of summary.problems) console.error(problem);
        const ok = summary.problems.length === 0;
        await done?.(ok ? "ok" : "error");
        const { sites, checks, failing, problems } = summary;
        send(200, { ok, sites, checks, failing, problems: problems.length });
      } finally {
        await store.releaseLease(lease, holder);
      }
    } catch (error) {
      console.error(error);
      await done?.("error");
      if (!res.headersSent) send(500, { ok: false });
    }
  };
}
