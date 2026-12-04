// Runs every past ADD_YOUR_NAME.md PR through the new rules and compares with what happened.
// Read-only: nothing on GitHub changes.
//
//   node replay.ts [--report replay.md]
import { writeFileSync } from "node:fs";
import { LEGACY_FORM } from "./lib/config.ts";
import { decide, extractLegacyEntry } from "./lib/decide.ts";
import { GitHubReader, type Pull } from "./lib/github.ts";

class HistoryReader extends GitHubReader {
  allPulls(): Promise<Pull[]> {
    return this.all<Pull>(`/repos/SashankBhamidi/git-gang/pulls?state=all&base=master`);
  }
}

async function main() {
  const pat = process.env.GH_PAT;
  if (!pat) throw new Error("GH_PAT is not set");
  const gh = new HistoryReader(pat);
  const pulls = (await gh.allPulls()).sort((a, b) => a.number - b.number);

  const rows: { pr: Pull; merged: boolean; verdict: string; detail: string }[] = [];
  for (const pr of pulls) {
    const files = await gh.pullFiles(pr.number);
    const form = files.find((f) => f.filename === LEGACY_FORM);
    if (!form || files.length !== 1) continue;
    // Rebuild what the entry would look like in the new format, from the lines the PR added.
    const added = (form.patch ?? "").split("\n").filter((l) => l.startsWith("+")).map((l) => l.slice(1)).join("\n");
    const entry = extractLegacyEntry(added);
    if (!entry) continue;
    const text = `Name: ${entry.name}\nMessage: ${entry.message}\n`;
    const d = decide(
      { number: pr.number, authorId: pr.user.id, authorLogin: pr.user.login, authorType: pr.user.type, headSha: pr.head.sha, files: [{ filename: `contributors/${pr.user.login}.md`, status: "added", text }] },
      // History can't tell us about stars or earlier duplicates; judge the content only.
      { existingIds: new Set(), starred: true, ownerApprovedHead: false },
    );
    rows.push({ pr, merged: !!pr.merged_at, verdict: d.verdict, detail: [...d.problems, ...d.holds].join(" ") });
  }

  const merged = rows.filter((r) => r.merged);
  const changed = merged.filter((r) => r.verdict !== "valid");
  const lines = [
    "# Replay of past contribution PRs",
    "",
    `- PRs with a single ADD_YOUR_NAME.md change: ${rows.length} (${merged.length} merged)`,
    `- Merged PRs the new rules would also accept: ${merged.length - changed.length}`,
    `- Merged PRs the new rules would treat differently: ${changed.length}`,
    "",
    "## Merged, but different under the new rules",
    ...(changed.length ? changed.map((r) => `- #${r.pr.number} @${r.pr.user.login}: **${r.verdict}**. ${r.detail}`) : ["- none"]),
    "",
    "## Not merged: what the new rules say",
    ...rows.filter((r) => !r.merged).map((r) => `- #${r.pr.number} @${r.pr.user.login}: ${r.verdict}${r.detail ? `. ${r.detail}` : ""}`),
    "",
  ].join("\n");
  const i = process.argv.indexOf("--report");
  if (i >= 0) writeFileSync(process.argv[i + 1], lines);
  console.log(lines);
}

await main();
