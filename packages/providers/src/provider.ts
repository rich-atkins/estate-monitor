/** What the integration branch holds that production doesn't. */
export interface Unreleased {
  /** Whether any file differs, so merges back from production alone don't count. */
  changed: boolean;
  commits: { at: Date; merge: boolean }[];
}

export interface Issue {
  iid: number;
}

/** What the controller needs from a Git host. GitLab now, GitHub later. */
export interface GitProvider {
  /** Finds an issue this system opened earlier, by a marker in its description. */
  findIssue(project: string, marker: string): Promise<Issue | undefined>;
  createIssue(project: string, issue: { title: string; body: string }): Promise<Issue>;
  comment(project: string, iid: number, body: string): Promise<void>;
  /** Changes on `to` that `from` doesn't have yet, measured from their merge base. Reads only. */
  unreleased(project: string, from: string, to: string): Promise<Unreleased>;
  /** Every `.yaml` file under the given folders, all read at one commit. */
  readYaml(
    project: string,
    dirs: string[],
  ): Promise<{ version: string; files: Map<string, string> }>;
}
