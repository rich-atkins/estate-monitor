import type { IncomingMessage, ServerResponse } from "node:http";
import { neon } from "@neondatabase/serverless";
import { readView, type Query } from "./data.ts";
import { renderPage } from "./page.ts";

/** No scripts, no frames, no forms, nothing loaded from elsewhere. */
const HEADERS = {
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow",
  "cache-control": "no-store",
};

export function dashboard(connect: () => Query, now: () => Date = () => new Date()) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const send = (status: number, body: string) => {
      res.writeHead(status, { ...HEADERS, "content-type": "text/html; charset=utf-8" });
      res.end(req.method === "HEAD" ? undefined : body);
    };
    if (req.method !== "GET" && req.method !== "HEAD") {
      send(405, "Read-only.");
      return;
    }
    try {
      send(200, renderPage(await readView(connect()), now()));
    } catch (error) {
      // Details could name a site, so they go to the private log only.
      console.error(error);
      send(500, "The dashboard couldn't read its data. Details are in its logs.");
    }
  };
}

export default dashboard(() => {
  const url = process.env["DATABASE_URL"];
  if (!url) throw new Error("DATABASE_URL is not set");
  const sql = neon(url);
  return (text, params) => sql.query(text, params);
});
