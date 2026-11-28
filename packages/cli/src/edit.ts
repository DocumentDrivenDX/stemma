// `record edit`, `source admit` and `reject`, and `key rename` (CONTRACT-002 B).
// Each writes under the project's write lock, and only over the bytes it read.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type EditPlan, InvalidInput, planAdmission, planEdit, planKeyRename, printable } from "@stemma/core";
import { type Corpus, loadCorpus } from "@stemma/records";
import { randomToken, readProject, withWriteLock, writeStaged } from "@stemma/workspace";
import { emit, openCorpus, type Options, reportRecords, requireActor, requireProject, usageError, written } from "./context.ts";

/** Writes the files together: those the corpus was read from must still be as they were read, and the rest must be new. Call it only while holding the lock. */
export function stage(root: string, corpus: Corpus, files: { path: string; text: string }[]): void {
  const held = new Map(corpus.records.flatMap((f) => (f.bytes ? [[f.path, f.bytes] as const] : [])));
  writeStaged(root, files, new Map(files.flatMap((f) => (held.has(f.path) ? [[f.path, held.get(f.path)!] as const] : []))));
}

const put = (root: string, corpus: Corpus, files: { path: string; text: string }[]): void => withWriteLock(root, () => stage(root, corpus, files));

/** What became of the review mark. `by` is the actor as given, which nothing here can establish. */
const reviewWords = (review: Exclude<EditPlan["review"], "none">, by: string): string => ({
  kept: `It stays reviewed, because the edit is recorded as made by ${by}, a person. That is the actor the command was given: Stemma cannot tell who ran it. A mark records what was said and proves nothing.`,
  ended: `Its review mark no longer applies, because the edit is recorded as made by ${by}. It reads as unreviewed until a person marks it again; nothing waits for that.`,
  not_reviewed: "It was not reviewed before this edit and is not now.",
})[review];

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
    ...(result.review === "none" ? [] : [reviewWords(result.review, printable(`${actor.kind}:${actor.name}`))]),
  ].join("\n");
  return reportRecords(options, written(root, [record.path]), `${head}\n`, { ...result, by: actor, path: record.path });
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
  openCorpus(root);
  // The sources are read, the key looked for among them, and the record written under one hold of
  // the lock, so that no other command can give a source the same key in between.
  const { record, ...result } = withWriteLock(root, () => {
    const corpus = loadCorpus(readProject(root));
    const plan = planKeyRename(corpus, { source: name, key, actor, now: new Date() });
    if (plan.record) stage(root, corpus, [plan.record]);
    return plan;
  });
  if (!record) {
    emit(options, result, `${result.source} already has the key ${printable(key)}, so nothing was written.\n`);
    return 0;
  }
  const head = [
    result.previous === undefined
      ? `${result.source} now has the key ${key}.`
      : `${result.source}: the key ${printable(result.previous)} is now ${key}. ${printable(result.previous)} is kept as an alias, so citations written with it still name this source.`,
    `  ${record.path}`,
    "No manuscript or citation record was changed.",
  ].join("\n");
  return reportRecords(options, written(root, [record.path]), `${head}\n`, { ...result, path: record.path });
}
