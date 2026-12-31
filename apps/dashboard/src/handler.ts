import type { IncomingMessage, ServerResponse } from "node:http";
import { neon } from "@neondatabase/serverless";
import { parseCommand, readView, saveCommand, type Query } from "./data.ts";
import { renderPage } from "./page.ts";

/** No scripts, no frames, nothing loaded from elsewhere, and forms may only post back here. */
const HEADERS = {
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  // Not no-referrer: under that, a browser's form post sends `Origin: null` and every command is refused.
  // same-origin still sends nothing to other sites.
  "referrer-policy": "same-origin",
  "x-robots-tag": "noindex, nofollow",
  "cache-control": "no-store",
};

const MAX_BODY = 1024;

/**
 * The only gate on a command is the Vercel login cookie, which a page on another site could make
 * the browser send. So a command must come from this site's own page, and a missing header
 * counts as coming from elsewhere.
 */
function fromThisSite(req: IncomingMessage): boolean {
  const { origin, host } = req.headers;
  if (req.headers["sec-fetch-site"] !== "same-origin" || !origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

async function readBody(req: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function dashboard(connect: () => Query, now: () => Date = () => new Date()) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const send = (status: number, body: string, extra: Record<string, string> = {}) => {
      res.writeHead(status, { ...HEADERS, "content-type": "text/html; charset=utf-8", ...extra });
      res.end(req.method === "HEAD" ? undefined : body);
    };
    try {
      if (req.method === "POST") {
        if (!fromThisSite(req)) {
          send(403, "Commands are only accepted from the dashboard itself.");
          return;
        }
        const type = req.headers["content-type"] ?? "";
        const body = type.startsWith("application/x-www-form-urlencoded")
          ? await readBody(req)
          : undefined;
        const command = body === undefined ? undefined : parseCommand(body);
        if (!command) {
          send(400, "That isn't a command the dashboard knows.");
          return;
        }
        await saveCommand(connect(), command);
        send(303, "Done.", { location: "/" });
        return;
      }
      if (req.method !== "GET" && req.method !== "HEAD") {
        send(405, "Not allowed.");
        return;
      }
      send(200, renderPage(await readView(connect()), now()));
    } catch (error) {
      // Details could name a site, so they go to the private log only.
      console.error(error);
      send(500, "The dashboard couldn't reach its data. Details are in its logs.");
    }
  };
}

export default dashboard(() => {
  const url = process.env["DATABASE_URL"];
  if (!url) throw new Error("DATABASE_URL is not set");
  const sql = neon(url);
  return (text, params) => sql.query(text, params);
});
