import { execFileSync } from "node:child_process";

// Arguments are passed as an array: nothing here goes through a shell.
export function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

export function tryGit(cwd: string, args: string[]): { ok: boolean; out: string } {
  try {
    return { ok: true, out: git(cwd, args) };
  } catch (e) {
    const err = e as { stderr?: string; message: string };
    return { ok: false, out: (err.stderr ?? err.message).toString() };
  }
}

// Oldest commit that added this path (before any rename).
export function addingCommit(cwd: string, path: string): string | undefined {
  const out = git(cwd, ["log", "--diff-filter=A", "--format=%H", "--", path]);
  const shas = out.split("\n").filter(Boolean);
  return shas.at(-1);
}
