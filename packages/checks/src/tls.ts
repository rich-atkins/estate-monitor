import { connect } from "node:tls";
import type { Outcome } from "./http.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const WARN_DAYS = 14;

export function judgeExpiry(validTo: Date, now: Date): Outcome {
  const days = (validTo.getTime() - now.getTime()) / DAY_MS;
  if (Number.isNaN(days)) return { status: "fail", reason: "unreadable" };
  if (days <= 0) return { status: "fail", reason: "expired" };
  return days < WARN_DAYS
    ? { status: "fail", reason: "expires-soon" }
    : { status: "pass", reason: "ok" };
}

/** Checks the served certificate. An untrusted or mismatched one fails the handshake. */
export function checkTls(url: string, now: Date, timeoutMs = 10_000): Promise<Outcome> {
  const { hostname, port } = new URL(url);
  return new Promise((resolve) => {
    const socket = connect({
      host: hostname,
      port: port ? Number(port) : 443,
      servername: hostname,
      timeout: timeoutMs,
    });
    const finish = (outcome: Outcome) => {
      socket.destroy();
      resolve(outcome);
    };
    socket.once("secureConnect", () => {
      finish(judgeExpiry(new Date(socket.getPeerCertificate().valid_to), now));
    });
    socket.once("timeout", () => {
      finish({ status: "fail", reason: "timeout" });
    });
    socket.once("error", (error: NodeJS.ErrnoException) => {
      const expired = error.code === "CERT_HAS_EXPIRED";
      finish({ status: "fail", reason: expired ? "expired" : "handshake-failed" });
    });
  });
}
