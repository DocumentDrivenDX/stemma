import {
  canonical, COMMENT_LIMITS, type CommentFile, commentFileOf, commentUnsafe, type Corpus, idOf, isRetired, JsonUnreadable, type JsonObject, KINDS,
  parseJson, RECORD_SCHEMA, recordPath, sha256,
} from "@stemma/records";
import { InvalidInput, stampTime } from "./operations.ts";
import { maskEmails } from "./reviewer-scrub.ts";
import type { RecordWrite } from "./capture.ts";

export function readCommentFile(bytes: Uint8Array): { file: CommentFile; nameLeftOut?: string } {
  if (bytes.length > COMMENT_LIMITS.bytes) throw new InvalidInput(`The comment file is over ${COMMENT_LIMITS.bytes} bytes, so it is not read.`);
  let value: unknown;
  try {
    value = parseJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes)).value;
  } catch (error) {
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
  claim_text: string;
  reviewer?: string;
  text: string;
  commented_at: string;
  earlier_text: boolean;
  claim_retired: boolean;
}

export type NotImportedReason = "unknown_claim" | "conflict" | "holds_path_or_key";

export interface CommentImport {
  imported: ImportedComment[];
  already: string[];
  not_imported: { comment_id: string; claim: string; reason: NotImportedReason }[];
  reviewer?: string;
  reviewer_left_out?: string;
  emails_masked: number;
  files: RecordWrite[];
}

export interface CommentImportRequest {
  corpus: Corpus;
  file: CommentFile;
  nameLeftOut?: string | undefined;
  fileSha256: string;
  shown: (claimText: string) => string;
  now: Date;
  token: () => string;
}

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
