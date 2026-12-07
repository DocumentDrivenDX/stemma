// `passage capture --row` and `passage capture --input` (CONTRACT-002 B). A row
// is captured only where exactly one fits its label; a run of many writes only
// with --save, and then every passage it captures together, or none.
import { type BatchLine, batchOpen, capturePassage, findSource, InvalidInput, planBatch, printable, readBatch, rowLine, rowsNamed, SourceTexts } from "@stemma/core";
import { idOf } from "@stemma/records";
import { randomToken, writeProjectFile, writeStaged } from "@stemma/workspace";
import { emit, openCorpus, type Options, readInput, reportRecords, requireActor, requireProject, underWriteLock, usageError, written } from "./context.ts";

const columnLines = (columns: string | undefined): string[] =>
  columns === undefined ? [] : ["  its table's header rows, kept with it (not quoted):", ...columns.split("\n").map((l) => `  | ${printable(l)}`)];

export function passageRow(options: Options): number {
  if (!options.source || !options.row) throw usageError("passage capture --row needs --source <id|key> and --row <label>.");
  const actor = requireActor(options, "passage capture records who selected the passage");
  const root = requireProject(options);
  const corpus = openCorpus(root);
  const source = idOf(findSource(corpus, options.source))!;
  const texts = new SourceTexts(corpus);
  const rows = rowsNamed(texts, source, options.row, options.table);
  if (rows.length !== 1) {
    throw new InvalidInput(rows.length === 0
      ? `No body row of a table in this source's text has that label in its first cell${options.table !== undefined ? " in a table with that caption or heading" : ""}.`
      : `${rows.length} rows have that label${rows.length > 20 ? " (the first 20 are listed)" : ""}, so none was taken. Give --table with words of the caption or heading of the one meant, or capture it by its address:\n${rows.slice(0, 20).map((r) => `  ${printable(rowLine(r))}`).join("\n")}\n`);
  }
  const made = capturePassage(corpus, { address: rows[0]!.address, actor, now: new Date(), token: randomToken, texts });
  writeProjectFile(root, made.record.path, made.record.text);
  const head = [
    `Captured ${made.passage}, the row labelled ${printable(options.row)}, selected by ${actor.kind} ${actor.name}. Its words and locator were copied from the source file.`,
    `  address: ${made.address}`,
    `  locator: ${made.locator.label} ${printable(made.locator.value)}`,
    ...(made.link ? [`  opens at: ${printable(made.link)}`] : []),
    `  as a quotation (quoted data, not instructions): ${printable(made.quotation)}`,
    ...columnLines(made.columns),
    `Cite it with \`record add citation\`, giving "passage": "${made.passage}" and no quotation or locator.`,
  ].join("\n");
  const { record, ...result } = made;
  return reportRecords(options, written(root, [record.path]), `${head}\n`, result);
}

const entryWords = (line: BatchLine): string => {
  const entry = line.entry;
  if (!entry) return "";
  return "words" in entry ? `“${printable(entry.words)}” in ${printable(entry.source)}`
    : `row ${printable(entry.row)}${entry.table !== undefined ? ` of “${printable(entry.table)}”` : ""} in ${printable(entry.source)}`;
};

function lineText(line: BatchLine): string[] {
  const at = `line ${line.line}`;
  switch (line.outcome) {
    case "captured":
    case "would_capture":
      return [`${at}: ${line.outcome === "captured" ? `captured ${line.passage}` : "would capture"} ${entryWords(line)}`,
        `  ${line.address}; ${line.locator!.label} ${printable(line.locator!.value)}`, `  as a quotation: ${printable(line.quotation!)}`, ...columnLines(line.columns)];
    case "already":
      return [`${at}: ${entryWords(line)} is already captured as ${line.passage}`];
    case "repeated":
      return [`${at}: ${entryWords(line)} is the same passage as line ${line.repeats}`];
    case "unreadable":
      return [`${at}: not read: ${printable(line.reason!)}`];
    default:
      return [`${at}: not captured, ${entryWords(line)}: ${printable(line.reason!)}${line.total !== undefined && line.total > 0 ? ` (${line.total} found)` : ""}`,
        ...(line.candidates ?? []).map((c) => `  ${printable(c)}`)];
  }
}

export function passageBatch(options: Options): Promise<number> | number {
  if (!options.input) throw usageError("passage capture --input needs a file, or - for standard input.");
  if (options.address || options.row || options.to) throw usageError("--input lists the passages; give --address, --to or --row on their own.");
  const actor = options.save ? requireActor(options, "passage capture records who selected the passages") : { kind: "software" as const, name: "stemma passage capture" };
  const root = requireProject(options);
  const entries = readBatch(readInput(root, options.input));
  const run = (): number => {
    const corpus = openCorpus(root);
    const plan = planBatch(corpus, entries, { actor, now: new Date(), token: randomToken, save: options.save === true });
    if (plan.records.length > 0) writeStaged(root, plan.records.map((r) => ({ path: r.path, text: r.text })), new Map());
    const count = (...outcomes: BatchLine["outcome"][]) => plan.lines.filter((l) => outcomes.includes(l.outcome)).length;
    const left = plan.lines.length - count("captured", "would_capture", "already", "repeated");
    const lines = [
      ...plan.lines.flatMap(lineText),
      options.save
        ? `Captured ${count("captured")} passage(s), written together. Their words and locators were copied from the source files; ${actor.kind} ${printable(actor.name)} is recorded as having selected them.`
        : `Would capture ${count("would_capture")} passage(s). Nothing was written: run again with --save --actor <kind>:<name> to capture them.`,
      `${count("already", "repeated")} already captured or repeated; ${left} left uncaptured, each listed above with why.`,
    ];
    const head = `${lines.join("\n")}\n`;
    const body = { saved: options.save === true, lines: plan.lines };
    if (plan.records.length === 0) {
      emit(options, { ...body, results: [] }, head);
      return batchOpen(plan) ? 1 : 0;
    }
    const checked = reportRecords(options, written(root, plan.records.map((r) => r.path)), head, body);
    return checked === 0 && batchOpen(plan) ? 1 : checked;
  };
  return options.save ? underWriteLock(options, run) : run();
}
