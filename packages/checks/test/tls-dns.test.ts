import { describe, expect, it } from "vitest";
import { checkMailDns, judgeExpiry } from "../src/index.ts";

describe("judgeExpiry", () => {
  const now = new Date("2026-03-01T00:00:00Z");
  it.each([
    ["2026-03-15T00:00:00Z", "ok"],
    ["2026-03-14T23:59:00Z", "expires-soon"],
    ["2026-02-28T00:00:00Z", "expired"],
    ["nonsense", "unreadable"],
  ])("judges %s as %s", (validTo, reason) => {
    expect(judgeExpiry(new Date(validTo), now).reason).toBe(reason);
  });
});

describe("checkMailDns", () => {
  const spf = ["v=spf1 include:example.net ~all"];
  const dmarc = ["v=DMARC1; ", "p=none"];
  const resolver =
    (records: Record<string, string[][]>, code = "ENOTFOUND") =>
    (name: string) => {
      const found = records[name];
      return found
        ? Promise.resolve(found)
        : Promise.reject(Object.assign(new Error(code), { code }));
    };
  const check = (records: Record<string, string[][]>, code?: string) =>
    checkMailDns("example.com", resolver(records, code));

  it("passes with one SPF and a DMARC record, even split into parts", async () => {
    const records = { "example.com": [["other"], spf], "_dmarc.example.com": [dmarc] };
    expect((await check(records)).status).toBe("pass");
  });

  it("names what is wrong", async () => {
    expect((await check({ "_dmarc.example.com": [dmarc] })).reason).toBe("spf-missing");
    expect((await check({ "example.com": [spf, spf] })).reason).toBe("spf-duplicate");
    expect((await check({ "example.com": [spf] })).reason).toBe("dmarc-missing");
  });

  it("doesn't report a DNS outage as a missing record", async () => {
    expect((await check({}, "ESERVFAIL")).reason).toBe("lookup-failed");
  });
});
