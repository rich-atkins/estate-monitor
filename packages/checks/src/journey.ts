import type { Browser, Locator, Page, Response } from "playwright-core";
import type { Outcome } from "./http.ts";

/** One page to open in a real browser and, if `submits` is set, a form to fill in and send. */
export interface Journey {
  url: string;
  page: string;
  /** Path the form should post to. The request is caught in the browser and never sent. */
  submits?: string | undefined;
}

/** The site refused the browser itself, which says nothing about whether the page works. */
export class BlockedError extends Error {}

const LOAD_MS = 15_000;
const STEP_MS = 8_000;
const TOTAL_MS = 45_000;

const fail = (reason: string): Outcome => ({ status: "fail", reason });

async function answer(field: Locator) {
  const type = (await field.getAttribute("type")) ?? "";
  const tag = await field.evaluate((element: { tagName: string }) => element.tagName);
  if (tag === "SELECT") await field.selectOption({ index: 1 });
  else if (type === "checkbox" || type === "radio") await field.check();
  else if (type === "email") await field.fill("monitor@example.com");
  else if (type === "tel") await field.fill("02079460000");
  else if (type === "url") await field.fill("https://example.com");
  else if (type === "number") await field.fill("1");
  else await field.fill("Automated monitor check");
}

async function submitForm(page: Page, sent: Promise<void>): Promise<Outcome> {
  // Let the page's scripts attach first. A page that never goes quiet isn't a fault in itself.
  await page.waitForLoadState("networkidle", { timeout: STEP_MS }).catch(() => undefined);
  const form = page.locator("form:has([required])").first();
  try {
    await form.waitFor();
  } catch {
    return fail("no-form");
  }
  try {
    const fields = form.locator(
      "input[required], select[required], textarea[required], input[type=email]",
    );
    for (const field of await fields.all()) if (await field.isVisible()) await answer(field);
    await form.locator("button[type=submit], input[type=submit]").first().click();
    await within(sent, STEP_MS);
    return { status: "pass", reason: "ok" };
  } catch {
    return fail("not-submitted");
  }
}

async function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error("too slow"));
    }, ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

async function visit(page: Page, journey: Journey, sent: Promise<void>): Promise<Outcome> {
  // Chrome treats an error with an empty body as a failed load, so note each answer as it arrives.
  const answers: Response[] = [];
  page.on("response", (response) => {
    if (response.request().isNavigationRequest() && response.frame() === page.mainFrame()) {
      answers.push(response);
    }
  });
  const refusal = () => {
    const last = answers.at(-1);
    if (last?.headers()["x-vercel-mitigated"]) throw new BlockedError();
    return last && !last.ok() ? fail(`http-${String(last.status())}`) : undefined;
  };
  try {
    await page.goto(new URL(journey.page, journey.url).href, {
      waitUntil: "domcontentloaded",
      timeout: LOAD_MS,
    });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return refusal() ?? fail(timedOut ? "timeout" : "unreachable");
  }
  const refused = refusal();
  if (refused) return refused;
  try {
    await page.locator("h1").first().waitFor();
  } catch {
    return fail("blank");
  }
  return journey.submits ? submitForm(page, sent) : { status: "pass", reason: "ok" };
}

export async function walk(browser: Browser, journey: Journey): Promise<Outcome> {
  const { origin } = new URL(journey.url);
  // A service worker could send requests that the rule below never sees.
  const context = await browser.newContext({ serviceWorkers: "block" });
  try {
    context.setDefaultTimeout(STEP_MS);
    const sent = Promise.withResolvers<undefined>();
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      // Keeps synthetic visits out of analytics and ads.
      if (url.origin !== origin) return route.abort();
      if (["GET", "HEAD"].includes(request.method())) return route.continue();
      // Nothing that could change the site or send an email ever leaves the browser.
      if (url.pathname === journey.submits) sent.resolve(undefined);
      return route.fulfill({ status: 204 });
    });
    const page = await context.newPage();
    const visiting = visit(page, journey, sent.promise);
    // If time runs out, closing the browser makes the abandoned visit reject with nobody listening.
    visiting.catch(() => undefined);
    return await within(visiting, TOTAL_MS).catch((error: unknown) => {
      if (error instanceof BlockedError) throw error;
      return fail("timeout");
    });
  } finally {
    await context.close();
  }
}
