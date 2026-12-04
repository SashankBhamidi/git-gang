import assert from "node:assert/strict";
import { test } from "node:test";
import { parseEntry, serializeEntry } from "../lib/entry.ts";

test("parses the basic format", () => {
  const r = parseEntry("Name: Jane Doe\nMessage: Hello!\n");
  assert.deepEqual(r, { ok: true, fields: { name: "Jane Doe", message: "Hello!", id: undefined }, hasIdLine: false });
});

test("keeps colons and quotes in the message", () => {
  const r = parseEntry('Name: Jane\nMessage: Note: "it\'s" #1 :)');
  assert.ok(r.ok);
  assert.equal(r.fields.message, 'Note: "it\'s" #1 :)');
});

test("accepts CRLF, a BOM, the old '- ' prefix and any key case", () => {
  const r = parseEntry("﻿- name: Jane\r\n- MESSAGE: hi\r\n");
  assert.ok(r.ok);
  assert.equal(r.fields.name, "Jane");
  assert.equal(r.fields.message, "hi");
});

test("message is optional", () => {
  const r = parseEntry("Name: Jane");
  assert.ok(r.ok);
  assert.equal(r.fields.message, "");
});

test("reads the bot's ID line", () => {
  const r = parseEntry("Name: Jane\nMessage: hi\nID: 12345");
  assert.ok(r.ok);
  assert.equal(r.fields.id, 12345);
  assert.equal(r.hasIdLine, true);
  const none = parseEntry("Name: Jane\nID: none");
  assert.ok(none.ok);
  assert.equal(none.fields.id, "none");
});

test("rejects problems with clear codes", () => {
  const codes = (t: string) => {
    const r = parseEntry(t);
    return r.ok ? [] : r.problems.map((p) => p.code);
  };
  assert.deepEqual(codes(""), ["empty"]);
  assert.deepEqual(codes("Message: hi"), ["missing-name"]);
  assert.deepEqual(codes("Name: a\nName: b"), ["duplicate-key"]);
  assert.deepEqual(codes("Name: a\nUsername: jane"), ["unknown-key"]);
  assert.deepEqual(codes("Name: a\nMessage: line one\nline two"), ["not-a-field"]);
  assert.deepEqual(codes("Name: a\nID: abc"), ["bad-id"]);
});

test("serialize then parse round-trips", () => {
  const fields = { name: "Jane: The Great", message: "Hi: there", id: 42 as const };
  const r = parseEntry(serializeEntry(fields));
  assert.ok(r.ok);
  assert.deepEqual(r.fields, fields);
});
