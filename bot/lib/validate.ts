import { LIMITS } from "./config.ts";
import { graphemeCount } from "./names.ts";

export type ValueIssue = {
  field: "name" | "message";
  // reject: contributor must fix; hold: owner reviews
  severity: "reject" | "hold";
  text: string;
};

// Invisible or direction-changing characters that can hide or disguise text.
const HIDDEN_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁠-⁤⁦-⁩﻿]/u;

// Anything that looks like a link, domain or email.
const LINK_RE =
  /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|dev|app|co|me|ai|xyz|in|us|uk|info|biz|site|online|store|shop|tech|link|gg|ly|tv|so|sh|to)\b|\S+@\S+\.\S+)/i;

// Phrases that usually mean self-promotion. These are held for review, not rejected.
const PROMO_RE =
  /\b(founder of|co-?founder|ceo of|hire me|check out my|visit my|my (company|startup|agency|business|services|product|channel)|subscribe|follow me on|dm me|contact me|we build|we offer|premium|services for|best \w+ (company|agency))\b/i;

export function checkName(name: string): ValueIssue[] {
  const issues: ValueIssue[] = [];
  const n = graphemeCount(name);
  if (n > LIMITS.nameGraphemes) {
    issues.push({ field: "name", severity: "reject", text: `Your name is ${n} characters long. Keep it to ${LIMITS.nameGraphemes} or fewer.` });
  }
  if (HIDDEN_CHARS.test(name)) {
    issues.push({ field: "name", severity: "reject", text: "Your name contains invisible characters. Please retype it." });
  }
  if (LINK_RE.test(name)) {
    issues.push({ field: "name", severity: "reject", text: "Please remove the link from your name." });
  } else if (/[\[\]<>`@]/.test(name)) {
    issues.push({ field: "name", severity: "reject", text: "Your name can't contain `[`, `]`, `<`, `>`, `` ` `` or `@`." });
  }
  return issues;
}

export function checkMessage(message: string): ValueIssue[] {
  const issues: ValueIssue[] = [];
  const n = graphemeCount(message);
  if (n > LIMITS.messageGraphemes) {
    issues.push({ field: "message", severity: "reject", text: `Your message is ${n} characters long. Keep it to ${LIMITS.messageGraphemes} or fewer.` });
  }
  if (HIDDEN_CHARS.test(message)) {
    issues.push({ field: "message", severity: "reject", text: "Your message contains invisible characters. Please retype it." });
  }
  if (LINK_RE.test(message)) {
    issues.push({ field: "message", severity: "reject", text: "Please remove the link from your message. Links aren't allowed in entries." });
  } else if (PROMO_RE.test(message)) {
    issues.push({ field: "message", severity: "hold", text: "Your message looks like it might be promoting something, so a maintainer will take a quick look." });
  }
  return issues;
}
