import assert from "node:assert/strict";
import { test } from "node:test";
import { code, prefilledLink, readMarker, statusComment } from "../lib/comment.ts";
import { decide, type PrFile, type PrSnapshot, type RepoFacts } from "../lib/decide.ts";

const SHA = "a".repeat(40);
const pr = (files: PrFile[], extra: Partial<PrSnapshot> = {}): PrSnapshot => ({
  number: 1,
  authorId: 1000,
  authorLogin: "jane",
  authorType: "User",
  headSha: SHA,
  files,
  ...extra,
});
const facts = (extra: Partial<RepoFacts> = {}): RepoFacts => ({ existingIds: new Set([1, 2]), starred: true, ownerApprovedHead: false, ...extra });
const add = (filename: string, text: string | null): PrFile => ({ filename, status: "added", text });
const good = add("contributors/jane.md", "Name: Jane Doe\nMessage: Hello!");

test("valid entry", () => {
  const d = decide(pr([good]), facts());
  assert.equal(d.verdict, "valid");
  assert.deepEqual(d.entry, { name: "Jane Doe", message: "Hello!" });
});

test("filename doesn't have to match the username", () => {
  assert.equal(decide(pr([add("contributors/your-name.md", "Name: Jane")]), facts()).verdict, "valid");
});

test("old ADD_YOUR_NAME.md PRs are recognised and their entry recovered", () => {
  const legacy = { filename: "ADD_YOUR_NAME.md", status: "modified", text: "# Add Your Name\n\n- Name: Jane\n- Username: jane\n- Message: Hi" };
  const d = decide(pr([legacy]), facts());
  assert.equal(d.verdict, "legacy");
  assert.deepEqual(d.entry, { name: "Jane", message: "Hi" });
});

test("verdict matrix", () => {
  const v = (p: PrSnapshot, f = facts()) => decide(p, f).verdict;
  assert.equal(v(pr([add("README.md", "x")])), "not-a-contribution");
  assert.equal(v(pr([good, add("README.md", "x")])), "unauthorized");
  assert.equal(v(pr([good, add("contributors/b.md", "Name: B")])), "invalid");
  assert.equal(v(pr([{ ...good, status: "modified" }])), "invalid");
  assert.equal(v(pr([add("contributors/README.md", "Name: x")])), "invalid");
  assert.equal(v(pr([add("contributors/_curated.md", "Name: x")])), "invalid");
  assert.equal(v(pr([add("contributors/sub/jane.md", "Name: x")])), "invalid");
  assert.equal(v(pr([add("contributors/jane.txt", "Name: x")])), "invalid");
  assert.equal(v(pr([add("contributors/jane.md", null)])), "invalid");
  assert.equal(v(pr([add("contributors/jane.md", "Message: no name")])), "invalid");
  assert.equal(v(pr([add("contributors/jane.md", "Name: Jane\nID: 5")])), "invalid");
  assert.equal(v(pr([add("contributors/jane.md", "Name: Jane\nMessage: visit jane.dev")])), "invalid");
  assert.equal(v(pr([good], { authorType: "Bot" })), "invalid");
  assert.equal(v(pr([good], { authorId: 2 })), "duplicate");
  assert.equal(v(pr([good]), facts({ starred: false })), "needs-star");
  assert.equal(v(pr([add("contributors/jane.md", "Name: Jane\nMessage: founder of Acme")])), "moderation");
});

test("an owner approval of the current head clears a moderation hold", () => {
  const promo = pr([add("contributors/jane.md", "Name: Jane\nMessage: founder of Acme")]);
  assert.equal(decide(promo, facts({ ownerApprovedHead: true })).verdict, "valid");
});

test("fix-it problems are reported before stars or duplicates", () => {
  const d = decide(pr([add("contributors/jane.md", "Name: Jane\nMessage: see x.com")], { authorId: 2 }), facts({ starred: false }));
  assert.equal(d.verdict, "invalid");
});

test("status comment carries a parseable marker", () => {
  const d = decide(pr([good]), facts());
  const body = statusComment(d, "jane", SHA);
  assert.deepEqual(readMarker(body), { sha: SHA, verdict: "valid" });
});

test("user text in comments can't escape its code span", () => {
  assert.equal(code("hi"), "`hi`");
  assert.equal(code("a`b"), "``a`b``");
  assert.equal(code("`x`"), "`` `x` ``");
  assert.ok(!code("@everyone").includes("\n"));
});

test("prefilled link opens a new file named after the user", () => {
  const url = new URL(prefilledLink("jane", "Jane Doe", "Hi & bye"));
  assert.equal(url.pathname, "/SashankBhamidi/git-gang/new/master/contributors");
  assert.equal(url.searchParams.get("filename"), "jane.md");
  assert.equal(url.searchParams.get("value"), "Name: Jane Doe\nMessage: Hi & bye\n");
});
