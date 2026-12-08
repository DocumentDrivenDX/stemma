// `ledger` and `ledger sheet` (CONTRACT-002 B; ADR-011).
import { existsSync, readFileSync } from "node:fs";
import {
  buildDocsyncSheet, buildLedger, findCoordinates, formatDocsyncLedger, parseDocsyncLedger, renderLedger,
} from "@stemma/core";
import { projectRelative, safeTarget, writeProjectFile } from "@stemma/workspace";
import { CommandError, emit, openCorpus, type Options, requireProject, tools, usageError, VERSION } from "./context.ts";

const RESERVED = /^(?:(?:records|sources|manuscript|\.stemma|\.git)(?:\/|$)|(?:stemma\.json|rules\.md)$)/;

export function ledgerCommand(options: Options): number {
  const root = requireProject(options);
  const corpus = openCorpus(root);
  const report = buildLedger(corpus, {
    ...(options.chapter ? { chapter: options.chapter } : {}),
    actionable: Boolean(options.actionable),
    stemmaVersion: VERSION,
    tools: tools(),
  });
  emit(options, report, renderLedger(report));
  return 0;
}

export function ledgerSheetCommand(options: Options, target: string | undefined): number {
  if (!target) throw usageError("ledger sheet needs the path of the JSON ledger file to write or refresh inside the project.");
  const root = requireProject(options);
  const rel = projectRelative(root, target);
  if (rel === "" || RESERVED.test(rel)) {
    throw new CommandError(5, "refused_path", `Cannot write a spreadsheet ledger at ${rel || "."}: choose a file outside records/, sources/, manuscript/, .stemma/, stemma.json, and rules.md. Nothing was written.`);
  }
  const full = safeTarget(root, rel);
  const existing = existsSync(full) ? parseDocsyncLedger(readFileSync(full, "utf8")) : undefined;

  const corpus = openCorpus(root);
  const all = buildLedger(corpus, { stemmaVersion: VERSION, tools: tools() });
  const scoped = options.chapter || options.actionable
    ? buildLedger(corpus, {
        ...(options.chapter ? { chapter: options.chapter } : {}),
        actionable: Boolean(options.actionable),
        stemmaVersion: VERSION,
        tools: tools(),
      })
    : all;

  const synced = buildDocsyncSheet(scoped, all.rows, existing);
  const text = formatDocsyncLedger(synced.ledger);
  const coordinateMatches = findCoordinates(text);
  writeProjectFile(root, rel, text);

  const warnings: string[] = [];
  if (coordinateMatches.length > 0) {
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
    ...(options.chapter ? { chapter: options.chapter } : {}),
    actionable_only: Boolean(options.actionable),
    warnings,
  }, `${lines.join("\n")}\n`);
  return 0;
}
