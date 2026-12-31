import type { AuditRow, IncidentRow, Latest, View } from "./data.ts";

/** Every value is escaped: reasons and audit details can carry text from the sites being watched. */
export const escape = (value: string) =>
  value.replace(/[&<>"']/g, (c) => `&#${String(c.charCodeAt(0))};`);

const MINUTE = 60_000;

function when(at: Date | undefined, now: Date): string {
  if (!at || Number.isNaN(at.getTime())) return "never";
  const minutes = Math.round((now.getTime() - at.getTime()) / MINUTE);
  const ago =
    minutes < 1
      ? "just now"
      : minutes < 120
        ? `${String(minutes)} min ago`
        : minutes < 48 * 60
          ? `${String(Math.round(minutes / 60))} h ago`
          : `${String(Math.round(minutes / 1440))} days ago`;
  const stamp = `${at.toISOString().slice(0, 16).replace("T", " ")} UTC`;
  return `<time datetime="${at.toISOString()}" title="${stamp}">${ago}</time>`;
}

const badge = (status: string) =>
  `<span class="badge ${status === "pass" || status === "closed" ? "good" : "bad"}">${escape(status)}</span>`;

const table = (head: string[], rows: string[][], empty: string) =>
  rows.length === 0
    ? `<p class="muted">${empty}</p>`
    : `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows
        .map((cells) => `<tr>${cells.map((c) => `<td>${c}</td>`).join("")}</tr>`)
        .join("")}</tbody></table>`;

function sites(latest: Latest[], now: Date): string {
  const bySite = new Map<string, Latest[]>();
  for (const row of latest) bySite.set(row.site, [...(bySite.get(row.site) ?? []), row]);
  if (bySite.size === 0) return `<p class="muted">No checks have run yet.</p>`;
  return [...bySite]
    .map(([site, rows]) => {
      const failing = rows.filter((r) => r.status !== "pass").length;
      const summary = failing === 0 ? "all passing" : `${String(failing)} failing`;
      return `<h3>${escape(site)} <span class="muted">${summary}</span></h3>${table(
        ["Check", "Route", "Status", "Reason", "Last run"],
        rows.map((r) => [
          escape(r.check),
          `<code>${escape(r.route)}</code>`,
          badge(r.status),
          escape(r.reason),
          when(r.at, now),
        ]),
        "",
      )}`;
    })
    .join("");
}

/** A one-button form that posts a command back to this page. */
const button = (label: string, fields: Record<string, string>) =>
  `<form method="post" action="/">${Object.entries(fields)
    .map(([name, value]) => `<input type="hidden" name="${name}" value="${escape(value)}">`)
    .join("")}<button type="submit">${label}</button></form>`;

const acknowledge = (r: IncidentRow) =>
  r.status !== "open"
    ? ""
    : r.acknowledged
      ? `<span class="muted">acknowledged</span>`
      : button("Acknowledge", { command: "acknowledge", incident: String(r.id) });

const incidents = (rows: IncidentRow[], now: Date) =>
  table(
    ["Site", "Class", "Route", "Status", "Reason", "Opened", "Last seen", "Times", "Issue", ""],
    rows.map((r) => [
      escape(r.site),
      escape(r.cls),
      `<code>${escape(r.route)}</code>`,
      badge(r.status),
      escape(r.reason),
      when(r.openedAt, now),
      r.closedAt ? `closed ${when(r.closedAt, now)}` : when(r.lastSeenAt, now),
      String(r.timesOpened),
      r.issue === undefined ? "none" : `#${String(r.issue)}`,
      acknowledge(r),
    ]),
    "No open incidents, and none closed in the last 14 days.",
  );

const audit = (rows: AuditRow[], now: Date) =>
  table(
    ["When", "Action", "Site", "Detail"],
    rows.map((r) => [
      when(r.at, now),
      escape(r.action),
      escape(r.site ?? ""),
      `<code>${escape(r.detail.length > 240 ? `${r.detail.slice(0, 240)}…` : r.detail)}</code>`,
    ]),
    "Nothing recorded yet.",
  );

const STYLE = `
:root{color-scheme:light dark;--fg:#1b1b1f;--muted:#5f6068;--line:#d9d9de;--bg:#fff;--good:#1a7f37;--bad:#c62828;--warn:#9a6700}
@media (prefers-color-scheme:dark){:root{--fg:#e8e8ec;--muted:#a0a1aa;--line:#34353b;--bg:#141417;--good:#4ac26b;--bad:#ff6b6b;--warn:#e3b341}}
body{font:15px/1.5 system-ui,sans-serif;color:var(--fg);background:var(--bg);margin:0 auto;padding:24px;max-width:1200px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:32px 0 8px;border-bottom:1px solid var(--line);padding-bottom:4px}h3{font-size:15px;margin:16px 0 4px}
.muted{color:var(--muted);font-weight:normal}table{border-collapse:collapse;width:100%;font-size:14px}
th,td{text-align:left;padding:6px 10px 6px 0;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--muted);font-weight:600}
code{font:13px ui-monospace,monospace;word-break:break-all}.badge{font-weight:600}.good{color:var(--good)}.bad{color:var(--bad)}
.status{display:flex;gap:24px;flex-wrap:wrap;margin:8px 0}.warn{color:var(--warn);font-weight:600}
form{display:inline;margin:0}button{font:inherit;font-size:13px;padding:2px 10px;border:1px solid var(--line);border-radius:4px;background:transparent;color:var(--fg);cursor:pointer}
.stop button{border-color:var(--bad);color:var(--bad);font-weight:600}`;

export function renderPage(view: View, now: Date): string {
  const stale = !view.lastRun.tick || now.getTime() - view.lastRun.tick.getTime() > 35 * MINUTE;
  const kill =
    view.killSwitch === "off"
      ? `<span class="good">off</span>: acting up to each class's rung <span class="stop">${button(
          "Stop all action",
          { command: "stop" },
        )}</span>`
      : `<span class="warn">${view.killSwitch ?? "unreadable"}</span>: checks run, nothing acts${
          view.stoppedAt
            ? `. Stopped from here ${when(view.stoppedAt, now)}; only a change to the setting in the database restarts it`
            : ""
        }`;
  const open = view.incidents.filter((i) => i.status === "open").length;
  const failing = view.latest.filter((r) => r.status !== "pass").length;
  return `<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Estate monitor</title><style>${STYLE}</style></head>
<body>
<h1>Estate monitor</h1>
<div class="status">
<span>Checks: ${stale ? `<span class="warn">last ran ${when(view.lastRun.tick, now)}</span>` : when(view.lastRun.tick, now)}</span>
<span>Journeys: ${when(view.lastRun.journeys, now)}</span>
<span>Kill switch: ${kill}</span>
</div>
<p>${open === 0 ? "No open incidents." : `<span class="bad">${String(open)} open incident${open === 1 ? "" : "s"}.</span>`} ${failing === 0 ? "Every check passed its last run." : `${String(failing)} check${failing === 1 ? "" : "s"} failed their last run.`}</p>
<h2>Sites</h2>${sites(view.latest, now)}
<h2>Incidents</h2>${incidents(view.incidents, now)}
<h2>Ladder</h2>${table(
    ["Site", "Class", "Stored rung"],
    view.rungs.map((r) => [escape(r.site), escape(r.cls), String(r.rung)]),
    "No class has a stored rung, so each is at rung 1, capped by its site's policy.",
  )}
<h2>Visitors</h2><p class="muted">Not configured for any site yet (D-11).</p>
<h2>Audit log</h2>${audit(view.audit, now)}
<p class="muted">Rendered ${when(now, now)}. The dashboard can stop the system and acknowledge incidents. It can't restart anything or raise a rung.</p>
</body></html>`;
}
