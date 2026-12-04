import { PINNED_IDS } from "./config.ts";
import { compareEntries } from "./names.ts";

export type RenderEntry = {
  name: string;
  message: string;
  // current login, or null when the account can't be resolved (rendered without a link)
  login: string | null;
  id: number | "none" | undefined;
  file: string;
};

const HEADER = [
  "# Contributors",
  "",
  "Welcome to the Git Gang! These amazing developers have joined our community.",
  "",
  "## Our Contributors",
  "",
];

// Keep user text from forming links, images, HTML or emphasis.
function escapeName(s: string): string {
  return s.replace(/[\\\[\]<>*_`]/g, (c) => `\\${c}`);
}
function escapeMessage(s: string): string {
  return s.replace(/[\\\[\]<>`]/g, (c) => `\\${c}`);
}

export function renderLine(e: RenderEntry): string {
  const name = escapeName(e.name);
  const head = e.login ? `- [${name}](https://github.com/${e.login})` : `- ${name}`;
  return e.message ? `${head} - ${escapeMessage(e.message)}` : head;
}

export function sortEntries(entries: RenderEntry[]): RenderEntry[] {
  const pinned = PINNED_IDS.map((id) => entries.find((e) => e.id === id)).filter((e): e is RenderEntry => !!e);
  const rest = entries
    .filter((e) => !pinned.includes(e))
    .sort((a, b) => compareEntries({ name: a.name, tiebreak: String(a.id ?? a.file) }, { name: b.name, tiebreak: String(b.id ?? b.file) }));
  return [...pinned, ...rest];
}

export function renderContributors(entries: RenderEntry[]): string {
  const sorted = sortEntries(entries);
  return [...HEADER, `Total contributors: ${sorted.length}`, "", ...sorted.map(renderLine), ""].join("\n");
}

const BADGE_RE = /!\[Contributors\]\(https:\/\/img\.shields\.io\/badge\/contributors-\d+-brightgreen\.svg\?style=flat-square\)/;

export function updateBadge(readme: string, count: number): string {
  if (!BADGE_RE.test(readme)) throw new Error("Contributors badge not found in README.md");
  return readme.replace(
    BADGE_RE,
    `![Contributors](https://img.shields.io/badge/contributors-${count}-brightgreen.svg?style=flat-square)`,
  );
}
