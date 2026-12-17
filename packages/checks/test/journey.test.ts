import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BlockedError, walk } from "../src/journey.ts";

const form = (script: string, button = "<button type=submit>Send</button>") => `<h1>Contact</h1>
<form><input name=trap style="position:absolute;left:-9999px"><input name=name required>
<input type=email name=email required><select required><option value="">Pick</option><option>One</option></select>
<textarea required minlength=10></textarea><input type=checkbox required>${button}</form>
<script>const f = document.forms[0];${script}</script>`;
const post = `f.onsubmit = (e) => { e.preventDefault();
  fetch("/api/contact", { method: "POST", body: new FormData(f) }); };`;

const PAGES: Record<string, string> = {
  "/": "<h1>Home</h1>",
  "/blank": "<p>Something went wrong</p>",
  "/works": form(post),
  // Stays disabled until an email is typed, as some component libraries do.
  "/enables": form(
    `${post} f.email.oninput = () => { f.querySelector("button").disabled = false; };`,
    "<button type=submit disabled>Send</button>",
  ),
  "/dead-button": form("f.onsubmit = (e) => e.preventDefault();"),
  "/wrong-path": form(post.replace("/api/contact", "/api/other")),
  "/no-form": "<h1>Contact</h1>",
  "/beacon": `<h1>Home</h1><script>navigator.sendBeacon("/api/contact", "x");
    fetch("/api/contact", { method: "DELETE" });</script>`,
};

let browser: Browser;
let server: Server;
let url: string;
const writes: string[] = [];

beforeAll(async () => {
  // Chrome is preinstalled on GitHub's runners, so CI downloads nothing.
  browser = await chromium.launch({ channel: "chrome" });
  server = createServer((req, res) => {
    const path = req.url?.split("?")[0] ?? "";
    if (req.method !== "GET") writes.push(`${String(req.method)} ${path}`);
    if (path === "/mitigated") res.setHeader("x-vercel-mitigated", "challenge");
    const body = PAGES[path];
    res.writeHead(body ? 200 : path === "/mitigated" ? 403 : 500, { "content-type": "text/html" });
    res.end(body);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
}, 30_000);

afterAll(async () => {
  await browser.close();
  server.close();
});

describe("walk", { timeout: 40_000 }, () => {
  it.concurrent.each([
    ["/", undefined, "ok"],
    ["/broken", undefined, "http-500"],
    ["/blank", undefined, "blank"],
    ["/works", "/api/contact", "ok"],
    ["/enables", "/api/contact", "ok"],
    ["/dead-button", "/api/contact", "not-submitted"],
    ["/wrong-path", "/api/contact", "not-submitted"],
    ["/no-form", "/api/contact", "no-form"],
    ["/beacon", undefined, "ok"],
  ])("%s", async (page, submits, reason) => {
    const status = reason === "ok" ? "pass" : "fail";
    expect(await walk(browser, { url, page, submits })).toEqual({ status, reason });
  });

  it.concurrent("reports an unreachable site", async () => {
    const outcome = await walk(browser, { url: "http://127.0.0.1:1", page: "/" });
    expect(outcome).toEqual({ status: "fail", reason: "unreachable" });
  });

  it.concurrent("doesn't blame the site when bot protection stops the browser", async () => {
    await expect(walk(browser, { url, page: "/mitigated" })).rejects.toThrow(BlockedError);
  });

  // Runs after everything above.
  it("never sent the site anything but page reads", async () => {
    expect(writes).toEqual([]);
    await fetch(`${url}/api/contact`, { method: "POST" });
    expect(writes).toEqual(["POST /api/contact"]);
  });
});
