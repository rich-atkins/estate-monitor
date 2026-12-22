// Writes Vercel's Build Output format: one function that renders the dashboard, served at `/`.
import { mkdir, rm, writeFile } from "node:fs/promises";
import { build } from "esbuild";

const here = (path) => new URL(path, import.meta.url);
const out = here(".vercel/output/");
const fn = new URL("functions/dashboard.func/", out);
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

await rm(out, { recursive: true, force: true });
await mkdir(fn, { recursive: true });
await build({
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  entryPoints: [here("src/handler.ts").pathname],
  outfile: new URL("index.mjs", fn).pathname,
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
    maxDuration: 30,
    regions: ["lhr1"],
  }),
);
await writeFile(
  new URL("config.json", out),
  json({ version: 3, routes: [{ src: "^/$", dest: "/dashboard" }] }),
);
