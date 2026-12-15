// `support list`, `support prepare` and `support record` (CONTRACT-002 B and H).
// None calls a model. The agent gets the bundle to a judge in a separate
// context, and `record` saves what that judge answered.
import { planSupportRecord, prepareSupport, SourceTexts, StaleSupport, type SupportList, supportList, validateFiles, type NeighbourHint } from "@stemma/core";
import { supportHints as neighbourHints } from "@stemma/intake";
import { canonical, isObject, parseJson, showControls, type Corpus } from "@stemma/records";
import { randomToken, writeProjectFile } from "@stemma/workspace";
import { CommandError, emit, openCorpus, type Options, readInput, reportRecords, requireProject, underWriteLock, usageError } from "../context.ts";
import { type CommandGroup, STRING } from "./command.ts";

const line = (value: string): string => showControls(value).replace(/[\n\t]+/g, " ");

/** The implicit references section (SD-016 slice 4c): IDs and loci only, no text, as the rest of the list holds none; `check` explains each finding on the claim record. */
const implicitLines = (list: SupportList): string[] =>
  list.implicit.length === 0 ? [] : ["", "Implicit references, claims cited nowhere whose wording a bare manuscript sentence repeats (`check` explains each):",
    ...list.implicit.map((p) => `   ${line(p.claim)}  ${p.kind} at ${line(p.locus)}`)];

function listText(list: SupportList): string {
  if (list.cited_claims === 0 && list.implicit.length === 0) {
    return "No claim is cited, so no claim-support judgment is needed. A cited claim is a claim in effect in a claim mark that holds a citation.\n";
  }
  const against = list.recorded.filter((r) => r.verdict !== "supported");
  return `${[
    `${list.cited_claims} cited claim(s). ${list.needed.length} claim and passage pair(s) need a judgment, ${list.recorded.length} have a current one${against.length > 0 ? ` (${against.length} of those not supported)` : ""}, and ${list.cannot_prepare.length} cannot be judged as they stand. Nothing waits for any of this.`,
    ...(list.needed.length === 0 ? [] : ["", "Needed (`support prepare <claim id> --passage <passage id>`):",
      ...list.needed.map((p) => `   ${line(p.claim)}  --passage ${line(p.passage)}  (${p.why.replaceAll("_", " ")})`)]),
    ...(list.cannot_prepare.length === 0 ? [] : ["", "Cannot be judged as they stand (`check` explains each):",
      ...list.cannot_prepare.map((p) => `   ${line(p.claim)}${p.passage ? `  ${line(p.passage)}` : ""}: ${p.why.replaceAll("_", " ")}. ${line(p.detail)}`)]),
    ...(list.recorded.length === 0 ? [] : ["", "Recorded judgments of a model, not verification:",
      ...list.recorded.map((p) => `   ${line(p.claim)}  ${line(p.passage)}: ${p.verdict.replaceAll("_", " ")} (${p.records.map(line).join(", ")})`)]),
    ...implicitLines(list),
  ].join("\n")}\n`;
}

function list(options: Options): number {
  const result = supportList(openCorpus(requireProject(options)));
  emit(options, result, listText(result));
  return 0;
}

/** Best-effort read of a bundle's claim ID, for the hint builder alone: `planSupportRecord` is what validates
 * the input, so anything unusable here yields no claim and the real error comes from there. */
function bundleClaim(input: string): string {
  try {
    const value = parseJson(input).value;
    return isObject(value) && typeof value.claim === "string" ? value.claim : "";
  } catch {
    return "";
  }
}

/** The neighbour hints a bundle carries (SD-016 section 3): intake's `ibid` classifier fills this in (slice 3d),
 * and slice 3e extends the same function with `pronoun`. It returns no hints where nothing is classifiable, so
 * those two kinds are simply absent; the one function feeds both `prepare()` and `save()`, so a recorded bundle
 * sees the neighbours `prepare` gave it. */
function supportHints(corpus: Corpus, claim: string): NeighbourHint[] {
  return neighbourHints(corpus, claim);
}

/** The bundle is the output in both formats: it is given to the judge as it is. */
function prepare(options: Options, claim: string | undefined): number {
  if (!claim || !options.passage) throw usageError("support prepare needs a claim ID and --passage <passage id>, as `support list` gives them.");
  const corpus = openCorpus(requireProject(options));
  process.stdout.write(canonical({ ...prepareSupport(corpus, new SourceTexts(corpus), claim, options.passage, supportHints(corpus, claim)) }));
  return 0;
}

function record(options: Options): Promise<number> {
  if (!options.input) throw usageError("support record needs --input <file> or --input - for standard input.");
  const root = requireProject(options);
  const input = readInput(root, options.input);
  return underWriteLock(options, () => save(options, root, input));
}

function save(options: Options, root: string, input: string): number {
  const corpus = openCorpus(root);
  let made: ReturnType<typeof planSupportRecord>;
  try {
    made = planSupportRecord(corpus, { input, now: new Date(), token: randomToken, hints: supportHints(corpus, bundleClaim(input)) });
  } catch (error) {
    if (error instanceof StaleSupport) {
      throw new CommandError(5, "stale_input", `The bundle no longer matches the project, so nothing was saved. ${error.message} Run \`support prepare\` again and have the new bundle judged.`);
    }
    throw error;
  }
  writeProjectFile(root, made.path, made.text);
  const head = `Recorded ${made.id}: model ${line(made.model)} judged the pair ${made.verdict.replaceAll("_", " ")}. This is its judgment, not verification. \`check\` reports it.\n  ${made.path}\n`;
  return reportRecords(options, validateFiles(openCorpus(root), new Set([made.path])), head, { added: { id: made.id, path: made.path }, verdict: made.verdict, verdict_is: "a recorded model judgment, not verification" });
}

export const group: CommandGroup = {
  name: "support",
  options: { passage: STRING, input: STRING },
  usage: [
    "  support list",
    "             cited claim and passage pairs that need a judgment, and those that have one",
    "  support prepare <claim id> --passage <passage id>",
    "             print the bundle a judge in a separate context is given; calls no model",
    "  support record --input <file|->",
    "             save the judge's answer; it is a model's judgment, not verification",
  ],
  commands: {
    "support list": { options: [], args: 0, run: list },
    "support prepare": { options: ["passage"], args: 1, run: (options, rest) => prepare(options, rest[0]) },
    "support record": { options: ["input"], args: 0, writes: "after_input", run: record },
  },
};
