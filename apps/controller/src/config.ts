import { parsePolicy, parseSite, type Policy, type Site } from "@estate-monitor/core";
import type { GitProvider } from "@estate-monitor/providers";

export interface Estate {
  version: string;
  sites: { site: Site; policy: Policy | undefined }[];
  /** Files that couldn't be used. One bad file never stops the other sites being watched. */
  problems: string[];
}

export async function loadEstate(git: GitProvider, project: string): Promise<Estate> {
  const { version, files } = await git.readYaml(project, ["sites", "policy"]);
  const problems: string[] = [];
  const sites = new Map<string, Site>();
  const policies = new Map<string, Policy>();

  function add<T>(into: Map<string, T>, path: string, read: () => [string, T]) {
    try {
      const [id, value] = read();
      if (into.has(id)) throw new Error(`${path}: a second file for ${id}`);
      into.set(id, value);
    } catch (error) {
      problems.push(error instanceof Error ? error.message : path);
    }
  }
  for (const [path, text] of files) {
    if (path.startsWith("sites/")) {
      add(sites, path, () => {
        const site = parseSite(text, path);
        return [site.id, site];
      });
    } else {
      add(policies, path, () => {
        const policy = parsePolicy(text, path);
        return [policy.site, policy];
      });
    }
  }
  for (const id of policies.keys()) {
    if (!sites.has(id)) problems.push(`policy for unknown site ${id}`);
  }
  return {
    version,
    problems,
    // No usable policy means no authority, so the site is watched and nothing else.
    sites: [...sites.values()].map((site) => ({ site, policy: policies.get(site.id) })),
  };
}
