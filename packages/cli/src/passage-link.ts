// `passage link` (CONTRACT-002 B14). Every new passage record and every citation
// record that now names one are written together, or nothing is. The chapter
// files are only read.
import { join } from "node:path";
import { type Actor, passageLinksOpen, planPassageLinks, renderPassageLinks } from "@stemma/core";
import { canonical } from "@stemma/records";
import { randomToken, readProject, writeProjectFile, writeStaged } from "@stemma/workspace";
import { actorOf, emit, openCorpus, type Options, requireProject } from "./context.ts";

const SOFTWARE: Actor = { kind: "software", name: "stemma passage link" };

/** Where the whole report of the latest run is saved. */
export const PASSAGE_LINK_REPORT = ".stemma/reports/passage-link.json";

export function passageLink(options: Options): number {
  const actor = actorOf(options) ?? SOFTWARE;
  const root = requireProject(options);
  openCorpus(root);
  const { files, replacing, report } = planPassageLinks({ content: readProject(root), actor, now: new Date(), token: randomToken });
  if (files.length > 0) writeStaged(root, files, replacing);
  writeProjectFile(root, PASSAGE_LINK_REPORT, canonical(report));
  const wrote = files.length === 0 ? "No record was changed." : `Wrote ${files.length} record file(s) together.`;
  emit(options, report, `${renderPassageLinks(report.body)}\n\n${wrote}\nFull report of this run: ${join(root, PASSAGE_LINK_REPORT)}\n`);
  return passageLinksOpen(report.body) ? 1 : 0;
}
