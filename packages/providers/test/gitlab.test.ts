import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { GitLab } from "../src/index.ts";

let server: Server | undefined;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
});

async function gitlab(reply: (req: IncomingMessage) => unknown) {
  const local = createServer((req, res) => {
    const body = reply(req);
    if (body === undefined) res.writeHead(404).end();
    else res.end(typeof body === "string" ? body : JSON.stringify(body));
  });
  server = local;
  await new Promise<void>((resolve) => local.listen(0, "127.0.0.1", resolve));
  return new GitLab("t", `http://127.0.0.1:${String((local.address() as AddressInfo).port)}`);
}

describe("GitLab", () => {
  it("matches an issue marker exactly", async () => {
    const api = await gitlab(() => [
      { iid: 1, description: "estate-monitor:incident-12" },
      { iid: 2, description: "x estate-monitor:incident-1 y" },
    ]);
    expect((await api.findIssue("g/p", "estate-monitor:incident-1"))?.iid).toBe(2);
    expect(await api.findIssue("g/p", "estate-monitor:incident-3")).toBeUndefined();
  });

  it("reads every config file at one commit", async () => {
    const urls: string[] = [];
    const api = await gitlab((req) => {
      const url = req.url ?? "";
      urls.push(url);
      if (url.endsWith("/commits/HEAD")) return { id: "abc" };
      if (url.includes("/tree?"))
        return [
          { type: "blob", path: "sites/a.yaml" },
          { type: "blob", path: "sites/README.md" },
        ];
      return "id: a";
    });
    const { version, files } = await api.readYaml("g/p", ["sites"]);
    expect(version).toBe("abc");
    expect([...files]).toEqual([["sites/a.yaml", "id: a"]]);
    for (const url of urls.slice(1)) expect(url).toContain("ref=abc");
  });

  it("compares branches from their merge base and reads which commits are merges", async () => {
    let url = "";
    const api = await gitlab((req) => {
      url = req.url ?? "";
      return {
        commits: [
          { committed_date: "2026-03-01T10:00:00.000+01:00", parent_ids: ["a"] },
          { committed_date: "2026-03-02T10:00:00.000Z", parent_ids: ["a", "b"] },
        ],
        diffs: [{}],
      };
    });
    const unreleased = await api.unreleased("g/p", "main", "dev");
    expect(url).toBe("/projects/g%2Fp/repository/compare?from=main&to=dev&straight=false");
    expect(unreleased).toEqual({
      changed: true,
      commits: [
        { at: new Date("2026-03-01T09:00:00Z"), merge: false },
        { at: new Date("2026-03-02T10:00:00Z"), merge: true },
      ],
    });
  });

  it("counts a comparison too large to finish as changed", async () => {
    const api = await gitlab(() => ({ commits: [], diffs: [], compare_timeout: true }));
    expect((await api.unreleased("g/p", "main", "dev")).changed).toBe(true);
  });

  it("doesn't put a private project path in its errors", async () => {
    const api = await gitlab(() => undefined);
    const failure = api.createIssue("secret-group/secret", { title: "t", body: "b" });
    await expect(failure).rejects.toThrow(/^GitLab POST failed: 404$/);
  });
});

// D-07 override: the Git host doesn't stop the bot merging to `dev`, so the controller's code must.
// No merge call exists yet. Adding one fails this test, so it can't arrive without its rung check.
describe("merge capability", () => {
  it("doesn't exist on the Git provider", () => {
    const methods = Object.getOwnPropertyNames(GitLab.prototype);
    expect(methods.filter((name) => /merge|accept|approve|rebase/i.test(name))).toEqual([]);
  });
});
