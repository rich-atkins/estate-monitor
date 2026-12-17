import { endpoint } from "./endpoint.ts";
import { tick } from "./tick.ts";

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

export default endpoint({ lease: "tick", run: (deps) => tick(deps), done: checkIn });
