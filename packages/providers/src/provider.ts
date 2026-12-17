export interface Issue {
  iid: number;
}

/** What the controller needs from a Git host. GitLab now, GitHub later. */
export interface GitProvider {
  /** Finds an issue this system opened earlier, by a marker in its description. */
  findIssue(project: string, marker: string): Promise<Issue | undefined>;
  createIssue(project: string, issue: { title: string; body: string }): Promise<Issue>;
  comment(project: string, iid: number, body: string): Promise<void>;
  /** Every `.yaml` file under the given folders, all read at one commit. */
  readYaml(
    project: string,
    dirs: string[],
  ): Promise<{ version: string; files: Map<string, string> }>;
}
