import { afterEach, describe, expect, it, vi } from "vitest";
import { ntfy, pushFor } from "../src/notify.ts";

const now = new Date("2026-03-05T12:00:00Z");
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000);

describe("pushFor", () => {
  it("tells the owner about new incidents first, urgently, without naming anything", () => {
    expect(pushFor(2, 1, undefined, now)).toEqual({
      kind: "incidents",
      priority: "high",
      message: "2 new or returning incidents. Details are on the dashboard.",
    });
  });

  it("tells the owner about problems on our side at most once a day", () => {
    expect(pushFor(0, 1, undefined, now)?.kind).toBe("problems");
    expect(pushFor(0, 1, hoursAgo(23), now)).toBeUndefined();
    expect(pushFor(0, 1, hoursAgo(24), now)?.kind).toBe("problems");
  });

  it("stays quiet when nothing happened", () => {
    expect(pushFor(0, 0, undefined, now)).toBeUndefined();
  });
});

describe("ntfy", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const topic = "a".repeat(40);

  it("has nothing to send to without a topic", () => {
    expect(ntfy(undefined, undefined)).toBeUndefined();
    expect(ntfy("", undefined)).toBeUndefined();
  });

  it("posts the message with a link to the dashboard", async () => {
    const fetch = vi.fn(() => Promise.resolve(new Response("{}")));
    vi.stubGlobal("fetch", fetch);
    await ntfy(topic, "https://dash.example")?.({ message: "m", priority: "high" });
    expect(fetch).toHaveBeenCalledWith(
      `https://ntfy.sh/${topic}`,
      expect.objectContaining({
        method: "POST",
        body: "m",
        headers: { title: "estate-monitor", priority: "high", click: "https://dash.example" },
      }),
    );
  });

  it("refuses a short topic, because anyone who guesses it can read the pushes", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(
      ntfy("alerts", undefined)?.({ message: "m", priority: "default" }),
    ).rejects.toThrow(/NTFY_TOPIC/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps the topic out of its errors", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("", { status: 429 })));
    const failure = ntfy(topic, undefined)?.({ message: "m", priority: "default" });
    await expect(failure).rejects.toThrow(/^ntfy failed: 429$/);
  });
});
