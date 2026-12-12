// `ledger` and `ledger sheet` (CONTRACT-002 B; ADR-011).
import { existsSync, lstatSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  buildDocsyncSheet, buildLedger, filterLedgerReport, findCoordinates, formatDocsyncLedger, needsStore, NO_STORE,
  parseDocsyncLedger, renderLedger, reviewerMatcher,
} from "@stemma/core";
import { sha256 } from "@stemma/records";
import { isCatalogOutputPath, projectRelative, safeTarget, writeProjectFile } from "@stemma/workspace";
import { CommandError, emit, openCorpus, type Options, requireProject, tools, usageError, VERSION } from "./context.ts";
import { storeForChecks } from "./restricted-store.ts";

const RESERVED_DIRS = ["records", "sources", "manuscript", "research", ".stemma", ".git"];
const RESERVED_FILES = ["stemma.json", "rules.md"];

const within = (base: string, path: string): boolean => {
  const rel = relative(base, path);
  return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`));
};

/** Follows every symbolic link along `path`, even when the final file does not exist yet. */
function leadsTo(path: string, links = 0): string | undefined {
  const full = resolve(path);
  if (dirname(full) === full) return full;
  const parent = leadsTo(dirname(full), links);
  if (parent === undefined) return undefined;
  const here = join(parent, basename(full));
  if (lstatSync(here, { throwIfNoEntry: false })?.isSymbolicLink() !== true) return here;
  return links >= 40 ? undefined : leadsTo(resolve(parent, readlinkSync(here)), links + 1);
}

/** Validates the target path for `ledger sheet` without regard to case, following symlinks. */
function validateSheetTarget(root: string, target: string): { rel: string; full: string } {
  const refuse = (why: string): never => {
    throw new CommandError(5, "refused_path", `Cannot write a spreadsheet ledger at ${target}: ${why} Nothing was written.`);
  };
  const rel = projectRelative(root, target);
  if (rel === "") refuse("choose a file inside the project, not the project folder itself.");
  const full = safeTarget(root, rel);
  let landing: string | undefined;
  try {
    landing = leadsTo(full);
  } catch {
    // Handled below.
  }
  if (landing === undefined) refuse("the path cannot be resolved safely.");
  const projectReal = realpathSync(root).toLowerCase();
  const targetReal = landing!.toLowerCase();
  if (!within(projectReal, targetReal)) {
    refuse("it leads outside the project.");
  }
  if (isCatalogOutputPath(projectReal, targetReal) || RESERVED_DIRS.some((d) => within(join(projectReal, d), targetReal))
    || RESERVED_FILES.some((f) => targetReal === join(projectReal, f))) {
    refuse("choose a file outside the project’s inputs and working files.");
  }
  const existing = lstatSync(full, { throwIfNoEntry: false });
  if (existing !== undefined && (existing.isSymbolicLink() || !existing.isFile())) {
    refuse("a symbolic link or non-regular file is already there.");
  }
  return { rel, full };
}

export function ledgerCommand(options: Options): number {
  const root = requireProject(options);
  const corpus = openCorpus(root);
  const store = options["restricted-dir"] !== undefined || needsStore(corpus) ? storeForChecks(options, root, corpus) : NO_STORE;
  const report = buildLedger(corpus, {
    ...(options.chapter ? { chapter: options.chapter } : {}),
    actionable: Boolean(options.actionable),
    stemmaVersion: VERSION,
    tools: tools(),
    store,
  });
  if (report.check_errors.length > 0) {
    throw new CommandError(70, "check_failed", `One or more checks failed to run, so no ledger result may be read as current: ${report.check_errors.join("; ")}`);
  }
  emit(options, report, renderLedger(report));
  return 0;
}

export function ledgerSheetCommand(options: Options, target: string | undefined): number {
  if (!target) throw usageError("ledger sheet needs the path of the JSON ledger file to write or refresh inside the project.");
  const root = requireProject(options);
  const { rel, full } = validateSheetTarget(root, target);
  const existingBytes = existsSync(full) ? readFileSync(full) : undefined;
  const existingHash = existingBytes ? sha256(existingBytes) : undefined;
  const existing = existingBytes ? parseDocsyncLedger(existingBytes.toString("utf8")) : undefined;

  const corpus = openCorpus(root);
  const store = options["restricted-dir"] !== undefined || needsStore(corpus) ? storeForChecks(options, root, corpus) : NO_STORE;
  const all = buildLedger(corpus, { stemmaVersion: VERSION, tools: tools(), store });
  if (all.check_errors.length > 0) {
    throw new CommandError(70, "check_failed", `One or more checks failed to run, so nothing was written: ${all.check_errors.join("; ")}`);
  }
  const scoped = options.chapter || options.actionable
    ? filterLedgerReport(all, corpus, {
        ...(options.chapter ? { chapter: options.chapter } : {}),
        actionable: Boolean(options.actionable),
      })
    : all;

  const synced = buildDocsyncSheet(scoped, all.rows, existing, all.unread_manuscript);
  const text = formatDocsyncLedger(synced.ledger);

  // Guard against an external writer (such as docsync) modifying the file between our read and write.
  if (existingHash !== undefined) {
    const currentHash = existsSync(full) ? sha256(readFileSync(full)) : undefined;
    if (currentHash !== existingHash) {
      throw new CommandError(5, "stale_input", `${rel} changed while Stemma was computing the ledger, so nothing was written. Run ledger sheet again.`);
    }
  } else if (existsSync(full)) {
    throw new CommandError(5, "stale_input", `${rel} appeared while Stemma was computing the ledger, so nothing was written. Run ledger sheet again.`);
  }

  writeProjectFile(root, rel, text);

  const warnings: string[] = [];
  if (all.unread_manuscript.length > 0) {
    warnings.push(`MANUSCRIPT FILES NOT READ (${all.unread_manuscript.length}): ${all.unread_manuscript.join(", ")}. Existing sheet rows were not retired.`);
  }
  if (all.restricted_withheld) {
    warnings.push("Restricted location values were withheld from generated ledger cells.");
  }
  const matcher = reviewerMatcher(corpus, store);
  if (!matcher.empty && existing) {
    const sheetOwned = synced.ledger.columns.filter((c) => c.owner === "sheet").map((c) => c.id);
    const touched = synced.ledger.rows.some((row) => sheetOwned.some((id) => matcher.touches(row[id] ?? "")));
    if (touched) {
      warnings.push("A preserved sheet-owned cell holds text matching a restricted location value. Inspect the file before syncing to a shared spreadsheet.");
    }
  }
  const unrecordedCount = scoped.rows.filter((r) => !r.citation_id.startsWith("cit-")).length;
  if (unrecordedCount > 0) {
    warnings.push(`${unrecordedCount} citation row(s) have no stable citation record ID; editing their manuscript sentence changes their row key on refresh.`);
  }
  if (findCoordinates(text).length > 0) {
    warnings.push("Text that looks like a geographic coordinate appears in the ledger. Review it before syncing to a shared spreadsheet.");
  }

  const lines = [
    `${existing ? "Refreshed" : "Wrote"} docsync.sheet/1 ledger at ${rel} (${synced.ledger.rows.length} row(s): ${synced.added} added, ${synced.updated} updated, ${synced.retired} retired, ${synced.unchanged} unchanged).`,
    "File-owned columns were updated from Stemma records; all sheet-owned cells (verdict, ruling, fix, specialist, reviewer, note, and custom columns) were kept intact.",
    "Note: a spreadsheet synced through docsync holds the sentences and extracts in this file, so anyone shared on the sheet can read them. Commit the ledger before running `docsync sheet bind` or `docsync sheet push`.",
    ...warnings.map((w) => `WARNING: ${w}`),
  ];
  emit(options, {
    path: rel,
    schema: synced.ledger.schema,
    created: !existing,
    rows: synced.ledger.rows.length,
    added: synced.added,
    updated: synced.updated,
    retired: synced.retired,
    unchanged: synced.unchanged,
    unread_manuscript: all.unread_manuscript,
    restricted_withheld: all.restricted_withheld,
    ...(options.chapter ? { chapter: options.chapter } : {}),
    actionable_only: Boolean(options.actionable),
    warnings,
  }, `${lines.join("\n")}\n`);
  return 0;
}
