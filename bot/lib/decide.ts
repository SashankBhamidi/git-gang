import { CONTRIBUTORS_DIR, LEGACY_FORM, LIMITS, RESERVED_FILES } from "./config.ts";
import { describeProblem, normalizeText, parseEntry } from "./entry.ts";
import { displayName } from "./names.ts";
import { findProfanity } from "./profanity.ts";
import { checkMessage, checkName } from "./validate.ts";

export type Verdict = "legacy" | "not-a-contribution" | "unauthorized" | "invalid" | "duplicate" | "needs-star" | "moderation" | "valid";

export type PrFile = {
  filename: string;
  status: string; // added | modified | removed | renamed | ...
  // file text at the PR head; null when too large or not fetched
  text: string | null;
};

export type PrSnapshot = {
  number: number;
  authorId: number;
  authorLogin: string;
  authorType: string; // "User" | "Bot" | ...
  headSha: string;
  files: PrFile[];
};

export type RepoFacts = {
  existingIds: ReadonlySet<number>;
  starred: boolean;
  // the owner approved this exact head commit (clears a moderation hold)
  ownerApprovedHead: boolean;
};

export type Decision = {
  verdict: Verdict;
  // things the contributor must fix
  problems: string[];
  // why it's held for the owner (never shown verbatim if it would echo blocked words)
  holds: string[];
  // the parsed entry, when we got that far (used for prefilled links and comments)
  entry?: { name: string; message: string };
  entryPath?: string;
};

// contributors/<file>.md, directly in the folder, not reserved, not a curated "_" entry
const ENTRY_PATH_RE = new RegExp(`^${CONTRIBUTORS_DIR}/([A-Za-z0-9][A-Za-z0-9._-]{0,99})\\.md$`);

// Pull Name/Message out of the old ADD_YOUR_NAME.md form so we can prefill the new format.
export function extractLegacyEntry(text: string | null): { name: string; message: string } | undefined {
  if (!text) return undefined;
  const t = normalizeText(text);
  const name = t.match(/^\s*-?\s*Name:[ \t]*(.*)$/im)?.[1]?.trim() ?? "";
  const message = t.match(/^\s*-?\s*Message:[ \t]*(.*)$/im)?.[1]?.trim() ?? "";
  return name ? { name, message } : undefined;
}

export function decide(pr: PrSnapshot, facts: RepoFacts): Decision {
  const legacy = pr.files.find((f) => f.filename === LEGACY_FORM);
  if (legacy) {
    return { verdict: "legacy", problems: [], holds: [], entry: extractLegacyEntry(legacy.text) };
  }

  const inDir = pr.files.filter((f) => f.filename.startsWith(`${CONTRIBUTORS_DIR}/`));
  if (inDir.length === 0) return { verdict: "not-a-contribution", problems: [], holds: [] };
  if (inDir.length !== pr.files.length) {
    const others = pr.files.filter((f) => !inDir.includes(f)).map((f) => f.filename);
    return { verdict: "unauthorized", problems: [`This PR also changes files outside \`${CONTRIBUTORS_DIR}/\`: ${others.map((o) => `\`${o}\``).join(", ")}.`], holds: [] };
  }

  const problems: string[] = [];
  if (pr.authorType !== "User") problems.push("Entries have to come from a personal GitHub account.");

  if (inDir.length > 1) {
    problems.push(`Add exactly one file. This PR changes ${inDir.length} files in \`${CONTRIBUTORS_DIR}/\`.`);
    return { verdict: "invalid", problems, holds: [] };
  }

  const file = inDir[0];
  const m = file.filename.match(ENTRY_PATH_RE);
  if (file.status !== "added") {
    problems.push("Add a new file for yourself instead of changing an existing one.");
  } else if (!m || RESERVED_FILES.includes(file.filename.slice(CONTRIBUTORS_DIR.length + 1))) {
    problems.push(`Name your file like \`${CONTRIBUTORS_DIR}/${pr.authorLogin}.md\` (letters, numbers, \`-\`, \`_\` or \`.\`, ending in \`.md\`).`);
  }
  if (problems.length) return { verdict: "invalid", problems, holds: [], entryPath: file.filename };

  if (file.text === null) {
    return { verdict: "invalid", problems: [`Your file is too large. Keep it under ${LIMITS.fileBytes} bytes.`], holds: [], entryPath: file.filename };
  }

  const parsed = parseEntry(file.text);
  if (!parsed.ok) {
    return { verdict: "invalid", problems: parsed.problems.map(describeProblem), holds: [], entryPath: file.filename };
  }
  const entry = { name: displayName(parsed.fields.name), message: parsed.fields.message.normalize("NFC") };
  if (parsed.hasIdLine) problems.push("Remove the `ID:` line. The bot adds it for you after merging.");

  const valueIssues = [...checkName(entry.name), ...checkMessage(entry.message)];
  problems.push(...valueIssues.filter((v) => v.severity === "reject").map((v) => v.text));
  if (problems.length) return { verdict: "invalid", problems, holds: [], entry, entryPath: file.filename };

  if (facts.existingIds.has(pr.authorId)) {
    return { verdict: "duplicate", problems: [], holds: [], entry, entryPath: file.filename };
  }

  if (!facts.starred) return { verdict: "needs-star", problems: [], holds: [], entry, entryPath: file.filename };

  const holds = valueIssues.filter((v) => v.severity === "hold").map((v) => v.text);
  if (findProfanity(entry.name).length) holds.push("The language filter flagged your name.");
  if (findProfanity(entry.message).length) holds.push("The language filter flagged your message.");
  if (holds.length && !facts.ownerApprovedHead) return { verdict: "moderation", problems: [], holds, entry, entryPath: file.filename };

  return { verdict: "valid", problems: [], holds: [], entry, entryPath: file.filename };
}
