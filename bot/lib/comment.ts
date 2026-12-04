import { CONTRIBUTORS_DIR, DEFAULT_BRANCH, OWNER, REPO } from "./config.ts";
import type { Decision, Verdict } from "./decide.ts";

const REPO_URL = `https://github.com/${OWNER}/${REPO}`;
const MARKER_RE = /<!-- git-gang:status sha=([0-9a-f]{40}) verdict=([a-z-]+) -->/;

export function statusMarker(sha: string, verdict: Verdict): string {
  return `<!-- git-gang:status sha=${sha} verdict=${verdict} -->`;
}

export function readMarker(body: string): { sha: string; verdict: string } | undefined {
  const m = body.match(MARKER_RE);
  return m ? { sha: m[1], verdict: m[2] } : undefined;
}

// Inline code that can't be broken out of, so user text can't render markdown or @mention anyone.
export function code(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${pad}${text.replace(/\n/g, " ").slice(0, 300)}${pad}${fence}`;
}

// Opens GitHub's editor with a new file already named and filled in.
export function prefilledLink(login: string, name = "", message = ""): string {
  const filename = encodeURIComponent(`${login}.md`);
  const value = encodeURIComponent(`Name: ${name}\nMessage: ${message}\n`);
  return `${REPO_URL}/new/${DEFAULT_BRANCH}/${CONTRIBUTORS_DIR}?filename=${filename}&value=${value}`;
}

function entryBlock(d: Decision): string[] {
  if (!d.entry) return [];
  return ["", `- **Name:** ${code(d.entry.name)}`, ...(d.entry.message ? [`- **Message:** ${code(d.entry.message)}`] : [])];
}

const STAR_LINK = `[star this repository](${REPO_URL})`;

export function statusComment(d: Decision, login: string, sha: string): string {
  const lines: string[] = [];
  switch (d.verdict) {
    case "valid":
      lines.push(`## Welcome to the Git Gang, @${login}!`, "", `Everything looks good. Merging now, and you'll appear in the [contributors list](${REPO_URL}/blob/${DEFAULT_BRANCH}/CONTRIBUTORS.md) in a minute or two.`, ...entryBlock(d));
      break;
    case "needs-star":
      lines.push(
        "## Almost there!",
        "",
        `Your entry looks good. One last step: please ${STAR_LINK} ⭐`,
        "",
        "That's it. You don't need to change anything else. The bot checks again automatically and merges your PR once you've starred.",
        ...entryBlock(d),
      );
      break;
    case "invalid":
      lines.push(
        "## A small fix is needed",
        "",
        ...d.problems.map((p) => `- ${p}`),
        "",
        "Push a new commit to this PR with the fix, and the bot will check again automatically.",
        "",
        `Or start fresh with your entry already filled in: [add your entry](${prefilledLink(login, d.entry?.name, d.entry?.message)}), then close this PR.`,
      );
      break;
    case "legacy":
      lines.push(
        "## Git Gang has a new way to join",
        "",
        `Instead of editing \`ADD_YOUR_NAME.md\`, everyone now adds their own small file in \`${CONTRIBUTORS_DIR}/\`. It's quicker, and your entry can't clash with anyone else's.`,
        "",
        `**[Click here to add your entry](${prefilledLink(login, d.entry?.name, d.entry?.message)})**${d.entry ? ". It's already filled in with what you wrote" : ""}. Then click **Commit changes** → **Propose changes** → **Create pull request**.`,
        "",
        "You can close this PR once the new one is open.",
      );
      break;
    case "duplicate":
      lines.push(
        "## You're already in the Git Gang!",
        "",
        `Your GitHub account is already in the [contributors list](${REPO_URL}/blob/${DEFAULT_BRANCH}/CONTRIBUTORS.md), and each person can join once, so I'm closing this PR. To change your entry, [open an issue](${REPO_URL}/issues/new?template=update-entry.md).`,
      );
      break;
    case "moderation":
      lines.push(
        "## Thanks! A maintainer will take a quick look",
        "",
        ...d.holds.map((h) => `- ${h}`),
        "",
        "You don't need to do anything. If it's fine it gets merged as is, otherwise you'll get a note here.",
      );
      break;
    case "unauthorized":
      lines.push(
        "## Only your entry file can be in this PR",
        "",
        ...d.problems.map((p) => `- ${p}`),
        "",
        `Please remove the other changes, or start fresh: [add your entry](${prefilledLink(login)}).`,
      );
      break;
    case "not-a-contribution":
      lines.push(
        "## Looking to join the Git Gang?",
        "",
        `This PR doesn't add an entry in \`${CONTRIBUTORS_DIR}/\`. To join, [add your entry](${prefilledLink(login)}). If this PR is about something else, a maintainer will take a look.`,
      );
      break;
  }
  return [...lines, "", statusMarker(sha, d.verdict)].join("\n");
}

export function moderationIssueBody(prNumber: number, login: string, d: Decision): string {
  return [
    `PR #${prNumber} from ${code(login)} is waiting for review.`,
    "",
    ...d.holds.map((h) => `- ${h.replace(/^Your /, "Their ")}`),
    ...entryBlock(d),
    "",
    "Approve the PR to merge it as is (the approval applies to its current commit), or close it.",
    "",
    `<!-- git-gang:moderation pr=${prNumber} -->`,
  ].join("\n");
}
