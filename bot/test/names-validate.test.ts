import assert from "node:assert/strict";
import { test } from "node:test";
import { compareEntries, displayName, graphemeCount } from "../lib/names.ts";
import { findProfanity } from "../lib/profanity.ts";
import { checkMessage, checkName } from "../lib/validate.ts";

test("title-cases only all-lowercase names", () => {
  assert.equal(displayName("jane doe"), "Jane Doe");
  assert.equal(displayName("mary-jane o'brien"), "Mary-Jane O'Brien");
  assert.equal(displayName("ronald mcdonald"), "Ronald McDonald");
  // typed with capitals: kept exactly
  for (const n of ["DJ Khaled", "Mack", "deVries", "iPhone Fan", "LylaB"]) assert.equal(displayName(n), n);
  // scripts without case are left alone
  assert.equal(displayName("山田太郎"), "山田太郎");
  assert.equal(displayName("  jane   doe "), "Jane Doe");
});

test("counts graphemes, not code units", () => {
  assert.equal(graphemeCount("👩‍💻"), 1);
  assert.equal(graphemeCount("é"), 1);
});

test("sorts by first word, then full name, then id", () => {
  const e = (name: string, tiebreak: string) => ({ name, tiebreak });
  const list = [e("bob", "1"), e("Ansh Meshram", "9"), e("Ansh Kumar", "5"), e("Ansh Kumar", "2"), e("alice", "3")];
  assert.deepEqual(list.sort(compareEntries).map((x) => `${x.name}#${x.tiebreak}`), ["alice#3", "Ansh Kumar#2", "Ansh Kumar#5", "Ansh Meshram#9", "bob#1"]);
});

test("rejects links, hidden characters and markup in names", () => {
  assert.equal(checkName("Jane Doe").length, 0);
  assert.equal(checkName("Jane https://x.com")[0]?.severity, "reject");
  assert.equal(checkName("Jane​")[0]?.severity, "reject");
  assert.equal(checkName("[Jane](x)")[0]?.severity, "reject");
  assert.equal(checkName("@jane")[0]?.severity, "reject");
  assert.equal(checkName("x".repeat(61))[0]?.severity, "reject");
});

test("rejects links in messages and holds promo", () => {
  assert.equal(checkMessage("Happy to be here!").length, 0);
  assert.equal(checkMessage("see example.com")[0]?.severity, "reject");
  assert.equal(checkMessage("mail me a@b.co")[0]?.severity, "reject");
  assert.equal(checkMessage("www.thing")[0]?.severity, "reject");
  assert.equal(checkMessage("Founder of Acme, hire me")[0]?.severity, "hold");
  assert.equal(checkMessage("x".repeat(281))[0]?.severity, "reject");
  // ordinary punctuation isn't a link
  assert.equal(checkMessage("Learning Node.js and Next.js. Excited!").length, 0);
});

test("profanity: catches disguised words, ignores innocent ones", () => {
  // ROT13 so this file doesn't spell them out
  const rot = (s: string) => s.replace(/[a-z]/g, (c) => String.fromCharCode(((c.charCodeAt(0) - 97 + 13) % 26) + 97));
  for (const bad of [rot("shpx"), rot("shhhhpx guvf"), rot("s h p x"), "sh1t", "@ss", "B!tch"]) {
    assert.ok(findProfanity(bad).length > 0, `should flag ${JSON.stringify(bad)}`);
  }
  for (const ok of ["okkk", "class assessment", "Nazir Ahmed", "spicy food", "parapet", "as you wish", "Dickson", "Scunthorpe", "cockpit", "therapist"]) {
    assert.deepEqual(findProfanity(ok), [], `should not flag ${JSON.stringify(ok)}`);
  }
});
