// `record edit`, `source admit` and `reject`, and `key rename` (CONTRACT-002 B).
// Each writes under the project's write lock, and only over the bytes it read.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type EditPlan, InvalidInput, planAdmission, planEdit, planKeyRename, printable } from "@stemma/core";
import type { Corpus } from "@stemma/records";
import { randomToken, withWriteLock, writeStaged } from "@stemma/workspace";
import { emit, openCorpus, type Options, reportRecords, requireActor, requireProject, usageError, written } from "./context.ts";

/** Writes the files together: those the corpus was read from must still be as they were read, and the rest must be new. */
function put(root: string, corpus: Corpus, files: { path: string; text: string }[]): void {
  const held = new Map(corpus.records.flatMap((f) => (f.bytes ? [[f.path, f.bytes] as const] : [])));
  withWriteLock(root, () => writeStaged(root, files, new Map(files.flatMap((f) => (held.has(f.path) ? [[f.path, held.get(f.path)!] as const] : [])))));
}

const REVIEW_WORDS: Record<Exclude<EditPlan["review"], "none">, string> = {
  kept: "It stays reviewed: a person made this edit to a record they had reviewed. A mark records what was said and proves nothing.",
  ended: "Its review mark no longer applies, because a model or a script changed it. It reads as unreviewed until a person marks it again; nothing waits for that.",
  not_reviewed: "It was not reviewed before this edit and is not now.",
};

export function recordEdit(options: Options, id: string | undefined): number {
  if (!id) throw usageError("record edit needs a record ID.");
  if (!options.input) throw usageError("record edit needs --input <file> or --input - for standard input.");
  const actor = requireActor(options, "record edit records who changed the record, and the review mark depends on it");
  const root = requireProject(options);
  const corpus = openCorpus(root);
  let input: string;
  try {
    input = readFileSync(options.input === "-" ? 0 : resolve(root, options.input), "utf8");
  } catch {
    throw new InvalidInput("The input file cannot be read.");
  }
  const { record, ...result } = planEdit({ corpus, id, input, actor, now: new Date() });
  if (!record) {
    emit(options, result, `Nothing differs from what ${id} holds, so nothing was written.\n`);
    return 0;
  }
  put(root, corpus, [record]);
  const head = [
    `Changed ${id} (${result.kind}): ${result.fields.map(printable).join(", ")}`,
    `  ${record.path}`,
    ...(result.review === "none" ? [] : [REVIEW_WORDS[result.review]]),
  ].join("\n");
  return reportRecords(options, written(root, [record.path]), `${head}\n`, { ...result, path: record.path });
}

export function sourceAdmission(options: Options, name: string | undefined, outcome: "admitted" | "rejected"): number {
  const command = outcome === "admitted" ? "source admit" : "source reject";
  if (!name) throw usageError(`${command} needs a source ID or citation key.`);
  const actor = requireActor(options, `${command} records the author's decision and who made it`);
  const root = requireProject(options);
  const corpus = openCorpus(root);
  const { files, ...result } = planAdmission(corpus, {
    source: name, outcome, actor, now: new Date(), token: randomToken, ...(options.reason === undefined ? {} : { reason: options.reason }),
  });
  put(root, corpus, files);
  const head = [
    `Recorded ${result.decision}: ${result.source} is ${outcome} (it was ${printable(result.previous)}).`,
    ...files.map((f) => `  ${f.path}`),
    "This records what the author decided. It says nothing about what any check finds, and no check or build waits for it.",
  ].join("\n");
  return reportRecords(options, written(root, files.map((f) => f.path)), `${head}\n`, { ...result, paths: files.map((f) => f.path) });
}

export function keyRename(options: Options, name: string | undefined, key: string | undefined): number {
  if (!name || !key) throw usageError("key rename needs a source ID or citation key, then the new key.");
  const actor = requireActor(options, "key rename records who renamed the key");
  const root = requireProject(options);
  const corpus = openCorpus(root);
  const { record, ...result } = planKeyRename(corpus, { source: name, key, actor, now: new Date() });
  if (!record) {
    emit(options, result, `${result.source} already has the key ${printable(key)}, so nothing was written.\n`);
    return 0;
  }
  put(root, corpus, [record]);
  const head = [
    result.previous === undefined
      ? `${result.source} now has the key ${key}.`
      : `${result.source}: the key ${printable(result.previous)} is now ${key}. ${printable(result.previous)} is kept as an alias, so citations written with it still name this source.`,
    `  ${record.path}`,
    "No manuscript or citation record was changed.",
  ].join("\n");
  return reportRecords(options, written(root, [record.path]), `${head}\n`, { ...result, path: record.path });
}
