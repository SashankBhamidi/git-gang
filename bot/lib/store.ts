import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CONTRIBUTORS_DIR, RESERVED_FILES } from "./config.ts";
import { type EntryFields, parseEntry } from "./entry.ts";

export type StoredEntry = { file: string; fields: EntryFields };

// Reads every contributors/*.md entry. Throws on any malformed file:
// an entry must never be dropped silently.
export function loadEntries(root: string): StoredEntry[] {
  const dir = join(root, CONTRIBUTORS_DIR);
  if (!existsSync(dir)) return [];
  const out: StoredEntry[] = [];
  const errors: string[] = [];
  for (const file of readdirSync(dir).sort()) {
    if (!file.endsWith(".md") || RESERVED_FILES.includes(file)) continue;
    const parsed = parseEntry(readFileSync(join(dir, file), "utf8"));
    if (parsed.ok) out.push({ file, fields: parsed.fields });
    else errors.push(`${CONTRIBUTORS_DIR}/${file}: ${parsed.problems.map((p) => p.code).join(", ")}`);
  }
  if (errors.length) throw new Error(`Malformed contributor files:\n${errors.join("\n")}`);
  return out;
}

export function existsDir(root: string): boolean {
  return existsSync(join(root, CONTRIBUTORS_DIR));
}
