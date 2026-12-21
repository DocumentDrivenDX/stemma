// `import` and `export` (CONTRACT-002 B; CONTRACT-003 B to E). The imported file
// is only read. An import is written whole or not at all, and an export writes
// one new file beside a report of everything that file could not hold.
import { statSync } from "node:fs";
import { basename, resolve } from "node:path";
import { type Actor, renderFindings } from "@stemma/core";
import { exportLibrary, importLibrary, type ImportReport, type ImportResult, LEGACY_LIMITS, type LegacyFormat, type LossReport } from "@stemma/intake";
import { canonical, citationKeys, isObject, isRetired, type JsonObject, loadCorpus, recordPath } from "@stemma/records";
import { checkNewFile, randomToken, readProject, RefusedOutput, withWriteLock, writeNewFile, writeProjectFile, writeStaged } from "@stemma/workspace";
import { actorOf, CommandError, emit, namedFile, namedPath, openCorpus, type Options, requireProject, usageError, written } from "./context.ts";

const SOFTWARE: Actor = { kind: "software", name: "stemma import" };
const FORMATS: Record<string, LegacyFormat> = { "csl-json": "csl_json", biblatex: "biblatex", ris: "ris" };
const NAMES: Record<LegacyFormat, string> = { csl_json: "CSL-JSON", biblatex: "BibLaTeX", ris: "RIS" };
/** No file saved by a real reference tool has been tested (CONTRACT-003 A). */
const SUPPORT = "untested";
const untested = (format: LegacyFormat) => `${NAMES[format]} support is untested: no file saved by a real reference tool has been tried with Stemma.`;
const LISTED = 10;

function formatOf(options: Options): LegacyFormat {
  const format = options.kind === undefined || !Object.hasOwn(FORMATS, options.kind) ? undefined : FORMATS[options.kind];
  if (!format) throw usageError("--kind is csl-json, biblatex, or ris.");
  return format;
}

/** The first of a list, and how many more the full report holds. */
const some = (lines: string[]): string[] => [...lines.slice(0, LISTED), ...(lines.length > LISTED ? [`  and ${lines.length - LISTED} more`] : [])];

function refused(options: Options, code: string, message: string, extra: object): number {
  if (options.format === "json") process.stdout.write(canonical({ error: { code, message, paths: [] }, ...extra }));
  else process.stderr.write(`${message}\n`);
  return 5;
}

function importText(file: string, batch: string, report: ImportReport, unread: number): string {
  const lines = [
    `Imported ${report.entry_count} ${report.entry_count === 1 ? "entry" : "entries"} from ${file} as candidate sources, in batch ${batch}.`,
    "Nothing is admitted or checked against a source: these are the file's own statements. Every field is kept, those with no record field included.",
    untested(report.format),
  ];
  const section = (head: string, entries: string[]) => {
    if (entries.length > 0) lines.push("", head, ...some(entries));
  };
  section("Citation keys given to no record, because more than one record claims each. A manuscript cannot cite these records by that key:",
    report.key_collisions.map((c) => `  ${c.key}: ${c.records.join(", ")}${c.in_use ? " (the project already uses it)" : ""}`));
  if (report.without_key.length > 0) lines.push("", `${report.without_key.length} imported record(s) have no citation key.`);
  section("Possible duplicates among these entries. None was merged; look at them before you cite either:",
    report.possible_duplicates.map((d) => `  ${d.reason === "same_doi" ? "the same DOI" : "the same title, first author, and year"}: ${d.records.join(", ")}`));
  section("Notes on the file:",
    report.notes.map((n) => `  line ${n.line}${n.entry === undefined ? "" : `, entry ${n.entry}`}${n.name === undefined ? "" : `, ${n.name}`}: ${n.detail}`));
  section("Native fields kept as written, with no record field (entries that hold each):",
    report.unmapped_fields.map((f) => `  ${f.name}: ${f.count}`));
  if (unread > 0) lines.push("", `${unread} value(s) were not read into a record value, or only in part. The preserved field is unchanged; the batch record lists each under \`losses\`.`);
  if (report.unrecognized_types.length > 0) lines.push("", `${report.unrecognized_types.length} record(s) have a type with no CSL counterpart.`);
  if (report.inherits.length > 0) lines.push("", `${report.inherits.length} record(s) name crossref or xdata. Nothing is copied into them from the entry named, so their details may be incomplete.`);
  if (report.not_single_works.length > 0) lines.push("", `${report.not_single_works.length} record(s) come from @xdata or @set entries, which are not single works. Retire any you do not want listed.`);
  section("Preserved values that look like a path on this computer. They are in the record files, so they go wherever the repository goes. They are not repeated here:",
    report.local_paths.map((p) => `  ${p.record}: ${p.native_path}`));
  return `${lines.join("\n")}\n`;
}

function failureText(file: string, result: Extract<ImportResult, { status: "failed" }>): string {
  const faults = result.faults.map((f) => `  line ${f.line}${f.entry === undefined ? "" : `, entry ${f.entry}`}: ${f.detail}`);
  const counted = result.entries ? ` ${result.entries.read} entries were read and ${result.entries.unread} were not.` : "";
  return [
    `Nothing was written. ${file} was not imported.${counted}`,
    ...faults,
    ...(result.more ? ["  Reading stopped listing faults here; there may be more."] : []),
    result.code === "input_limit" ? "The file is over a limit on what Stemma reads. Look at the file." : "Fix the file or remove the entry, then import it again.",
  ].join("\n");
}

export function importCommand(options: Options, named: string[]): number {
  const [file] = named;
  if (!file) throw usageError("import needs a library file: import <file> --kind <csl-json|biblatex|ris>.");
  const format = formatOf(options);
  const root = requireProject(options);
  openCorpus(root);
  const path = namedPath(root, file);
  let size = 0;
  try {
    const stat = statSync(path);
    if (stat.isFile()) size = stat.size;
  } catch {
    // Reported by the read below.
  }
  if (size > LEGACY_LIMITS.fileBytes) {
    throw new CommandError(5, "input_limit", `The file is over the size limit of ${LEGACY_LIMITS.fileBytes / 1048576} MiB. Nothing was written.`, [file]);
  }
  const bytes = namedFile(root, file, LEGACY_LIMITS.fileBytes)!;
  const name = basename(path);

  const result = withWriteLock(root, () => {
    const corpus = loadCorpus(readProject(root));
    const data = corpus.records.flatMap((f) => (f.data ? [f.data] : []));
    const made = importLibrary(bytes, {
      format, fileName: name, at: new Date().toISOString().replace(/\.\d+Z$/, "Z"), actor: actorOf(options) ?? SOFTWARE,
      newId: (prefix) => `${prefix}${randomToken()}`,
      keysInUse: data.filter((d) => d.kind === "source").flatMap(citationKeys),
      earlier: data.filter((d) => d.kind === "import_batch" && !isRetired(d) && typeof d.original_sha256 === "string")
        .map((d) => ({ id: String(d.id), original_sha256: String(d.original_sha256) })),
      ...(options.again ? { again: true } : {}),
    });
    if (made.status !== "imported") return made;
    const records = [made.batch, ...made.sources].map((r) => ({ path: recordPath(String(r.kind), String(r.id)), text: canonical(r) }));
    writeStaged(root, records, new Map());
    return { ...made, paths: records.map((r) => r.path) };
  });

  if (result.status === "failed") {
    return refused(options, result.code, failureText(name, result), { faults: result.faults, more: result.more, ...(result.entries ? { entries: result.entries } : {}) });
  }
  if (result.status === "already_imported") {
    emit(options, result, `${name} was already imported (${result.batches.join(", ")}). Nothing was written. Pass --again to import it a second time, as further records.\n`);
    return 0;
  }
  if (!("paths" in result)) throw new CommandError(70, "internal_error", "The import was not saved.");

  const batch = String(result.batch.id);
  const problems = written(root, result.paths).filter((r) => r.open);
  const body = {
    status: "imported", batch, added: result.sources.map((s) => String(s.id)), support: SUPPORT, report: result.report,
    losses: result.batch.losses, results: problems,
  };
  const saved = `.stemma/reports/import-${batch}.json`;
  writeProjectFile(root, saved, canonical(body));
  const unread = (result.batch.losses as JsonObject[]).length;
  const found = problems.length === 0 ? "" : `\n${problems.length} record problem(s). Nothing is blocked.${renderFindings(problems).join("\n")}\n`;
  emit(options, body, `${importText(name, batch, result.report, unread)}${found}\nFull import report: ${saved}\n`);
  const { key_collisions, possible_duplicates, notes } = result.report;
  return key_collisions.length + possible_duplicates.length + notes.length + problems.length > 0 ? 1 : 0;
}

const CLASSES: Record<string, string> = { unrepresented: "left out", approximated: "approximated", representation_change: "written another way" };

/** The loss report's items, with repeats grouped: what, how many, and one record that has it. */
function lossText(loss: LossReport): string[] {
  const groups = new Map<string, { head: string; note: string; count: number; first: string }>();
  for (const { record, items } of loss.records) {
    for (const item of items) {
      // Linked records, other imports, and unread files group by kind, not by name.
      const path = item.path.replace(/\b([a-z]{3})-[0-9a-z]{8,40}\b/g, "$1-...") || "(the whole record)";
      const head = `${CLASSES[item.class]}: ${path}`;
      const key = `${head}\n${item.note ?? ""}`;
      const group = groups.get(key);
      if (group) group.count++;
      else groups.set(key, { head, note: item.note ?? "The format has no place for it.", count: 1, first: record });
    }
  }
  return [...groups.values()].map((g) => `  ${g.head} (${g.count}, such as ${g.first}). ${g.note}`);
}

export function exportCommand(options: Options, rest: string[]): number {
  if (rest.length > 0) throw usageError("export takes no file argument: name the file to write with --out.");
  const format = formatOf(options);
  if (!options.out) throw usageError("export needs --out <file>, the new file to write.");
  const policy = options.policy ?? "report";
  if (policy !== "report" && policy !== "strict") throw usageError("--policy is report or strict.");
  const root = requireProject(options);
  const corpus = openCorpus(root);
  const unreadable = corpus.records.filter((f) => f.state !== "ok" && /^(records\/sources\/|sources\/)/.test(f.path)).map((f) => f.path);
  const result = exportLibrary({ format, records: corpus.records.filter((f) => isObject(f.data)), unreadable, ...(options.batch === undefined ? {} : { batch: options.batch }) });
  if (result.status === "unknown_batch") {
    throw new CommandError(5, "invalid_input", `${result.batch} is not the import batch of a library file in this project. Nothing was written.`);
  }
  if (result.status === "codec_incompatible") {
    throw new CommandError(5, "codec_incompatible", `Batch ${result.batch} was imported by codec version ${result.version || "(none)"}, which this version cannot export from. Nothing was written.`);
  }
  if (result.status === "export_mismatch") {
    throw new CommandError(5, "export_mismatch", "The file made did not read back as what was to be written, so nothing was written. This is a Stemma defect.");
  }

  // Where --out leads is looked at before anything is written, so that a refusal leaves the last export's report as it is.
  const out = resolve(root, options.out);
  const orRefuse = (write: () => void): void => {
    try {
      write();
    } catch (error) {
      if (error instanceof RefusedOutput) throw new CommandError(5, "unsafe_path", `${options.out} was not written. ${error.message}`, [options.out!]);
      throw error;
    }
  };
  orRefuse(() => checkNewFile(root, out));

  const report = `.stemma/reports/export-${options.kind}.json`;
  const saveReport = () => writeProjectFile(root, report, canonical(result.loss));
  const all = result.loss.records.flatMap((r) => r.items);
  const count = (kind: string) => all.filter((i) => i.class === kind).length;
  const losing = all.length - count("representation_change");
  const summary = [
    `Loss report: ${report} (${count("unrepresented")} left out, ${count("approximated")} approximated, ${count("representation_change")} written another way).`,
    ...some(lossText(result.loss)),
  ];
  if (policy === "strict" && losing > 0) {
    saveReport();
    return refused(options, "strict_loss",
      [`Nothing was written to ${options.out}: under --policy strict, ${losing} item(s) would be left out or approximated.`, ...summary, "Use --policy report to write the file with this report."].join("\n"),
      { loss: result.loss });
  }
  orRefuse(() => writeNewFile(root, out, result.text));
  saveReport();
  emit(options, { status: "written", out: options.out, entries: result.entries, support: SUPPORT, loss: result.loss },
    `${[`Wrote ${result.entries} ${result.entries === 1 ? "entry" : "entries"} to ${options.out} as ${NAMES[format]}.`, untested(format), ...summary].join("\n")}\n`);
  return losing > 0 ? 1 : 0;
}
