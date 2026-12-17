import { z } from "zod";

const path = z.string().startsWith("/");
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "use lower-case letters, digits and hyphens");

/** A directory inside the repo: relative, no `..`, so it can safely bound what a patch may touch. */
const repoDir = z
  .string()
  .min(1)
  .refine((dir) => !dir.startsWith("/") && !dir.includes("\\"), "must be a relative POSIX path")
  .refine((dir) => !dir.split("/").includes(".."), "must not contain '..'");

export const siteSchema = z.strictObject({
  id: slug,
  name: z.string().min(1),
  url: z.url({ protocol: /^https$/ }),
  repo: z.strictObject({
    provider: z.literal("gitlab"),
    project: z.string().regex(/^[\w.-]+(\/[\w.-]+)+$/, "use the full group/project path"),
    app_dir: repoDir,
    integration_branch: z.string().min(1).default("dev"),
    production_branch: z.string().min(1).default("main"),
  }),
  uptime: z.strictObject({
    /** Must be a static route: frequent probes can keep a scale-to-zero database awake. */
    static_path: path,
    max_latency_ms: z.int().positive().default(5000),
  }),
  /** Routes where a failure loses a user. These outrank every other error. */
  conversion_paths: z
    .array(
      z.strictObject({
        name: slug,
        page: path,
        health: path.optional(),
        /** Path the page's form posts to. The browser journey fills the form in but never sends it. */
        submits: path.optional(),
      }),
    )
    .default([]),
  heartbeat: z
    .strictObject({
      latest_path: path,
      /** Five-field cron, UTC. */
      expected: z.string().regex(/^\S+( \S+){4}$/, "use a five-field cron expression"),
      grace_minutes: z.int().positive(),
    })
    .optional(),
  mail_domain: z.string().min(1).optional(),
  deploy_drift_days: z.int().positive().default(30),
  analytics: z.enum(["ga4", "vercel", "none"]).default("none"),
});

export type Site = z.infer<typeof siteSchema>;
