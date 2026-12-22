/** A push to the owner's phone. It never names a site, route or error: the topic can be read by anyone who knows it. */
export interface Push {
  message: string;
  priority: "default" | "high";
}

export type Notify = (push: Push) => Promise<void>;

/** ntfy topics are public to anyone who knows the name, so the name must be long and random. */
const TOPIC = /^[\w-]{32,64}$/;

/** Sends through ntfy.sh. With no topic set there is nothing to send to, and this returns undefined. */
export function ntfy(topic: string | undefined, dashboard: string | undefined): Notify | undefined {
  if (!topic) return undefined;
  return async ({ message, priority }) => {
    if (!TOPIC.test(topic)) throw new Error("NTFY_TOPIC must be 32 to 64 letters, digits, - or _");
    const headers: Record<string, string> = { title: "estate-monitor", priority };
    if (dashboard?.startsWith("https://")) headers["click"] = dashboard;
    const response = await fetch(`https://ntfy.sh/${topic}`, {
      method: "POST",
      body: message,
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    // The topic is a secret, so the message carries only the status.
    if (!response.ok) throw new Error(`ntfy failed: ${String(response.status)}`);
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** What to tell the owner after a tick, if anything. At most one push per run. */
export function pushFor(
  opened: number,
  problems: number,
  lastProblemPush: Date | undefined,
  now: Date,
): (Push & { kind: "incidents" | "problems" }) | undefined {
  if (opened > 0) {
    const what =
      opened === 1 ? "1 new or returning incident" : `${String(opened)} new or returning incidents`;
    return {
      kind: "incidents",
      priority: "high",
      message: `${what}. Details are on the dashboard.`,
    };
  }
  // Problems on our side can repeat every tick, so they are told at most once a day.
  const recent = lastProblemPush && now.getTime() - lastProblemPush.getTime() < DAY_MS;
  if (problems > 0 && !recent) {
    return {
      kind: "problems",
      priority: "default",
      message: "The controller hit a problem. Details are in its logs.",
    };
  }
  return undefined;
}
