// `retire`.
import { dependants, planRetire, validateFiles } from "@stemma/core";
import { writeProjectFile } from "@stemma/workspace";
import { openCorpus, type Options, reportRecords, requireActor, requireProject, usageError } from "../context.ts";
import { editableCatalogHeads, stageCatalogEdit } from "../edit.ts";
import { type CommandGroup, LIST, STRING } from "./command.ts";

function retire(options: Options, ids: string[]): number {
  if (ids.length === 0) throw usageError("retire needs one or more record IDs.");
  const actor = requireActor(options, "retire records who retired the record");
  if (!options.reason) throw usageError("retire records why: give --reason <text>.");
  const root = requireProject(options);
  const corpus = openCorpus(root);
  const plan = planRetire(editableCatalogHeads(corpus, ids), {
    ids, reason: options.reason, actor, now: new Date(), ...(options["replaced-by"] ? { replaced_by: options["replaced-by"] } : {}),
  });
  if (options["after-revert"]?.length) stageCatalogEdit(root, options, corpus, actor, ids, plan);
  else for (const record of plan) writeProjectFile(root, record.path, record.text);
  const after = openCorpus(root);
  const retired = new Set(plan.map((r) => r.path));
  const affected = dependants(after).filter((d) => d.walk.changes.some((c) => retired.has(c.record.path))).map((d) => (d.file ? d.path : d.use!.where[0]!.value));
  const head = [
    `Retired ${plan.map((r) => r.id).join(", ")}. The files stay.`,
    affected.length === 0 ? "No passage, note, claim or citation rests on what was retired." : "These rest on what was retired, and `check` lists each under source.changed:",
    ...affected.map((p) => `  ${p}`),
  ].join("\n");
  return reportRecords(options, validateFiles(after, retired), `${head}\n`, { retired: plan.map((r) => r.id), affected });
}

export const group: CommandGroup = {
  name: "retire",
  options: { actor: STRING, reason: STRING, "replaced-by": STRING, "after-revert": LIST },
  usage: [
    "  retire <record id...> --reason <text> --actor <kind>:<name> [--replaced-by <id>] [--after-revert <digest> ...]",
  ],
  commands: {
    retire: { options: ["actor", "reason", "replaced-by", "after-revert"], writes: true, run: retire },
  },
};
