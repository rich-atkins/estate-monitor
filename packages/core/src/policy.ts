import { z } from "zod";

export const INCIDENT_CLASSES = [
  "journey-failure",
  "runtime-error",
  "broken-link",
  "build-failure",
  "dependency-patch",
  "copy-typo",
  "pipeline-missed-run",
  "env-missing-in-prod",
  "rsc-boundary-error",
  "deploy-drift",
  "analytics-not-collecting",
  "mail-dns",
  "tls-expiry",
  "db-cold-start-timeout",
  "stale-server-action",
] as const;

export type IncidentClass = (typeof INCIDENT_CLASSES)[number];

/** The fix for these lies in a no-touch area or outside the repo, so policy can't raise them. */
export const PERMANENT_RUNG_1: ReadonlySet<IncidentClass> = new Set([
  "env-missing-in-prod",
  "mail-dns",
  "tls-expiry",
  "pipeline-missed-run",
  "deploy-drift",
]);

/** Rung 4 is deliberately not expressible in release 1. */
export const rungSchema = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
export type Rung = z.infer<typeof rungSchema>;

export const policySchema = z
  .strictObject({
    site: z.string().min(1),
    /** Upper bounds here are the system's hard limits. A policy can tighten them, never loosen them. */
    limits: z.strictObject({
      max_attempts: z.int().min(1).max(2),
      max_diff_lines: z.int().min(1).max(400),
      max_files: z.int().min(1).max(20),
      budget_usd_per_run: z.number().positive().max(5),
    }),
    classes: z.partialRecord(z.enum(INCIDENT_CLASSES), z.strictObject({ ceiling: rungSchema })),
    no_touch_extra: z.array(z.string().min(1)).default([]),
  })
  .superRefine((policy, ctx) => {
    for (const cls of PERMANENT_RUNG_1) {
      if ((policy.classes[cls]?.ceiling ?? 0) > 1) {
        ctx.addIssue({
          code: "custom",
          path: ["classes", cls, "ceiling"],
          message: `${cls} can never go above rung 1`,
        });
      }
    }
  });

export type Policy = z.infer<typeof policySchema>;
