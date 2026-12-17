// Writes Vercel's Build Output format: one bundled function per endpoint, and their schedules.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { build } from "esbuild";

const CRONS = [
  { name: "tick", entry: "src/handler.ts", schedule: "*/15 * * * *" },
  // Hourly, but each site is only due every three hours, or hourly while something is failing.
  { name: "journeys", entry: "src/journeys.ts", schedule: "7 * * * *" },
];

const here = (path) => new URL(path, import.meta.url);
const out = here(".vercel/output/");
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const options = { bundle: true, platform: "node", target: "node24", format: "esm" };

await rm(out, { recursive: true, force: true });

// The browser script runs in the sandbox, so it travels inside the function as text.
const runner = await build({
  ...options,
  entryPoints: [here("src/journey-runner.ts").pathname],
  external: ["playwright-core"],
  write: false,
});
const playwright = JSON.parse(await readFile(here("node_modules/playwright-core/package.json")));

for (const { name, entry } of CRONS) {
  const fn = new URL(`functions/api/${name}.func/`, out);
  await mkdir(fn, { recursive: true });
  await build({
    ...options,
    entryPoints: [here(entry).pathname],
    outfile: new URL("index.mjs", fn).pathname,
    define: {
      __JOURNEY_RUNNER__: JSON.stringify(runner.outputFiles[0].text),
      __PLAYWRIGHT_VERSION__: JSON.stringify(playwright.version),
    },
    // Some dependencies still call require().
    banner: {
      js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
    },
  });
  await writeFile(
    new URL(".vc-config.json", fn),
    json({
      runtime: "nodejs24.x",
      handler: "index.mjs",
      launcherType: "Nodejs",
      maxDuration: 300,
      regions: ["lhr1"],
    }),
  );
}
await writeFile(
  new URL("config.json", out),
  json({
    version: 3,
    crons: CRONS.map(({ name, schedule }) => ({ path: `/api/${name}`, schedule })),
  }),
);
