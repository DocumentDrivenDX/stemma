// `annotate`.
import { planAnnotation, runChecks, validateFiles } from "@stemma/core";
import { randomToken, writeProjectFile } from "@stemma/workspace";
import { openCorpus, type Options, reportRecords, requireActor, requireProject, tools, usageError } from "../context.ts";
import { type CommandGroup, STRING } from "./command.ts";

function annotateCommand(options: Options): number {
  const { finding, effect, reason } = options;
  if (!finding || !reason || (effect !== "explain" && effect !== "dismiss")) throw usageError("annotate needs --finding <finding key>, --effect explain|dismiss, and --reason <text>.");
  const actor = requireActor(options, "annotate records who wrote the note");
  const root = requireProject(options);
  const corpus = openCorpus(root);
  const made = planAnnotation(corpus, runChecks(corpus, tools()).body.results, { finding, effect, reason, actor, now: new Date(), token: randomToken });
  writeProjectFile(root, made.path, made.text);
  const head = effect === "dismiss"
    ? `Recorded ${made.id}: ${made.finding.check} on ${made.finding.subject} is dismissed while what it describes is unchanged. \`check\` lists it with the reason.`
    : `Recorded ${made.id}: it explains ${made.finding.check} on ${made.finding.subject}. The finding stays open and is shown with the reason.`;
  return reportRecords(options, validateFiles(openCorpus(root), new Set([made.path])), `${head}\n  ${made.path}\n`, { added: { id: made.id, path: made.path } });
}

export const group: CommandGroup = {
  name: "annotate",
  options: { actor: STRING, finding: STRING, effect: STRING, reason: STRING },
  usage: [
    "  annotate --finding <finding key> --effect explain|dismiss --reason <text> --actor <kind>:<name>",
  ],
  commands: {
    annotate: { options: ["actor", "finding", "effect", "reason"], args: 0, run: annotateCommand },
  },
};
