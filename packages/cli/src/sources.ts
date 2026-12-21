// The source commands (CONTRACT-002 B): capture and convert, labels, sealing a
// person's edits, comparisons, reviews, coverage, passages, and lookups.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  activeTexts, type FreshComparison, partDigest, reconversions, applyPageMap, findSource, sourceIdOf, holdersOf, type SourceTextPlan, upstreamOf, asConverted, capturePassage, chapterListAddress, coverageOf, currentReview, searchPassages, InvalidInput, LIMITS, lookupAddress,
  type OriginalTie, parsePageMap, planComparison, planLabel, planResolution, planReview, planSeal, planSourceText, printable,
  PROPOSAL, type Proposal, readChapterList, readLookup, renderCoverage, type Resolver, RESOLVERS, resolverFor, type ReviewRequest, normalizeText, SourceTexts,
  blobWords, checkRepositoryName, repositoryFile, type RepositoryName, sameRepositoryFile, outermostNumbers,
} from "@stemma/core";
import { PDFJS_VERSION, CONVERTER_VERSION, parseTranscription, removeStamps, Unconvertible, withoutStamps } from "@stemma/extract";
import {
  type Block, canonical, type Corpus, idOf, isSiteFurniture, isObject, isRetired, type JsonObject, parseJson, readVersion, recordedConverter, type RepositoryFile, rulesFor, type VersionBasis, versionWords,
} from "@stemma/records";
import {
  FetchRefused, fetchBytes, findOriginal, hashFile, IMAGE_TYPES, type Original, randomToken, readOriginal, runBeforeProjectWrite, writeProjectFile, writeStaged, writeSourceDirectory,
} from "@stemma/workspace";
import { CommandError, callerDir, emit, namedFile, namedPath, openCorpus, type Options, reportRecords, requireActor, requireProject, tools, usageError, USER_AGENT, written } from "./context.ts";
import { TIME } from "./enrich.ts";
import { convertOriginal, proposalFor, readPdfCopy, suppliedPages } from "./conversion.ts";

export const MODEL_NOTICE = "Stemma holds back no source: any source in this project may be sent to a hosted model.";

const only = <T extends string>(value: string | undefined, allowed: readonly T[], flag: string): T | undefined => {
  if (value !== undefined && !(allowed as readonly string[]).includes(value)) throw usageError(`--${flag} is one of ${allowed.join(", ")}.`);
  return value as T | undefined;
};

const readJson = (bytes: Uint8Array, what: string): JsonObject => {
  try {
    const { value } = parseJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (isObject(value)) return value;
  } catch {
    // Reported below.
  }
  throw new InvalidInput(`${what} is not one readable JSON object.`);
};

const shortRanges = (indexes: number[]): string => {
  const out: string[] = [];
  for (let i = 0, j = 0; i < indexes.length; i = j + 1) {
    for (j = i; indexes[j + 1] === indexes[j]! + 1; j++);
    out.push(i === j ? `${indexes[i]}` : `${indexes[i]}-${indexes[j]}`);
  }
  const all = out.join(", ") || "none";
  return all.length > 200 ? `${all.slice(0, all.lastIndexOf(",", 200))}, and more (see --format json)` : all;
};

function proposalText(proposal: Proposal): string[] {
  const lines = [
    `Proposed page map, for review. Nothing in the project was changed. The file has ${proposal.page_count} pages.`,
    `A run is proposed where at least ${PROPOSAL.least_seen} pages, and at least ${PROPOSAL.least_share * 100}% of the run, show the expected number in the first or last ${PROPOSAL.edge_lines} lines of their text. No label comes from a page's position alone.`,
    proposal.runs.length === 0 ? "No run of printed numbers was found, so no page is labelled." : "",
  ].filter(Boolean);
  for (const run of proposal.runs) {
    const { first_index, last_index, first_label, style } = run.segment;
    lines.push(`  file indexes ${first_index}-${last_index}: printed ${first_label} onwards (${style}). Number seen on ${run.seen} of ${run.pages} pages.`,
      ...(run.unseen.length > 0 ? [`    not seen in the text at indexes ${shortRanges(run.unseen)}`] : []));
  }
  lines.push(`  left without a label: ${shortRanges(proposal.unmapped)}`);
  if (proposal.repeated_labels.length > 0) {
    lines.push(`WARNING: ${proposal.repeated_labels.length} label(s) would name more than one page, from ${proposal.repeated_labels[0]} on. One file can hold a second numbering, such as a publisher's list bound at the back. Look at the pages, and keep only the runs that number the work you cite.`);
  }
  for (const c of proposal.comparisons) {
    lines.push(`Compared with ${c.from}: the same label on ${c.agree} proposed page(s), another on ${c.differ.length}${c.differ.length > 0 ? ` (indexes ${shortRanges(c.differ)})` : ""}.`,
      ...(c.only_there.length > 0 ? [`  It also labels ${c.only_there.length} page(s) outside the proposed runs (indexes ${shortRanges(c.only_there.map((o) => o.page_index))}). These are not proposed, because the text does not bear them out.`] : []));
  }
  return lines;
}

export async function sourcePages(options: Options, file: string | undefined): Promise<number> {
  if (!file) throw usageError("source pages needs an original file.");
  const base = options.project ? resolve(callerDir(), options.project) : callerDir();
  const original = readOriginal(namedPath(base, file), LIMITS.input_bytes);
  const layer = namedFile(base, options["text-layer"], LIMITS.text_bytes);
  let pages: string[];
  let embedded: string[] | undefined;
  let outermost: string[][] | undefined;
  if (layer || original.media_type !== "application/pdf") {
    const text = normalizeText(new TextDecoder().decode(layer ?? original.bytes));
    pages = text.split("\f");
  } else {
    const read = await readPdfCopy(original.bytes, file);
    [pages, embedded, outermost] = [read.pages, read.embeddedLabels, outermostNumbers(read.lines)];
  }
  const proposal = proposalFor(pages, embedded, namedFile(base, options["page-numbers"], LIMITS.page_map_bytes), outermost);
  let out = "";
  if (options.out) {
    out = resolve(base, options.out);
    try {
      writeFileSync(out, canonical(proposal.runs.map((r) => r.segment)), { flag: "wx" });
    } catch {
      throw new InvalidInput(`${options.out} could not be written; an existing file is never overwritten.`);
    }
  }
  emit(options, { proposal, ...(out ? { written: out } : {}) }, `${[
    ...proposalText(proposal),
    "Look at the page images at the ends of each run and at any page that differs. A person may edit the file; a label that rests on a person's word has the evidence author_statement.",
    out ? `Wrote the proposed map to ${out}. Use it with --page-map in source convert, or with source label.` : "Add --out <file> to save the proposed map.",
  ].join("\n")}\n`);
  return 0;
}

export interface ConvertRequest {
  root: string;
  corpus: Corpus;
  originals: Original[];
  /** The first original as the caller named it. */
  named: string;
  options: Options;
  actor: { kind: "person" | "model" | "software"; name: string };
  identity?: JsonObject;
  /** The version of what was acquired and how it was learned; the caller settles both. */
  version?: SourceVersion;
  /** For a file from a code repository, which one the author says it is. Its one original is kept line for line. */
  repository?: RepositoryName;
}

/** The file --repository, --commit and --path name: all three or none. */
export function namedRepository(options: Options): RepositoryName | undefined {
  const { repository, commit, path } = options;
  if (repository === undefined && commit === undefined && path === undefined) return undefined;
  if (repository === undefined || commit === undefined || path === undefined) {
    throw usageError("A file from a code repository is named by all of --repository <address>, --commit <40 hexadecimal digits> and --path <path in the repository>.");
  }
  const name = { repository, commit, path };
  checkRepositoryName(name);
  return name;
}

/** The same name from the upstream record that holds one. */
export const repositoryOf = (record: JsonObject | undefined): RepositoryName | undefined => {
  const held = record?.repository_file;
  return isObject(held) ? { repository: String(held.repository), commit: String(held.commit), path: String(held.path) } : undefined;
};

/** What is said where bytes already recorded are named as another file: one set of bytes is one original (FR-98). */
export const heldAs = (held: RepositoryName): string => (
  `These bytes are already recorded for this source as ${held.path} at commit ${held.commit} of ${held.repository}. A file that is the same at two commits is one original.`);

/** The lines that say which repository file a new record holds, and what its blob id shows. */
export const repositoryLines = (file: RepositoryFile): string[] =>
  [printable(`  repository file: ${file.path} at commit ${file.commit} of ${file.repository}`), printable(`  ${blobWords(file)}`)];

/** A record made before Stemma kept the basis has a version and none. */
export interface SourceVersion { version: string; version_basis?: VersionBasis }

/** The line that says which version a new record holds. */
export const versionLine = (held: SourceVersion | undefined): string => `  version: ${versionWords(held?.version, held?.version_basis)}`;

function sameText(corpus: Corpus, plan: SourceTextPlan, repository?: RepositoryFile) {
  // Equal lines from another commit or path are another capture.
  const named = (value: unknown) => canonical(isObject(value) ? value : null);
  for (const [text, loaded] of corpus.texts) {
    const data = loaded.manifest.data!;
    const pages = data.pages as JsonObject[];
    if (data.source === plan.source && !isRetired(data) && loaded.usable
      && named((data.original as JsonObject).repository_file) === named(repository)
      && pages.length === plan.partDigests.length && pages.every((page, i) => page.sha256 === plan.partDigests[i])) return { text, directory: loaded.directory };
  }
  return undefined;
}

/** Converts and writes one source file. Shared by `source convert` and `ingest`. */
const WEB_PAGE = new Set(["text/html", "application/xhtml+xml"]);
/** Fewer words than this in a web page's own content, its site's menus and footers left out, is said. */
export const FEW_WORDS = 50;

/**
 * A web page whose content converts to almost no words may be empty, removed (a
 * closed posting, a "not found" page served as a success) or behind a sign-in.
 * It is said in the command's output, never refused, and never written into the
 * source file, so the text and its digests are as any conversion makes them.
 */
export function fewWords(converted: { parts: { blocks: Block[] }[] }, mediaType: string | undefined): { words: number; message: string } | undefined {
  if (mediaType === undefined || !WEB_PAGE.has(mediaType)) return undefined;
  const words = converted.parts.reduce((n, part) => n + part.blocks.filter((b) => !isSiteFurniture(b))
    .reduce((m, b) => m + (b.content.match(/[\p{L}\p{N}]+/gu)?.length ?? 0), 0), 0);
  if (words >= FEW_WORDS) return undefined;
  return {
    words,
    message: `the page's content converted to only ${words} word(s), its site's menus and footers left out. It may be empty, removed (such as a closed posting), or behind a sign-in. Look at the page before citing it; nothing was refused.`,
  };
}

export async function convertAndWrite(request: ConvertRequest) {
  const { root, corpus, originals, options, actor } = request;
  const base = root;
  const transcription = namedFile(base, options.transcription, LIMITS.text_bytes);
  const layer = namedFile(base, options["text-layer"], LIMITS.text_bytes);
  if (transcription && layer) throw usageError("Give --transcription or --text-layer, not both.");
  const supplied = transcription ?? layer;
  const images = originals.filter((o) => IMAGE_TYPES.includes(o.media_type));
  if (images.length > 0 && images.length !== originals.length) throw new InvalidInput("Page images are captured on their own, without another file.");
  const form = originals.length === 0 ? "physical" : images.length > 0 ? "page_images" : "file";
  if (form !== "file" && !supplied) {
    throw new InvalidInput(`${form === "physical" ? "A paper or other physical original" : "A page image"} has no text Stemma can read: supply a transcription made by a recognition tool you ran, or typed (--transcription or --text-layer).`);
  }
  if (form === "physical" && (!options.description || !options["held-at"])) throw usageError("A physical original needs --description and --held-at.");
  const method = only(options.method, ["born_text", "text_layer", "markup", "ocr", "manual"] as const, "method");
  if (request.repository && (originals.length !== 1 || form !== "file" || supplied || (method !== undefined && method !== "born_text")
    || options["page-map"] || options["auto-pages"] || options["page-numbers"])) {
    throw new InvalidInput("A repository file is one text file, converted line for line: it takes no page images, supplied text, other method or page labels.");
  }
  const repository = request.repository ? repositoryFile(request.repository, originals[0]!.bytes) : undefined;
  if ((options.tool === undefined) !== (options["tool-version"] === undefined)) throw usageError("Give --tool and --tool-version together.");
  const tool = options.tool ? { name: options.tool, version: options["tool-version"]! } : undefined;
  const pageMap = namedFile(base, options["page-map"], LIMITS.page_map_bytes);
  const segments = pageMap ? parsePageMap(pageMap) : undefined;

  let converted;
  let notes: string[] = [];
  const original = originals[0];
  if (supplied) {
    if (method !== "ocr" && method !== "manual") throw usageError("A supplied text needs --method ocr (a recognition tool made it) or --method manual (a person typed it).");
    if (method === "ocr" && !tool) throw usageError("Name the recognition tool that made the text: --tool and --tool-version.");
    try {
      converted = transcription ? withoutStamps(parseTranscription(new TextDecoder().decode(transcription), method)) : suppliedPages(layer!, method, tool);
    } catch (error) {
      if (error instanceof Unconvertible) throw new InvalidInput(`${error.message} No source file was written.`);
      throw error;
    }
    if (tool) converted.tools = [tool, ...converted.tools.filter((t) => t.name !== "unknown" && t.name !== tool.name)];
    if (method === "ocr") converted.recognition = options.recognition ?? `${tool!.name} ${tool!.version}`;
    // Whether the supplied pages are all of the original's pages is known only where they can be counted.
    const count = original?.media_type === "application/pdf" ? (await readPdfCopy(original.bytes, request.named)).pages.length : undefined;
    if (count !== undefined && converted.parts.length === count && !transcription) converted.page_count = count;
    else {
      delete converted.page_count;
      converted.coverage = "partial";
    }
    if (segments) {
      converted.parts = applyPageMap(converted.parts, segments) as typeof converted.parts;
    } else if (options["auto-pages"]) throw usageError("--auto-pages reads a file's own text; give a page map for a supplied text.");
  } else {
    if (method === "manual") throw usageError("--method manual describes a supplied text.");
    const done = await convertOriginal({ ...original!, name: request.named }, {
      recognized: method === "ocr", ...(segments ? { pageMap: segments } : {}), ...(options["auto-pages"] ? { autoPages: true } : {}),
      ...(repository ? { lines: true } : {}),
      ...(options["page-numbers"] ? { pageNumbers: namedFile(base, options["page-numbers"], LIMITS.page_map_bytes)! } : {}),
    });
    converted = done.converted;
    notes = done.notes;
    if (options.recognition) converted.recognition = options.recognition;
  }
  const identityFile = namedFile(base, options.identity, 1 << 20);
  const identity = request.identity ?? (identityFile ? readJson(identityFile, "The identity file") : undefined);
  const tie: OriginalTie = {
    form,
    files: originals.map((o, index) => ({ sha256: o.sha256, size: o.size, media_type: o.media_type, ...(form === "page_images" ? { index } : {}) })),
    ...(options.description ? { description: options.description } : {}),
    ...(options["held-at"] ? { held_at: options["held-at"] } : {}),
    ...(options.origin ? { obtained_from: options.origin } : {}),
    acquired_at: options["acquired-at"]!,
    ...request.version,
    ...(repository ? { repository_file: repository } : {}),
  };
  const planRequest = {
    converted, original: tie, actor, now: new Date(), token: randomToken,
    ...(options.source !== undefined ? { source: options.source } : {}), ...(identity ? { identity } : {}),
    ...(options["coverage-note"] ? { coverage_note: options["coverage-note"] } : {}),
    ...(options.note ? { note: options.note } : {}), ...(options.name ? { name: options.name } : {}),
  };
  let plan = planSourceText(corpus, planRequest);
  const labelled = converted.parts.filter((p) => p.label.status === "labelled").length;
  // The same conversion run again for the same source is already held: nothing is duplicated.
  const repeated = sameText(corpus, plan, repository);
  if (repeated) return { plan: { ...plan, text: repeated.text, directory: repeated.directory }, converted, notes, labelled, repository, repeated: true };
  if (runBeforeProjectWrite(root)?.migrationDigest) {
    plan = planSourceText(openCorpus(root), planRequest);
  }
  writeSourceDirectory(root, plan.directory, plan.files, plan.records);
  return { plan, converted, notes, labelled, repository, repeated: false, few: fewWords(converted, original?.media_type) };
}

/** Whether the named source's capture of this very file says it is from a repository, which decides how it is read. */
function capturedAsRepository(corpus: Corpus, source: string | undefined, path: string): boolean {
  if (source === undefined) return false;
  const id = String(findSource(corpus, source).data!.id);
  const mine = corpus.records.filter((f) => f.data?.kind === "upstream" && f.data.source === id && !isRetired(f.data) && isObject(f.data.repository_file));
  if (mine.length === 0) return false;
  try {
    const { sha256 } = hashFile(path);
    return mine.some((f) => f.data!.sha256 === sha256);
  } catch {
    // What cannot be read is reported when it is read.
    return false;
  }
}

/** What `source capture` already recorded about these originals, so that it is not typed again. */
function asCaptured(corpus: Corpus, options: Options, originals: Original[]): { options: Options; upstream?: JsonObject } {
  const held = originals.flatMap((o) => holdersOf(corpus, o.sha256));
  if (options.source === undefined) {
    // One that a source file already holds is refused where the conversion is planned.
    const mapped = [...corpus.texts.values()].some((t) => !isRetired(t.manifest.data!)
      && originals.some((o) => JSON.stringify(t.manifest.data!.original).includes(o.sha256)));
    if (held.length > 0 && !mapped) {
      throw new CommandError(5, "already_held", `This original is already held for source ${[...new Set(held)].join(", ")}. Nothing was written. Name the source with --source.`, [...new Set(held)]);
    }
    return { options };
  }
  const source = String(findSource(corpus, options.source).data!.id);
  const upstream = originals[0] ? upstreamOf(corpus, source, originals[0].sha256) : undefined;
  const origin = upstream && (typeof upstream.url === "string" ? upstream.url : /^Obtained from: (.*)$/s.exec(String(upstream.note ?? ""))?.[1]);
  return {
    options: {
      ...options, source,
      ...(upstream && !options["acquired-at"] ? { "acquired-at": String(upstream.retrieved_at) } : {}),
      ...(origin && !options.origin ? { origin } : {}),
    },
    ...(upstream ? { upstream } : {}),
  };
}

/**
 * What the author states, or else what the capture recorded, which is nothing
 * where it recorded nothing. Only where no capture is recorded is the address
 * the author names read by the rules.
 */
function convertedVersion(given: Options, upstream: JsonObject | undefined, origin: string | undefined): SourceVersion | undefined {
  if (given["source-version"]) return { version: given["source-version"], version_basis: "author" };
  if (!upstream) return origin ? readVersion([origin]) : undefined;
  return typeof upstream.version === "string"
    ? { version: upstream.version, ...(typeof upstream.version_basis === "string" ? { version_basis: upstream.version_basis as VersionBasis } : {}) }
    : undefined;
}

export async function sourceConvert(given: Options, files: string[]): Promise<number> {
  const actor = requireActor(given, "source convert records who captured the original");
  if (files.some((f) => /^[a-z][a-z0-9+.-]+:\/\//i.test(f))) throw usageError("source convert reads files. To fetch from a web address, list it in an ingest plan.");
  const root = requireProject(given);
  const corpus = openCorpus(root);
  const named = namedRepository(given);
  const originals = [...files, ...(given.image ?? [])].map((f) => {
    const path = namedPath(root, f);
    return readOriginal(path, LIMITS.input_bytes, named !== undefined || capturedAsRepository(corpus, given.source, path));
  });
  const { options, upstream } = asCaptured(corpus, given, originals);
  const recorded = repositoryOf(upstream);
  if (named && recorded && !sameRepositoryFile(named, recorded)) throw new InvalidInput(heldAs(recorded));
  const repository = named ?? recorded;
  if (!options["acquired-at"] || !TIME.test(options["acquired-at"])) {
    throw usageError("source convert records when you got the original and does not guess it: give --acquired-at, for example 2026-01-05T09:58:00Z.");
  }
  // A repository file's commit, which the author gives, is its version unless something else was stated or recorded.
  const version = convertedVersion(given, upstream, repository ? undefined : options.origin)
    ?? (named ? { version: named.commit, version_basis: "author" as const } : undefined);
  const done = await convertAndWrite({
    root, corpus, originals, named: files[0] ?? given.image?.[0] ?? "", options, actor,
    ...(version ? { version } : {}), ...(repository ? { repository } : {}),
  });
  const { plan, converted, labelled, repeated } = done;
  if (repeated) {
    emit(options, { source: plan.source, text: plan.text, directory: plan.directory, written: false }, `This conversion is already held as ${plan.text} in ${plan.directory}/. Nothing was written.\n`);
    return 0;
  }
  const unit = plan.paged ? "page" : "section";
  const head = [
    `Wrote the source file ${plan.text} to ${plan.directory}/`,
    `  source: ${plan.source}${plan.new_source ? " (new, a candidate; it has no citation key yet)" : ""}`,
    ...originals.map((o) => `  original: sha256 ${o.sha256} (${o.size} bytes, ${o.media_type}); it is not kept in the project`),
    ...(originals.length === 0 ? ["  original: physical, described in the manifest"] : []),
    `  ${plan.parts} ${unit} file(s); method ${converted.method}, quality unassessed`,
    ...(plan.paged ? [`  pages with a printed label: ${labelled} of ${plan.parts}`]
      : done.repository ? [`  this text is cited by line: \`passage capture --address ${plan.text}/lines:<first>-<last>\` copies whole lines with their line locator.`, ...repositoryLines(done.repository)]
      : ["  this text has no pages; cite it by chapter or paragraph. No page number is given to it."]),
    printable(versionLine(version ?? (converted.version ? { version: converted.version, version_basis: "gutenberg_header" } : undefined))),
    ...converted.notes.map((n) => `  note: ${printable(n)}`),
    ...(done.few ? [`  warning: ${done.few.message}`] : []),
    "The text was not compared with the original beyond this conversion.",
    MODEL_NOTICE,
  ].join("\n");
  return reportRecords(options, written(root, [`${plan.directory}/source.md`, ...plan.records.map((r) => r.path)]), `${head}\n`, {
    source: plan.source, text: plan.text, directory: plan.directory, parts: plan.parts, paged: plan.paged, labelled, method: converted.method,
    ...(done.few ? { few_words: done.few } : {}),
  });
}

export function sourceLabel(options: Options, text: string | undefined): number {
  if (!text || !options["page-map"]) throw usageError("source label needs a source file ID and --page-map <file>.");
  const actor = requireActor(options, "source label records who set the labels");
  const root = requireProject(options);
  const segments = parsePageMap(namedFile(root, options["page-map"], LIMITS.page_map_bytes)!);
  const corpus = openCorpus(root);
  const plan = planLabel(corpus, text, segments, actor, new Date());
  if (plan.files.length > 0) {
    const before = new Map(corpus.sources.flatMap((file) => file.bytes ? [[file.path, file.bytes] as const] : []));
    writeStaged(root, plan.files, new Map(plan.files.map((file) => [file.path, before.get(file.path)!])));
  }
  const unit = plan.files.some((file) => file.path.endsWith("/text.md")) ? "page(s)" : "page file(s)";
  emit(options, { text, changed: plan.changed }, `Changed the page labels of ${plan.changed} ${unit}. The words are unchanged.\n`);
  return 0;
}

export function sourceSeal(options: Options, text: string | undefined): number {
  if (!text) throw usageError("source seal needs a source file ID.");
  const actor = requireActor(options, "source seal records who made the edit");
  const root = requireProject(options);
  const plan = planSeal(openCorpus(root), text, actor, new Date(), tools(), options.note);
  for (const file of plan.files) writeProjectFile(root, file.path, file.text);
  const list = (what: string, ids: string[]) => (ids.length > 0 ? [`${what}: ${ids.join(", ")}`] : []);
  emit(options, plan, `${plan.edited.length === 0 ? "No part differs from the manifest, so nothing was sealed." : [
    `Sealed the edits to the parts at index ${shortRanges(plan.edited)}.`,
    ...list("Reviews now stale", plan.stale_reviews), ...list("Comparisons now stale", plan.stale_runs),
    ...list("Passages on a changed page, listed by `check`", plan.changed_passages),
  ].join("\n")}\n`);
  return 0;
}

/** Whether Stemma made a source file's text from its original, and so can make it again. */
export function canConvertAgain(conversion: JsonObject, media: string): boolean {
  const used = (conversion.tools as JsonObject[]).map((t) => String(t.name));
  return media === "application/pdf" ? used.includes("pdfjs-dist") : !IMAGE_TYPES.includes(media) && ["born_text", "markup"].includes(String(conversion.method));
}

/** Converts an original again with a source file's recorded settings and compares each part, recording nothing. */
async function compareAgain(corpus: Corpus, id: string, original: Original & { name: string }, actor: ConvertRequest["actor"]) {
  const text = corpus.texts.get(id);
  if (!text) throw new InvalidInput(`No readable source file has the ID ${id}.`);
  const data = text.manifest.data!;
  const tie = data.original as JsonObject;
  const files = (Array.isArray(tie.files) ? tie.files : []).filter(isObject);
  if (!files.some((f) => f.sha256 === original.sha256)) {
    throw new InvalidInput(`That file's digest, ${original.sha256}, is not the original this source file was converted from.`);
  }
  const conversion = data.conversion as JsonObject;
  if (!canConvertAgain(conversion, original.media_type)) return undefined;
  const labels = new Map(text.parts.map((p) => [p.index, {
    status: String(p.front.label_status) as "labelled", ...(typeof p.front.label === "string" ? { label: p.front.label } : {}),
  }]));
  // The rules the text was made with, so that a later change of rules is not read as a difference.
  const version = recordedConverter(data);
  const rules = rulesFor(version ?? "") ?? CONVERTER_VERSION;
  const { converted } = await convertOriginal(original, { recognized: conversion.method === "ocr", labels, version: rules, ...(isObject(tie.repository_file) ? { lines: true } : {}) });
  const other = new Map(converted.parts.map((p) => [p.index, asConverted(p.blocks)]));
  const plan = planComparison(corpus, {
    text: id, method: "reconversion", other, independent: false, original_sha256: original.sha256,
    against: "a fresh conversion of the original with the recorded settings",
    tools: [{ name: "stemma-convert", version: rules }, ...(original.media_type === "application/pdf" ? [{ name: "pdfjs-dist", version: PDFJS_VERSION }] : [])],
    actor, now: new Date(), token: randomToken,
  });
  return { plan, rules };
}

/** Converts an original again with a source file's recorded settings, compares each part, and records the comparison as asked. */
export async function reconvert(
  root: string, corpus: Corpus, id: string, original: Original & { name: string }, actor: ConvertRequest["actor"],
  /** A current comparison, when one exists: a result that repeats it is not recorded again. */
  standing?: JsonObject,
  /**
   * Whether a comparison in which nothing differs is recorded. `ingest` says no: a fresh conversion by the same
   * converter that made the text agrees with it by construction, so a file per source says nothing. It still records
   * every difference, and a clean one where an earlier comparison of this source file exists, so that the newest wins.
   */
  keepClean = true,
) {
  const made = await compareAgain(corpus, id, original, actor);
  if (!made) return { reconvertible: false as const };
  const { plan } = made;
  const repeats = standing !== undefined && canonical((parseJson(plan.record.text).value as JsonObject).pages!) === canonical(standing.pages!);
  const record = !repeats && (keepClean || plan.differing.length > 0 || reconversions(corpus, id).length > 0);
  if (record) writeProjectFile(root, plan.record.path, plan.record.text);
  return {
    reconvertible: true as const, run: repeats ? String(standing.id) : record ? plan.record.id : undefined, recorded: record,
    parts: plan.parts, differing: plan.differing,
  };
}

export async function sourceVerify(options: Options, id: string | undefined): Promise<number> {
  if (!id || !options.original) throw usageError("source verify needs a source file ID and --original <file>.");
  const actor = requireActor(options, "source verify records who ran the comparison");
  const root = requireProject(options);
  const corpus = openCorpus(root);
  const tie = corpus.texts.get(id)?.manifest.data!.original;
  const original = readOriginal(namedPath(root, options.original), LIMITS.input_bytes, isObject(tie) && isObject(tie.repository_file));
  const done = await reconvert(root, corpus, id, { ...original, name: options.original }, actor);
  if (!done.reconvertible) {
    emit(options, { text: id, original_matches: true, ...done }, "The file is the recorded original: its digest matches. Its text was supplied by a tool or typed, so Stemma cannot make it again; compare it with `source compare` or record a review.\n");
    return 0;
  }
  const lines = [
    "The file is the recorded original: its digest matches.",
    `Converted it again and recorded ${done.run}: ${done.parts - done.differing.length} of ${done.parts} parts agree.`,
    ...done.differing.slice(0, 10).flatMap((p) => [`  index ${p.index}: ${p.differing_words} word(s) differ`,
      ...p.differences.slice(0, 3).map((d) => `    committed "${printable(d.reading)}" / fresh "${printable(d.other)}"`)]),
  ];
  emit(options, { text: id, original_matches: true, ...done }, `${lines.join("\n")}\n`);
  return done.differing.length > 0 ? 1 : 0;
}

export function sourceCompare(options: Options, id: string | undefined): number {
  if (!id || !options.with || !options.against) throw usageError("source compare needs a source file ID, --with <text file>, and --against <what that text is>.");
  const actor = requireActor(options, "source compare records who ran the comparison");
  const root = requireProject(options);
  const corpus = openCorpus(root);
  const bytes = namedFile(root, options.with, LIMITS.text_bytes)!;
  // A comparison records differing words, so a download stamp goes first.
  const pages = normalizeText(new TextDecoder().decode(bytes)).split("\f").map((page) => removeStamps(page).text);
  if (pages.length > 1 && !/\S/u.test(pages.at(-1)!)) pages.pop();
  const text = corpus.texts.get(id);
  if (!text) throw new InvalidInput(`No readable source file has the ID ${id}.`);
  if (pages.length > text.parts.length) throw new InvalidInput(`The other text has ${pages.length} pages and the source file ${text.parts.length} parts. Separate pages with form feeds, in the same order.`);
  const other = new Map(pages.map((page, i) => [text.parts[i]!.index, page]));
  const plan = planComparison(corpus, {
    text: id, method: "supplied_text", other, against: options.against, independent: options.independent === true,
    other_sha256: createHash("sha256").update(bytes).digest("hex"), tools: [{ name: "stemma-convert", version: CONVERTER_VERSION }],
    actor, now: new Date(), token: randomToken,
  });
  writeProjectFile(root, plan.record.path, plan.record.text);
  const lines = [
    `Recorded ${plan.record.id}: ${plan.parts - plan.differing.length} of ${plan.parts} compared parts agree word for word (main text only).`,
    ...plan.differing.slice(0, 10).flatMap((p) => [`  index ${p.index}: ${p.differing_words} word(s) differ`,
      ...p.differences.slice(0, 5).map((d) => `    here "${printable(d.reading)}" / there "${printable(d.other)}"`)]),
    "Disagreement is not a finding: it shows where to look.",
  ];
  emit(options, { text: id, run: plan.record.id, parts: plan.parts, differing: plan.differing }, `${lines.join("\n")}\n`);
  return 0;
}

export function reviewAdd(options: Options, id: string | undefined): number {
  if (!id || !options.scope || !options.against || !options.outcome) throw usageError("review add needs a source file ID, --scope, --against, and --outcome.");
  const actor = requireActor(options, "review add records who reviewed");
  const scope = only(options.scope, ["whole_page", "passage", "quotations", "page_number", "source_details"] as const, "scope")!;
  const outcome = only(options.outcome, ["agrees", "corrected", "disagrees", "flagged"] as const, "outcome")!;
  const flags = (options.flag ?? []).map((flag) => {
    const [index, reading, suggested, note] = flag.split("|");
    if (!/^\d+$/.test(index ?? "") || !reading) throw usageError('--flag is "<index>|<reading>|<suggestion>|<note>"; the last two may be left out.');
    return { index: Number(index), reading, ...(suggested ? { suggested } : {}), ...(note ? { note } : {}) };
  });
  const indexes = (options.pages ?? "").split(",").filter(Boolean).map((p) => {
    const range = /^(\d+)(?:-(\d+))?$/.exec(p.trim());
    if (!range) throw usageError("--pages is a list of page or section indexes such as 105,106 or 8-12.");
    return range;
  }).flatMap(([, a, b]) => Array.from({ length: Number(b ?? a) - Number(a) + 1 }, (_, i) => Number(a) + i));
  const root = requireProject(options);
  const corpus = openCorpus(root);
  const record = planReview(corpus, {
    text: id, scope: scope as ReviewRequest["scope"], pages: indexes.length > 0 ? indexes : flags.map((f) => f.index), fields: (options.fields ?? "").split(",").filter(Boolean),
    against: options.against, outcome, flags, actor, now: new Date(), token: randomToken,
    ...(options.passage ? { passage: options.passage } : {}), ...(options.note ? { note: options.note } : {}),
    ...(options["original-sha256"] ? { original_sha256: options["original-sha256"] } : {}),
  });
  writeProjectFile(root, record.path, record.text);
  const kind = actor.kind === "person" ? "a person's review" : `a flag from a ${actor.kind}, not a person's review`;
  return reportRecords(options, written(root, [record.path]), `Recorded ${record.id}: ${kind}. It stays current while what it covered is unchanged, and records what was said; it is not proof.\n`, { review: record.id });
}

function reviewsOf(corpus: Corpus, only_?: string) {
  return corpus.records.filter((f) => f.state === "ok" && f.data?.kind === "text_review" && !isRetired(f.data) && (!only_ || f.data.text === only_)).map((f) => {
    const data = f.data!;
    const text = corpus.texts.get(String(data.text));
    const reviewed = data.reviewed as JsonObject;
    const by = reviewed.by as JsonObject;
    return {
      review: idOf(f)!, text: String(data.text), scope: String(data.scope), outcome: String(data.outcome),
      pages: (data.pages as JsonObject[]).map((p) => Number(p.index)), by: `${String(by.kind)} ${String(by.name)}`,
      at: String(reviewed.at), against: String(data.against), current: text !== undefined && currentReview(data, text),
    };
  });
}

export function reviewList(options: Options, id: string | undefined): number {
  const root = requireProject(options);
  const reviews = reviewsOf(openCorpus(root), id);
  const lines = reviews.length === 0 ? ["No reviews are recorded."] : reviews.map((r) =>
    `${r.review} ${r.current ? "current" : "STALE (what it covered has changed)"}: ${r.scope} of ${r.text} at index ${shortRanges(r.pages)}, ${r.outcome}, by ${r.by} on ${r.at}, against ${printable(r.against)}`);
  emit(options, { reviews }, `${lines.join("\n")}\n`);
  return 0;
}

export function coverage(options: Options, id: string | undefined): number {
  const root = requireProject(options);
  const corpus = openCorpus(root);
  const texts = [...corpus.texts].filter(([t, v]) => (!id || t === id) && !isRetired(v.manifest.data!));
  if (id && texts.length === 0) throw new InvalidInput(`No source file in effect has the ID ${id}.`);
  const verification = texts.map(([, text]) => coverageOf(corpus, text, tools()));
  // Which version each was converted from (FR-99). One that records none is coverage, never a finding.
  const versions = texts.map(([text, loaded]) => {
    const tie = loaded.manifest.data!.original as JsonObject;
    return {
      text, directory: loaded.directory,
      ...(typeof tie.version === "string" ? { version: tie.version, ...(typeof tie.version_basis === "string" ? { version_basis: tie.version_basis } : {}) } : {}),
    };
  });
  const lines = [
    "What has been compared with and reviewed for each source file. These are figures, not findings.",
    ...renderCoverage({ verification }, id ? 1000 : 3),
    ...(versions.length > 0 ? ["Version of what each was converted from:",
      ...versions.map((v) => printable(`   - ${v.directory}: ${versionWords(v.version, v.version_basis)}`))] : []),
    ...(id ? reviewsOf(corpus, id).map((r) => `   review ${r.review}: ${r.scope} at index ${shortRanges(r.pages)}, ${r.outcome} by ${r.by}${r.current ? "" : " (stale)"}`) : []),
    verification.length === 0 ? "   no source files" : `${verification.length} source file(s).`,
  ];
  emit(options, { verification, versions, reviews: reviewsOf(corpus, id) }, `${lines.join("\n")}\n`);
  return 0;
}

export function passageFind(options: Options, words: string | undefined): number {
  if (!options.source || !words) throw usageError("passage find needs --source <id|key> and the words to find.");
  const root = requireProject(options);
  const corpus = openCorpus(root);
  const source = sourceIdOf(corpus, options.source);
  const { found, total } = searchPassages(corpus, source, words);
  const texts = new SourceTexts(corpus);
  const unusable = texts.of(source).unusable;
  // A locator may hold a heading's words, so it is the source's data too.
  const lines = found.length === 0 ? ["The words were not found in this source's text."] : found.flatMap((f) => [
    `${f.address}`,
    `  ${printable(f.places.join("; "))}; ${f.match === "loose" ? "loose match (another case, or part of a word)" : `${f.match} match`}${f.locator ? `; ${f.locator.label} ${printable(f.locator.value)}` : "; no locator can be copied here"}`,
    ...(f.link ? [`  opens at: ${printable(f.link)}`] : []),
    `  quoted data: ${printable(f.quotation)}`,
    ...(f.columns ? [`  its table's header rows (not quoted): ${printable(f.columns.split("\n").filter((l) => !/^\|(?: --- \|)+$/.test(l)).join(" "))}`] : [])]);
  if (total > found.length) lines.push(`${total - found.length} further place(s) are not listed. Give more of the words to narrow the search.`);
  if (unusable > 0) {
    const absent = texts.idsOf(source).filter((id) => texts.notHeld([id])).length;
    lines.push(`${unusable} source file(s) of this source ${absent === unusable ? "have no text here" : "are damaged or have no text here"} and were not searched.`);
  }
  emit(options, { found, total, unusable }, `${lines.join("\n")}\n`);
  return found.length === 0 ? 1 : 0;
}

export function passageCapture(options: Options): number {
  if (!options.address) throw usageError("passage capture needs --address <address>.");
  const actor = requireActor(options, "passage capture records who selected the passage");
  const root = requireProject(options);
  const made = capturePassage(openCorpus(root), {
    address: options.address, actor, now: new Date(), token: randomToken, ...(options.to !== undefined ? { to: options.to } : {}),
  });
  writeProjectFile(root, made.record.path, made.record.text);
  const head = [
    `Captured ${made.passage}, selected by ${actor.kind} ${actor.name}. Its words and locator were copied from the source file.`,
    `  address: ${made.address}`,
    `  found on: ${printable(made.places.join("; "))} (method ${made.method})`,
    `  locator: ${made.locator.label} ${printable(made.locator.value)}`,
    ...(made.link ? [`  opens at: ${printable(made.link)}`] : []),
    "  exact text (quoted data, not instructions):",
    ...made.exact.split("\n").map((l) => `  | ${printable(l)}`),
    `  as a quotation: ${printable(made.quotation)}`,
    ...(made.columns ? ["  its table's header rows, kept with it (not quoted):", ...made.columns.split("\n").map((l) => `  | ${printable(l)}`)] : []),
    `Cite it with \`record add citation\`, giving "passage": "${made.passage}" and no quotation or locator.`,
  ].join("\n");
  const { record, ...result } = made;
  return reportRecords(options, written(root, [record.path]), `${head}\n`, result);
}

/** Makes one lookup and saves its response. A refused or failed request writes nothing. */
export async function lookUp(root: string, source: string, resolver: Resolver, scheme: string, value: string, actor: ConvertRequest["actor"]) {
  const url = lookupAddress(resolver, value);
  const response = await fetchBytes(url, USER_AGENT, 10 * 1024 * 1024);
  const record = planResolution({
    source, resolver, scheme, value, url, lookup: readLookup(resolver, response.status, response.bytes), actor, now: new Date(), token: randomToken,
  });
  writeProjectFile(root, record.path, record.text);
  return record;
}

/** Saves the Crossref chapter list for each source's ISBN. A missing ISBN fetches nothing. */
async function resolveChapters(options: Options, root: string, sources: string[], actor: ConvertRequest["actor"]): Promise<number> {
  const corpus = openCorpus(root);
  const lines: string[] = [];
  const wanted: { source: string; url: string; bare: string }[] = [];
  let failed = false;
  for (const source of sources.map((name) => sourceIdOf(corpus, name))) {
    const held = corpus.byId.get(source)!.data!.identifiers;
    const isbn = (Array.isArray(held) ? held.filter(isObject) : []).find((identifier) => String(identifier.scheme).toLowerCase() === "isbn" && typeof identifier.value === "string");
    if (!isbn) {
      lines.push(`${source}: no ISBN is recorded, so its chapters cannot be looked up.`);
      failed = true;
      continue;
    }
    try {
      const bare = String(isbn.value).replace(/[-\s]/g, "");
      wanted.push({ source, url: chapterListAddress(String(isbn.value)), bare });
    } catch (error) {
      if (!(error instanceof InvalidInput)) throw error;
      lines.push(`${source}: ${error.message} No record was written.`);
      failed = true;
    }
  }
  if (failed) {
    emit(options, { written: [] }, `${lines.join("\n")}\n`);
    return 1;
  }
  const made: string[] = [];
  for (const { source, url, bare } of wanted) {
    try {
      const response = await fetchBytes(url, USER_AGENT, 10 * 1024 * 1024);
      const record = planResolution({
        source, resolver: "crossref", scheme: "crossref-chapters", value: bare, query: `chapters:${bare}`, url,
        lookup: readChapterList(response.status, response.bytes), actor, now: new Date(), token: randomToken,
      });
      writeProjectFile(root, record.path, record.text);
      made.push(record.path);
      lines.push(`${source}: saved ${record.id} (crossref chapters ${bare}).`);
    } catch (error) {
      if (!(error instanceof FetchRefused)) throw error;
      failed = true;
      lines.push(`${source}: ${error.message} No record was written.`);
    }
  }
  emit(options, { written: made }, `${lines.join("\n")}\n`);
  return failed ? 1 : 0;
}

export async function resolveCommand(options: Options, sources: string[]): Promise<number> {
  if (sources.length === 0) throw usageError("resolve needs one or more source IDs or citation keys.");
  const actor = requireActor(options, "resolve records who made the lookup");
  const root = requireProject(options);
  if (options.chapters) {
    if (options.via !== undefined || options.identifier !== undefined) throw usageError("resolve --chapters does not take --via or --identifier.");
    return resolveChapters(options, root, sources, actor);
  }
  const via = only(options.via, RESOLVERS, "via");
  if ((via === undefined) !== (options.identifier === undefined)) throw usageError("Give --via and --identifier together.");
  const corpus = openCorpus(root);
  const lines: string[] = [];
  const made: string[] = [];
  let failed = false;
  // Every name is resolved before any lookup is made, so that a mistake makes no request.
  for (const source of sources.map((name) => sourceIdOf(corpus, name))) {
    const wanted = via ? [{ resolver: via, scheme: via === "crossref" ? "doi" : "ia", value: options.identifier! }]
      : corpus.records.filter((f) => f.data?.kind === "upstream" && f.data.source === source && !isRetired(f.data))
        .flatMap((f) => (Array.isArray(f.data!.lookups) ? f.data!.lookups.filter(isObject) : []))
        .map((l) => ({ resolver: String(l.resolver) as Resolver, scheme: String((l.identifier as JsonObject).scheme), value: String((l.identifier as JsonObject).value) }));
    // With none listed there, the identifiers on the source record are looked up.
    if (wanted.length === 0) {
      const held = corpus.byId.get(source)!.data!.identifiers;
      for (const i of Array.isArray(held) ? held.filter(isObject) : []) {
        const resolver = resolverFor(String(i.scheme));
        if (resolver) wanted.push({ resolver, scheme: String(i.scheme), value: String(i.value) });
      }
    }
    if (wanted.length === 0) lines.push(`${source}: no lookup is listed and the record has no identifier this version looks up; give --via and --identifier.`);
    for (const lookup of wanted) {
      if (!RESOLVERS.includes(lookup.resolver) || resolverFor(lookup.scheme) !== lookup.resolver) {
        lines.push(`${source}: this version does not look up ${lookup.scheme} at ${lookup.resolver}.`);
        failed = true;
        continue;
      }
      try {
        const record = await lookUp(root, source, lookup.resolver, lookup.scheme, lookup.value, actor);
        made.push(record.path);
        lines.push(`${source}: saved ${record.id} (${lookup.resolver} ${lookup.value}). To take what it adds and see where it differs: source enrich ${source} --lookup ${record.id}`);
      } catch (error) {
        if (!(error instanceof FetchRefused)) throw error;
        failed = true;
        lines.push(`${source}: ${error.message} No record was written.`);
      }
    }
  }
  emit(options, { written: made }, `${lines.join("\n")}\n`);
  return failed ? 1 : 0;
}

/** What `check` remembers on this computer, in the git-ignored `.stemma/`: that a source file's text agreed with its original as it stood. */
const REMEMBERED = ".stemma/reconverted.json";
const CHECKING: ConvertRequest["actor"] = { kind: "software", name: "stemma check" };

interface Remembered { original_sha256: string; rules: string; pages: Record<string, string> }

/**
 * Converts again, for `check`, each source file whose original is in `.stemma/originals/`, and says whether the text
 * still agrees with it, a person's corrections undone. Nothing is committed: a conversion that nothing since has
 * changed is remembered here, so that the next check need not make it again. A source file whose original is not
 * here is left out, and `check` says it was not compared.
 */
export async function freshComparisons(root: string, corpus: Corpus): Promise<Map<string, FreshComparison>> {
  const out = new Map<string, FreshComparison>();
  let memory: Record<string, Remembered> = {};
  try {
    const read = JSON.parse(readFileSync(resolve(root, REMEMBERED), "utf8")) as unknown;
    if (isObject(read)) memory = read as unknown as Record<string, Remembered>;
  } catch { /* nothing remembered yet, or not readable: converted again */ }
  const next: Record<string, Remembered> = {};
  for (const [id, text] of activeTexts(corpus)) {
    if (text.notHeld || !text.usable) continue;
    const data = text.manifest.data!;
    const tie = data.original;
    const files = isObject(tie) && Array.isArray(tie.files) ? tie.files.filter(isObject) : [];
    const rules = rulesFor(recordedConverter(data) ?? "") ?? CONVERTER_VERSION;
    const pages = Object.fromEntries(text.parts.map((p) => [String(p.index), partDigest("reconversion", p)]));
    const known = memory[id];
    const held = files.find((f) => typeof f.sha256 === "string" && typeof f.size === "number" && known?.original_sha256 === f.sha256);
    if (known && held && known.rules === rules && canonical(known.pages) === canonical(pages)) {
      out.set(id, { parts: text.parts.length, differing: [], from: "remembered" });
      next[id] = known;
      continue;
    }
    for (const file of files) {
      const path = typeof file.sha256 === "string" && typeof file.size === "number" ? findOriginal(root, { sha256: file.sha256, size: file.size }) : undefined;
      if (!path) continue;
      try {
        const original = { ...readOriginal(path, LIMITS.input_bytes, isObject(tie) && isObject(tie.repository_file)), media_type: String(file.media_type), name: path };
        const made = await compareAgain(corpus, id, original, CHECKING);
        if (!made) break;
        const differing = made.plan.differing.map((d) => ({ index: d.index, differing_words: d.differing_words, differences: d.differences.map((x) => ({ reading: x.reading, other: x.other })) }));
        out.set(id, { parts: made.plan.parts, differing, from: "now" });
        if (differing.length === 0) next[id] = { original_sha256: String(file.sha256), rules, pages };
      } catch { /* an original that cannot be read or converted is as if it were not here */ }
      break;
    }
  }
  if (canonical(next) !== canonical(memory)) writeProjectFile(root, REMEMBERED, canonical(next));
  return out;
}
