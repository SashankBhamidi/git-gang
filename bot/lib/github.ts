import { OWNER, REPO } from "./config.ts";

const API = "https://api.github.com";

export class GitHubError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type PullFile = { filename: string; status: string; sha: string; additions: number; deletions: number; previous_filename?: string; patch?: string };
export type PullUser = { login: string; id: number; type: string };
export type Pull = {
  number: number;
  state: string;
  draft: boolean;
  title: string;
  body: string | null;
  user: PullUser;
  head: { sha: string; ref: string; repo: { id: number; full_name: string } | null };
  base: { ref: string };
  labels: { name: string }[];
  changed_files: number;
  merged_at: string | null;
  merge_commit_sha: string | null;
};
export type Comment = { id: number; body: string; user: { id: number } };
export type Review = { user: { id: number } | null; state: string; commit_id: string };
export type Issue = { number: number; title: string; body: string | null; labels: { name: string }[]; pull_request?: unknown; assignees: { login: string }[] };

async function request(token: string, method: string, path: string, body?: unknown, attempt = 1): Promise<Response> {
  const res = await fetch(path.startsWith("http") ? path : `${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "git-gang-bot",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  // Retry transient server errors and secondary rate limits.
  const retryable = res.status >= 500 || (res.status === 403 && res.headers.get("retry-after") !== null) || res.status === 429;
  if (retryable && attempt < 4) {
    const wait = Number(res.headers.get("retry-after") ?? 0) * 1000 || attempt * 2000;
    await new Promise((r) => setTimeout(r, Math.min(wait, 60_000)));
    return request(token, method, path, body, attempt + 1);
  }
  return res;
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new GitHubError(res.status, `${res.status} ${res.url}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as T;
}

function nextLink(res: Response): string | undefined {
  return res.headers.get("link")?.match(/<([^>]+)>;\s*rel="next"/)?.[1];
}

const R = `/repos/${OWNER}/${REPO}`;

// Read-only surface. Dry runs only ever get this.
export class GitHubReader {
  protected token: string;
  constructor(token: string) {
    this.token = token;
  }

  protected async get<T>(path: string): Promise<T> {
    return json<T>(await request(this.token, "GET", path));
  }

  protected async all<T>(path: string): Promise<T[]> {
    const out: T[] = [];
    let url: string | undefined = `${path}${path.includes("?") ? "&" : "?"}per_page=100`;
    while (url) {
      const res = await request(this.token, "GET", url);
      out.push(...(await json<T[]>(res)));
      url = nextLink(res);
    }
    return out;
  }

  openPulls(): Promise<Pull[]> {
    return this.all<Pull>(`${R}/pulls?state=open&base=master`);
  }
  pull(n: number): Promise<Pull> {
    return this.get<Pull>(`${R}/pulls/${n}`);
  }
  pullFiles(n: number): Promise<PullFile[]> {
    return this.all<PullFile>(`${R}/pulls/${n}/files`);
  }
  pullsForHead(owner: string, branch: string): Promise<Pull[]> {
    return this.all<Pull>(`${R}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`);
  }
  reviews(n: number): Promise<Review[]> {
    return this.all<Review>(`${R}/pulls/${n}/reviews`);
  }
  comments(n: number): Promise<Comment[]> {
    return this.all<Comment>(`${R}/issues/${n}/comments`);
  }
  // Blobs are content-addressed, so the bytes can't change after validation.
  async blobText(sha: string, maxBytes: number): Promise<string | null> {
    const b = await this.get<{ size: number; content: string; encoding: string }>(`${R}/git/blobs/${sha}`);
    if (b.size > maxBytes) return null;
    return Buffer.from(b.content, b.encoding === "base64" ? "base64" : "utf8").toString("utf8");
  }
  // There's no "has user X starred repo Y" endpoint for other users, so load the
  // stargazer ids once per run (the repo has well under a few thousand stars).
  private stargazers?: Promise<Set<number>>;
  async hasStarred(userId: number): Promise<boolean> {
    this.stargazers ??= this.all<{ id: number }>(`${R}/stargazers`).then((s) => new Set(s.map((u) => u.id)));
    return (await this.stargazers).has(userId);
  }
  // null = account not found (deleted, suspended or never existed)
  async userById(id: number): Promise<{ login: string; id: number; type: string } | null> {
    const res = await request(this.token, "GET", `/user/${id}`);
    if (res.status === 404) return null;
    return json(res);
  }
  async userByLogin(login: string): Promise<{ login: string; id: number; type: string } | null> {
    const res = await request(this.token, "GET", `/users/${encodeURIComponent(login)}`);
    if (res.status === 404) return null;
    return json(res);
  }
  pullsForCommit(sha: string): Promise<Pull[]> {
    return this.get<Pull[]>(`${R}/commits/${sha}/pulls`);
  }
  openIssues(label: string): Promise<Issue[]> {
    return this.all<Issue>(`${R}/issues?state=open&labels=${encodeURIComponent(label)}&sort=created&direction=asc`);
  }
}

// Write surface. Only constructed in live mode.
export class GitHubWriter extends GitHubReader {
  private async send<T>(method: string, path: string, body?: unknown): Promise<T> {
    return json<T>(await request(this.token, method, path, body));
  }
  createComment(n: number, body: string) {
    return this.send<Comment>("POST", `${R}/issues/${n}/comments`, { body });
  }
  updateComment(id: number, body: string) {
    return this.send<Comment>("PATCH", `${R}/issues/comments/${id}`, { body });
  }
  addLabels(n: number, labels: string[]) {
    return this.send("POST", `${R}/issues/${n}/labels`, { labels });
  }
  async removeLabel(n: number, label: string) {
    const res = await request(this.token, "DELETE", `${R}/issues/${n}/labels/${encodeURIComponent(label)}`);
    if (!res.ok && res.status !== 404) throw new GitHubError(res.status, `remove label ${label}: ${res.status}`);
  }
  editPullBody(n: number, body: string) {
    return this.send("PATCH", `${R}/pulls/${n}`, { body });
  }
  closeIssueOrPull(n: number) {
    return this.send("PATCH", `${R}/issues/${n}`, { state: "closed" });
  }
  // Squash-merge only if the head is still exactly `sha`.
  async mergeAt(n: number, sha: string, title: string): Promise<"merged" | "head-moved" | "not-mergeable"> {
    const res = await request(this.token, "PUT", `${R}/pulls/${n}/merge`, { merge_method: "squash", sha, commit_title: title, commit_message: "" });
    if (res.ok) return "merged";
    if (res.status === 409) return "head-moved";
    if (res.status === 405) return "not-mergeable";
    throw new GitHubError(res.status, `merge #${n}: ${res.status} ${(await res.text()).slice(0, 300)}`);
  }
  createIssue(title: string, body: string, labels: string[], assignees: string[]) {
    return this.send<Issue>("POST", `${R}/issues`, { title, body, labels, assignees });
  }
  updateIssue(n: number, patch: { body?: string; state?: string }) {
    return this.send<Issue>("PATCH", `${R}/issues/${n}`, patch);
  }
}
