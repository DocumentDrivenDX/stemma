// `ruling record` and `ruling list` (CONTRACT-002 B).
import {
  listRulings, normalizeDecision, parseRulingInput, parseRulingsFromSheet, planRulings, renderRulings, validateFiles,
} from "@stemma/core";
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
      ? parseRulingsFromSheet(raw)
      : { items: parseRulingInput(raw), spotCheck: [] };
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
      skipDuplicates: Boolean(options["from-sheet"]),
      spotCheck: parsed.spotCheck,
    });
    if (plan.files.length > 0) writeStaged(root, plan.files, new Map());
    const results = validateFiles(openCorpus(root), new Set(plan.files.map((f) => f.path)));
    const lines = [
      `Recorded ${plan.recorded.length} ruling(s) in the decision log under ${actor.kind}:${actor.name} (records what the author decided, not proof).`,
      ...(plan.created_governing.length > 0 ? [`Created governing records: ${plan.created_governing.map((g) => `${g.record_type} (${g.record})`).join(", ")}.`] : []),
      ...(plan.skipped_duplicates > 0 ? [`Skipped ${plan.skipped_duplicates} already-recorded identical ruling(s) from the sheet.`] : []),
      ...(plan.recorded.some((r) => r.changelog_entry) ? [`Wrote linked changelog and errata entries for ${plan.recorded.filter((r) => r.changelog_entry).length} accepted/modified ruling(s).`] : []),
      ...(plan.spot_check.length > 0 ? [`Spot-check requested (Q) for ${plan.spot_check.length} citation(s) — run \`spot-check ${plan.spot_check.map((s) => s.citation_id).join(" ")}\` or open them in \`browse\`.`] : []),
    ];
    return reportRecords(options, results, `${lines.join("\n")}\n`, {
      recorded: plan.recorded,
      created_governing: plan.created_governing,
      skipped_duplicates: plan.skipped_duplicates,
      spot_check: plan.spot_check,
      written: plan.files.map((f) => f.path),
    });
  });
}

export function rulingListCommand(options: Options): number {
  const root = requireProject(options);
  const corpus = openCorpus(root);
  const decision = options.decision ? normalizeDecision(options.decision) : undefined;
  const rulings = listRulings(corpus, {
    ...(options.chapter ? { chapter: options.chapter } : {}),
    ...(decision ? { decision } : {}),
    ...(options.specialist ? { specialist: options.specialist } : {}),
  });
  emit(options, { count: rulings.length, rulings }, renderRulings(rulings));
  return 0;
}
