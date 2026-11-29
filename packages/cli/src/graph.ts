// `graph export` and `graph status` (CONTRACT-002 B; CONTRACT-005 B and C). The
// export is rebuilt from the record files on request and never committed.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  type Blocker, dataIdentity, type Export, exportBlockers, exportGraph, ExportMappingError, exportOwnFiles, exportStaleness, FILES, MANIFEST, PAGE,
} from "@stemma/graph";
import { InvalidInput, renderFindings, ReviewerScrub, runChecks, withholdFindings } from "@stemma/core";
import { manuscriptView } from "@stemma/publish";
import type { Corpus } from "@stemma/records";
import { checkOutputDirectory, outputExists, readOutputFile, RefusedOutput, removeOutputFile, writeOutputFiles } from "@stemma/workspace";
import { CommandError, emit, openCorpus, type Options, requireProject, tools, usageError, VERSION } from "./context.ts";
import { canDisclose, exportLeakResults } from "./reviewer.ts";
import { storeForChecks } from "./restricted-store.ts";

const TEMPLATE = "explorer.template.html";

/**
 * The page template ships beside the built command line. Only a run from this
 * repository's source, which has no built file beside it, makes one.
 */
export async function pageTemplate(): Promise<string> {
  const shipped = join(import.meta.dir, TEMPLATE);
  if (existsSync(shipped)) return readFileSync(shipped, "utf8");
  if (/[\\/]packages[\\/]cli[\\/]src[\\/]graph\.ts$/.test(import.meta.path)) {
    // Not a literal, so that the built command line holds no bundler and nothing of the explorer's sources.
    const builder = join(import.meta.dir, "../../explorer/build.ts");
    return ((await import(builder)) as { buildTemplate: () => Promise<string> }).buildTemplate();
  }
  throw new CommandError(70, "page_template_missing", "This copy of Stemma lacks its explorer page template, so no page was made. Nothing was written. Install Stemma again.", [shipped]);
}

function audienceOf(options: Options): "author" | "reviewer" {
  if (options.audience !== "author" && options.audience !== "reviewer") throw usageError("--audience is author or reviewer.");
  return options.audience;
}

const outputOf = (root: string, options: Options): string => resolve(root, options.out ?? `build/graph/${options.audience ?? "author"}`);

/** What a reviewer export is made with, and the findings that say its files may give a restricted site away. */
function reviewerRequest(options: Options, root: string, corpus: Corpus) {
  const store = storeForChecks(options, root, corpus);
  const checked = runChecks(corpus, tools(), store);
  const coordinates = checked.body.results.filter((r) => r.open && (r.check === "restricted.leak" || r.check === "coordinate.stray"));
  const scrub = new ReviewerScrub(corpus, store);
  return {
    coordinates: withholdFindings(coordinates, corpus, store),
    request: { scrub, canDisclose: canDisclose(coordinates), ...(options.chapter === undefined ? {} : { chapter: options.chapter }) },
  };
}

const total = (list: { count: number }[]) => list.reduce((n, one) => n + one.count, 0);

function chapterLines({ manuscript: { chapters } }: Export): string[] {
  if (chapters?.state !== "read") return [];
  const citations = chapters.notes.flatMap((n) => n.citations);
  const shown = citations.filter((c) => c.view.state === "highlighted").length;
  return [`Chapters: ${chapters.chapters.length} chapter file(s), as read now: ${shown} of ${citations.length} citations open highlighted in their source; the others say why they do not.`];
}

function manuscriptLines({ manuscript }: Export): string[] {
  if (manuscript.state !== "read") return [];
  const quotations = Object.values(manuscript.quotations);
  const shown = quotations.filter((q) => q.view.state === "highlighted").length;
  return [`Manuscript: ${manuscript.inputs!.template} and report/report.json, as read now: ${manuscript.notes.length} notes; ${shown} of ${quotations.length} quotations open highlighted in their source.`];
}

/** What to say when the project cannot be read well enough to show it. */
export function blockedMessage(blockers: Blocker[]): string {
  const listed = blockers.slice(0, 20).map((b) => `  ${b.path}: ${b.problems.slice(0, 3).join(", ")}`).join("\n");
  return `The project cannot be read, so a graph of it would be wrong. Nothing was written. Run \`check\` for what is wrong and how to fix it.\n${listed}`;
}

export async function graphExport(options: Options): Promise<number> {
  const audience = audienceOf(options);
  if (options.chapter !== undefined && audience !== "reviewer") {
    throw new CommandError(2, "not_implemented", "`graph export --chapter` is implemented for a reviewer export only. Nothing was done.");
  }
  const root = requireProject(options);
  const corpus = openCorpus(root);
  const blockers = exportBlockers(corpus);
  if (blockers.length > 0) throw new CommandError(3, "project_unreadable", blockedMessage(blockers), blockers.map((b) => b.path));
  if (options.chapter !== undefined) {
    const chapter = corpus.byId.get(options.chapter);
    if (chapter?.data?.kind !== "chapter" || chapter.data.retired !== undefined) throw new InvalidInput("--chapter names no chapter record in effect.");
  }
  const template = options.page ? await pageTemplate() : undefined;
  // A reviewer export leaves the project, so its checks run first, for the warnings it carries and prints.
  const reviewer = audience === "reviewer" ? reviewerRequest(options, root, corpus) : undefined;
  let made: Export;
  try {
    // `graph` does not import `publish`: the report builder reaches it here.
    const include = corpus.settings.data?.bibliography_include;
    made = exportGraph(corpus, {
      version: VERSION, ...(template === undefined ? {} : { template }),
      ...(reviewer ? { reviewer: reviewer.request } : { manuscript: (exported) => manuscriptView(corpus, Array.isArray(include) ? include.map(String) : [], exported) }),
    });
  } catch (error) {
    if (error instanceof ExportMappingError) {
      throw new CommandError(70, "export_mapping_error", `The records could not be put into a graph, which is a Stemma defect. Nothing was written. ${error.message}`);
    }
    throw error;
  }
  const left = reviewer ? exportLeakResults(corpus, reviewer.request.scrub, made) : [];
  const out = outputOf(root, options);
  // Every name an export may write or remove.
  const names: string[] = [...Object.values(FILES), PAGE, MANIFEST];
  try {
    checkOutputDirectory(root, out, names);
  } catch (error) {
    if (error instanceof RefusedOutput) throw new CommandError(5, "output_refused", `Nothing was written to ${out}. ${error.message}`, [out]);
    throw error;
  }
  const previous = readOutputFile(out, MANIFEST);
  const own = new Set(previous ? exportOwnFiles(new TextDecoder().decode(previous)) : []);
  // A name that is there as anything but a plain file of an earlier export is someone else's.
  const others = names.filter((name) => outputExists(out, name) && !(own.has(name) && readOutputFile(out, name)));
  if (others.length > 0) {
    throw new CommandError(5, "output_refused", `Nothing was written to ${out}. It already holds ${others.join(", ")}, which no export manifest there lists as an export's own, so Stemma will not overwrite or remove it. Choose another directory with --out, or move what is there.`, [out]);
  }
  // A file left from an earlier export would show earlier data beside this one, and
  // one of an author export would send with a reviewer export what it must not hold.
  const writing = new Set(made.files.map((f) => f.name));
  if (!options.page) removeOutputFile(out, PAGE);
  for (const name of own) if (!writing.has(name)) removeOutputFile(out, name);
  // The manifest goes first: an export cut short still owns its files, so it can
  // be made again, and never reads as current, since their digests differ.
  writeOutputFiles(out, [...made.files].sort((a, b) => Number(b.name === MANIFEST) - Number(a.name === MANIFEST)));
  const { manifest } = made;
  // Something is open when the graph leaves out, or cannot follow, what it should show,
  // or a warning needs the author's eye. A size limit reached is not.
  const open = manifest.warnings.some((w) => w.code !== "large_graph" && w.code !== "source_views_cut" && w.code !== "reviewer_withheld") || left.length > 0;
  if (reviewer) {
    const warned = [...renderFindings([...reviewer.coordinates, ...left])];
    const lines = [
      ...(warned.length > 0 ? ["WARNINGS. The files were written; look at these before you pass them on.", ...warned, ""] : []),
      `Exported the reviewer graph${options.chapter === undefined ? "" : ` of ${options.chapter}`} to ${out}`,
      `Data identity ${manifest.data_identity.slice(0, 12)}. Entries: ${manifest.counts.entities}. Links: ${manifest.counts.links}. Left out: ${total(manifest.omissions)} items and fields and ${total(manifest.dropped_links)} links, each listed by type and reason in ${MANIFEST}.`,
      ...manifest.warnings.map((w) => `WARNING ${w.code}: ${w.message}`),
      "It holds no source file and no source text, not even short excerpts: no excerpt length has been set. The search for copies finds copied letters and digits only, not a paraphrase or a name that gives a site away.",
      options.page ? `Open ${join(out, PAGE)} in a browser.` : "No page was made; add --page for explorer.html.",
      "For a package with the PDF, the check report and the AI-use disclosure, use `build reviewer`.",
    ];
    emit(options, { out, ...(options.page ? { page: join(out, PAGE) } : {}), manifest, findings: [...reviewer.coordinates, ...left] }, `${lines.join("\n")}\n`);
    return open || reviewer.coordinates.length > 0 ? 1 : 0;
  }
  const lines = [
    `Exported the author graph to ${out}`,
    `Data identity ${manifest.data_identity.slice(0, 12)}${options.page ? " (the page shows the same)" : ""}`,
    `Entries: ${manifest.counts.entities}. Links: ${manifest.counts.links}. Left out: ${total(manifest.omissions)} items and ${total(manifest.dropped_links)} links, each listed by type and reason in ${MANIFEST}.`,
    `States shown where they apply: ${manifest.states.computed.join(", ")}.${manifest.states.not_computed.length > 0 ? ` Not computed: ${manifest.states.not_computed.join(", ")}.` : ""} Support states rest on recorded model judgments, not verification. A record with no state has not been shown to be clear.`,
    ...manifest.warnings.map((w) => `WARNING ${w.code}: ${w.message}${w.records.length > 0 ? ` ${w.code === "records_left_out" ? "Files" : "Records"}: ${w.records.slice(0, 20).join(", ")}${w.records.length > 20 ? ` and ${w.records.length - 20} more, all listed in ${MANIFEST}` : ""}.` : ""}`),
    ...manuscriptLines(made),
    ...chapterLines(made),
    "These files hold passage text, the text of the source pages that passages lie on, and other record contents, and the report's text when there is one: anyone who is given them can read all of it.",
    options.page ? `Open ${join(out, PAGE)} in a browser. After records change, export again and reload.` : "No page was made; add --page for explorer.html.",
  ];
  emit(options, { out, ...(options.page ? { page: join(out, PAGE) } : {}), manifest }, `${lines.join("\n")}\n`);
  return open ? 1 : 0;
}

const STALE: Record<string, string> = {
  data_changed: "records, sources, rules or manuscript files changed since it was made",
  exporter_changed: "another version of Stemma made it",
  file_changed: "a file in it was changed",
  file_missing: "a file in it is missing",
  manifest_unreadable: "its manifest cannot be read",
};

export function graphStatus(options: Options): number {
  if (options.audience !== undefined) audienceOf(options);
  const root = requireProject(options);
  const out = outputOf(root, options);
  const now = dataIdentity(openCorpus(root));
  const manifest = readOutputFile(out, MANIFEST);
  if (!manifest) {
    emit(options, { out, state: "missing", data_identity: now.data_identity },
      `No export at ${out}. Make one with \`graph export --audience ${options.audience ?? "author"} --page\`.\n`);
    return 1;
  }
  const found = exportStaleness(new TextDecoder().decode(manifest), now, VERSION, (name) => readOutputFile(out, name));
  const head = found.fresh
    ? `The export at ${out} is current: data identity ${now.data_identity.slice(0, 12)}.`
    : `The export at ${out} is stale: ${found.reasons.map((r) => STALE[r]).join("; ")}.${found.files.length > 0 ? ` Files: ${found.files.join(", ")}.` : ""}\nExport again, then reload the page.`;
  emit(options, { out, state: found.fresh ? "fresh" : "stale", data_identity: now.data_identity, ...found }, `${head}\n`);
  return found.fresh ? 0 : 1;
}
