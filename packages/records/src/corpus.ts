// Loading a whole project from file bytes, and the rules that span records.
import type { AssetRead } from "./image-path.ts";
import { documentPatterns, type DocumentsRead } from "./documents.ts";
import {canonical, compareCodePoints, decodeUtf8, digest, type Json, type JsonObject, JsonUnreadable, parseJson, sha256 } from "./json.ts";
import { CATALOG_PROJECT_FORMAT, PROJECT_FORMAT, PROJECT_SCHEMA, RECORD_SCHEMA } from "./kinds.ts";
import { Recent, SOURCE_TEXT_KEPT } from "./recent.ts";
import { type CatalogProblem, type CatalogLoss, type CatalogRead, type CatalogRevertFinding, catalogFilesOf, headPath, readCatalog, revertedHeads } from "./catalog.ts";
import {
  type Block, fileDigest, parseBlocks, partFile, readBlocks, readMarkedSlices, serializeManifest, serializePart, SOURCE_DIRECTORY_NAME, splitFrontMatter,
} from "./sourcefile.ts";
import { isObject, type Problem, type Reference, validatePart, validateProject, validateRecord } from "./validate.ts";

export interface SourceFile {
  /** Project-relative, with `/` separators. */
  path: string;
  /** Absent when the file could not be read, for example a symbolic link. */
  bytes?: Uint8Array;
}

/** `report/report.json` and the template it names, as read without following a link. */
export interface ReportInput {
  spec: SourceFile;
  /** Absent when report.json names no template that may be read. */
  template?: SourceFile;
  /** Why the report cannot be read, when it is for more than a file's own bytes. */
  problem?: string;
}

export interface LoadedFile {
  path: string;
  bytes?: Uint8Array;
  /** `ok` files take part in checks, including files that break a rule. */
  state: "ok" | "unreadable" | "version_unsupported" | "stray";
  unreadable?: JsonUnreadable["problem"] | "cannot_open" | "catalog_withheld";
  data?: JsonObject;
  canonical?: boolean;
  /** False when rewriting the file in canonical form would change a value. */
  formattable: boolean;
  problems: Problem[];
  references: Reference[];
}

function newerVersion(schema: unknown, prefix: string): boolean {
  if (typeof schema !== "string" || !schema.startsWith(`${prefix}/`)) return false;
  return Number(schema.slice(prefix.length + 1)) > PROJECT_FORMAT;
}

export function loadFile(file: SourceFile, type: "record" | "project"): LoadedFile {
  const base: LoadedFile = { path: file.path, state: "unreadable", formattable: false, problems: [], references: [] };
  if (file.bytes) base.bytes = file.bytes;
  if (type === "record" && !/^records\/.*\.json$/.test(file.path)) {
    return { ...base, state: "stray", problems: [{ reason: "record_misplaced", code: "stray_file", field: "" }] };
  }
  if (!file.bytes) return { ...base, unreadable: "cannot_open" };
  let text: string;
  let value: Json;
  let forbidden: ReturnType<typeof parseJson>["forbidden"];
  try {
    text = decodeUtf8(file.bytes);
    ({ value, forbidden } = parseJson(text));
  } catch (error) {
    if (error instanceof JsonUnreadable) return { ...base, unreadable: error.problem };
    throw error;
  }
  const prefix = (type === "record" ? RECORD_SCHEMA : PROJECT_SCHEMA).split("/")[0]!;
  if (isObject(value) && (newerVersion(value.schema, prefix) || (type === "project" && Number(value.format) > CATALOG_PROJECT_FORMAT))) {
    return { ...base, state: "version_unsupported" };
  }
  const validation = type === "record" ? validateRecord(value, file.path) : validateProject(value);
  const loaded: LoadedFile = {
    ...base,
    state: "ok",
    // CRLF from a checkout does not make a record non-canonical (US-085-AC6).
    canonical: text.replace(/\r\n/g, "\n") === canonical(value),
    formattable: forbidden.length === 0,
    problems: [
      ...forbidden.map((f): Problem => ({ reason: "record_invalid", code: f.problem, field: f.field })),
      ...validation.problems,
    ],
    references: validation.references,
  };
  if (isObject(value)) loaded.data = value;
  return loaded;
}

export interface ProjectContent {
  settings: SourceFile;
  records: SourceFile[];
  /** Every file under sources/. */
  sources: SourceFile[];
  /** Files under catalog/ when the checkout expects or holds segments. */
  catalog?: SourceFile[];
  ignoredCatalog?: () => { path: string; rule: string }[];
  /**
   * The catalog paths Git and the write journal require. `unverifiable` when neither can say,
   * in which case the lines present are loaded and completeness is reported as not checked.
   */
  catalogExpectation?: { paths: string[] } | { unverifiable: true };
  /** Committed history lost a line, a current head still reaches a reverted line, or the history check cannot be finished. Pending saves are not this. */
  catalogHistory?: { loss: CatalogLoss[]; resurrected: CatalogRevertFinding[]; reverted: ReadonlyMap<string, Set<string>>; rolledBack?: ReadonlySet<string> } | { unverifiable: true };
  /** Open pending saves on this worktree, so a missing segment can name the save. */
  catalogSaves?: { id: string; add: string[] }[];
  rules?: SourceFile;
  manuscript: SourceFile[];
  /** Every file under research/: the author's and the assistant's research notes. */
  research: SourceFile[];
  /** The assembled report that `graph export` shows (CONTRACT-005 L). */
  report?: ReportInput;
  /** Paths of the binary files that the project's repository holds or would take in. Finding them reads every file, so only a check asks. */
  binaries?: () => string[];
  /**
   * Reads one file of the project that a record names, such as a figure's image, without following a link or leaving the
   * project. Only what looks at figures asks. Not part of the corpus digest.
   */
  asset?: (path: string) => AssetRead;
  /**
   * Reads the files the patterns of `Project.documents` name, which may lie outside the project (CONTRACT-001 G).
   * It never writes one. Only a check asks. Not part of the corpus digest.
   */
  documents?: (patterns: string[]) => DocumentsRead;
}

/** One part of a source file: a page, or a section of a source with no pages. */
export interface LoadedPart {
  index: number;
  path: string;
  front: JsonObject;
  /**
   * For a part read from a file, parsed from its bytes as read, and kept only
   * while room allows (`SOURCE_TEXT_KEPT`): another reading may give another
   * array, with the same blocks. Nothing changes them, and nothing may keep
   * anything under one of them alone.
   */
  readonly blocks: Block[];
}

/** Why a source file's parts cannot be relied on (CONTRACT-007 H; `source.pages`). */
export interface Damage {
  code: "part_missing" | "part_edited" | "part_unlisted" | "part_unreadable" | "part_index" | "part_sequence" | "page_count";
  path: string;
  detail?: string;
}

export interface LoadedText {
  /** The manifest, which is also in `records`. */
  manifest: LoadedFile;
  /** `sources/<name>`. */
  directory: string;
  parts: LoadedPart[];
  damage: Damage[];
  /** Intact, with nothing wrong in its manifest's or parts' form: checks may use the text. */
  usable: boolean;
  /** The manifest is sound and none of the parts it lists is here (CONTRACT-007 H). This is not damage. */
  notHeld: boolean;
}

export interface Corpus {
  settings: LoadedFile;
  records: LoadedFile[];
  /** Part files, for record.valid. */
  partFiles: LoadedFile[];
  /** Source files by the ID of their manifest. */
  texts: Map<string, LoadedText>;
  sources: SourceFile[];
  /** Catalog files, raw, when this commit has a catalog. The corpus digest uses their bytes. */
  catalogFiles: SourceFile[];
  catalog?: CatalogRead & { ignored?: ProjectContent["ignoredCatalog"]; unverifiable: boolean; saves: { id: string; add: string[] }[]; reverted: ReadonlyMap<string, Set<string>> };

  /** Reverted lines a current head still reaches, or a history check that could not be finished. Absent when there is nothing to report. */
  catalogRevert?: { unverifiable: true } | { findings: CatalogRevertFinding[] };
  /** Readable records by ID. */
  byId: Map<string, LoadedFile>;
  rules?: SourceFile;
  manuscript: SourceFile[];
  /** The assembled report, when the project has one. Not part of the corpus digest. */
  report?: ReportInput;
  /** Notes, not records or evidence: outside the corpus digest. */
  research: SourceFile[];
  /** Binary files in the repository, by path. A project holds none. */
  binaries: () => string[];
  /** A file of the project that a record names (`ProjectContent.asset`). A corpus made from bytes alone has none. */
  asset: (path: string) => AssetRead;
  /** The documents outside the manuscript that `stemma.json` names, read once when first asked (`ProjectContent.documents`). */
  documents: () => DocumentsRead;
}

export const idOf = (file: LoadedFile): string | undefined =>
  typeof file.data?.id === "string" ? file.data.id : undefined;

export const isRetired = (data: JsonObject): boolean => data.retired !== undefined;

export function citationKeys(source: JsonObject): string[] {
  const aliases = Array.isArray(source.key_aliases) ? source.key_aliases : [];
  return [source.citation_key, ...aliases].filter((k): k is string => typeof k === "string");
}

function checkKeys(sources: LoadedFile[]): void {
  const holders = new Map<string, { file: LoadedFile; field: string }[]>();
  for (const file of sources) {
    const data = file.data!;
    const fields: [Json | undefined, string][] = [[data.citation_key, "/citation_key"]];
    if (Array.isArray(data.key_aliases)) data.key_aliases.forEach((k, i) => fields.push([k, `/key_aliases/${i}`]));
    for (const [key, field] of fields) {
      if (typeof key !== "string") continue;
      const folded = key.replace(/[A-Z]/g, (c) => c.toLowerCase());
      holders.set(folded, [...(holders.get(folded) ?? []), { file, field }]);
    }
  }
  // CONTRACT-001 C: what replaces a retired source MAY hold its keys, as its own key or as aliases.
  const byId = new Map(sources.map((f) => [idOf(f), f]));
  const handedOver = (old: LoadedFile, other: { file: LoadedFile }) => {
    const seen = new Set<LoadedFile>();
    for (let at: LoadedFile | undefined = old; at && !seen.has(at);) {
      seen.add(at);
      const retired: Json | undefined = at.data!.retired;
      if (!isObject(retired) || typeof retired.replaced_by !== "string") return false;
      if (retired.replaced_by === idOf(other.file)) return other.file !== old;
      at = byId.get(retired.replaced_by);
    }
    return false;
  };
  for (const list of holders.values()) {
    for (const entry of list) {
      const clash = list.find((o) => o !== entry && !handedOver(entry.file, o) && !handedOver(o.file, entry));
      if (!clash) continue;
      entry.file.problems.push({ reason: "record_invalid", code: "duplicate_citation_key", field: entry.field, target: clash.file.path });
    }
  }
}

/**
 * CONTRACT-001 G: the latest decision on a source by `decided.at` sets its
 * `admission`. A source with no decision record is left as it says. Of
 * decisions made at the same time, agreeing with any one is enough.
 */
function checkAdmissions(records: LoadedFile[], byId: Map<string, LoadedFile>): void {
  const latest = new Map<string, { at: number; decisions: LoadedFile[] }>();
  for (const file of records) {
    const data = file.data;
    if (file.state !== "ok" || data?.kind !== "decision" || isRetired(data) || blocking(file.problems)) continue;
    const at = isObject(data.decided) ? Date.parse(String(data.decided.at)) : Number.NaN;
    if (typeof data.source !== "string" || Number.isNaN(at)) continue;
    const held = latest.get(data.source);
    if (!held || at > held.at) latest.set(data.source, { at, decisions: [file] });
    else if (at === held.at) held.decisions.push(file);
  }
  for (const [id, { decisions }] of latest) {
    const source = byId.get(id);
    if (source?.data?.kind !== "source" || isRetired(source.data)) continue;
    if (decisions.some((d) => d.data!.outcome === source.data!.admission)) continue;
    source.problems.push({ reason: "admission_disagrees", code: "admission_differs", field: "/admission", target: decisions[0]!.path });
  }
}

function checkReferences(file: LoadedFile, byId: Map<string, LoadedFile>, unreadableIds: Set<string>): void {
  for (const reference of file.references) {
    const target = byId.get(reference.id);
    // An unreadable target is already reported as such.
    if (!target && unreadableIds.has(reference.id)) continue;
    const code = !target ? "reference_missing"
      : !reference.allowed.includes(String(target.data!.kind)) ? "reference_wrong_kind" : undefined;
    if (code) file.problems.push({ reason: "reference_dangling", code, field: reference.field, target: reference.id });
  }
}

const blocking = (problems: Problem[]): boolean => problems.some((p) => p.reason === "record_invalid");

const textOf = (file: SourceFile): string | undefined => {
  if (!file.bytes) return undefined;
  try {
    return decodeUtf8(file.bytes);
  } catch {
    return undefined;
  }
};

function loadManifest(file: SourceFile): { loaded: LoadedFile } {
  const base: LoadedFile = { path: file.path, state: "unreadable", formattable: false, problems: [], references: [] };
  if (file.bytes) base.bytes = file.bytes;
  const text = textOf(file);
  if (text === undefined) return { loaded: { ...base, unreadable: file.bytes ? "not_utf8" : "cannot_open" } };
  const split = splitFrontMatter(text);
  if ("problem" in split) return { loaded: { ...base, unreadable: "syntax" } };
  if (newerVersion(split.front.schema, RECORD_SCHEMA.split("/")[0]!)) return { loaded: { ...base, state: "version_unsupported" } };
  const validation = validateRecord(split.front, file.path);
  return {
    loaded: {
      ...base, state: "ok", data: split.front, formattable: true,
      canonical: text.replace(/\r\n/g, "\n") === serializeManifest(split.front, split.body),
      problems: validation.problems, references: validation.references,
    },
  };
}

/** Parsed blocks of the parts of one project, by part, weighed by their files' bytes. */
type ParsedParts = Recent<LoadedPart, Block[]>;

/** A part whose text is held only as the file's bytes, apart from the parts read most recently. */
function storedPart(file: SourceFile, index: number, front: JsonObject, blocks: Block[], parsed: ParsedParts): LoadedPart {
  const weight = () => file.bytes!.length;
  const again = (): Block[] => {
    // The same bytes that were parsed when the project was read, so they split and parse as they did then.
    const split = splitFrontMatter(textOf(file)!) as { body: string; bodyLine: number };
    return readBlocks(parseBlocks(split.body, split.bodyLine).blocks);
  };
  const part: LoadedPart = { index, path: file.path, front, get blocks() { return parsed.get(part, again, weight); } };
  parsed.put(part, readBlocks(blocks), weight);
  return part;
}

function loadPart(file: SourceFile, paged: boolean): { loaded: LoadedFile; part?: { front: JsonObject; blocks: Block[] } } {
  const base: LoadedFile = { path: file.path, state: "unreadable", formattable: false, problems: [], references: [] };
  if (file.bytes) base.bytes = file.bytes;
  const text = textOf(file);
  if (text === undefined) return { loaded: { ...base, unreadable: file.bytes ? "not_utf8" : "cannot_open" } };
  const split = splitFrontMatter(text);
  if ("problem" in split) return { loaded: { ...base, unreadable: "syntax" } };
  const { blocks, problems: grammar } = parseBlocks(split.body, split.bodyLine);
  const problems: Problem[] = [
    ...validatePart(split.front, paged),
    ...grammar.map((g): Problem => ({ reason: "record_invalid", code: g.code, field: `line ${g.line}` })),
  ];
  const loaded: LoadedFile = {
    ...base, state: "ok", formattable: grammar.length === 0, problems,
    canonical: grammar.length > 0 || text.replace(/\r\n/g, "\n") === serializePart(split.front, blocks),
  };
  return { loaded, part: { front: split.front, blocks } };
}

function loadText(directory: string, files: Map<string, SourceFile>, manifest: LoadedFile, parsed: ParsedParts): { text: LoadedText; partFiles: LoadedFile[]; strays: SourceFile[] } {
  const data = manifest.data ?? {};
  const paged = data.paged === true;
  const damage: Damage[] = [];
  const parts: LoadedPart[] = [];
  const partFiles: LoadedFile[] = [];
  const listed = new Set<string>();
  const entries = (Array.isArray(data.pages) ? data.pages : []).filter(isObject);
  if (entries.length > 0 && entries.every((entry) => entry.file === "text.md")) {
    return loadMarked(directory, files, manifest, parsed, entries, paged);
  }
  let previous = -1;
  for (const entry of entries) {
    const index = Number(entry.index);
    const path = `${directory}/${String(entry.file)}`;
    if (index <= previous || (!paged && index !== previous + 1)) damage.push({ code: "part_sequence", path, detail: `index ${index} after ${previous}` });
    previous = index;
    if (String(entry.file) !== partFile(paged, index)) damage.push({ code: "part_index", path, detail: `listed as index ${index}` });
    const file = files.get(path);
    listed.add(path);
    if (!file) {
      damage.push({ code: "part_missing", path, detail: `index ${index}` });
      continue;
    }
    const { loaded, part } = loadPart(file, paged);
    partFiles.push(loaded);
    const text = textOf(file);
    if (text === undefined || fileDigest(text) !== entry.sha256) damage.push({ code: "part_edited", path, detail: `index ${index}` });
    if (!part) damage.push({ code: "part_unreadable", path });
    else {
      const said = Number(part.front.index);
      if (said !== index) damage.push({ code: "part_index", path, detail: `the part says index ${said}` });
      parts.push(storedPart(file, index, part.front, part.blocks, parsed));
    }
  }
  checkPageCount(data, manifest.path, entries, paged, damage);
  const strays: SourceFile[] = [];
  for (const [path, file] of files) {
    if (listed.has(path) || path === manifest.path) continue;
    if (/^(pages\/p|sections\/s)\d{4,}\.md$/.test(path.slice(directory.length + 1))) {
      damage.push({ code: "part_unlisted", path });
      partFiles.push(loadPart(file, paged).loaded);
    } else strays.push(file);
  }
  const sound = manifest.state === "ok" && !blocking(manifest.problems);
  const usable = sound && damage.length === 0 && partFiles.every((f) => f.state === "ok" && !blocking(f.problems));
  // Every listed part is missing and nothing else is wrong: the text is simply not in this copy.
  const notHeld = sound && entries.length > 0 && partFiles.length === 0 && damage.length === entries.length && damage.every((d) => d.code === "part_missing");
  return { text: { manifest, directory, parts, damage, usable, notHeld }, partFiles, strays };
}

function checkPageCount(data: JsonObject, path: string, entries: JsonObject[], paged: boolean, damage: Damage[]): void {
  const original = isObject(data.original) ? data.original : {};
  if (paged && data.coverage === "all" && typeof original.page_count === "number") {
    const have = new Set(entries.map((e) => Number(e.index)));
    const missing = Array.from({ length: Math.min(original.page_count, 100_000) }, (_, i) => i).filter((i) => !have.has(i));
    if (missing.length > 0 || have.size !== original.page_count) {
      damage.push({
        code: "page_count", path,
        detail: `the original has ${original.page_count} pages and ${have.size} are listed${missing.length > 0 ? `; missing index ${missing.slice(0, 20).join(", ")}` : ""}`,
      });
    }
  }
}

/** `text.md` sliced by the recorded lengths. A missing file is text not held, not a smaller source. */
function loadMarked(
  directory: string, files: Map<string, SourceFile>, manifest: LoadedFile, parsed: ParsedParts, entries: JsonObject[], paged: boolean,
): { text: LoadedText; partFiles: LoadedFile[]; strays: SourceFile[] } {
  const damage: Damage[] = [];
  const parts: LoadedPart[] = [];
  const partFiles: LoadedFile[] = [];
  const listed = new Set<string>([`${directory}/text.md`]);
  let previous = -1;
  for (const entry of entries) {
    const index = Number(entry.index);
    if (index <= previous || (!paged && index !== previous + 1)) damage.push({ code: "part_sequence", path: `${directory}/text.md`, detail: `index ${index} after ${previous}` });
    previous = index;
    if (!Number.isSafeInteger(entry.bytes) || Number(entry.bytes) < 1) damage.push({ code: "part_index", path: `${directory}/text.md`, detail: `index ${index} has no byte length` });
  }
  const held = files.get(`${directory}/text.md`);
  const text = held ? textOf(held) : undefined;
  if (!held || text === undefined) {
    if (entries.length > 0) for (const entry of entries) damage.push({ code: "part_missing", path: `${directory}/text.md`, detail: `index ${entry.index}` });
  } else if (!damage.some((item) => item.code === "part_index" || item.code === "part_sequence")) {
    const cut = readMarkedSlices(text, entries.map((entry) => ({ index: Number(entry.index), bytes: Number(entry.bytes) })));
    if ("problem" in cut) damage.push({ code: "part_edited", path: `${directory}/text.md`, detail: cut.problem });
    else {
      partFiles.push({
        path: `${directory}/text.md`, ...(held.bytes ? { bytes: held.bytes } : {}), state: "ok", formattable: false, canonical: true, problems: [], references: [],
      });
      entries.forEach((entry, i) => {
        const index = Number(entry.index);
        const slice = cut.slices[i]!;
        const file: SourceFile = { path: `${directory}/text.md`, bytes: new TextEncoder().encode(slice) };
        if (fileDigest(slice) !== entry.sha256) damage.push({ code: "part_edited", path: `${directory}/text.md`, detail: `index ${index}` });
        const { loaded, part } = loadPart(file, paged);
        if (!part || blocking(loaded.problems)) damage.push({ code: "part_unreadable", path: file.path, detail: `index ${index}` });
        if (part) {
          const said = Number(part.front.index);
          if (said !== index) damage.push({ code: "part_index", path: file.path, detail: `the part says index ${said}` });
          parts.push(storedPart(file, index, part.front, part.blocks, parsed));
        }
      });
    }
  }
  checkPageCount(manifest.data!, manifest.path, entries, paged, damage);
  const strays: SourceFile[] = [];
  for (const [path, file] of files) {
    if (listed.has(path) || path === manifest.path) continue;
    if (/^(pages\/p|sections\/s)\d{4,}\.md$/.test(path.slice(directory.length + 1))) {
      damage.push({ code: "part_unlisted", path });
      partFiles.push(loadPart(file, paged).loaded);
    } else strays.push(file);
  }
  const sound = manifest.state === "ok" && !blocking(manifest.problems);
  const usable = sound && damage.length === 0 && partFiles.every((file) => file.state === "ok" && !blocking(file.problems));
  const missing = damage.filter((item) => item.code === "part_missing");
  const notHeld = sound && entries.length > 0 && !held && missing.length === entries.length && damage.length === entries.length;
  return { text: { manifest, directory, parts, damage, usable, notHeld }, partFiles, strays };
}

/** Source directories, their manifests and parts, and files that do not belong. */
function loadSources(sources: SourceFile[]) {
  const directories = new Map<string, Map<string, SourceFile>>();
  const strays: SourceFile[] = [];
  for (const file of sources) {
    const [, name, ...rest] = file.path.split("/");
    if (rest.length === 0 || !SOURCE_DIRECTORY_NAME.test(name!)) strays.push(file);
    else {
      const directory = `sources/${name}`;
      directories.set(directory, (directories.get(directory) ?? new Map()).set(file.path, file));
    }
  }
  const manifests: LoadedFile[] = [];
  const texts: LoadedText[] = [];
  const partFiles: LoadedFile[] = [];
  const parsed: ParsedParts = new Recent(() => SOURCE_TEXT_KEPT.partBytes);
  for (const [directory, files] of [...directories].sort(([a], [b]) => compareCodePoints(a, b))) {
    const source = files.get(`${directory}/source.md`);
    if (!source) {
      strays.push(...files.values());
      continue;
    }
    const { loaded } = loadManifest(source);
    manifests.push(loaded);
    if (loaded.state !== "ok") continue;
    const made = loadText(directory, files, loaded, parsed);
    texts.push(made.text);
    partFiles.push(...made.partFiles);
    strays.push(...made.strays);
  }
  const stray = strays.map((file): LoadedFile => ({
    path: file.path, state: "stray", formattable: false, references: [],
    problems: [{ reason: "record_misplaced", code: "stray_file", field: "" }], ...(file.bytes ? { bytes: file.bytes } : {}),
  }));
  return { manifests, texts, partFiles, stray };
}

/** The documents a project names, read when first asked and kept. */
function readOnce(content: ProjectContent, settings: LoadedFile): () => DocumentsRead {
  let read: DocumentsRead | undefined;
  return () => {
    const patterns = documentPatterns(settings.data);
    read ??= patterns.length === 0 || !content.documents ? { roots: patterns.map((pattern) => ({ pattern, paths: [] })), files: [] } : content.documents(patterns);
    return read;
  };
}

export function loadCorpus(content: ProjectContent, draft: readonly { path: string; text: string }[] = []): Corpus {
  const encoder = new TextEncoder();
  const planned = new Map(draft.map(({ path, text }) => [path, { path, bytes: encoder.encode(text) }]));
  const over = (files: SourceFile[], prefix: string) => planned.size === 0 ? files
    : [...files.filter((file) => !planned.has(file.path)), ...[...planned.values()].filter((file) => file.path.startsWith(prefix))];
  const settings = loadFile(planned.get("stemma.json") ?? content.settings, "project");
  const sources = over(content.sources, "sources/");
  const found = loadSources(sources);
  const files = content.catalog ?? [];
  const expectation = content.catalogExpectation;
  const expected = expectation && "paths" in expectation ? expectation.paths : undefined;
  const history = content.catalogHistory;
  const ported = catalogFilesOf(files) || Boolean(expected?.length);
  const lives = ported ? readCatalog(files, expected) : undefined;
  const loss = history && "loss" in history ? history.loss : [];
  const reverted = history && "reverted" in history ? history.reverted : new Map<string, Set<string>>();
  const checkoutFindings = lives && reverted.size ? revertedHeads(lives.lines, lives.heads, reverted) : [];
  const committedFindings = history && "resurrected" in history ? history.resurrected : [];
  const findings = [...new Map([...committedFindings, ...checkoutFindings]
    .map((finding) => [`${finding.head}:${finding.digest}:${finding.revert}`, finding])).values()];
  const records = lives ? catalogRecords(lives, content, new Set(checkoutFindings.map((finding) => finding.head))) : content.records.map((file) => loadFile(file, "record"));
  if (planned.size > 0) {
    const replaced = records.filter((file) => !planned.has(file.path));
    records.length = 0;
    records.push(...replaced, ...[...planned.values()].filter((file) => file.path.startsWith("records/")).map((file) => loadFile(file, "record")));
  }
  records.push(...found.manifests, ...found.stray);
  records.sort((a, b) => compareCodePoints(a.path, b.path));
  const byId = new Map<string, LoadedFile>();
  const unreadableIds = new Set<string>();
  for (const file of records) {
    if (file.state !== "ok") {
      unreadableIds.add(file.path.replace(/^.*\//, "").replace(/\.json$/, ""));
      continue;
    }
    const id = idOf(file);
    if (id === undefined) continue;
    const first = byId.get(id);
    if (first) file.problems.push({ reason: "record_invalid", code: "duplicate_id", field: "/id", target: first.path });
    else byId.set(id, file);
  }
  checkKeys(records.filter((f) => f.state === "ok" && f.data?.kind === "source"));
  for (const file of [settings, ...records]) checkReferences(file, byId, unreadableIds);
  checkAdmissions(records, byId);
  const texts = new Map(found.texts.flatMap((t) => (idOf(t.manifest) ? [[idOf(t.manifest)!, t] as const] : [])));
  const catalogRevert = history && "unverifiable" in history
    ? { unverifiable: true as const }
    : findings.length > 0
      ? { findings }
      : undefined;
  const corpus: Corpus = {
    settings, records, partFiles: found.partFiles, texts, sources, catalogFiles: ported ? files : [], byId,
    manuscript: over(content.manuscript, "manuscript/"), research: content.research, binaries: content.binaries ?? (() => []),
    asset: content.asset ?? (() => ({ problem: "not_here" })), documents: readOnce(content, settings),
    ...(catalogRevert ? { catalogRevert } : {}),
    ...(lives || loss.length > 0 || reverted.size > 0 ? { catalog: {
      lines: lives?.lines ?? [], heads: lives?.heads ?? [],
      problems: [...lives?.problems ?? [], ...loss.map((lost): CatalogProblem =>
        ({ path: lost.path, detail: `Committed history lost the exact line with SHA-256 ${lost.line}.`, ...(lost.id ? { id: lost.id } : {}), loss: lost }))],
      unverifiable: (ported && !expected) || Boolean(history && "unverifiable" in history),
      saves: content.catalogSaves ?? [], reverted, ignored: content.ignoredCatalog,
    } } : {}),

  };
  if (content.rules) corpus.rules = content.rules;
  if (content.report) corpus.report = content.report;
  return corpus;
}

function catalogRecords(read: CatalogRead, content: ProjectContent, revertedHeads: Set<string>): LoadedFile[] {
  const records: LoadedFile[] = [];
  for (const file of content.records) {
    if (file.path.endsWith(".json")) read.problems.push({ path: file.path, detail: "A legacy record shares the project with catalog segments." });
    else records.push(loadFile(file, "record"));
  }
  const counts = new Map<string, number>();
  for (const head of read.heads) counts.set(head.id, (counts.get(head.id) ?? 0) + 1);
  const seen = new Set<string>();
  for (const head of read.heads) {
    if (seen.has(head.id)) continue;
    seen.add(head.id);
    const path = headPath(head.body);
    if (counts.get(head.id)! > 1 || revertedHeads.has(head.digest)) {
      records.push({ path, state: "unreadable", unreadable: "catalog_withheld", formattable: false, problems: [], references: [] } satisfies LoadedFile);
    } else {
      records.push(loadFile({ path, bytes: new TextEncoder().encode(canonical(head.body)) }, "record"));
    }
  }
  return records;
}

/** CONTRACT-001 E. An unreadable file has no canonical form, so its bytes are digested. */
export function corpusDigest(corpus: Corpus): string {
  const catalog = corpus.catalogFiles.filter((file) => file.path.startsWith("catalog/"));
  const recordDigest = (file: LoadedFile): string => file.data ? digest(file.data) : file.bytes ? sha256(file.bytes) : "unreadable";
  const lines: [string, string][] = catalog.length > 0
    ? [[corpus.settings.path, recordDigest(corpus.settings)], ...catalog.map((file): [string, string] => [file.path, file.bytes ? sha256(file.bytes) : "unreadable"])]
    : [corpus.settings, ...corpus.records.filter((file) => !file.path.startsWith("sources/"))].map((file): [string, string] => [file.path, recordDigest(file)]);
  if (catalog.length > 0) {
    for (const file of corpus.records) {
      if (file.state === "stray" && file.path.startsWith("records/")) lines.push([file.path, recordDigest(file)]);
    }
  }
  for (const file of corpus.sources) {
    lines.push([file.path, file.bytes ? fileDigest(new TextDecoder().decode(file.bytes)) : "unreadable"]);
  }
  if (corpus.rules) {
    const text = corpus.rules.bytes ? new TextDecoder().decode(corpus.rules.bytes).replace(/\r\n?/g, "\n") : "unreadable";
    lines.push([corpus.rules.path, sha256(text)]);
  }
  return sha256(lines.sort((a, b) => compareCodePoints(a[0], b[0])).map(([p, d]) => `${p}\t${d}\n`).join(""));
}
