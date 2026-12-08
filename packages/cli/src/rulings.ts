// `ruling record` and `ruling list` (CONTRACT-002 B17).
import {
  activeRecords, InvalidInput, listRulings, normalizeDecision, parseRulingInput, parseRulingsFromSheet, planRulings,
  printable, renderRulings, splitCitationRef, validateFiles,
} from "@stemma/core";
import { idOf } from "@stemma/records";
import { randomToken, writeStaged } from "@stemma/workspace";
import { emit, openCorpus, type Options, readInput, reportRecords, requireActor, requireProject, underWriteLock, usageError } from "./context.ts";

export function rulingRecordCommand(options: Options): Promise<number> {
  if ((options.input ? 1 : 0) + (options["from-sheet"] ? 1 : 0) !== 1) {
    throw usageError("ruling record needs exactly one of --input <file|-> or --from-sheet <docsync.sheet/1 file>.");
  }
  const actor = requireActor(options, "ruling record records who made each editorial ruling (--actor person:<name>)");
  const root = requireProject(options);
  const raw = readInput(root, options.input ?? options["from-sheet"]!);

  return underWriteLock(options, () => {
    const parsed = options["from-sheet"]
      ? parseRulingsFromSheet(raw, actor.name)
      : { items: parseRulingInput(raw), spotCheck: [], skipped: [] };
    const corpus = openCorpus(root);
    const plan = planRulings({
      corpus,
      items: parsed.items,
      actor,
      now: new Date(),
      token: randomToken,
      ...(options.version ? { version: options.version } : {}),
      ...(options.date ? { date: options.date } : {}),
      logChanges: Boolean(options["log-changes"]),
      fromSheet: Boolean(options["from-sheet"]),
      skipped: parsed.skipped,
      spotCheck: parsed.spotCheck,
    });
    if (plan.files.length > 0) writeStaged(root, plan.files, new Map());
    const afterCorpus = openCorpus(root);
    const results = validateFiles(afterCorpus, new Set(plan.files.map((f) => f.path)));

    // Only suggest active citation record IDs in a command; list any other Q rows safely as data.
    const activeCitations = new Set(activeRecords(afterCorpus, "citation").flatMap((f) => idOf(f) ?? []));
    const validSpotIds: string[] = [];
    const otherSpotIds: string[] = [];
    for (const s of plan.spot_check) {
      const base = splitCitationRef(s.citation_id).citation;
      if (activeCitations.has(base)) {
        if (!validSpotIds.includes(base)) validSpotIds.push(base);
      } else {
        otherSpotIds.push(printable(s.citation_id));
      }
    }

    const lines = [
      `Recorded ${plan.recorded.length} ruling(s) in the decision log under ${printable(actor.kind)}:${printable(actor.name)} (records what the author decided, not proof).`,
      ...(plan.created_governing.length > 0 ? [`Created governing records: ${plan.created_governing.map((g) => `${g.record_type} (${g.record})`).join(", ")}.`] : []),
      ...(plan.skipped_duplicates > 0 ? [`Skipped ${plan.skipped_duplicates} already-recorded identical ruling(s) from the sheet.`] : []),
      ...(plan.backfilled.length > 0 ? [`Added linked log entries to ${plan.backfilled.length} previously recorded ruling(s).`] : []),
      ...(plan.skipped.length > 0
        ? [
            `Skipped ${plan.skipped.length} sheet row(s) that were not recorded:`,
            ...plan.skipped.map((s) => `  - ${printable(s.citation_id)} (${s.reason}): ${printable(s.detail)}`),
          ]
        : []),
      ...(plan.recorded.some((r) => r.needs_question)
        ? [`Note: ${plan.recorded.filter((r) => r.needs_question).length} deferred (B) ruling(s) had no note cell and need a specific question before sending to the specialist.`]
        : []),
      ...(plan.recorded.some((r) => r.changelog_entry || r.errata_entry)
        ? [`Wrote linked changelog/errata entries for ${plan.recorded.filter((r) => r.changelog_entry || r.errata_entry).length} accepted/modified ruling(s) (recorded as rulings, not yet applied to manuscript).`]
        : []),
      ...(validSpotIds.length > 0
        ? [`Page inspection requested (Q) for ${validSpotIds.length} active citation(s): ${validSpotIds.join(" ")} (inspect in \`browse\` or run \`spot-check ${validSpotIds.join(" ")}\` when available).`]
        : []),
      ...(otherSpotIds.length > 0
        ? [`Page inspection requested (Q) for ${otherSpotIds.length} item(s) without an active citation record ID: ${otherSpotIds.join(", ")}.`]
        : []),
    ];
    return reportRecords(options, results, `${lines.join("\n")}\n`, {
      recorded: plan.recorded,
      backfilled: plan.backfilled,
      created_governing: plan.created_governing,
      skipped_duplicates: plan.skipped_duplicates,
      skipped: plan.skipped,
      spot_check: plan.spot_check,
      written: plan.files.map((f) => f.path),
    });
  });
}

export function rulingListCommand(options: Options): number {
  const root = requireProject(options);
  const corpus = openCorpus(root);
  if (options.chapter !== undefined) {
    const activeChapters = new Set(activeRecords(corpus, "chapter").flatMap((f) => idOf(f) ?? []));
    if (!activeChapters.has(options.chapter)) {
      throw new InvalidInput(`--chapter names ${options.chapter}, which is not an active chapter record.`);
    }
  }
  const decision = options.decision ? normalizeDecision(options.decision) : undefined;
  const rulings = listRulings(corpus, {
    ...(options.chapter ? { chapter: options.chapter } : {}),
    ...(decision ? { decision } : {}),
    ...(options.specialist ? { specialist: options.specialist } : {}),
  });
  emit(options, { count: rulings.length, rulings }, renderRulings(rulings));
  return 0;
}
