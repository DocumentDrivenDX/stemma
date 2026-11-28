// `validate`, `fmt` and `rules check`: the project's record files themselves.
import { formatPlan, validateFiles } from "@stemma/core";
import type { Corpus } from "@stemma/records";
import { projectRelative, writeProjectFile } from "@stemma/workspace";
import { CommandError, openCorpus, type Options, reportRecords, requireProject } from "../context.ts";
import type { CommandGroup } from "./command.ts";

/** The stemma.json, record, and source file paths a validate or fmt request covers. */
function targets(root: string, corpus: Corpus, named: string[]): Set<string> {
  const all = [corpus.settings, ...corpus.records, ...corpus.partFiles].map((f) => f.path).concat(corpus.rules ? [corpus.rules.path] : []);
  if (named.length === 0) return new Set(all);
  return new Set(named.flatMap((name) => {
    const rel = projectRelative(root, name);
    const found = all.filter((p) => rel === "" || p === rel || p.startsWith(`${rel}/`));
    if (found.length === 0) throw new CommandError(5, "unknown_path", `No project record or source file is at ${name}.`, [name]);
    return found;
  }));
}

function validate(options: Options, named: string[]): number {
  const root = requireProject(options);
  const corpus = openCorpus(root);
  return reportRecords(options, validateFiles(corpus, targets(root, corpus, named)), "", {});
}

function fmt(options: Options, named: string[]): number {
  const root = requireProject(options);
  const corpus = openCorpus(root);
  const wanted = targets(root, corpus, named);
  const plan = formatPlan(corpus, wanted);
  for (const { path, text } of plan) writeProjectFile(root, path, text);
  const changed = plan.map((f) => f.path);
  const head = `Rewrote ${changed.length} file(s) in canonical form.\n${changed.map((p) => `  ${p}\n`).join("")}`;
  return reportRecords(options, validateFiles(openCorpus(root), wanted), head, { changed });
}

function rulesCheck(options: Options): number {
  const root = requireProject(options);
  return reportRecords(options, validateFiles(openCorpus(root), new Set(["rules.md"])), "", {});
}

export const group: CommandGroup = {
  name: "files",
  options: {},
  usage: [
    "  validate [paths]",
    "  fmt [paths]",
    "  rules check",
  ],
  commands: {
    validate: { options: [], run: validate },
    fmt: { options: [], writes: true, run: fmt },
    "rules check": { options: [], args: 0, run: rulesCheck },
  },
};
