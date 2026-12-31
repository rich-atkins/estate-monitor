import {
  killSwitchState,
  rungSchema,
  type CheckName,
  type CheckResult,
  type IncidentClass,
  type LastRun,
  type Rung,
} from "@estate-monitor/core";

type Row = Record<string, unknown>;
export type Query = (text: string, params?: unknown[]) => Promise<Row[]>;

export interface Incident {
  id: number;
  status: "open" | "closed";
  openedAt: Date;
  closedAt: Date | undefined;
  issueIid: number | undefined;
}

const optionalDate = (value: unknown) =>
  value instanceof Date || typeof value === "string" ? new Date(value) : undefined;

const toIncident = (row: Row): Incident => ({
  id: Number(row["id"]),
  status: row["status"] === "open" ? "open" : "closed",
  openedAt: new Date(row["opened_at"] as string | Date),
  closedAt: row["closed_at"] ? new Date(row["closed_at"] as string | Date) : undefined,
  issueIid: row["issue_iid"] === null ? undefined : Number(row["issue_iid"]),
});

/** Every statement the controller runs. Each is safe to repeat or to run out of order with a retry. */
export class Store {
  readonly #query: Query;
  constructor(query: Query) {
    this.#query = query;
  }

  /** True if this holder now has the lease. An expired lease can be taken over. */
  async acquireLease(name: string, holder: string, seconds: number): Promise<boolean> {
    const rows = await this.#query(
      `insert into leases values ($1, $2, now() + make_interval(secs => $3))
       on conflict (name) do update set holder = excluded.holder, expires_at = excluded.expires_at
       where leases.expires_at < now() returning name`,
      [name, holder, seconds],
    );
    return rows.length === 1;
  }

  async releaseLease(name: string, holder: string): Promise<void> {
    await this.#query(
      `update leases set expires_at = '-infinity' where name = $1 and holder = $2`,
      [name, holder],
    );
  }

  /** The setting, unless the owner has pressed stop on the dashboard since it last changed. */
  async killSwitch(): Promise<"on" | "off" | undefined> {
    const [row] = await this.#query(
      `select value, changed_at,
              (select max(issued_at) from owner_commands where kind = 'stop') as stopped_at
       from settings where key = 'kill_switch'`,
    );
    if (!row) return undefined;
    return killSwitchState(
      row["value"],
      optionalDate(row["changed_at"]),
      optionalDate(row["stopped_at"]),
    );
  }

  /** A class with no row hasn't been moved yet, and every class starts at rung 1. */
  async storedRung(site: string, cls: IncidentClass): Promise<Rung | undefined> {
    const [row] = await this.#query(`select rung from class_state where site = $1 and cls = $2`, [
      site,
      cls,
    ]);
    return row ? rungSchema.safeParse(row["rung"]).data : 1;
  }

  /** When a check last ran on a site. It counts as failing if any of its routes failed that time. */
  async lastRun(site: string, check: CheckName): Promise<LastRun | undefined> {
    const [row] = await this.#query(
      `with latest as (
         select distinct on (route) at, status from check_results
         where site = $1 and check_name = $2
         order by route, at desc
       ), newest as (select max(at) as at from latest)
       select newest.at, bool_or(latest.status = 'fail') as failing
       from latest, newest where latest.at > newest.at - interval '10 minutes'
       group by newest.at`,
      [site, check],
    );
    if (!row) return undefined;
    return {
      at: new Date(row["at"] as string | Date),
      status: row["failing"] === false ? "pass" : "fail",
    };
  }

  async saveResult(r: CheckResult): Promise<void> {
    await this.#query(
      `insert into check_results (site, check_name, cls, route, status, reason, at)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [r.site, r.check, r.cls, r.route, r.status, r.reason, r.at.toISOString()],
    );
  }

  /** The newest results for one check on one route, enough to judge a run of failures. */
  async recentResults(r: CheckResult): Promise<CheckResult[]> {
    const rows = await this.#query(
      `select status, at from check_results
       where site = $1 and check_name = $2 and route = $3 order by at desc limit 10`,
      [r.site, r.check, r.route],
    );
    return rows.map((row) => ({
      ...r,
      status: row["status"] === "pass" ? "pass" : "fail",
      at: new Date(row["at"] as string | Date),
    }));
  }

  async incident(fingerprint: string): Promise<Incident | undefined> {
    const [row] = await this.#query(`select * from incidents where fingerprint = $1`, [
      fingerprint,
    ]);
    return row && toIncident(row);
  }

  async openIncidents(r: CheckResult): Promise<Incident[]> {
    const rows = await this.#query(
      `select * from incidents
       where status = 'open' and site = $1 and check_name = $2 and route = $3`,
      [r.site, r.check, r.route],
    );
    return rows.map(toIncident);
  }

  /**
   * Opens, reopens or refreshes an incident. One row per fingerprint, so a repeat can't duplicate.
   * `fresh` starts a new episode, which gets its own issue.
   */
  async saveIncident(fingerprint: string, r: CheckResult, fresh: boolean): Promise<Incident> {
    const [row] = await this.#query(
      `insert into incidents as i
         (fingerprint, site, check_name, cls, route, reason, status, opened_at, last_seen_at)
       values ($1, $2, $3, $4, $5, $6, 'open', $7, $7)
       on conflict (fingerprint) do update set
         reason = excluded.reason,
         last_seen_at = excluded.last_seen_at,
         times_opened = i.times_opened + (i.status = 'closed')::int,
         opened_at = case when i.status = 'closed' then excluded.opened_at else i.opened_at end,
         issue_iid = case when i.status = 'closed' and $8 then null else i.issue_iid end,
         status = 'open',
         closed_at = null
       returning *`,
      [fingerprint, r.site, r.check, r.cls, r.route, r.reason, r.at.toISOString(), fresh],
    );
    if (!row) throw new Error("incident was not saved");
    return toIncident(row);
  }

  async closeIncident(id: number, at: Date): Promise<void> {
    await this.#query(`update incidents set status = 'closed', closed_at = $2 where id = $1`, [
      id,
      at.toISOString(),
    ]);
  }

  async linkIssue(id: number, iid: number): Promise<void> {
    await this.#query(`update incidents set issue_iid = $2 where id = $1`, [id, iid]);
  }

  /** When the owner was last pushed about this kind of thing, from the audit log. */
  async lastPush(kind: string): Promise<Date | undefined> {
    const [row] = await this.#query(
      `select max((detail->>'at')::timestamptz) as at from audit_log where action = 'notified' and detail->>'kind' = $1`,
      [kind],
    );
    return row?.["at"] ? new Date(row["at"] as string) : undefined;
  }

  async audit(entry: {
    action: string;
    site?: string;
    configVersion?: string;
    detail?: object;
  }): Promise<void> {
    await this.#query(
      `insert into audit_log (action, site, config_version, detail) values ($1, $2, $3, $4)`,
      [
        entry.action,
        entry.site ?? null,
        entry.configVersion ?? null,
        JSON.stringify(entry.detail ?? {}),
      ],
    );
  }

  async prune(before: Date): Promise<void> {
    await this.#query(`delete from check_results where at < $1`, [before.toISOString()]);
  }
}
