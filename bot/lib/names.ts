const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function graphemeCount(s: string): number {
  let n = 0;
  for (const _ of segmenter.segment(s)) n++;
  return n;
}

function capitalizePart(part: string): string {
  if (part === "") return part;
  const lower = part.toLowerCase();
  // Scottish/Irish "mc" prefix: mcdonald -> McDonald
  if (lower.length > 2 && lower.startsWith("mc")) {
    return "Mc" + lower.charAt(2).toUpperCase() + lower.slice(3);
  }
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function capitalizeWord(word: string): string {
  // mary-jane -> Mary-Jane, o'brien -> O'Brien
  return word
    .split("-")
    .map((h) => h.split("'").map(capitalizePart).join("'"))
    .join("-");
}

// Title-case a name only when it was typed entirely in lowercase.
// Anything with a capital letter is kept as typed ("DJ Khaled", "Mack", "deVries").
export function displayName(raw: string): string {
  const name = raw.normalize("NFC").trim().replace(/\s+/g, " ");
  if (name !== name.toLowerCase()) return name;
  if (!/\p{Ll}/u.test(name)) return name; // no letters with case (e.g. CJK) - leave alone
  return name.split(" ").map(capitalizeWord).join(" ");
}

// Same ordering as the old sort-contributors.js (first word, case-insensitive),
// with deterministic tie-breakers instead of insertion order.
export function compareEntries(
  a: { name: string; tiebreak: string },
  b: { name: string; tiebreak: string },
): number {
  const fa = a.name.split(" ")[0].toLowerCase();
  const fb = b.name.split(" ")[0].toLowerCase();
  return (
    fa.localeCompare(fb) ||
    a.name.toLowerCase().localeCompare(b.name.toLowerCase()) ||
    a.tiebreak.localeCompare(b.tiebreak)
  );
}
