import { appendFileSync } from "node:fs";
import { OWNER } from "./config.ts";
import type { GitHubWriter } from "./github.ts";

export type Action =
  | { type: "comment"; pr: number; body: string; existingId?: number }
  | { type: "labels"; pr: number; add: string[]; remove: string[] }
  | { type: "link-issue"; pr: number; issue: number; newBody: string }
  | { type: "merge"; pr: number; sha: string; title: string }
  | { type: "close"; pr: number }
  | { type: "moderation-issue"; pr: number; title: string; body: string; existing?: number }
  | { type: "close-issue"; issue: number; reason: string };

export interface Executor {
  run(a: Action): Promise<string>;
}

function describe(a: Action): string {
  switch (a.type) {
    case "comment":
      return `#${a.pr}: ${a.existingId ? "update" : "post"} status comment\n${a.body}`;
    case "labels":
      return `#${a.pr}: labels +[${a.add.join(", ")}] -[${a.remove.join(", ")}]`;
    case "link-issue":
      return `#${a.pr}: link issue #${a.issue}`;
    case "merge":
      return `#${a.pr}: squash-merge at ${a.sha.slice(0, 7)} as "${a.title}"`;
    case "close":
      return `#${a.pr}: close`;
    case "moderation-issue":
      return `#${a.pr}: ${a.existing ? `update moderation issue #${a.existing}` : "open moderation issue"}`;
    case "close-issue":
      return `close issue #${a.issue} (${a.reason})`;
  }
}

// Prints what would happen. Holds no client, so it can't write anything.
export class DryRunExecutor implements Executor {
  async run(a: Action): Promise<string> {
    const text = describe(a);
    console.log(`[dry-run] ${text}`);
    if (process.env.GITHUB_STEP_SUMMARY) {
      const fence = "````";
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${fence}text\n${text.replaceAll(fence, "```")}\n${fence}\n\n`);
    }
    return "dry-run";
  }
}

export class LiveExecutor implements Executor {
  private gh: GitHubWriter;
  // GITHUB_TOKEN client: its issues notify the owner (actions by the owner's PAT don't)
  private bot: GitHubWriter;
  constructor(gh: GitHubWriter, bot: GitHubWriter) {
    this.gh = gh;
    this.bot = bot;
  }

  async run(a: Action): Promise<string> {
    console.log(`[live] ${describe(a).split("\n")[0]}`);
    switch (a.type) {
      case "comment":
        if (a.existingId) await this.gh.updateComment(a.existingId, a.body);
        else await this.gh.createComment(a.pr, a.body);
        return "ok";
      case "labels":
        if (a.add.length) await this.gh.addLabels(a.pr, a.add);
        for (const l of a.remove) await this.gh.removeLabel(a.pr, l);
        return "ok";
      case "link-issue":
        await this.gh.editPullBody(a.pr, a.newBody);
        return "ok";
      case "merge":
        return this.gh.mergeAt(a.pr, a.sha, a.title);
      case "close":
        await this.gh.closeIssueOrPull(a.pr);
        return "ok";
      case "moderation-issue":
        if (a.existing) await this.bot.updateIssue(a.existing, { body: a.body });
        else await this.bot.createIssue(a.title, a.body, ["moderation", "urgent"], [OWNER]);
        return "ok";
      case "close-issue":
        await this.bot.updateIssue(a.issue, { state: "closed" });
        return "ok";
    }
  }
}
