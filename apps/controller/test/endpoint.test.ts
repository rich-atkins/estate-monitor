import { describe, expect, it } from "vitest";
import { isAuthorised } from "../src/endpoint.ts";

describe("isAuthorised", () => {
  const secret = "0123456789abcdef";
  it.each([
    [`Bearer ${secret}`, secret, true],
    [`Bearer ${secret}x`, secret, false],
    [secret, secret, false],
    [undefined, secret, false],
    ["Bearer undefined", undefined, false],
    ["Bearer ", "", false],
    ["Bearer short", "short", false],
  ])("%s", (header, configured, expected) => {
    expect(isAuthorised(header, configured)).toBe(expected);
  });
});
