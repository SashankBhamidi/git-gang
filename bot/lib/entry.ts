// Contributor file format (line based, not YAML):
//   Name: Jane Doe
//   Message: Hello: colons are fine
//   ID: 12345678        (written by the bot only)

export type EntryFields = {
  name: string;
  message: string;
  // number = GitHub user id, "none" = deliberately unlinked, undefined = not recorded yet
  id: number | "none" | undefined;
};

export type ParseProblem =
  | { code: "empty" }
  | { code: "unknown-key"; line: number; key: string }
  | { code: "duplicate-key"; line: number; key: string }
  | { code: "not-a-field"; line: number; text: string }
  | { code: "missing-name" }
  | { code: "bad-id"; line: number; value: string };

export type ParseResult =
  | { ok: true; fields: EntryFields; hasIdLine: boolean }
  | { ok: false; problems: ParseProblem[] };

const KEYS = ["name", "message", "id"] as const;
type Key = (typeof KEYS)[number];

export function normalizeText(raw: string): string {
  return raw.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
}

export function parseEntry(raw: string): ParseResult {
  const text = normalizeText(raw);
  const problems: ParseProblem[] = [];
  const seen = new Map<Key, string>();
  let idLine = 0;

  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const line = lines[i].trim();
    if (line === "") continue;

    // Accept the old "- Name:" list style people copy from the previous form.
    const body = line.replace(/^-\s*/, "");
    const colon = body.indexOf(":");
    if (colon <= 0) {
      problems.push({ code: "not-a-field", line: lineNo, text: line });
      continue;
    }
    const key = body.slice(0, colon).trim().toLowerCase();
    const value = body.slice(colon + 1).trim();
    if (!(KEYS as readonly string[]).includes(key)) {
      problems.push({ code: "unknown-key", line: lineNo, key: body.slice(0, colon).trim() });
      continue;
    }
    if (seen.has(key as Key)) {
      problems.push({ code: "duplicate-key", line: lineNo, key: body.slice(0, colon).trim() });
      continue;
    }
    seen.set(key as Key, value);
    if (key === "id") idLine = lineNo;
  }

  if (seen.size === 0 && problems.length === 0) return { ok: false, problems: [{ code: "empty" }] };

  const name = seen.get("name") ?? "";
  if (name === "") problems.push({ code: "missing-name" });

  let id: EntryFields["id"];
  const idRaw = seen.get("id");
  if (idRaw !== undefined) {
    if (idRaw.toLowerCase() === "none") id = "none";
    else if (/^[1-9]\d{0,11}$/.test(idRaw)) id = Number(idRaw);
    else problems.push({ code: "bad-id", line: idLine, value: idRaw });
  }

  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, fields: { name, message: seen.get("message") ?? "", id }, hasIdLine: idRaw !== undefined };
}

export function serializeEntry(fields: EntryFields): string {
  const lines = [`Name: ${fields.name}`, `Message: ${fields.message}`.trimEnd()];
  if (fields.id !== undefined) lines.push(`ID: ${fields.id}`);
  return lines.join("\n") + "\n";
}

export function describeProblem(p: ParseProblem): string {
  switch (p.code) {
    case "empty":
      return "The file is empty. Add a `Name:` line and a `Message:` line.";
    case "unknown-key":
      return `Line ${p.line}: \`${p.key}\` isn't a field. Only \`Name:\` and \`Message:\` are used.`;
    case "duplicate-key":
      return `Line ${p.line}: \`${p.key}\` appears more than once. Keep just one.`;
    case "not-a-field":
      return `Line ${p.line} isn't a \`Name:\` or \`Message:\` line. Keep your message on a single line.`;
    case "missing-name":
      return "Add your name after `Name:`.";
    case "bad-id":
      return `Line ${p.line}: remove the \`ID:\` line. The bot adds it for you after merging.`;
  }
}
