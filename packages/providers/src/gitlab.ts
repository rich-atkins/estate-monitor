import { z } from "zod";
import type { GitProvider, Issue, Unreleased } from "./provider.ts";

const LABEL = "estate-monitor";
const issueSchema = z.object({ iid: z.int(), description: z.string().nullable() });
const PAGE = 100;
const compareSchema = z.object({
  commits: z.array(z.object({ committed_date: z.string(), parent_ids: z.array(z.string()) })),
  diffs: z.array(z.unknown()),
  compare_timeout: z.boolean().optional(),
});

export class GitLab implements GitProvider {
  readonly #token: string;
  readonly #base: string;

  constructor(token: string, base = "https://gitlab.com/api/v4") {
    this.#token = token;
    this.#base = base;
  }

  async #call(method: "GET" | "POST", path: string, body?: object): Promise<Response> {
    const response = await fetch(`${this.#base}${path}`, {
      method,
      // Never forward the token to wherever a redirect points.
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
      headers: { "PRIVATE-TOKEN": this.#token, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    // The path can name a private project, so the message carries only the status.
    if (!response.ok) throw new Error(`GitLab ${method} failed: ${String(response.status)}`);
    return response;
  }

  async findIssue(project: string, marker: string): Promise<Issue | undefined> {
    const query = new URLSearchParams({ search: marker, in: "description", labels: LABEL });
    const response = await this.#call("GET", `${projectPath(project)}/issues?${query.toString()}`);
    // Search is fuzzy, so `incident-1` could also return `incident-12`.
    const exact = new RegExp(`${marker.replace(/[^\w-]/g, "\\$&")}(?![\\w-])`);
    return z
      .array(issueSchema)
      .parse(await response.json())
      .find((issue) => exact.test(issue.description ?? ""));
  }

  async createIssue(project: string, issue: { title: string; body: string }): Promise<Issue> {
    const response = await this.#call("POST", `${projectPath(project)}/issues`, {
      title: issue.title,
      description: issue.body,
      labels: LABEL,
    });
    return issueSchema.parse(await response.json());
  }

  async comment(project: string, iid: number, body: string): Promise<void> {
    await this.#call("POST", `${projectPath(project)}/issues/${String(iid)}/notes`, { body });
  }

  async unreleased(project: string, from: string, to: string): Promise<Unreleased> {
    const query = new URLSearchParams({ from, to, straight: "false" });
    const response = await this.#call(
      "GET",
      `${projectPath(project)}/repository/compare?${query.toString()}`,
    );
    const { commits, diffs, compare_timeout } = compareSchema.parse(await response.json());
    return {
      // A comparison too large to finish certainly changed something.
      changed: diffs.length > 0 || compare_timeout === true,
      commits: commits.map((c) => ({
        at: new Date(c.committed_date),
        merge: c.parent_ids.length > 1,
      })),
    };
  }

  async readYaml(project: string, dirs: string[]) {
    const repo = `${projectPath(project)}/repository`;
    const head = await this.#call("GET", `${repo}/commits/HEAD`);
    const version = z.object({ id: z.string() }).parse(await head.json()).id;
    const files = new Map<string, string>();
    for (const dir of dirs) {
      const query = new URLSearchParams({ path: dir, ref: version, per_page: String(PAGE) });
      const tree = z
        .array(z.object({ type: z.string(), path: z.string() }))
        .parse(await (await this.#call("GET", `${repo}/tree?${query.toString()}`)).json());
      if (tree.length === PAGE) throw new Error("Too many config files to read in one page");
      for (const { type, path } of tree) {
        if (type !== "blob" || !path.endsWith(".yaml")) continue;
        const raw = `${repo}/files/${encodeURIComponent(path)}/raw?ref=${version}`;
        files.set(path, await (await this.#call("GET", raw)).text());
      }
    }
    return { version, files };
  }
}

const projectPath = (project: string) => `/projects/${encodeURIComponent(project)}`;
