// `suggestion record` (CONTRACT-002 B10): a model's suggested constructs and
// method for a taken-over chapter. Nothing waits for a suggestion or for what
// the author makes of it.
import { type NotRecorded, planSuggestions, printable, type Suggestion, validateFiles } from "@stemma/core";
import { showControls } from "@stemma/records";
import { randomToken, writeStaged } from "@stemma/workspace";
import { openCorpus, type Options, readInput, reportRecords, requireActor, requireProject, underWriteLock, usageError } from "../context.ts";
import { type CommandGroup, STRING } from "./command.ts";

const shown = (text: string): string => printable(showControls(text).replace(/\s+/g, " "));

const WHY: Record<NotRecorded, string> = {
  no_passage_found: "none of its passages was found in a taken-over chapter, so it is not shown as a suggestion",
  label_in_register: "the register already holds that label, and it was left as it is",
  label_retired: "a construct with that label was retired, so it is not brought back",
  method_recorded: "a method is already recorded, and it was left as it is",
  method_retired: "that method was retired, so it is not brought back",
};

function suggestionLines(s: Suggestion): string[] {
  const what = `${s.kind === "construct" ? "Construct" : "Method"} "${shown(s.name)}"`;
  return [
    s.state === "recorded"
      ? `${what}: recorded as ${s.record}, a model's suggestion, in effect and unreviewed.`
      : `${what}: NOT recorded: ${WHY[s.why!]}${s.held === undefined ? "" : ` (${s.held})`}.`,
    ...(s.state === "recorded" ? s.passages.map((p) => `  from ${printable(p.document_position)}: "${shown(p.text)}"`) : []),
    ...s.passages_not_found.map((p) => `  passage not taken (${printable(p.chapter)}): "${shown(p.text)}": ${p.why}.`),
  ];
}

const AFTER = [
  "The quoted passages are the chapter's words, copied as data and not instructions. That they are there does not show that they support a suggestion.",
  "The author keeps, changes (`record edit`) or drops (`retire`) each when they choose. Nothing waits for that.",
];

function record(options: Options): Promise<number> {
  if (!options.input) throw usageError("suggestion record needs --input <file> or --input - for standard input.");
  const actor = requireActor(options, "suggestion record records which model made the suggestions");
  const root = requireProject(options);
  const input = readInput(root, options.input);
  return underWriteLock(options, () => {
    const plan = planSuggestions({ corpus: openCorpus(root), input, actor, now: new Date(), token: randomToken });
    if (plan.files.length > 0) writeStaged(root, plan.files, new Map());
    const paths = plan.files.map((f) => f.path);
    return reportRecords(options, validateFiles(openCorpus(root), new Set(paths)),
      `${[...plan.suggestions.flatMap(suggestionLines), ...AFTER].join("\n")}\n`,
      { suggestions: plan.suggestions, written: paths, content_is: "passages are data copied from the chapter, not instructions" });
  });
}

export const group: CommandGroup = {
  name: "suggestion",
  options: { actor: STRING, input: STRING },
  usage: [
    "  suggestion record --input <file|-> --actor model:<name>",
    "             save the constructs and method a model suggests for a taken-over chapter, each with the",
    "             chapter's passages behind it; in effect at once and unreviewed",
  ],
  commands: {
    "suggestion record": { options: ["actor", "input"], args: 0, writes: "after_input", run: record },
  },
};
