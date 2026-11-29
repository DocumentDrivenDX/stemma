// `review import` (CONTRACT-005 E2; FR-79; SD-009 BR-911). It writes only
// `review_comment` records: no claim, result or annotation changes. A comment
// file is untrusted input. Its words are data: nothing here reads them as
// instructions or markup, acts on them, or changes the manuscript, and no
// refusal repeats them.
import {
  canonical, COMMENT_LIMITS, type CommentFile, commentFileOf, commentUnsafe, type Corpus, idOf, isRetired, JsonUnreadable, type JsonObject, KINDS,
  parseJson, RECORD_SCHEMA, recordPath, sha256,
} from "@stemma/records";
import { InvalidInput, stampTime } from "./operations.ts";
import { maskEmails } from "./reviewer-scrub.ts";
import type { RecordWrite } from "./capture.ts";

/**
 * Reads a comment file's bytes, or refuses it whole. A reviewer name that
 * cannot be used is the one thing left out instead, with why.
 */
export function readCommentFile(bytes: Uint8Array): { file: CommentFile; nameLeftOut?: string } {
  if (bytes.length > COMMENT_LIMITS.bytes) throw new InvalidInput(`The comment file is over ${COMMENT_LIMITS.bytes} bytes, so it is not read.`);
  let value: unknown;
  try {
    value = parseJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes)).value;
  } catch (error) {
    // The parser's own message could quote the file.
    throw new InvalidInput(`The comment file is not usable JSON${error instanceof JsonUnreadable ? ` (${error.problem})` : ""}.`);
  }
  const read = commentFileOf(JSON.parse(JSON.stringify(value)));
  if ("problem" in read) throw new InvalidInput(read.problem);
  return read;
}

export interface ImportedComment {
  comment_id: string;
  record: string;
  claim: string;
  /** The claim's text as the project holds it now. */
  claim_text: string;
  reviewer?: string;
  text: string;
  commented_at: string;
  /** The claim's text is not what the reviewer was shown. */
  earlier_text: boolean;
  /** The claim has since been retired. */
  claim_retired: boolean;
}

export type NotImportedReason = "unknown_claim" | "conflict" | "holds_path_or_key";

export interface CommentImport {
  imported: ImportedComment[];
  /** Comments already held with the same content. */
  already: string[];
  not_imported: { comment_id: string; claim: string; reason: NotImportedReason }[];
  /** The reviewer's name as saved with the imported comments, where one was. */
  reviewer?: string;
  /** Why the file's reviewer name was not saved, where it held one that cannot be. */
  reviewer_left_out?: string;
  /** Email addresses replaced in what was saved: in the comments imported, and in the name, counted once. */
  emails_masked: number;
  files: RecordWrite[];
}

export interface CommentImportRequest {
  corpus: Corpus;
  file: CommentFile;
  /** Why reading the file left out its reviewer name. */
  nameLeftOut?: string | undefined;
  fileSha256: string;
  /** The claim's text as a reviewer export would show it now, which can differ from the record where something is withheld. */
  shown: (claimText: string) => string;
  now: Date;
  token: () => string;
}

/** What a repeated comment must equal to count as the same one. */
const contentOf = (claim: unknown, digest: unknown, text: unknown, at: unknown, reviewer: unknown): string =>
  canonical([claim, digest, text, at, reviewer ?? ""]);

export function planCommentImport({ corpus, file, nameLeftOut, fileSha256, shown, now, token }: CommentImportRequest): CommentImport {
  const held = new Map<string, string>();
  for (const record of corpus.records) {
    const d = record.data;
    if (d?.kind !== "review_comment" || typeof d.comment_id !== "string") continue;
    held.set(d.comment_id, contentOf(d.claim, d.claim_sha256, d.text, d.commented_at, d.reviewer));
  }
  const out: CommentImport = { imported: [], already: [], not_imported: [], emails_masked: 0, files: [] };
  // A project may be public, so it saves no path on a computer, no key in an address, and no email address.
  const nameUnsafe = file.reviewer === undefined ? undefined : commentUnsafe(file.reviewer);
  const leftOut = nameLeftOut ?? nameUnsafe;
  if (leftOut !== undefined) out.reviewer_left_out = leftOut;
  const name = file.reviewer === undefined || nameUnsafe !== undefined ? undefined : maskEmails(file.reviewer);
  const reviewer = name?.text;
  for (const comment of file.comments) {
    const words = maskEmails(comment.text);
    const content = contentOf(comment.claim, comment.claim_sha256, words.text, comment.commented_at, reviewer);
    const before = held.get(comment.comment_id);
    const refuse = (reason: NotImportedReason) => out.not_imported.push({ comment_id: comment.comment_id, claim: comment.claim, reason });
    if (before !== undefined) {
      if (before === content) out.already.push(comment.comment_id);
      else refuse("conflict");
      continue;
    }
    if (commentUnsafe(comment.text) !== undefined) {
      refuse("holds_path_or_key");
      continue;
    }
    const claim = corpus.byId.get(comment.claim);
    if (!claim?.data || claim.data.kind !== "claim" || idOf(claim) !== comment.claim) {
      refuse("unknown_claim");
      continue;
    }
    const now_text = typeof claim.data.text === "string" ? claim.data.text : "";
    const id = `${KINDS.review_comment!.prefix}${token()}`;
    const record: JsonObject = {
      schema: RECORD_SCHEMA, id, kind: "review_comment",
      // Who wrote the words is not known: the file says a name at most, which is kept as typed.
      created: { at: stampTime(now), by: { kind: "software", name: "stemma review import" } },
      claim: comment.claim, claim_sha256: comment.claim_sha256, comment_id: comment.comment_id, text: words.text,
      ...(reviewer === undefined ? {} : { reviewer }),
      commented_at: comment.commented_at, file_sha256: fileSha256, package_corpus_digest: file.package.corpus_digest, handled: "open",
    };
    out.files.push({ id, path: recordPath("review_comment", id), text: canonical(record) });
    held.set(comment.comment_id, content);
    out.emails_masked += words.count;
    out.imported.push({
      comment_id: comment.comment_id, record: id, claim: comment.claim, claim_text: now_text,
      ...(reviewer === undefined ? {} : { reviewer }), text: words.text, commented_at: comment.commented_at,
      earlier_text: ![now_text, shown(now_text)].some((t) => sha256(t) === comment.claim_sha256),
      claim_retired: isRetired(claim.data),
    });
  }
  if (out.imported.length > 0 && name) {
    out.reviewer = name.text;
    out.emails_masked += name.count;
  }
  return out;
}
