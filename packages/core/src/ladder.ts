import type { IncidentClass, Policy, Rung } from "./policy.ts";

/** What each action needs. The controller asks `may()` before every one of them. */
export const ACTION_RUNG = {
  record: 0,
  "open-issue": 1,
  "open-merge-request": 2,
  "merge-to-integration": 3,
} as const satisfies Record<string, Rung>;

export type Action = keyof typeof ACTION_RUNG;

/**
 * Everything that limits autonomy, as read at the moment of acting.
 * `undefined` means "could not be read", which is never the same as "no limit".
 */
export interface Authority {
  policy: Policy | undefined;
  /** Rung held in the state store. Demotion lowers this without a policy change. */
  storedRung: Rung | undefined;
  killSwitch: "on" | "off" | undefined;
}

/** The lower of the owner's ceiling and the stored rung. Fails closed to 0. */
export function effectiveRung(cls: IncidentClass, authority: Authority): Rung {
  const { policy, storedRung, killSwitch } = authority;
  if (killSwitch !== "off" || policy === undefined || storedRung === undefined) return 0;
  const ceiling = policy.classes[cls]?.ceiling ?? 0;
  return storedRung < ceiling ? storedRung : ceiling;
}

export function may(action: Action, cls: IncidentClass, authority: Authority): boolean {
  return ACTION_RUNG[action] <= effectiveRung(cls, authority);
}

const valid = (at: Date | undefined): at is Date => at !== undefined && !Number.isNaN(at.getTime());

/**
 * The kill switch as it stands. The database setting is the master switch, and only the database
 * owner can change it. A stop from the dashboard holds until the owner next changes that setting,
 * so the dashboard can stop the system but never restart it. Anything unreadable counts as on.
 */
export function killSwitchState(
  setting: unknown,
  settingChangedAt: Date | undefined,
  lastStop: Date | undefined,
): "on" | "off" | undefined {
  if (setting !== "on" && setting !== "off") return undefined;
  if (setting === "on") return "on";
  if (lastStop === undefined) return "off";
  if (!valid(lastStop) || !valid(settingChangedAt)) return "on";
  return lastStop.getTime() >= settingChangedAt.getTime() ? "on" : "off";
}
