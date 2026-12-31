// Only the ladder, which has no dependencies, so the dashboard doesn't bundle the parsers.
import { killSwitchState } from "@estate-monitor/core/ladder";

export type Row = Record<string, unknown>;
export type Query = (text: string, params?: unknown[]) => Promise<Row[]>;

export interface Latest {
  site: string;
  check: string;
  route: string;
  status: string;
  reason: string;
  at: Date;
}

export interface IncidentRow {
  id: number;
  site: string;
  check: string;
  cls: string;
  route: string;
  reason: string;
  status: string;
  openedAt: Date;
  lastSeenAt: Date;
  closedAt: Date | undefined;
  timesOpened: number;
  issue: number | undefined;
  /** The owner acknowledged it since it last opened. */
  acknowledged: boolean;
}

export interface AuditRow {
  at: Date;
  action: string;
  site: string | undefined;
  detail: string;
}

export interface View {
  killSwitch: "on" | "off" | undefined;
  /** When the owner last pressed stop, if that is what keeps the kill switch on. */
  stoppedAt: Date | undefined;
  lastRun: { tick: Date | undefined; journeys: Date | undefined };
  latest: Latest[];
  incidents: IncidentRow[];
  rungs: { site: string; cls: string; rung: number }[];
  audit: AuditRow[];
}

const text = (value: unknown) =>
  typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
const date = (value: unknown) =>
  value instanceof Date ? value : new Date(typeof value === "string" ? value : Number.NaN);
const optionalDate = (value: unknown) => (value == null ? undefined : date(value));

/** Everything the page shows, read with the dashboard's own role. */
export async function readView(query: Query): Promise<View> {
  const [settings, runs, latest, incidents, rungs, audit] = await Promise.all([
    query(
      `select value, changed_at,
              (select max(issued_at) from owner_commands where kind = 'stop') as stopped_at
       from settings where key = 'kill_switch'`,
    ),
    query(
      `select action, max(at) as at from audit_log where action in ('tick', 'journeys') group by action`,
    ),
    query(
      `select distinct on (site, check_name, route) site, check_name, route, status, reason, at
       from check_results order by site, check_name, route, at desc`,
    ),
    query(
      `select id, site, check_name, cls, route, reason, status, opened_at, last_seen_at, closed_at,
              times_opened, issue_iid,
              exists (select 1 from owner_commands c where c.kind = 'acknowledge'
                      and c.incident_id = incidents.id and c.issued_at >= incidents.opened_at)
                as acknowledged
       from incidents where status = 'open' or closed_at > now() - interval '14 days'
       order by status desc, last_seen_at desc limit 50`,
    ),
    query(`select site, cls, rung from class_state order by site, cls`),
    query(`select at, action, site, detail from audit_log order by id desc limit 40`),
  ]);
  const runAt = (action: string) =>
    optionalDate(runs.find((row) => row["action"] === action)?.["at"]);
  const setting = settings[0];
  const changedAt = optionalDate(setting?.["changed_at"]);
  const stoppedAt = optionalDate(setting?.["stopped_at"]);
  const killSwitch = setting ? killSwitchState(setting["value"], changedAt, stoppedAt) : undefined;
  return {
    killSwitch,
    stoppedAt: killSwitch === "on" && setting?.["value"] === "off" ? stoppedAt : undefined,
    lastRun: { tick: runAt("tick"), journeys: runAt("journeys") },
    latest: latest.map((row) => ({
      site: text(row["site"]),
      check: text(row["check_name"]),
      route: text(row["route"]),
      status: text(row["status"]),
      reason: text(row["reason"]),
      at: date(row["at"]),
    })),
    incidents: incidents.map((row) => ({
      id: Number(row["id"]),
      site: text(row["site"]),
      check: text(row["check_name"]),
      cls: text(row["cls"]),
      route: text(row["route"]),
      reason: text(row["reason"]),
      status: text(row["status"]),
      openedAt: date(row["opened_at"]),
      lastSeenAt: date(row["last_seen_at"]),
      closedAt: optionalDate(row["closed_at"]),
      timesOpened: Number(row["times_opened"]),
      issue: row["issue_iid"] == null ? undefined : Number(row["issue_iid"]),
      acknowledged: row["acknowledged"] === true,
    })),
    rungs: rungs.map((row) => ({
      site: text(row["site"]),
      cls: text(row["cls"]),
      rung: Number(row["rung"]),
    })),
    audit: audit.map((row) => ({
      at: date(row["at"]),
      action: text(row["action"]),
      site: row["site"] == null ? undefined : text(row["site"]),
      detail: typeof row["detail"] === "string" ? row["detail"] : JSON.stringify(row["detail"]),
    })),
  };
}

export type Command = { kind: "stop" } | { kind: "acknowledge"; incident: number };

/** Reads a submitted form. Anything else is refused, so the database only sees these two shapes. */
export function parseCommand(body: string): Command | undefined {
  const form = new URLSearchParams(body);
  const kind = form.get("command");
  if (kind === "stop" && !form.has("incident")) return { kind };
  const incident = form.get("incident") ?? "";
  if (kind === "acknowledge" && /^[1-9]\d{0,14}$/.test(incident)) {
    return { kind, incident: Number(incident) };
  }
  return undefined;
}

export async function saveCommand(query: Query, command: Command): Promise<void> {
  await (command.kind === "stop"
    ? query(`insert into owner_commands (kind) values ('stop')`)
    : query(`insert into owner_commands (kind, incident_id) values ('acknowledge', $1)`, [
        command.incident,
      ]));
}
