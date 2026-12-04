// One-off: turns CONTRIBUTORS.md into contributors/<login>.md files. Read-only against GitHub.
//
//   node migrate.ts --out <repo-copy> [--report report.md]
//
// Writes the files into <repo-copy> (use a throwaway worktree), then checks that the
// regenerated list has exactly the same names and messages as the original.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CONTRIBUTORS_DIR, CONTRIBUTORS_FILE, OWNER_ID } from "./lib/config.ts";
import { serializeEntry } from "./lib/entry.ts";
import { tryGit } from "./lib/git.ts";
import { GitHubReader } from "./lib/github.ts";
import { type RenderEntry, renderContributors } from "./lib/render.ts";

const REPO = resolve(import.meta.dirname, "..");
type Override = { id: number; evidence: string; needsConfirmation?: boolean };

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

// PR number behind the commit that first added this login's line to CONTRIBUTORS.md.
function originPr(login: string): number | undefined {
  const r = tryGit(REPO, ["log", `-S](https://github.com/${login})`, "--format=%H %s", "--reverse", "--", CONTRIBUTORS_FILE]);
  const first = r.ok ? r.out.split("\n")[0] : "";
  const [sha, ...rest] = first.split(" ");
  const own = rest.join(" ").match(/\(#(\d+)\)\s*$/);
  if (own) return Number(own[1]);
  if (!sha) return undefined;
  const parent = tryGit(REPO, ["log", "-1", "--format=%s", `${sha}^`]);
  const p = parent.ok ? parent.out.match(/\(#(\d+)\)\s*$/) : null;
  return p ? Number(p[1]) : undefined;
}

async function main() {
  const out = arg("--out");
  if (!out) throw new Error("Pass --out <dir> (a throwaway copy of the repo)");
  const pat = process.env.GH_PAT;
  if (!pat) throw new Error("GH_PAT is not set");
  const gh = new GitHubReader(pat);
  const overrides: Record<string, Override> = JSON.parse(readFileSync(join(import.meta.dirname, "migration-overrides.json"), "utf8"));

  const source = readFileSync(join(REPO, CONTRIBUTORS_FILE), "utf8").replace(/\r\n/g, "\n");
  const rows = source
    .split("\n")
    .filter((l) => l.startsWith("- ["))
    .map((l) => {
      const m = l.match(/^- \[([^\]]+)\]\(https:\/\/github\.com\/([^)]+)\)(?: - (.*))?$/);
      if (!m) throw new Error(`Unrecognised line: ${l}`);
      return { name: m[1], login: m[2], message: m[3] ?? "", line: l };
    });

  const report: string[] = ["# Migration report", ""];
  const problems: string[] = [];
  const confirm: string[] = [];
  const entries: RenderEntry[] = [];
  const counts = { verified: 0, override: 0, unverifiable: 0 };

  for (const r of rows) {
    const ov = overrides[r.login];
    let id: number;
    let currentLogin: string | null;
    if (ov) {
      id = ov.id;
      currentLogin = (await gh.userById(id))?.login ?? null;
      counts.override++;
      report.push(`- override \`${r.login}\` → ${id} (${currentLogin ?? "account not found, no link"}): ${ov.evidence}`);
      if (ov.needsConfirmation) confirm.push(`\`${r.login}\` → ${id}: ${ov.evidence}`);
    } else {
      const u = await gh.userByLogin(r.login);
      if (!u) {
        problems.push(`\`${r.login}\` doesn't resolve and has no override`);
        continue;
      }
      id = u.id;
      currentLogin = u.login;
      // Cross-check against whoever opened the PR that added the entry.
      const prNum = originPr(r.login);
      let pr = prNum ? await gh.pull(prNum).catch(() => undefined) : undefined;
      // Only trust a PR whose own changes mention this username.
      if (pr && prNum) {
        // Lines the PR added (diffs also carry unchanged neighbouring lines as context).
        const added = (await gh.pullFiles(prNum))
          .flatMap((f) => (f.patch ?? "").split("\n"))
          .filter((l) => l.startsWith("+"))
          .join("\n")
          .toLowerCase();
        if (!added.includes(r.login.toLowerCase())) pr = undefined;
      }
      if (pr && pr.user.id !== OWNER_ID) {
        if (pr.user.id === id) counts.verified++;
        else problems.push(`\`${r.login}\` is account ${id}, but PR #${prNum} that added it was opened by ${pr.user.login} (${pr.user.id}). Possibly a re-registered username.`);
      } else {
        counts.unverifiable++;
        report.push(`- unverifiable \`${r.login}\` → ${id}: ${pr ? `added by the maintainer in #${prNum}` : "no PR found whose changes contain this username"}`);
      }
      if (currentLogin !== r.login) report.push(`- link case/name change: \`${r.login}\` → \`${currentLogin}\``);
    }
    entries.push({ name: r.name, message: r.message, login: currentLogin, id, file: `${currentLogin ?? r.login}.md` });
  }

  // Unique ids and filenames.
  const ids = new Map<number, string>();
  const files = new Map<string, string>();
  for (const e of entries) {
    const n = e.id as number;
    if (ids.has(n)) problems.push(`ID ${n} appears twice: ${ids.get(n)} and ${e.file}`);
    ids.set(n, e.file);
    const key = e.file.toLowerCase();
    if (files.has(key)) problems.push(`Filename collision: ${files.get(key)} and ${e.file}`);
    files.set(key, e.file);
  }

  // Names and messages must survive unchanged.
  const before = rows.map((r) => `${r.name}\u0000${r.message}`).sort();
  const after = entries.map((e) => `${e.name}\u0000${e.message}`).sort();
  if (before.length !== after.length || before.some((v, i) => v !== after[i])) problems.push("Names/messages differ after migration");

  const dir = join(out, CONTRIBUTORS_DIR);
  mkdirSync(dir, { recursive: true });
  for (const e of entries) writeFileSync(join(dir, e.file), serializeEntry({ name: e.name, message: e.message, id: e.id }));
  writeFileSync(join(out, CONTRIBUTORS_FILE), renderContributors(entries));

  const summary = [
    `Entries: ${rows.length} in, ${entries.length} written`,
    `Cross-checked against the original PR author: ${counts.verified}`,
    `Added by the maintainer or without a PR (not cross-checkable): ${counts.unverifiable}`,
    `Overrides applied: ${counts.override}`,
    `Without a profile link (account not found): ${entries.filter((e) => !e.login).map((e) => e.name).join(", ") || "none"}`,
  ];
  const text = [
    ...report.slice(0, 2),
    ...summary.map((s) => `- ${s}`),
    "",
    "## Needs your confirmation",
    ...(confirm.length ? confirm.map((c) => `- ${c}`) : ["- nothing"]),
    "",
    "## Problems",
    ...(problems.length ? problems.map((p) => `- ${p}`) : ["- none"]),
    "",
    "## Details",
    ...report.slice(2),
    "",
  ].join("\n");
  const reportPath = arg("--report");
  if (reportPath) writeFileSync(reportPath, text);
  console.log(text);
  if (problems.length) process.exitCode = 1;
}

await main();
