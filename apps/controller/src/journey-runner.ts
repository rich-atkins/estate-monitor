// Runs inside the sandbox, never in the controller. Prints one line of JSON.
import { BlockedError, walk, type Journey } from "@estate-monitor/checks/journey";
import { chromium } from "playwright-core";

const journey = JSON.parse(process.env["JOURNEY"] ?? "") as Journey;
const browser = await chromium.launch();
try {
  console.log(JSON.stringify(await walk(browser, journey)));
} catch (error) {
  if (!(error instanceof BlockedError)) throw error;
  console.log(JSON.stringify({ blocked: true }));
} finally {
  await browser.close();
}
