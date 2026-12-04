// Regenerates everything derived from contributors/*.md. Safe to run any number of times:
// each run recomputes from the files, so a failed run loses nothing.
//
//   node build.ts [--dry-run]
//
// Env: GH_PAT, GH_BOT_TOKEN, GITGANG_MODE = off | shadow | live, INPUT_DRY_RUN
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { COMMIT_AUTHOR, CONTRIBUTORS_DIR, CONTRIBUTORS_FILE, DEFAULT_BRANCH, LOGIN_RE, OWNER, README_FILE } from "./lib/config.ts";
import { serializeEntry } from "./lib/entry.ts";
import { addingCommit, git, tryGit } from "./lib/git.ts";
import { GitHubReader, GitHubWriter } from "./lib/github.ts";
import { displayName } from "./lib/names.ts";
import { type RenderEntry, renderContributors, updateBadge } from "./lib/render.ts";
import { existsDir, loadEntries } from "./lib/store.ts";

const REPO = resolve(import.meta.dirname, "..");
const FAILURE_MARKER = "<!-- git-gang:build-failure -->";

type Outcome = { changed: boolean; added: string[]; notes: string[] };

async function buildOnce(gh: GitHubReader, ROOT: string): Promise<Outcome> {
  const entries = loadEntries(ROOT);
  const notes: string[] = [];
  const added: string[] = [];

  // 1. Record missing IDs from the PR that added the file.
  for (const e of entries) {
    if (e.fields.id !== undefined) continue;
    const sha = addingCommit(ROOT, `${CONTRIBUTORS_DIR}/${e.file}`);
    const pr = sha ? (await gh.pullsForCommit(sha)).find((p) => p.merged_at && p.merge_commit_sha === sha) : undefined;
    if (pr) {
      e.fields.id = pr.user.id;
      added.push(pr.user.login);
    } else {
      notes.push(`\`${CONTRIBUTORS_DIR}/${e.file}\` has no ID and wasn't added by a merged PR. Add an \`ID:\` line by hand.`);
    }
  }

  // 2. Every ID must be unique.
  const seen = new Map<number, string>();
  for (const e of entries) {
    if (typeof e.fields.id !== "number") continue;
    const other = seen.get(e.fields.id);
    if (other) throw new Error(`ID ${e.fields.id} is in both ${other} and ${e.file}`);
    seen.set(e.fields.id, e.file);
  }

  // 3. Resolve each ID to the current login. 404 = account gone (render without a link).
  //    Any other error aborts the run, so a hiccup never strips links.
  const render: RenderEntry[] = [];
  const renames: [string, string][] = [];
  const taken = new Set(entries.map((e) => e.file.toLowerCase()));
  for (const e of entries) {
    let login: string | null = null;
    if (typeof e.fields.id === "number") {
      const u = await gh.userById(e.fields.id);
      login = u?.login ?? null;
    } else if (e.fields.id === undefined) {
      const stem = e.file.replace(/\.md$/, "");
      login = LOGIN_RE.test(stem) ? stem : null;
    }
    // Rename to the current login (placeholder names, username changes). Never case-only.
    let file = e.file;
    if (login && !e.file.startsWith("_")) {
      const target = `${login}.md`;
      if (target.toLowerCase() !== e.file.toLowerCase() && !taken.has(target.toLowerCase())) {
        renames.push([e.file, target]);
        taken.delete(e.file.toLowerCase());
        taken.add(target.toLowerCase());
        file = target;
      }
    }
    e.fields.name = displayName(e.fields.name);
    render.push({ name: e.fields.name, message: e.fields.message, login, id: e.fields.id, file });
  }

  // 4. Write files, list and badge.
  const dir = join(ROOT, CONTRIBUTORS_DIR);
  for (const [from, to] of renames) renameSync(join(dir, from), join(dir, to));
  for (const [i, e] of entries.entries()) writeFileSync(join(dir, render[i].file), serializeEntry(e.fields));

  if (render.length !== entries.length) throw new Error("Entry count changed while rendering");
  writeFileSync(join(ROOT, CONTRIBUTORS_FILE), renderContributors(render));
  const readmePath = join(ROOT, README_FILE);
  writeFileSync(readmePath, updateBadge(readFileSync(readmePath, "utf8"), render.length));

  git(ROOT, ["add", "-A", CONTRIBUTORS_DIR, CONTRIBUTORS_FILE, README_FILE]);
  const changed = !tryGit(ROOT, ["diff", "--cached", "--quiet"]).ok;
  return { changed, added, notes };
}

async function reportFailure(bot: GitHubWriter | undefined, message: string) {
  if (!bot) return;
  const open = await bot.openIssues("workflow-failure");
  const existing = open.find((i) => (i.body ?? "").includes(FAILURE_MARKER));
  const run = process.env.GITHUB_RUN_ID ? `https://github.com/${OWNER}/git-gang/actions/runs/${process.env.GITHUB_RUN_ID}` : "local run";
  const body = [`The contributors build failed. Nothing was lost: the next successful run regenerates everything.`, "", "```", message.slice(0, 2000), "```", "", `Run: ${run}`, "", FAILURE_MARKER].join("\n");
  if (existing) await bot.updateIssue(existing.number, { body });
  else await bot.createIssue("Contributors build failed", body, ["workflow-failure", "urgent"], [OWNER]);
}

async function main() {
  const mode = process.env.GITGANG_MODE ?? "shadow";
  if (mode === "off") return console.log("GITGANG_MODE=off, doing nothing");
  const dryRun = process.argv.includes("--dry-run") || process.env.INPUT_DRY_RUN === "true" || mode !== "live";
  if (!dryRun && process.env.GITHUB_ACTIONS !== "true") throw new Error("Live builds only run in GitHub Actions");
  const pat = process.env.GH_PAT;
  if (!pat) throw new Error("GH_PAT is not set");
  if (!existsDir(REPO)) return console.log(`No ${CONTRIBUTORS_DIR}/ folder yet, nothing to build`);

  const gh = new GitHubReader(pat);
  const bot = !dryRun && process.env.GH_BOT_TOKEN ? new GitHubWriter(process.env.GH_BOT_TOKEN) : undefined;
  console.log(`mode=${mode} dryRun=${dryRun}`);

  if (dryRun) {
    // Work in a throwaway copy of HEAD so the real working folder is never touched.
    const tmp = mkdtempSync(join(tmpdir(), "git-gang-build-"));
    git(REPO, ["worktree", "add", "-q", "--detach", tmp, "HEAD"]);
    try {
      const { changed, notes } = await buildOnce(gh, tmp);
      for (const n of notes) console.log(`note: ${n}`);
      if (!changed) console.log("Already up to date");
      else {
        console.log(git(tmp, ["diff", "--cached", "--stat"]));
        console.log(git(tmp, ["diff", "--cached"]).slice(0, 20000));
      }
    } finally {
      git(REPO, ["worktree", "remove", "--force", tmp]);
      rmSync(tmp, { recursive: true, force: true });
    }
    return;
  }

  try {
    for (let attempt = 1; attempt <= 3; attempt++) {
      const { changed, added, notes } = await buildOnce(gh, REPO);
      for (const n of notes) console.log(`note: ${n}`);
      if (!changed) {
        console.log("Already up to date");
        break;
      }
      console.log(git(REPO, ["diff", "--cached", "--stat"]));
      const title = added.length === 1 ? `Add ${added[0]} to contributors list` : "Update contributors list";
      git(REPO, ["-c", `user.name=${COMMIT_AUTHOR.name}`, "-c", `user.email=${COMMIT_AUTHOR.email}`, "commit", "-q", "-m", title]);
      if (tryGit(REPO, ["push", "origin", `HEAD:${DEFAULT_BRANCH}`]).ok) {
        console.log(`Pushed: ${title}`);
        break;
      }
      // Someone pushed first. Start again from their state; generated files never need merging.
      if (attempt === 3) throw new Error("Push rejected three times");
      console.log("Push rejected, regenerating on top of the latest master");
      git(REPO, ["fetch", "-q", "origin", DEFAULT_BRANCH]);
      git(REPO, ["reset", "-q", "--hard", `origin/${DEFAULT_BRANCH}`]);
    }
  } catch (e) {
    await reportFailure(bot, (e as Error).message);
    throw e;
  }

  // Close an open failure issue after a good run.
  if (bot) {
    for (const i of await bot.openIssues("workflow-failure")) {
      if ((i.body ?? "").includes(FAILURE_MARKER)) await bot.updateIssue(i.number, { state: "closed" });
    }
  }
}

await main();
