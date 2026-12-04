// PR handler. Runs from master's code only and never executes anything from a PR:
// PR files are fetched through the API as plain text.
//
//   node act.ts [--pr N] [--dry-run]
//
// Env: GH_PAT (owner token), GH_BOT_TOKEN (GITHUB_TOKEN, for alert issues),
//      GITGANG_MODE = off | shadow | live, INPUT_PR, INPUT_DRY_RUN, GITHUB_EVENT_PATH
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CONTRIBUTION_ISSUE_LABEL, CONTRIBUTORS_DIR, CONTRIBUTORS_FILE, DEFAULT_BRANCH, LABELS, LEGACY_FORM, LIMITS, MANAGED_LABELS, OWNER_ID } from "./lib/config.ts";
import { moderationIssueBody, readMarker, statusComment } from "./lib/comment.ts";
import { type Decision, decide, type PrFile, type Verdict } from "./lib/decide.ts";
import { type Action, DryRunExecutor, type Executor, LiveExecutor } from "./lib/executor.ts";
import { GitHubReader, GitHubWriter, type Pull } from "./lib/github.ts";
import { existsDir, loadEntries } from "./lib/store.ts";

const REPO_ROOT = resolve(import.meta.dirname, "..");

function args() {
  const a = process.argv.slice(2);
  const prFlag = a.indexOf("--pr");
  const pr = prFlag >= 0 ? Number(a[prFlag + 1]) : Number(process.env.INPUT_PR || 0);
  const mode = process.env.GITGANG_MODE ?? "shadow";
  const dryRun = a.includes("--dry-run") || process.env.INPUT_DRY_RUN === "true" || mode !== "live";
  return { pr: Number.isInteger(pr) && pr > 0 ? pr : undefined, mode, dryRun };
}

function labelsFor(v: Verdict, month: number): string[] {
  switch (v) {
    case "valid":
      return month === 10 ? [LABELS.approved, LABELS.hacktoberfest] : [LABELS.approved];
    case "invalid":
    case "legacy":
      return [LABELS.invalid];
    case "needs-star":
      return [LABELS.needsStar];
    case "moderation":
      return [LABELS.moderation];
    case "duplicate":
      return [LABELS.duplicate];
    case "unauthorized":
      return [LABELS.unauthorized];
    case "not-a-contribution":
      return [LABELS.notContribution];
  }
}

// IDs already in the list. Before the migration there's no contributors/ folder yet,
// so (shadow mode only) resolve the logins linked in CONTRIBUTORS.md.
async function existingIds(gh: GitHubReader): Promise<Set<number>> {
  if (existsDir(REPO_ROOT)) {
    return new Set(loadEntries(REPO_ROOT).flatMap((e) => (typeof e.fields.id === "number" ? [e.fields.id] : [])));
  }
  const text = readFileSync(resolve(REPO_ROOT, CONTRIBUTORS_FILE), "utf8");
  const logins = [...text.matchAll(/\]\(https:\/\/github\.com\/([A-Za-z0-9-]+)\)/g)].map((m) => m[1]);
  const ids = new Set<number>();
  for (const login of logins) {
    const u = await gh.userByLogin(login);
    if (u) ids.add(u.id);
  }
  return ids;
}

async function snapshotFiles(gh: GitHubReader, pr: Pull): Promise<PrFile[] | undefined> {
  const files = await gh.pullFiles(pr.number);
  const out: PrFile[] = [];
  for (const f of files) {
    const wanted = f.status !== "removed" && (f.filename.startsWith(`${CONTRIBUTORS_DIR}/`) || f.filename === LEGACY_FORM) && files.length <= 3;
    const max = f.filename === LEGACY_FORM ? 8192 : LIMITS.fileBytes;
    out.push({ filename: f.filename, status: f.status, text: wanted ? await gh.blobText(f.sha, max) : null });
  }
  // The head must not have moved while we read: otherwise we'd judge stale content.
  const again = await gh.pull(pr.number);
  return again.head.sha === pr.head.sha ? out : undefined;
}

// Oldest open "contribution" issue that no other open PR already claims.
async function freeContributionIssue(gh: GitHubReader, pulls: Pull[], self: number): Promise<number | undefined> {
  const issues = (await gh.openIssues(CONTRIBUTION_ISSUE_LABEL)).filter((i) => !i.pull_request);
  const claimed = new Set<number>();
  for (const p of pulls) {
    if (p.number === self) continue;
    for (const m of (p.body ?? "").matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/gi)) claimed.add(Number(m[1]));
  }
  return issues.find((i) => !claimed.has(i.number))?.number;
}

function referencesIssue(body: string | null, issues: Set<number>): boolean {
  return [...(body ?? "").matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/gi)].some((m) => issues.has(Number(m[1])));
}

async function handle(gh: GitHubReader, exec: Executor, pr: Pull, ctx: { ids: Set<number>; pulls: Pull[]; contributionIssues: Set<number>; modIssues: Map<number, number> }) {
  if (pr.draft || pr.base.ref !== DEFAULT_BRANCH || pr.user.id === OWNER_ID) return;

  const files = await snapshotFiles(gh, pr);
  if (!files) {
    console.log(`#${pr.number}: head moved while reading, skipping (the next run picks it up)`);
    return;
  }
  const reviews = await gh.reviews(pr.number);
  const ownerApprovedHead = reviews.some((r) => r.user?.id === OWNER_ID && r.state === "APPROVED" && r.commit_id === pr.head.sha);
  const decision: Decision = decide(
    { number: pr.number, authorId: pr.user.id, authorLogin: pr.user.login, authorType: pr.user.type, headSha: pr.head.sha, files },
    { existingIds: ctx.ids, starred: await gh.hasStarred(pr.user.id), ownerApprovedHead },
  );
  console.log(`#${pr.number} @${pr.user.login}: ${decision.verdict}`);

  const actions: Action[] = [];

  // One status comment, edited in place. Only comments written by the owner's token count.
  const comments = await gh.comments(pr.number);
  const mine = comments.find((c) => c.user.id === OWNER_ID && readMarker(c.body));
  const body = statusComment(decision, pr.user.login, pr.head.sha);
  if (!mine || mine.body !== body) actions.push({ type: "comment", pr: pr.number, body, existingId: mine?.id });

  const want = labelsFor(decision.verdict, new Date().getUTCMonth() + 1);
  const have = pr.labels.map((l) => l.name);
  const add = want.filter((l) => !have.includes(l));
  const remove = have.filter((l) => MANAGED_LABELS.includes(l) && !want.includes(l));
  if (add.length || remove.length) actions.push({ type: "labels", pr: pr.number, add, remove });

  if (decision.verdict === "valid") {
    if (!referencesIssue(pr.body, ctx.contributionIssues)) {
      const issue = await freeContributionIssue(gh, ctx.pulls, pr.number);
      if (issue) actions.push({ type: "link-issue", pr: pr.number, issue, newBody: `${(pr.body ?? "").trimEnd()}\n\nResolves #${issue}` });
    }
    actions.push({ type: "merge", pr: pr.number, sha: pr.head.sha, title: `Add ${pr.user.login} to Git Gang (#${pr.number})` });
  }
  if (decision.verdict === "duplicate") actions.push({ type: "close", pr: pr.number });
  if (decision.verdict === "moderation") {
    const existing = ctx.modIssues.get(pr.number);
    actions.push({ type: "moderation-issue", pr: pr.number, title: `Review entry from ${pr.user.login} (#${pr.number})`, body: moderationIssueBody(pr.number, pr.user.login, decision), existing });
  }

  for (const a of actions) {
    const result = await exec.run(a);
    if (a.type === "merge" && result !== "merged" && result !== "dry-run") {
      console.log(`#${pr.number}: merge ${result}, will retry on the next run`);
    }
  }
}

async function main() {
  const { pr: onlyPr, mode, dryRun } = args();
  if (mode === "off") {
    console.log("GITGANG_MODE=off, doing nothing");
    return;
  }
  const pat = process.env.GH_PAT;
  if (!pat) throw new Error("GH_PAT is not set");

  const gh = dryRun ? new GitHubReader(pat) : new GitHubWriter(pat);
  const exec: Executor = dryRun ? new DryRunExecutor() : new LiveExecutor(gh as GitHubWriter, new GitHubWriter(process.env.GH_BOT_TOKEN ?? ""));
  console.log(`mode=${mode} dryRun=${dryRun}`);

  // The triggering event only decides order; every open PR is re-checked from the API.
  let firstSha: string | undefined;
  try {
    const ev = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH ?? "", "utf8"));
    firstSha = typeof ev?.workflow_run?.head_sha === "string" ? ev.workflow_run.head_sha : undefined;
  } catch {
    // local run or no event
  }

  const pulls = onlyPr ? [await gh.pull(onlyPr)] : await gh.openPulls();
  pulls.sort((a, b) => Number(b.head.sha === firstSha) - Number(a.head.sha === firstSha));

  const ctx = {
    ids: await existingIds(gh),
    pulls: onlyPr ? await gh.openPulls() : pulls,
    contributionIssues: new Set((await gh.openIssues(CONTRIBUTION_ISSUE_LABEL)).map((i) => i.number)),
    modIssues: new Map<number, number>(),
  };
  const modOpen = await gh.openIssues("moderation");
  for (const i of modOpen) {
    const m = (i.body ?? "").match(/<!-- git-gang:moderation pr=(\d+) -->/);
    if (m) ctx.modIssues.set(Number(m[1]), i.number);
  }

  let failures = 0;
  for (const pr of pulls) {
    if (pr.state !== "open" && !(onlyPr && dryRun)) continue;
    try {
      await handle(gh, exec, pr, ctx);
    } catch (e) {
      failures++;
      console.error(`#${pr.number}: ${(e as Error).message}`);
    }
  }

  // Close moderation issues whose PR is no longer open.
  if (!onlyPr) {
    const open = new Set(pulls.map((p) => p.number));
    for (const [prNum, issue] of ctx.modIssues) {
      if (!open.has(prNum)) await exec.run({ type: "close-issue", issue, reason: `PR #${prNum} is closed` });
    }
  }

  if (failures) {
    process.exitCode = 1;
    console.error(`${failures} PR(s) failed; they'll be retried on the next run`);
  }
}

await main();
