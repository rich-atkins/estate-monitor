import { Sandbox } from "@vercel/sandbox";
import { browserBox } from "./browser.ts";
import { endpoint } from "./endpoint.ts";
import { tick } from "./tick.ts";

/** Browser journeys run on their own schedule. If they stop, the main tick reports it. */
export default endpoint({
  lease: "journeys",
  run: async (deps) => {
    const box = browserBox(Sandbox, deps.now());
    if ((await box.prepare()) === "built") return undefined;
    const summary = await tick({ ...deps, walk: (journey) => box.walk(journey) }, ["journey"]);
    // Every journey broke on our side, so start again from a clean browser next time.
    if (summary.checks === 0 && summary.problems.length > 0) await box.reset();
    return summary;
  },
});
