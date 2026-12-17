import type { Journey, Outcome } from "@estate-monitor/checks";
import type { Sandbox } from "@vercel/sandbox";
import { z } from "zod";

/** Filled in by build.mjs. */
declare const __JOURNEY_RUNNER__: string;
declare const __PLAYWRIGHT_VERSION__: string;

const DIR = "/srv/journeys";
const BROWSERS = `${DIR}/browsers`;
const MINUTE = 60_000;

/** The page could influence what comes back, so only reasons we wrote ourselves are accepted. */
const resultSchema = z.union([
  z.strictObject({ status: z.literal("pass"), reason: z.literal("ok") }),
  z.strictObject({
    status: z.literal("fail"),
    reason: z.string().regex(/^(http-[1-5]\d\d|timeout|unreachable|blank|no-form|not-submitted)$/),
  }),
  z.strictObject({ blocked: z.literal(true) }),
]);

/** Throws when the result says nothing about the site, so our own faults never become incidents. */
export function readResult(output: string): Outcome {
  let json: unknown;
  try {
    json = JSON.parse(output);
  } catch {
    throw new Error("The browser gave no result");
  }
  const result = resultSchema.safeParse(json);
  if (!result.success) throw new Error("The browser gave an unexpected result");
  if ("blocked" in result.data) throw new Error("The site's bot protection blocked the browser");
  return result.data;
}

export interface BrowserBox {
  /** "built" means this run was spent installing the browser, so journeys wait for the next one. */
  prepare(): Promise<"ready" | "built">;
  walk(journey: Journey): Promise<Outcome>;
  /** Throws the prepared copy away, so the next run builds a new one. */
  reset(): Promise<void>;
}

const INSTALL = (version: string) => `set -eu
sudo mkdir -p ${DIR}
sudo chown "$(id -u)" ${DIR}
cd ${DIR}
npm init -y >/dev/null
npm install --no-audit --no-fund --save-exact playwright-core@${version}
npx playwright-core install --with-deps --only-shell chromium`;

/**
 * Keeps one prepared sandbox with a browser in it. Each journey gets its own throwaway copy that can
 * reach that one site and nothing else. No copy ever holds a credential.
 */
export function browserBox(
  sdk: Pick<typeof Sandbox, "getOrCreate" | "fork">,
  now: Date,
  build = { runner: __JOURNEY_RUNNER__, version: __PLAYWRIGHT_VERSION__ },
): BrowserBox {
  // The month is in the name, so the operating system and browser are rebuilt at least that often.
  const month = now.toISOString().slice(0, 7);
  const name = `journeys-${build.version}-${month}`.replaceAll(".", "-");
  const env = { PLAYWRIGHT_BROWSERS_PATH: BROWSERS };

  const base = async () => {
    let built = false;
    const sandbox = await sdk.getOrCreate({
      name,
      region: "lhr1",
      timeout: 5 * MINUTE,
      keepLastSnapshots: { count: 1 },
      onCreate: async (fresh) => {
        built = true;
        const install = await fresh
          .runCommand({
            cmd: "sh",
            args: ["-c", INSTALL(build.version)],
            env,
            timeoutMs: 4 * MINUTE,
          })
          .catch(() => undefined);
        if (install?.exitCode === 0) return;
        await fresh.delete();
        throw new Error("The browser could not be installed");
      },
    });
    return { sandbox, built };
  };

  return {
    async prepare() {
      const { sandbox, built } = await base();
      if (built) {
        await sandbox.stop();
        return "built";
      }
      if (sandbox.currentSnapshotId) return "ready";
      // An earlier build was cut off part-way.
      await sandbox.delete();
      throw new Error("The prepared browser was incomplete and has been removed");
    },

    async walk(journey) {
      const copy = await sdk.fork({
        sourceSandbox: name,
        persistent: false,
        timeout: 2 * MINUTE,
        networkPolicy: { allow: [new URL(journey.url).hostname] },
      });
      try {
        await copy.writeFiles([{ path: `${DIR}/run.mjs`, content: build.runner }]);
        const run = await copy.runCommand({
          cmd: "node",
          args: [`${DIR}/run.mjs`],
          cwd: DIR,
          env: { ...env, JOURNEY: JSON.stringify(journey) },
          timeoutMs: MINUTE,
        });
        return readResult(await run.stdout());
      } finally {
        // If this fails, the timeout above still ends it.
        await copy.delete().catch(() => undefined);
      }
    },

    async reset() {
      const { sandbox } = await base();
      await sandbox.delete({ deleteOrphanSnapshots: true });
    },
  };
}
