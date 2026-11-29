// The reviewer comment file (CONTRACT-005 E2): its shape and limits. It uses
// nothing of the runtime, so the command line and the reviewer's page hold a
// file to the same rules. A comment file comes from outside the project: its
// words are data, never instructions, and no message here repeats them.
import { type UnsafeText, unsafeText } from "./local-path.ts";

/** What stands where an email address was taken out of words that leave, or enter, a project. */
export const EMAIL_WITHHELD = "[email address withheld]";

export const COMMENT_SCHEMA = "stemma.review-comments/0";

/** The limits of a comment file. `bytes` is of the file; lengths are in characters. */
export const COMMENT_LIMITS = { bytes: 1_000_000, comments: 500, text: 5_000, reviewer: 200 } as const;

export interface ReviewComment {
  comment_id: string;
  claim: string;
  /** SHA-256 of the claim's text as the reviewer's export showed it. */
  claim_sha256: string;
  text: string;
  commented_at: string;
}

export interface CommentFile {
  schema: typeof COMMENT_SCHEMA;
  package: { corpus_digest: string; audience: "reviewer" };
  /** As the reviewer typed it: nothing shows who they are. */
  reviewer?: string;
  comments: ReviewComment[];
}

const DIGEST = /^[0-9a-f]{64}$/;
const COMMENT_ID = /^[0-9a-z]{16,40}$/;
const CLAIM_ID = /^clm-[0-9a-z]{8,40}$/;
const AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
/** Control characters other than a line break and a tab. Plain text has none. */
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether an object has each of `required` and nothing beyond those and `optional`. */
const only = (value: Record<string, unknown>, required: string[], optional: string[] = []): boolean =>
  required.every((k) => Object.hasOwn(value, k)) && Object.keys(value).every((k) => required.includes(k) || optional.includes(k));

export const lengthOf = (value: string): number => [...value].length;

/** Why a text cannot be a comment's, or nothing. */
export function commentTextProblem(text: unknown): string | undefined {
  if (typeof text !== "string" || text.trim() === "") return "it is empty";
  if (lengthOf(text) > COMMENT_LIMITS.text) return `it is longer than ${COMMENT_LIMITS.text} characters`;
  return CONTROL.test(text) ? "it holds a control character" : undefined;
}

export function reviewerProblem(name: unknown): string | undefined {
  if (typeof name !== "string" || name.trim() === "") return "it is empty";
  if (lengthOf(name) > COMMENT_LIMITS.reviewer) return `it is longer than ${COMMENT_LIMITS.reviewer} characters`;
  return CONTROL.test(name) || /[\n\r\t]/.test(name) ? "it holds a control character or a line break" : undefined;
}

const UNSAFE: Record<UnsafeText, string> = {
  local_path: "a path to a file on a computer",
  credentials: "an address with a user name or password in it",
  secret_parameter: "an address with what looks like a key, token or password in it",
};

/**
 * Why a comment's words or a reviewer's name cannot go into a project, which
 * may be public, or nothing. `review import` saves no such words, so the
 * command line and the reviewer's page refuse them while they can be changed.
 */
export function commentUnsafe(value: string): string | undefined {
  const why = unsafeText(value);
  return why === undefined ? undefined : `it holds ${UNSAFE[why]}, which is not saved into the author’s project because a project may be public`;
}

/**
 * The file, or what is wrong with it in words that repeat nothing it holds. A
 * reviewer name that cannot be used is left out, and said to be: it is no
 * reason to lose the comments beside it.
 */
export function commentFileOf(value: unknown): { file: CommentFile; nameLeftOut?: string } | { problem: string } {
  const wrong = (problem: string) => ({ problem });
  if (!isRecord(value) || !only(value, ["schema", "package", "comments"], ["reviewer"])) return wrong("It is not a comment file: it must hold `schema`, `package` and `comments`, with `reviewer` at most beside them.");
  if (value.schema !== COMMENT_SCHEMA) return wrong(`Its \`schema\` is not ${COMMENT_SCHEMA}.`);
  const from = value.package;
  if (!isRecord(from) || !only(from, ["corpus_digest", "audience"]) || typeof from.corpus_digest !== "string" || !DIGEST.test(from.corpus_digest) || from.audience !== "reviewer") {
    return wrong("Its `package` does not name a reviewer export by `corpus_digest` and `audience`.");
  }
  const nameLeftOut = value.reviewer === undefined ? undefined : reviewerProblem(value.reviewer);
  const { comments } = value;
  if (!Array.isArray(comments)) return wrong("Its `comments` is not a list.");
  if (comments.length > COMMENT_LIMITS.comments) return wrong(`It holds more than ${COMMENT_LIMITS.comments} comments.`);
  for (const [i, one] of comments.entries()) {
    const at = `Comment ${i + 1}`;
    if (!isRecord(one) || !only(one, ["comment_id", "claim", "claim_sha256", "text", "commented_at"])) return wrong(`${at} does not hold exactly \`comment_id\`, \`claim\`, \`claim_sha256\`, \`text\` and \`commented_at\`.`);
    if (typeof one.comment_id !== "string" || !COMMENT_ID.test(one.comment_id)) return wrong(`${at} has no usable \`comment_id\`.`);
    if (typeof one.claim !== "string" || !CLAIM_ID.test(one.claim)) return wrong(`${at} does not name a claim by its record ID.`);
    if (typeof one.claim_sha256 !== "string" || !DIGEST.test(one.claim_sha256)) return wrong(`${at} has no usable \`claim_sha256\`.`);
    if (typeof one.commented_at !== "string" || !AT.test(one.commented_at) || Number.isNaN(Date.parse(one.commented_at))) return wrong(`${at} has no usable \`commented_at\` time.`);
    const problem = commentTextProblem(one.text);
    if (problem) return wrong(`${at}: its text cannot be used: ${problem}.`);
  }
  if (nameLeftOut === undefined) return { file: value as unknown as CommentFile };
  const { reviewer: _, ...rest } = value;
  return { file: rest as unknown as CommentFile, nameLeftOut };
}
