import { readFileSync } from "node:fs";

const DATA = new URL("./data/", import.meta.url);

function rot13(s: string): string {
  return s.replace(/[a-z]/gi, (c) => {
    const base = c <= "Z" ? 65 : 97;
    return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
  });
}

function readList(file: string, encoded: boolean): string[] {
  return readFileSync(new URL(file, DATA), "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("#"))
    .map((l) => (encoded ? rot13(l) : l).toLowerCase());
}

// "ass" -> /a{1,}s{2,}/ : tolerates stretched letters but never matches "as".
function pattern(word: string): string {
  let out = "";
  for (let i = 0; i < word.length; ) {
    let j = i;
    while (j < word.length && word[j] === word[i]) j++;
    out += `${word[i]}{${j - i},}`;
    i = j;
  }
  return out;
}

type Matcher = { word: string; re: RegExp };

function build(words: string[], whole: boolean): Matcher[] {
  return words.map((w) => ({ word: w, re: new RegExp(whole ? `^${pattern(w)}$` : pattern(w)) }));
}

let cache: { always: Matcher[]; word: Matcher[]; allow: Set<string> } | undefined;

function lists() {
  cache ??= {
    always: build(readList("blocklist-always.txt", true), false),
    word: build(readList("blocklist-word.txt", true), true),
    allow: new Set(readList("allowlist.txt", false)),
  };
  return cache;
}

const LEET: Record<string, string> = { "0": "o", "1": "i", "!": "i", "3": "e", "4": "a", "@": "a", "5": "s", "$": "s", "7": "t" };

export function normalizeForMatching(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[01!34@57$]/g, (c) => LEET[c] ?? c);
}

function tokens(text: string): string[] {
  const parts = normalizeForMatching(text).split(/[^\p{L}]+/u).filter(Boolean);
  // Also join runs of single letters: "f u c k" -> "fuck"
  const joined: string[] = [];
  let run = "";
  for (const p of parts) {
    if (p.length === 1) run += p;
    else {
      if (run.length > 1) joined.push(run);
      run = "";
    }
  }
  if (run.length > 1) joined.push(run);
  return [...parts, ...joined];
}

// Returns the blocked words found (for logs only; never echo them in public comments).
export function findProfanity(text: string): string[] {
  const { always, word, allow } = lists();
  const found = new Set<string>();
  for (const t of tokens(text)) {
    if (allow.has(t)) continue;
    for (const m of always) if (m.re.test(t)) found.add(m.word);
    for (const m of word) if (m.re.test(t)) found.add(m.word);
  }
  return [...found];
}
