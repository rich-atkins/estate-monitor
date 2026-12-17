import type { CheckResult } from "@estate-monitor/core";
import type { Incident } from "./store.ts";

/** Plain-English reasons. Every reason is one of our own words, never text from a site. */
const REASONS: Record<string, string> = {
  timeout: "The request timed out.",
  unreachable: "The site could not be reached.",
  slow: "The page loaded, but slower than its limit.",
  unreadable: "The response was not in the expected format.",
  "not-configured": "The site says this form could not deliver a message right now.",
  missed: "The scheduled edition has not been published.",
  expired: "The certificate has expired.",
  "expires-soon": "The certificate expires in under 14 days and has not been renewed.",
  "handshake-failed": "A secure connection could not be made.",
  "spf-missing": "The domain has no SPF record.",
  "spf-duplicate": "The domain has more than one SPF record, so receivers may ignore both.",
  "dmarc-missing": "The domain has no DMARC record.",
  "lookup-failed": "The DNS lookup failed.",
  blank: "The page opened in a browser, but its main heading never appeared.",
  "no-form": "The page opened in a browser, but its form never appeared.",
  "not-submitted":
    "A browser filled in the form and pressed the button, but nothing was submitted.",
};

const explain = (reason: string) =>
  REASONS[reason] ?? `The server answered with \`${reason.replace(/[^\w-]/g, "")}\`.`;

/** Names the episode, so a retry after a crash finds the issue it already opened. */
export const markerFor = (incident: Incident) =>
  `estate-monitor-incident-${String(incident.id)}-${String(incident.openedAt.getTime())}`;

export function renderIssue(incident: Incident, r: CheckResult) {
  return {
    title: `[${r.cls}] ${r.check} failing on ${r.route}`,
    body: [
      explain(r.reason),
      "",
      `- **Check:** ${r.check}`,
      `- **Route:** \`${r.route}\``,
      `- **First seen:** ${incident.openedAt.toISOString()}`,
      "- **Confirmed by:** at least two failures a minute or more apart",
      "",
      "Opened automatically. A comment is added here if it recovers or comes back.",
      "",
      `\`${markerFor(incident)}\``,
    ].join("\n"),
  };
}

export const renderRecovered = (at: Date) =>
  `The check passed again at ${at.toISOString()}. Close this issue if nothing else is needed.`;

export const renderReturned = (r: CheckResult) =>
  `This is happening again. ${explain(r.reason)} Seen at ${r.at.toISOString()}.`;
