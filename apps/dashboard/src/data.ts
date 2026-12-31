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
}

export interface AuditRow {
  at: Date;
  action: string;
  site: string | undefined;
  detail: string;
}

export interface View {
  killSwitch: string | undefined;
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

/** Everything the page shows, read with the dashboard's read-only role. */
export async function readView(query: Query): Promise<View> {
  const [settings, runs, latest, incidents, rungs, audit] = await Promise.all([
    query(`select value from settings where key = 'kill_switch'`),
    query(
      `select action, max(at) as at from audit_log where action in ('tick', 'journeys') group by action`,
    ),
    query(
      `select distinct on (site, check_name, route) site, check_name, route, status, reason, at
       from check_results order by site, check_name, route, at desc`,
    ),
    query(
      `select site, check_name, cls, route, reason, status, opened_at, last_seen_at, closed_at,
              times_opened, issue_iid
       from incidents where status = 'open' or closed_at > now() - interval '14 days'
       order by status desc, last_seen_at desc limit 50`,
    ),
    query(`select site, cls, rung from class_state order by site, cls`),
    query(`select at, action, site, detail from audit_log order by id desc limit 40`),
  ]);
  const runAt = (action: string) =>
    optionalDate(runs.find((row) => row["action"] === action)?.["at"]);
  return {
    killSwitch: settings[0] ? text(settings[0]["value"]) : undefined,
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
