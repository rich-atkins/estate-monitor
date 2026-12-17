import { describe, expect, it } from "vitest";
import {
  fingerprint,
  isConfirmed,
  nextTransition,
  REOPEN_WINDOW_MS,
  type CheckResult,
} from "../src/index.ts";

const at = (seconds: number, status: CheckResult["status"] = "fail"): CheckResult => ({
  site: "s",
  check: "uptime",
  cls: "journey-failure",
  route: "/",
  status,
  reason: "http-500",
  at: new Date(seconds * 1000),
});
const rule = { failures: 2, spanMs: 60_000 };

describe("isConfirmed", () => {
  it("needs enough failures, spread over enough time", () => {
    expect(isConfirmed([], rule)).toBe(false);
    expect(isConfirmed([at(0)], rule)).toBe(false);
    expect(isConfirmed([at(0), at(59)], rule)).toBe(false);
    expect(isConfirmed([at(0), at(60)], rule)).toBe(true);
  });

  it("counts only the newest unbroken run, whatever order results arrive in", () => {
    expect(isConfirmed([at(90), at(0), at(30, "pass")], rule)).toBe(false);
    expect(isConfirmed([at(200), at(30, "pass"), at(100)], rule)).toBe(true);
    expect(isConfirmed([at(0), at(60), at(90, "pass")], rule)).toBe(false);
  });
});

describe("fingerprint", () => {
  it("can't be made to collide by moving text between fields", () => {
    const base = { site: "a", cls: "broken-link", signature: "r" } as const;
    expect(fingerprint({ ...base, route: '/x","r' })).not.toBe(
      fingerprint({ ...base, route: "/x" }),
    );
  });
});

describe("nextTransition", () => {
  const now = new Date(REOPEN_WINDOW_MS * 2);
  const closed = (agoMs: number) =>
    ({ status: "closed", closedAt: new Date(now.getTime() - agoMs) }) as const;
  const failing = { confirmed: true, passing: false, now };

  it("opens once, then updates instead of duplicating", () => {
    expect(nextTransition({ ...failing, previous: undefined })).toBe("open");
    expect(nextTransition({ ...failing, previous: { status: "open" } })).toBe("update");
  });

  it("reopens inside the window and starts afresh outside it", () => {
    expect(nextTransition({ ...failing, previous: closed(REOPEN_WINDOW_MS) })).toBe("reopen");
    expect(nextTransition({ ...failing, previous: closed(REOPEN_WINDOW_MS + 1) })).toBe("open");
  });

  it("ignores unconfirmed failures and recovers on a pass", () => {
    expect(nextTransition({ previous: undefined, confirmed: false, passing: false, now })).toBe(
      "none",
    );
    expect(
      nextTransition({ previous: { status: "open" }, confirmed: false, passing: true, now }),
    ).toBe("recover");
  });
});
