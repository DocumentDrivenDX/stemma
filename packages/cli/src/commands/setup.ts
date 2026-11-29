// `setup` and `log add` (CONTRACT-002 B6; FR-1, FR-60). The launcher's own
// `setup`, which takes no option, fetches the pinned Bun and never gets here.
import { STYLE } from "@stemma/cite";
import { CITATION_STYLE_NAME, planLogEntry, planSetup, printable, type SetupPlan, type StatedInput, validateFiles } from "@stemma/core";
import { randomToken, RULES, writeProjectFile, writeStaged } from "@stemma/workspace";
import { openCorpus, type Options, readInput, reportRecords, requireActor, requireProject, underWriteLock, usageError } from "../context.ts";
import { type CommandGroup, STRING } from "./command.ts";

const STATE_WORDS: Record<StatedInput["state"], string> = {
  added: "recorded now", unchanged: "already recorded, as stated", kept: "recorded earlier", revised: "revised now",
  differs: "NOT written: it differs from what is recorded", missing: "missing: not stated",
};

const NAMES: Record<string, string> = {
  thesis: "Thesis", audience: "Audience", scope: "Scope", citation_style: "Citation style", methodology: "Methodology (optional)",
  constructs: "Constructs (optional)",
};

const GOVERNING_NAMES: Record<string, string> = { changelog: "Changelog", errata: "Errata", decision_log: "Decision log" };

function inputLines(input: StatedInput): string[] {
  const name = input.name.startsWith("construct:") ? `Construct ${printable(input.name.slice("construct:".length))}` : NAMES[input.name] ?? input.name;
  const held = input.value === undefined ? "" : `: ${printable(input.value)}`;
  return [
    `  ${name} (${STATE_WORDS[input.state]})${held}${input.record ? `  [${printable(input.record)}]` : ""}`,
    ...(input.stated === undefined ? [] : [`      stated now: ${printable(input.stated)}`]),
    ...(input.why === undefined ? [] : [`      ${printable(input.why)}`]),
  ];
}

/** What a missing input leaves out. None of it is a finding, and nothing waits for any of it. */
function notes(plan: SetupPlan): string[] {
  const missing = new Set(plan.inputs.filter((i) => i.state === "missing").map((i) => i.name));
  return [
    ...(missing.has("citation_style") ? [`With no citation style stated, Stemma formats ${CITATION_STYLE_NAME} (Chicago, notes and bibliography), the one style it has. That is its default, not the author's statement.`] : []),
    ...(missing.has("constructs") ? ["No construct is recorded, so no check or review step that depends on constructs runs. That is not a pass."] : []),
    ...(missing.has("methodology") ? ["No methodology is recorded, so no step that depends on it runs. That is not a pass."] : []),
    "The claim and construct registers are the claim and construct records themselves, so no register file is kept. `browse` and `record search <words> --kind claim` or `--kind construct` list them; the constructs in effect are above.",
  ];
}

function setupText(plan: SetupPlan, rules: boolean): string {
  return `${[
    "Governing records:",
    `  Standing rules: rules.md (${rules ? "created now" : "already there, unchanged"})`,
    ...plan.governing.map((g) => `  ${GOVERNING_NAMES[g.record_type]}: ${printable(g.record)} (${g.state === "created" ? "created now" : "already there, unchanged"})`),
    "What the author has stated:",
    ...plan.inputs.flatMap(inputLines),
    ...notes(plan),
    ...(plan.unreadable.length === 0 ? [] : [`These record files cannot be read, so one of them may hold what is shown as missing (\`check\` explains them): ${plan.unreadable.map(printable).join(", ")}`]),
  ].join("\n")}\n`;
}

function setup(options: Options): Promise<number> {
  if (!options.input) throw usageError("setup needs --input <file> or --input - for standard input; `{}` creates only the missing governing records.");
  const actor = requireActor(options, "setup records who wrote each record");
  const root = requireProject(options);
  const input = readInput(root, options.input);
  return underWriteLock(options, () => {
    const corpus = openCorpus(root);
    const plan = planSetup({ corpus, input, actor, now: new Date(), token: randomToken, style: { sha256: STYLE.sha256, locale: "en-US" } });
    const rules = plan.rules_missing ? [{ path: "rules.md", text: RULES }] : [];
    const files = [...plan.files, ...rules];
    // Together, so that an interrupted run leaves all of it or, once the next command has run, none or all.
    if (files.length > 0) {
      const writes = new Set(files.map((f) => f.path));
      writeStaged(root, files, new Map([corpus.settings, ...corpus.records].flatMap((f) => (f.bytes && writes.has(f.path) ? [[f.path, f.bytes] as const] : []))));
    }
    const results = validateFiles(openCorpus(root), new Set(plan.files.map((f) => f.path)));
    const code = reportRecords(options, results, setupText(plan, plan.rules_missing), {
      governing: plan.governing, rules: plan.rules_missing ? "created" : "held", inputs: plan.inputs, unreadable: plan.unreadable, written: files.map((f) => f.path),
    });
    return plan.inputs.some((i) => i.state === "differs") ? 1 : code;
  });
}

function logAdd(options: Options): Promise<number> {
  if (!options.record) throw usageError("log add needs --record <governing record id>, as `setup` lists them.");
  if (!options.input) throw usageError("log add needs --input <file> or --input - for standard input.");
  const actor = requireActor(options, "log add records who wrote the entry");
  const root = requireProject(options);
  const input = readInput(root, options.input);
  const record = options.record;
  return underWriteLock(options, () => {
    const made = planLogEntry({ corpus: openCorpus(root), record, input, actor, now: new Date(), token: randomToken });
    writeProjectFile(root, made.path, made.text);
    return reportRecords(options, validateFiles(openCorpus(root), new Set([made.path])), `Added ${made.id} to the ${made.record_type.replace("_", " ")}.\n  ${made.path}\n`,
      { added: { id: made.id, path: made.path } });
  });
}

export const group: CommandGroup = {
  name: "setup",
  options: { actor: STRING, input: STRING, record: STRING },
  usage: [
    "  setup --input <file|-> --actor <kind>:<name>",
    "             record the stated thesis, audience, scope, citation style, constructs and methodology, and",
    "             create the missing changelog, errata and decision log; replaces nothing unless the input names it",
    "  log add --record <governing record id> --input <file|-> --actor <kind>:<name>",
  ],
  commands: {
    setup: { options: ["actor", "input"], args: 0, writes: "after_input", run: setup },
    "log add": { options: ["actor", "input", "record"], args: 0, writes: "after_input", run: logAdd },
  },
};
