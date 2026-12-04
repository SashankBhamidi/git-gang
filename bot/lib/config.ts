export const OWNER = "SashankBhamidi";
export const REPO = "git-gang";
export const OWNER_ID = 66299104;
export const DEFAULT_BRANCH = "master";

// Entries rendered first, in this order.
export const PINNED_IDS: readonly number[] = [OWNER_ID];

export const COMMIT_AUTHOR = { name: "Sashank Bhamidi", email: "hello@sashank.wiki" };

export const CONTRIBUTORS_DIR = "contributors";
export const CONTRIBUTORS_FILE = "CONTRIBUTORS.md";
export const README_FILE = "README.md";
export const LEGACY_FORM = "ADD_YOUR_NAME.md";
// Files in contributors/ that are not entries.
export const RESERVED_FILES: readonly string[] = ["README.md"];

export const LIMITS = {
  nameGraphemes: 60,
  messageGraphemes: 280,
  fileBytes: 2048,
};

// Labels the bot owns. It adds and removes only these.
export const LABELS = {
  approved: "approved",
  invalid: "invalid",
  needsStar: "needs-star",
  moderation: "moderation",
  duplicate: "duplicate",
  unauthorized: "unauthorized",
  notContribution: "not-a-contribution",
  hacktoberfest: "hacktoberfest-accepted",
} as const;

export const MANAGED_LABELS: readonly string[] = Object.values(LABELS);

export const CONTRIBUTION_ISSUE_LABEL = "contribution";

// GitHub login rules: alphanumeric or single hyphens, 1-39 chars, no leading/trailing hyphen.
export const LOGIN_RE = /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i;
