import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { OWNER_ID } from "../lib/config.ts";
import { findProfanity } from "../lib/profanity.ts";
import { type RenderEntry, renderContributors, renderLine, updateBadge } from "../lib/render.ts";

const e = (name: string, login: string | null, message = "", id: number | undefined = undefined): RenderEntry => ({ name, login, message, id, file: `${login ?? name}.md` });

test("renders the same line format as before", () => {
  assert.equal(renderLine(e("Jane", "jane", "Hi!")), "- [Jane](https://github.com/jane) - Hi!");
  assert.equal(renderLine(e("Jane", "jane")), "- [Jane](https://github.com/jane)");
  assert.equal(renderLine(e("Gone", null, "bye")), "- Gone - bye");
});

test("escapes markup in user text", () => {
  assert.equal(renderLine(e("[x](evil)", "jane")), "- [\\[x\\](evil)](https://github.com/jane)");
  assert.equal(renderLine(e("Jane", "jane", "<img src=x> `code`")), "- [Jane](https://github.com/jane) - \\<img src=x\\> \\`code\\`");
});

test("pins the owner first and counts everyone", () => {
  const out = renderContributors([e("bob", "bob", "", 5), e("Sashank Bhamidi", "SashankBhamidi", "", OWNER_ID), e("alice", "alice", "", 6)]);
  const lines = out.split("\n");
  assert.equal(lines[6], "Total contributors: 3");
  assert.deepEqual(lines.slice(8, 11), ["- [Sashank Bhamidi](https://github.com/SashankBhamidi)", "- [alice](https://github.com/alice)", "- [bob](https://github.com/bob)"]);
  assert.ok(out.endsWith("\n") && !out.endsWith("\n\n"));
});

test("badge update keeps the rest of the README", () => {
  const readme = "x\n[![Contributors](https://img.shields.io/badge/contributors-12-brightgreen.svg?style=flat-square)](CONTRIBUTORS.md)\ny";
  assert.equal(updateBadge(readme, 13), readme.replace("contributors-12-", "contributors-13-"));
  assert.throws(() => updateBadge("no badge", 1));
});

test("every current entry renders unchanged and passes the language filter", () => {
  const src = readFileSync(new URL("../../CONTRIBUTORS.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const lines = src.split("\n").filter((l) => l.startsWith("- ["));
  assert.ok(lines.length > 100);
  for (const l of lines) {
    const m = l.match(/^- \[([^\]]+)\]\(https:\/\/github\.com\/([^)]+)\)(?: - (.*))?$/);
    assert.ok(m, l);
    assert.equal(renderLine(e(m[1], m[2], m[3] ?? "")), l);
    assert.deepEqual(findProfanity(`${m[1]} ${m[3] ?? ""}`), [], l);
  }
});
