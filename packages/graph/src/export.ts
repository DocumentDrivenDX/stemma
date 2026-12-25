import { highlightTargets, type HighlightTargets, type ManuscriptView, type RecordStates, recordStates, type ReviewerScrub, type TextOriginal, textOriginals } from "@stemma/core";
import { compareCodePoints, type Corpus, corpusDigest, decodeUtf8, isObject, type LoadedFile, SEARCH_FOLD_VERSION, sha256, type SourceFile } from "@stemma/records";
import { searchData } from "./inspect.ts";
import { type MapsData, mapsData } from "./maps.ts";
import { bytesOfText, type Content, contentDigest, contentSize, contentText, type ExportFile, exportFile, jsonContent } from "./content.ts";
import { graphDocument, MODULE_NAME, moduleDocument, VIEW_VERSION } from "./module.ts";
import { type ManuscriptPort, manuscriptFile, manuscriptOf, quotedPassages } from "./manuscript.ts";
import { fillPageContent } from "./page.ts";
import { project, type Projection, type RecordFilter, type Warning } from "./project.ts";
import { chapterScope, fieldsWithheld, reviewerRecord, reviewerStrings } from "./reviewer.ts";
import { sentenceMap } from "./trace.ts";
import { SOURCE_VIEWS_SCHEMA, sourceViewsFile, type SourceViewsFile } from "./sourceviews.ts";

export const ARRAS_VERSION = "0.8.1";
export const EXPORT_SCHEMA = "stemma.graph-export/0";
export const MANIFEST = "stemma.export.json";
export const PAGE = "explorer.html";
export const FILES = {
  module: "stemma.umf.json", graph: "stemma.graph.json", config: "arras-static.json", states: "stemma.states.json",
  sourceviews: "stemma.sourceviews.json", manuscript: "stemma.manuscript.json", maps: "stemma.maps.json",
  sentences: "stemma.sentences.json",
} as const;
export const MEASURED = { entities: 1024, bytes: 7_900_000 };

export interface DataIdentity { corpus_digest: string; data_identity: string }

function plainText(bytes: Uint8Array): boolean {
  try {
    return !decodeUtf8(bytes).startsWith("﻿");
  } catch {
    return false;
  }
}

function unpinned(corpus: Corpus): SourceFile[] {
  const records = [corpus.settings, ...corpus.records.filter((f) => !f.path.startsWith("sources/"))]
    .filter((f) => f.data !== undefined && f.canonical === false);
  return [...records, ...corpus.sources.filter((f) => f.bytes && !plainText(f.bytes))];
}

export function dataIdentity(corpus: Corpus): DataIdentity {
  const corpus_digest = corpusDigest(corpus);
  const lines = (files: SourceFile[], tag: string) => [...files].sort((a, b) => compareCodePoints(a.path, b.path))
    .map((f) => `${tag}${f.bytes ? sha256(f.bytes) : "unreadable"}\t${JSON.stringify(f.path)}`);
  const { report } = corpus;
  const manuscript = [...corpus.manuscript, ...(report ? [report.spec, report.template ?? { path: "" }] : [])];
  const all = [
    corpus_digest, ...lines(unpinned(corpus), "bytes "), ...lines(manuscript, ""),
    ...(report?.problem === undefined ? [] : [`problem ${JSON.stringify(report.problem)}`]),
    ...(corpus.research.length === 0 ? [] : [`research ${corpus.research.length}`]),
    ...(corpus.catalog ? [`catalog ${sha256(corpus.catalog.heads.filter((head) => corpus.byId.has(head.id))
      .map((head) => head.digest).sort().map((digest) => `${digest}\n`).join(""))}`] : []),
  ];
  return { corpus_digest, data_identity: sha256(all.map((line) => `${line}\n`).join("")) };
}

export interface Blocker { path: string; problems: string[] }

export function exportBlockers(corpus: Corpus): Blocker[] {
  const { settings } = corpus;
  const unread = settings.state !== "ok" || !settings.data;
  return [
    ...(unread ? [{ path: settings.path, problems: [settings.unreadable ?? (settings.state === "ok" ? "not_an_object" : settings.state)] }] : []),
    ...corpus.records.filter((f: LoadedFile) => f.path === "records" || f.path === "sources").map((f) => ({ path: f.path, problems: ["cannot_list"] })),
  ];
}

export class UnreadableProject extends Error {
  constructor(readonly blockers: Blocker[]) {
    super(`The project cannot be read: ${blockers.map((b) => b.path).join(", ")}.`);
  }
}

export interface Manifest {
  schema: typeof EXPORT_SCHEMA;
  audience: "author" | "reviewer";
  scope: string;
  corpus_digest: string;
  data_identity: string;
  exporter: { name: "stemma"; version: string };
  arras: string;
  arras_view: string;
  search_fold: string;
  files: Record<string, string>;
  counts: { entities: number; links: number; by_type: Record<string, number> };
  omissions: Projection["omissions"];
  dropped_links: Projection["dropped"];
  states: { computed: string[]; not_computed: string[]; checks: string[]; checks_left_out: { check: string; why: string }[] };
  warnings: Warning[];
}

export type BannerData = Omit<Manifest, "files" | "schema" | "scope"> & { project_id: string; module_sha256: string; graph_sha256: string };

export interface Export {
  files: ExportFile[];
  manifest: Manifest;
  projection: Projection;
  states: RecordStates;
  sourceViews: SourceViewsFile["views"];
  manuscript: ManuscriptView;
}

export interface ExportRequest {
  version: string;
  template?: string;
  sourceViewsCap?: number;
  manuscript?: ManuscriptPort;
  manuscriptCap?: number;
  reviewer?: {
    scrub: ReviewerScrub;
    chapter?: string;
    canDisclose: boolean;
  };
}

const REVIEWER_WORDS: Partial<Record<Warning["code"], string>> = {
  restricted_in_project: "A restricted location holds more than its author released. Its geometry is not in this export.",
  records_left_out: "Some record files are not in this export, nor are links to them, because they could not be read, are not where they belong, or break a record rule. The graph is incomplete.",
  broken_references: "Some records name a record that is missing or of the wrong kind. They are here without those links.",
};

export const CAN_DISCLOSE = "This export can disclose the position of a restricted site: a check found text that may give one away, or could not compare with the stored values. Where it is, is not said here.";

function reviewerWarnings(warnings: Warning[], scrub: ReviewerScrub, canDisclose: boolean): Warning[] {
  const { source_text, paths, restricted, emails } = scrub.withheld;
  return [
    ...(canDisclose ? [{ code: "can_disclose" as const, message: CAN_DISCLOSE, records: [] }] : []),
    {
      code: "reviewer_withheld" as const,
      message: `Withheld from a reviewer: passage quotations, note texts, citing sentences, quotations typed in citations, support-record texts, saved lookups, source pages, the manuscript view, maps, and the words of notes on findings. Missing words are withheld material, not missing evidence. Inside text that is kept, ${source_text} copy or copies of source text were replaced, ${paths} text(s) holding a path or key, ${restricted} holding part of a restricted value, and ${emails} email address(es). This export does not let anyone rerun the checks.`,
      records: [],
    },
    ...warnings.map((w) => ({ ...w, message: REVIEWER_WORDS[w.code] ?? w.message, records: [] })),
  ];
}

const NO_VIEWS = { views: {} };
const NO_MANUSCRIPT = { state: "none" };
const NO_MAPS = { argument: { nodes: [], links: [] }, places: { assertions: [], not_drawn: [] } };

function assemble(corpus: Corpus, request: ExportRequest, served = false) {
  const blockers = exportBlockers(corpus);
  if (blockers.length > 0) throw new UnreadableProject(blockers);
  const states = recordStates(corpus);
  const projection = project(corpus, states, { search: served });
  const made = manuscriptOf(corpus, projection, request.manuscript);
  const sources = sourceViewsFile(corpus, projection, request.sourceViewsCap, quotedPassages(made));
  const manuscript = manuscriptFile(made, sources.views, request.manuscriptCap);
  const omissions = [...projection.omissions, ...sources.omissions].sort((a, b) => compareCodePoints(`${a.type}\0${a.reason}`, `${b.type}\0${b.reason}`));
  const moduleContent = jsonContent(moduleDocument(projection, served));
  const graphContent = jsonContent(graphDocument(projection));
  const bytes = contentSize(moduleContent) + contentSize(graphContent);
  const warnings = [...projection.warnings, ...sources.warnings, ...manuscript.warnings];
  if (projection.entities.length > MEASURED.entities || bytes > MEASURED.bytes) {
    warnings.push({
      code: "large_graph",
      message: `This graph has ${projection.entities.length} entities and ${bytes} bytes. arras states support for up to ${MEASURED.entities} entities and ${MEASURED.bytes} bytes; a larger page may be slow or fail to open.`,
      records: [],
    });
  }
  const shared: Omit<Manifest, "files" | "schema" | "scope"> = {
    audience: "author",
    ...dataIdentity(corpus),
    exporter: { name: "stemma", version: request.version },
    arras: ARRAS_VERSION, arras_view: VIEW_VERSION, search_fold: SEARCH_FOLD_VERSION,
    counts: {
      entities: projection.entities.length, links: projection.links.length,
      by_type: Object.fromEntries(projection.types.map((t) => [t, projection.entities.filter((e) => e.type === t).length])),
    },
    omissions, dropped_links: projection.dropped,
    states: { computed: states.computed, not_computed: states.not_computed, checks: states.checks, checks_left_out: states.checks_left_out },
    warnings,
  };
  const banner = (): BannerData => {
    const named = corpus.settings.data?.project_id;
    const project_id = typeof named === "string" ? named : "";
    return { ...shared, project_id, module_sha256: contentDigest(moduleContent), graph_sha256: contentDigest(graphContent) };
  };
  return { states, projection, sources, manuscript, moduleContent, graphContent, shared, banner };
}

function exportReviewer(corpus: Corpus, request: ExportRequest): Export {
  const blockers = exportBlockers(corpus);
  if (blockers.length > 0) throw new UnreadableProject(blockers);
  const { scrub, chapter, canDisclose } = request.reviewer!;
  scrub.guard.prepare(reviewerStrings(corpus));
  const within = chapter === undefined ? undefined : chapterScope(corpus, chapter);
  const filter: RecordFilter = (data) => {
    if (within && !within.has(String(data.id))) return { omitted: "outside_chapter" };
    const kept = reviewerRecord(data, scrub);
    return kept ? { data: kept, fields: fieldsWithheld(data, kept) } : { omitted: "not_in_a_reviewer_export" };
  };
  const states = recordStates(corpus);
  const projection = project(corpus, states, { filter });
  const moduleContent = jsonContent(moduleDocument(projection));
  const graphContent = jsonContent(graphDocument(projection));
  const bytes = contentSize(moduleContent) + contentSize(graphContent);
  const large: Warning[] = projection.entities.length > MEASURED.entities || bytes > MEASURED.bytes
    ? [{ code: "large_graph", message: `This graph has ${projection.entities.length} entities and ${bytes} bytes, more than arras states support for. A page may be slow or fail to open.`, records: [] }] : [];
  const shared: Omit<Manifest, "files" | "schema" | "scope"> = {
    audience: "reviewer",
    ...dataIdentity(corpus),
    exporter: { name: "stemma", version: request.version },
    arras: ARRAS_VERSION, arras_view: VIEW_VERSION, search_fold: SEARCH_FOLD_VERSION,
    counts: {
      entities: projection.entities.length, links: projection.links.length,
      by_type: Object.fromEntries(projection.types.map((t) => [t, projection.entities.filter((e) => e.type === t).length])),
    },
    omissions: projection.omissions, dropped_links: projection.dropped,
    states: { computed: states.computed, not_computed: states.not_computed, checks: states.checks, checks_left_out: states.checks_left_out },
    warnings: reviewerWarnings([...projection.warnings, ...large], scrub, canDisclose),
  };
  const exported = new Set(projection.entities.map((e) => e.key));
  const files: ExportFile[] = [
    exportFile(FILES.module, moduleContent),
    exportFile(FILES.graph, graphContent),
    exportFile(FILES.config, jsonContent({ module: FILES.module, graph: FILES.graph })),
    exportFile(FILES.states, jsonContent({ schema: "stemma.states/0", records: Object.fromEntries([...states.records].filter(([id]) => exported.has(id))) })),
  ];
  if (request.template !== undefined) {
    const named = corpus.settings.data?.project_id;
    const banner: BannerData = {
      ...shared, project_id: typeof named === "string" ? scrub.meta(named) : "",
      module_sha256: contentDigest(moduleContent), graph_sha256: contentDigest(graphContent),
    };
    files.push(exportFile(PAGE, fillPageContent(request.template, {
      banner: jsonContent(banner), [MODULE_NAME]: moduleContent, graph: graphContent,
      sourceviews: jsonContent(NO_VIEWS), manuscript: jsonContent(NO_MANUSCRIPT), maps: jsonContent(NO_MAPS),
    })));
  }
  const manifest: Manifest = {
    schema: EXPORT_SCHEMA, scope: chapter ?? "all", ...shared,
    files: Object.fromEntries(files.map((f) => [f.name, contentDigest(f.content)])),
  };
  return {
    files: [...files, exportFile(MANIFEST, jsonContent(manifest))], manifest, projection, states,
    sourceViews: {}, manuscript: { state: "none" } as ManuscriptView,
  };
}

export function exportGraph(corpus: Corpus, request: ExportRequest): Export {
  if (request.reviewer) return exportReviewer(corpus, request);
  const { states, projection, sources, manuscript, moduleContent, graphContent, shared, banner } = assemble(corpus, request);
  const exportedKeys = new Set(projection.entities.map((e) => e.key));
  const maps = jsonContent(mapsData(corpus, projection, states));
  const sourceViews = jsonContent({ schema: SOURCE_VIEWS_SCHEMA, views: sources.views });
  const manuscriptContent: Content = [bytesOfText(manuscript.text)];
  const files: ExportFile[] = [
    exportFile(FILES.module, moduleContent),
    exportFile(FILES.graph, graphContent),
    exportFile(FILES.config, jsonContent({ module: FILES.module, graph: FILES.graph })),
    exportFile(FILES.states, jsonContent({ schema: "stemma.states/0", records: Object.fromEntries([...states.records].filter(([id]) => exportedKeys.has(id))) })),
    exportFile(FILES.sourceviews, sourceViews),
    exportFile(FILES.manuscript, manuscriptContent),
    exportFile(FILES.maps, maps),
    exportFile(FILES.sentences, jsonContent(sentenceMap(corpus, exportedKeys))),
  ];
  if (request.template !== undefined) {
    files.push(exportFile(PAGE, fillPageContent(request.template, {
      banner: jsonContent(banner()), [MODULE_NAME]: moduleContent, graph: graphContent, sourceviews: sourceViews, manuscript: manuscriptContent, maps,
    })));
  }
  const manifest: Manifest = {
    schema: EXPORT_SCHEMA, scope: "all", ...shared,
    files: Object.fromEntries(files.map((f) => [f.name, contentDigest(f.content)])),
  };
  return { files: [...files, exportFile(MANIFEST, jsonContent(manifest))], manifest, projection, states, sourceViews: sources.views, manuscript: manuscript.view };
}

const SERVED_WORDS: [Warning["code"], string, string][] = [
  ["records_left_out", ", then export again.", "; the page reads the files again when they change."],
  ["broken_references", ", then export again.", "; the page reads the files again when they change."],
  ["manuscript_unavailable", "The report is not in this export:", "The report cannot be shown:"],
  ["manuscript_unavailable", "Fix it, then export again.", "Fix it; the page reads it again."],
  ["manuscript_unavailable", "The chapters are not in this export:", "The chapters cannot be shown:"],
  ["manuscript_unavailable", "Fix the chapter files, then export again.", "Fix the chapter files; the page reads them again."],
  ["coordinates_in_views", "The export was written with it, so anyone given the export can read it. If it locates a restricted site, do not pass the export on.", "The served page shows it. If it locates a restricted site, do not pass on what you copy from the page."],
  ["coordinates_in_manuscript", "The export was written with it, so anyone given the export can read it. If it locates a restricted site, do not pass the export on.", "The served page shows it. If it locates a restricted site, do not pass on what you copy from the page."],
];

const servedWarning = (warning: Warning): Warning => ({
  ...warning,
  message: SERVED_WORDS.reduce((message, [code, from, to]) => (code === warning.code ? message.replace(from, to) : message), warning.message),
});

export interface Served {
  data_identity: string;
  banner: BannerData;
  moduleText: string;
  graphText: string;
  views: SourceViewsFile["views"];
  manuscript: ManuscriptView;
  maps: MapsData;
  search: { types: { type: string; label: string }[]; entries: { type: string; key: string; label: string; text: string }[] };
  originals: Record<string, TextOriginal>;
  highlights: HighlightTargets;
}

export function servedData(corpus: Corpus, request: Pick<ExportRequest, "version" | "manuscript">): Served {
  const made = assemble(corpus, { ...request, sourceViewsCap: Number.POSITIVE_INFINITY, manuscriptCap: Number.POSITIVE_INFINITY }, true);
  const banner = made.banner();
  return {
    data_identity: made.shared.data_identity,
    banner: { ...banner, warnings: banner.warnings.filter((w) => w.code !== "large_graph").map(servedWarning) },
    moduleText: contentText(made.moduleContent), graphText: contentText(made.graphContent), views: made.sources.views, manuscript: made.manuscript.view,
    maps: mapsData(corpus, made.projection, made.states),
    originals: textOriginals(corpus),
    highlights: highlightTargets(corpus, made.sources.views),
    search: searchData(made.projection),
  };
}

export function exportOwnFiles(manifestText: string): string[] {
  try {
    const manifest = JSON.parse(manifestText) as Manifest;
    if (manifest.schema !== EXPORT_SCHEMA || !isObject(manifest.files as never)) return [];
    const known: string[] = [...Object.values(FILES), PAGE];
    return [MANIFEST, ...Object.keys(manifest.files).filter((name) => known.includes(name))];
  } catch {
    return [];
  }
}

export interface Staleness {
  fresh: boolean;
  reasons: ("data_changed" | "exporter_changed" | "file_changed" | "file_missing" | "manifest_unreadable")[];
  files: string[];
}

export function exportStaleness(manifestText: string, now: DataIdentity, version: string, read: (name: string) => Uint8Array | undefined): Staleness {
  let manifest: Manifest;
  try {
    manifest = JSON.parse(manifestText) as Manifest;
    if (manifest.schema !== EXPORT_SCHEMA || !isObject(manifest.files as never)) throw new Error("not an export manifest");
  } catch {
    return { fresh: false, reasons: ["manifest_unreadable"], files: [MANIFEST] };
  }
  const reasons = new Set<Staleness["reasons"][number]>();
  const files: string[] = [];
  if (manifest.data_identity !== now.data_identity || manifest.corpus_digest !== now.corpus_digest) reasons.add("data_changed");
  if (manifest.exporter?.version !== version) reasons.add("exporter_changed");
  const known: string[] = [...Object.values(FILES), PAGE];
  for (const [name, expected] of Object.entries(manifest.files)) {
    const bytes = known.includes(name) ? read(name) : undefined;
    if (bytes && sha256(bytes) === expected) continue;
    reasons.add(bytes ? "file_changed" : "file_missing");
    files.push(name);
  }
  return { fresh: reasons.size === 0, reasons: [...reasons].sort(), files };
}
