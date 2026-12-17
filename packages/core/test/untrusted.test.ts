import { describe, expect, it } from "vitest";
import { quoteUntrusted, scrub } from "../src/index.ts";

describe("scrub", () => {
  it.each([
    ["mail a.b+c@example.co.uk now", "mail [email] now"],
    ["GET https://example.com/a?token=abc#x failed", "GET https://example.com/a failed"],
    ["Authorization: Bearer abc.def", "Authorization: Bearer [secret]"],
    ["API_KEY=abc123", "API_KEY=[secret]"],
    ['{"password": "hunter2"}', '{"password": [secret]'],
    [`id ${"a1".repeat(20)}`, "id [long-value]"],
  ])("cleans %s", (input, expected) => {
    expect(scrub(input)).toBe(expected);
  });
});

describe("quoteUntrusted", () => {
  it.each([
    "/merge",
    "ok\n/merge",
    "ok\r/merge",
    "ok\u2028/merge",
    "ok\n   /merge",
    "ok\n\u200b/merge",
    "```\n/merge\n```",
  ])("leaves no line that GitLab could run: %j", (hostile) => {
    for (const line of quoteUntrusted(hostile).split("\n")) expect(line).toMatch(/^> (?!\s*\/)/);
  });

  it("defuses mentions, links, images and HTML", () => {
    const out = quoteUntrusted("@all ![x](https://example.com/p.png) <img src=x>").replace(
      /^> /,
      "",
    );
    expect(out).not.toMatch(/@all/);
    expect(out).not.toMatch(/(?<!\\)[[\]()<>!]/);
  });

  it("caps length", () => {
    expect(quoteUntrusted("word ".repeat(1000)).length).toBeLessThan(600);
  });
});
