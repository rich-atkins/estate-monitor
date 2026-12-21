import { defineConfig } from "vitest/config";

const BROWSER_TESTS = ["packages/checks/test/journey.test.ts"];

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["{apps,packages}/*/test/**/*.test.ts"],
          exclude: BROWSER_TESTS,
          sequence: { groupOrder: 0 },
        },
      },
      {
        // Runs after the rest, because Chrome can be very slow to start on a busy CI machine.
        test: {
          name: "browser",
          include: BROWSER_TESTS,
          hookTimeout: 120_000,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
