import { judgeHeartbeat, type CheckResult, type Site } from "@estate-monitor/core";
import { z } from "zod";

const TIMEOUT_MS = 15_000;
const MAX_BODY_BYTES = 64 * 1024;

/** What every check returns: a status and a reason we wrote ourselves. */
export type Outcome = Pick<CheckResult, "status" | "reason">;
const pass: Outcome = { status: "pass", reason: "ok" };
const fail = (reason: string): Outcome => ({ status: "fail", reason });

async function get(
  url: URL,
  headers: Record<string, string> = {},
  redirect: "follow" | "manual" = "follow",
) {
  return fetch(url, {
    redirect,
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { "user-agent": "estate-monitor", "cache-control": "no-cache", ...headers },
  });
}

const networkReason = (error: unknown) =>
  error instanceof DOMException && error.name === "TimeoutError" ? "timeout" : "unreachable";

/** Reads a small JSON body, refusing to buffer an unbounded one. */
async function readJson(response: Response): Promise<unknown> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const body = response.body as AsyncIterable<Uint8Array> | null;
  for await (const chunk of body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_BODY_BYTES) throw new Error("body too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export async function checkUptime(site: Site): Promise<Outcome> {
  const started = performance.now();
  try {
    const response = await get(new URL(site.uptime.static_path, site.url));
    await response.body?.cancel();
    if (!response.ok) return fail(`http-${String(response.status)}`);
    return performance.now() - started > site.uptime.max_latency_ms ? fail("slow") : pass;
  } catch (error) {
    return fail(networkReason(error));
  }
}

const healthSchema = z.object({ ok: z.boolean() });

/** Asks a site whether a form could deliver right now. Sends nothing (D-05). */
export async function checkConversion(
  site: Site,
  health: string,
  secret: string,
): Promise<Outcome> {
  try {
    // A redirect could carry the secret to another host, so it is refused.
    const headers = { authorization: `Bearer ${secret}` };
    const response = await get(new URL(health, site.url), headers, "manual");
    if (!response.ok) {
      await response.body?.cancel();
      return fail(`http-${String(response.status)}`);
    }
    const body = healthSchema.safeParse(await readJson(response).catch(() => undefined));
    if (!body.success) return fail("unreadable");
    return body.data.ok ? pass : fail("not-configured");
  } catch (error) {
    return fail(networkReason(error));
  }
}

const editionSchema = z.object({ publishDate: z.string() });

export async function checkHeartbeat(
  site: Site & { heartbeat: NonNullable<Site["heartbeat"]> },
  now: Date,
): Promise<Outcome> {
  const { latest_path, expected, grace_minutes } = site.heartbeat;
  try {
    const response = await get(new URL(latest_path, site.url));
    if (!response.ok) {
      await response.body?.cancel();
      return fail(`http-${String(response.status)}`);
    }
    const body = editionSchema.safeParse(await readJson(response).catch(() => undefined));
    const latest = body.success ? body.data.publishDate : undefined;
    const verdict = judgeHeartbeat({ cron: expected, graceMinutes: grace_minutes, latest, now });
    return verdict === "published" || verdict === "nothing-due" ? pass : fail(verdict);
  } catch (error) {
    return fail(networkReason(error));
  }
}
