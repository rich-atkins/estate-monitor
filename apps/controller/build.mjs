// Writes Vercel's Build Output format: one bundled function and its schedule.
import { mkdir, rm, writeFile } from "node:fs/promises";
import { build } from "esbuild";

const out = new URL(".vercel/output/", import.meta.url);
const fn = new URL("functions/api/tick.func/", out);
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

await rm(out, { recursive: true, force: true });
await mkdir(fn, { recursive: true });
await build({
  entryPoints: [new URL("src/handler.ts", import.meta.url).pathname],
  outfile: new URL("index.mjs", fn).pathname,
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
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
await writeFile(
  new URL("config.json", out),
  json({ version: 3, crons: [{ path: "/api/tick", schedule: "*/15 * * * *" }] }),
);
