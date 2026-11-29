// `audit record` and `disclosure` (CONTRACT-002 B14). Neither calls a model,
// and nothing waits for an audit or a disclosure.
import { annotationListing, type AuditEntry, type AuditPlan, CONFIRMED_WHAT, disclosureOf, planAuditRecord,renderDisclosure, runChecks, withholdValues } from "@stemma/core";
import { showControls } from "@stemma/records";
import { randomToken, writeStaged } from "@stemma/workspace";
import { actorOf, emit, openCorpus, type Options, readInput, reportRecords, requireProject, tools, underWriteLock, usageError, VERSION, written } from "../context.ts";
import { checksOf, storeForChecks } from "../restricted-store.ts";
import { type CommandGroup, STRING } from "./command.ts";

const line = (value: string): string => showControls(value).replace(/[\n\t]+/g, " ");

function entryLine(e: AuditEntry): string {
  const result = e.result;
  const gave = result ? `${line(result.check)} gave ${result.outcome}${result.reason_code ? ` (${line(result.reason_code)})` : ""}: ${line(result.message)}${result.open || result.outcome === "pass" ? "" : " (a person dismissed it; the result is unchanged)"}` : "";
  const said = e.unrelated === undefined ? gave : `${gave} (that failure is not about ${e.unrelated === "chapter" ? "this chapter" : "the claim this finding names"}, so it confirms nothing here)`;
  const chosen = e.passages.length > 0 ? `passage(s) ${e.passages.map(line).join(", ")}, chosen by the model; that they show the problem is its judgment` : "";
  const and = chosen ? `; also ${chosen}` : "";
  const state = e.rival !== undefined ? `suspected, a rival reading: claim ${line(e.rival)} (unreviewed), which attacks ${line(e.claim!)} through ${line(e.relation!)}${and}`
    : e.basis === "failed_check" ? `confirmed (${CONFIRMED_WHAT}): ${said}. The finding's own words are the model's${and}`
    : e.basis === "evidence" ? `suspected, with evidence: ${[said, chosen].filter(Boolean).join("; ")}`
    : e.stage === "rival_reading" ? "a note of the rival-reading stage, with no rival reading"
    : "suspected";
  return `   ${line(e.record)}: ${state}.`;
}

function head(plan: AuditPlan): string {
  const lines = plan.findings.length === 0
    ? ["No finding was given, so nothing was written. That says nothing about the chapter: it is not certified."]
    : [
      `Recorded ${plan.findings.length} ${plan.stage === "rival_reading" ? "rival-reading" : "citation-repair"} finding(s) for ${line(plan.chapter)}. They are a model's, not check results; the manuscript, claims already there, results and notes are unchanged.`,
      ...plan.findings.map(entryLine),
      ...(plan.stage === "rival_reading" ? ["Citation repair comes next. A repair is offered to the author and made only when they choose it."]
        : ["A repair is made only when the author chooses it."]),
    ];
  if (plan.unexamined_sources.length > 0) lines.push(`Not examined: ${plan.unexamined_sources.map(line).join(", ")}.`);
  return `${lines.join("\n")}\n`;
}

function auditRecord(options: Options): Promise<number> {
  if (!options.input) throw usageError("audit record needs --input <file> or --input - for standard input.");
  const actor = actorOf(options);
  if (!actor) throw usageError("An audit finding is a model's: give --actor model:<name>.");
  const root = requireProject(options);
  const input = readInput(root, options.input);
  return underWriteLock(options, () => {
    const corpus = openCorpus(root);
    const plan = planAuditRecord({ corpus, input, actor, results: () => checksOf(options, root, corpus).body.results, now: new Date(), token: randomToken });
    if (plan.files.length > 0) writeStaged(root, plan.files, new Map());
    const paths = plan.files.map((f) => f.path);
    return reportRecords(options, paths.length > 0 ? written(root, paths) : [], head(plan), {
      chapter: plan.chapter, stage: plan.stage, findings: plan.findings, unexamined_sources: plan.unexamined_sources, written: paths,
    });
  });
}

/** Writes nothing. Exit 1 says that the checks it ran leave findings open. */
function disclosure(options: Options): number {
  const root = requireProject(options);
  const corpus = openCorpus(root);
  const store = storeForChecks(options, root, corpus);
  const { body, errors } = runChecks(corpus, tools(), store);
  if (errors.length > 0) {
    process.stderr.write(`A check failed to run. This is a Stemma defect, so no disclosure was made.\n${errors.join("\n")}\n`);
    return 70;
  }
  // A summary, a reason or a title written before a value was stored can hold it.
  const made = withholdValues(disclosureOf({ corpus, checks: body, annotations: annotationListing(corpus, body.results), stemma: VERSION }), corpus, store);
  emit(options, made, renderDisclosure(made));
  return body.label === "checked_clean" ? 0 : 1;
}

export const group: CommandGroup = {
  name: "audit",
  options: { input: STRING, actor: STRING },
  usage: [
    "  audit record --input <file|-> --actor model:<name>",
    "             save one stage of a chapter audit: rival readings first, then citation repair",
    "  disclosure",
    "             what the records show of AI use, and what they do not; writes nothing",
  ],
  commands: {
    "audit record": { options: ["actor", "input"], args: 0, writes: "after_input", run: auditRecord },
    disclosure: { options: [], args: 0, run: disclosure },
  },
};
