// The catalog layout (CONTRACT-001 Catalog) and the port from one JSON file per record.
// A segment is immutable. Currency is the prev links, not file names, line order, or clocks.
// Completeness of the file set is Git's tree plus the write journal, which the caller passes as `expected`.
import { canonical, compareCodePoints, type Json, type JsonObject, JsonUnreadable, parseJson, sha256 } from "./json.ts";
import { KINDS, recordPath } from "./kinds.ts";
import { assembleMarkedText, fileDigest, partFile, serializeManifest, splitFrontMatter } from "./sourcefile.ts";

/** A line plus its LF must fit in this many bytes. The digest does not include the LF. */
export const LINE_CAP = 50_331_648;

const HEX = /^[0-9a-f]{64}$/;
const SEGMENT = /^catalog\/seg-([0-9a-f]{64})\.jsonl$/;

export interface StoredFile { path: string; bytes?: Uint8Array }

export interface CatalogLine {
  path: string;
  id: string;
  digest: string;
  /** SHA-256 of the exact line, without the LF. History uses this, not `digest`. */
  line: string;
  prev: string[];
  /** Digests named in `after_revert`. The walk to a reverted line stops at a save that lists it. */
  after: string[];
  body: JsonObject;
}

/** A reverted line the prev walk reaches from a current head. */
export interface CatalogRevertFinding {
  digest: string;
  line: string;
  id: string;
  head: string;
  path: string;
  revert: string;
}

const isObject = (value: Json | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Compact JSON: sorted keys, no space, no null. The line digest is the SHA-256 of this, without the LF. */
function compact(value: unknown): string {
  if (value === null || value === undefined) throw new Error("null is not allowed in a catalog line");
  if (typeof value === "string" || typeof value === "boolean" || typeof value === "number") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(compact).join(",")}]`;
  const object = value as Record<string, unknown>;
  const keys = Object.keys(object).filter((key) => object[key] !== undefined).sort(compareCodePoints);
  return `{${keys.map((key) => `${JSON.stringify(key)}:${compact(object[key])}`).join(",")}}`;
}

function lineDigest(fields: Record<string, unknown>): string {
  const copy = { ...fields };
  delete copy.digest;
  return sha256(compact(copy));
}

function encodeLine(fields: Record<string, unknown>): string {
  const digest = lineDigest(fields);
  return `${compact({ ...fields, digest })}\n`;
}

/** True only when a real immutable segment marks this project as converted. */
export function catalogFilesOf(files: StoredFile[]): boolean {
  return files.some((file) => SEGMENT.test(file.path));
}

function textOf(file: StoredFile): string | undefined {
  if (!file.bytes) return undefined;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(file.bytes);
  } catch {
    return undefined;
  }
}

/**
 * Reads a catalog. `expected` is the path set Git and the write journal require.
 * A missing, extra, or altered file is a problem, and no head is returned.
 * Omit `expected` only when completeness cannot be checked: the lines that are
 * present are still validated, and a broken link is still a problem.
 */
export function readCatalog(files: StoredFile[], expected?: readonly string[]): { problem?: string; heads: { id: string; body: JsonObject; digest: string; line: string }[] } {
  const empty = { heads: [] as { id: string; body: JsonObject; digest: string; line: string }[] };
  for (const file of files) {
    const match = SEGMENT.exec(file.path);
    if (!match || !file.bytes || sha256(file.bytes) !== match[1]) return { ...empty, problem: match ? `cut short or altered: ${file.path}` : `unexpected file ${file.path}` };
  }
  if (expected) {
    const disk = new Set(files.map((file) => file.path));
    const want = new Set(expected);
    if (want.size !== expected.length) return { ...empty, problem: "the catalog tree lists a path twice" };
    for (const path of want) {
      if (!SEGMENT.test(path)) return { ...empty, problem: `unexpected file ${path}` };
      if (!disk.has(path)) return { ...empty, problem: `missing segment: ${path}` };
    }
    for (const path of disk) if (!want.has(path)) return { ...empty, problem: `unexpected file ${path}` };
  }

  const lines: CatalogLine[] = [];
  const problems: string[] = [];
  for (const file of files) {
    const parsed = segmentLines(file.path, file.bytes!);
    if (parsed.problem) problems.push(parsed.problem);
    lines.push(...parsed.lines);
  }
  const result = headsOf(lines);
  if (result.problem) return { ...result, problem: [...problems, result.problem].join("; ") };
  return { ...result, ...(problems.length > 0 ? { problem: problems.join("; ") } : {}) };
}

/** The lines of one segment, or why that file is not a catalog segment. */
export function segmentLines(path: string, bytes: Uint8Array): { problem?: string; lines: CatalogLine[] } {
  const match = SEGMENT.exec(path);
  if (!match || sha256(bytes) !== match[1]) return { lines: [], problem: match ? `cut short or altered: ${path}` : `unexpected file ${path}` };
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { lines: [], problem: `cut short or altered: ${path}` };
  }
  if (!text.endsWith("\n")) return { lines: [], problem: `cut short or altered: ${path}` };
  const rows = text.slice(0, -1).split("\n");
  if (rows.some((row) => row === "")) return { lines: [], problem: `cut short or altered: ${path}` };
  const lines: CatalogLine[] = [];
  let problem: string | undefined;
  for (const row of rows) {
    const parsed = parseLine(row, path);
    if ("problem" in parsed) problem ??= parsed.problem;
    else lines.push(parsed);
  }
  return { lines, ...(problem ? { problem } : {}) };
}

function parseLine(row: string, path: string): CatalogLine | { problem: string } {
  const bad = { problem: `bad line in ${path}` };
  let value: Json;
  let forbidden: { problem: string }[];
  try {
    ({ value, forbidden } = parseJson(row));
  } catch (error) {
    if (error instanceof JsonUnreadable) return bad;
    throw error;
  }
  if (forbidden.length > 0 || !isObject(value)) return bad;
  const prev = value.prev === undefined ? [] : value.prev;
  if (value.op !== "put" || typeof value.id !== "string" || value.id === "" || !Array.isArray(prev)) return bad;
  if (!isObject(value.body) || value.body.id !== value.id || typeof value.body.kind !== "string" || value.body.kind === "") return bad;
  if (prev.some((digest) => typeof digest !== "string" || !HEX.test(digest)) || new Set(prev).size !== prev.length) return bad;
  const listed = prev.map(String);
  if ([...listed].sort(compareCodePoints).join() !== listed.join()) return bad;
  const afterRaw = value.after_revert === undefined ? [] : value.after_revert;
  if (!Array.isArray(afterRaw) || afterRaw.some((digest) => typeof digest !== "string" || !HEX.test(digest)) || new Set(afterRaw).size !== afterRaw.length) return bad;
  const after = afterRaw.map(String);
  if ([...after].sort(compareCodePoints).join() !== after.join()) return bad;
  const keys = Object.keys(value).sort(compareCodePoints);
  const allowed = ["body", "digest", "id", "op", ...(after.length > 0 ? ["after_revert"] : []), ...(listed.length > 0 ? ["prev"] : [])].sort(compareCodePoints);
  if (keys.join() !== allowed.join()) return bad;
  const fields: Record<string, unknown> = {
    op: "put", id: value.id, body: value.body,
    ...(after.length > 0 ? { after_revert: after } : {}),
    ...(listed.length > 0 ? { prev: listed } : {}),
  };
  let digest = "";
  try {
    digest = lineDigest(fields);
  } catch {
    return bad;
  }
  if (value.digest !== digest) return bad;
  return { path, id: value.id, digest, line: sha256(row), prev: listed, after, body: value.body };
}

/** Missing prev, a prev of another id, or a cycle. Empty when the links hold. */
export function linkProblem(lines: { id: string; digest: string; prev: string[] }[]): string | undefined {
  const byId = new Map<string, { id: string; digest: string; prev: string[] }[]>();
  for (const line of lines) {
    const group = byId.get(line.id) ?? [];
    group.push(line);
    byId.set(line.id, group);
  }
  for (const [id, group] of byId) {
    const known = new Map<string, { id: string; digest: string; prev: string[] }>();
    for (const line of group) if (!known.has(line.digest)) known.set(line.digest, line);
    const once = [...known.values()];
    for (const line of once) {
      for (const digest of line.prev) {
        const earlier = known.get(digest);
        if (!earlier) return `prev of ${id} is missing`;
        if (earlier.id !== id) return `prev of ${id} names another id`;
      }
    }
    const seen = new Set<string>();
    const visit = (digest: string, stack: Set<string>): boolean => {
      if (stack.has(digest)) return false;
      if (seen.has(digest)) return true;
      stack.add(digest);
      const line = known.get(digest)!;
      for (const earlier of line.prev) if (!visit(earlier, stack)) return false;
      stack.delete(digest);
      seen.add(digest);
      return true;
    };
    for (const line of once) if (!visit(line.digest, new Set())) return `cycle in ${id}`;
  }
  return undefined;
}

function headsOf(lines: CatalogLine[]): { problem?: string; heads: { id: string; body: JsonObject; digest: string; line: string }[] } {
  const empty = { heads: [] as { id: string; body: JsonObject; digest: string; line: string }[] };
  const problem = linkProblem(lines);
  if (problem) return { ...empty, problem };
  const byId = new Map<string, CatalogLine[]>();
  for (const line of lines) {
    const group = byId.get(line.id) ?? [];
    group.push(line);
    byId.set(line.id, group);
  }
  const heads: { id: string; body: JsonObject; digest: string; line: string }[] = [];
  for (const [, group] of byId) {
    const known = new Map(group.map((line) => [line.digest, line]));
    const once = [...known.values()];
    const superseded = new Set(once.flatMap((line) => line.prev));
    for (const line of once) if (!superseded.has(line.digest)) heads.push({ id: line.id, body: line.body, digest: line.digest, line: line.line });
  }
  heads.sort((a, b) => compareCodePoints(a.id, b.id) || compareCodePoints(a.digest, b.digest));
  return { heads };
}

/** The logical path a head is shown as. Callers still say `records/<kind>/<id>.json`. */
export function headPath(body: JsonObject): string {
  const kind = String(body.kind);
  const id = String(body.id);
  return Object.hasOwn(KINDS, kind) && kind !== "source_text" ? recordPath(kind, id) : `records/unknown/${id}.json`;
}

interface SaveFile { path: string; text: string }

function pack(lines: string[]): SaveFile[] {
  const ordered = [...lines].sort((a, b) => compareCodePoints(lineDigestOf(a), lineDigestOf(b)));
  const files: SaveFile[] = [];
  let text = "";
  const flush = () => {
    if (text === "") return;
    files.push({ path: `catalog/seg-${sha256(text)}.jsonl`, text });
    text = "";
  };
  for (const line of ordered) {
    if (Buffer.byteLength(line) > LINE_CAP) throw new Error("line_too_large");
    if (Buffer.byteLength(text) + Buffer.byteLength(line) > LINE_CAP) flush();
    text += line;
  }
  flush();
  return files;
}

function lineDigestOf(line: string): string {
  const { value } = parseJson(line.slice(0, -1));
  return String((value as JsonObject).digest);
}

function putLine(body: JsonObject, prev: string[], after: string[] = []): string {
  const fields: Record<string, unknown> = { body, id: body.id, op: "put" };
  if (after.length > 0) fields.after_revert = [...after].sort(compareCodePoints);
  if (prev.length > 0) fields.prev = [...prev].sort(compareCodePoints);
  return encodeLine(fields);
}

/** One catalog put, including an explicit acknowledgement of reverted digests. */
export function catalogPut(body: JsonObject, prev: string[] = [], after: string[] = []): string {
  return putLine(body, prev, after);
}

/**
 * The next save once a catalog exists: new segment files of these records.
 * `expected` is the catalog Git and the journal currently require. A legacy path is not written.
 */
export function nextCatalogSave(existing: StoredFile[], records: { text: string }[], expected: readonly string[]): { path: string; text: string }[] {
  const read = readCatalog(existing, expected);
  if (read.problem) throw new Error(`The catalog is incomplete, so nothing was written. ${read.problem}`);
  const heads = new Map<string, string[]>();
  for (const head of read.heads) {
    const list = heads.get(head.id) ?? [];
    list.push(head.digest);
    heads.set(head.id, list);
  }
  const lines: string[] = [];
  for (const record of records) {
    const { value, forbidden } = parseJson(record.text);
    if (forbidden.length > 0 || !isObject(value) || typeof value.id !== "string" || typeof value.kind !== "string") {
      throw new Error("A catalog line needs a record object with an id and a kind.");
    }
    const prev = heads.get(value.id) ?? [];
    if (prev.length === 0 && heads.has(value.id)) throw new Error(`A put for ${value.id} needs prev, because that id already has a line.`);
    const line = putLine(value, prev);
    lines.push(line);
    heads.set(value.id, [lineDigestOf(line)]);
  }
  return pack(lines);
}

export interface StoragePlan {
  /** Set when the tree cannot be ported. Nothing in the other lists should be written. */
  error?: string;
  /** Stable across the port: the same records, part digests, and Git commit, before and after. */
  digest: string;
  write: { path: string; text: string }[];
  /** Files that already exist and change, with the bytes they must still have. */
  replace: { path: string; text: string; before: Uint8Array }[];
  remove: string[];
  /** Sources whose text was left as it is: not held, or damaged. */
  left: { path: string; reason: string }[];
}

interface SourceGroup { directory: string; files: Map<string, StoredFile> }

function groupsOf(sources: StoredFile[]): SourceGroup[] {
  const groups = new Map<string, Map<string, StoredFile>>();
  for (const file of sources) {
    const parts = file.path.split("/");
    if (parts.length < 3 || parts[0] !== "sources") continue;
    const directory = `sources/${parts[1]}`;
    const group = groups.get(directory) ?? new Map<string, StoredFile>();
    group.set(file.path, file);
    groups.set(directory, group);
  }
  return [...groups.entries()].sort(([a], [b]) => compareCodePoints(a, b)).map(([directory, files]) => ({ directory, files }));
}

function recordBodies(records: StoredFile[], catalog: StoredFile[], expected: readonly string[] | "unverifiable" | undefined): { error?: string; bodies: JsonObject[] } {
  if (!catalogFilesOf(catalog) && !(Array.isArray(expected) && expected.length > 0)) return { bodies: legacyBodies(records) };
  if (!Array.isArray(expected)) {
    const why = expected === "unverifiable" ? "Catalog completeness cannot be checked without Git or the write journal." : "Catalog completeness cannot be checked.";
    return { error: why, bodies: [] };
  }
  const read = readCatalog(catalog, expected);
  if (read.problem) return { error: `The catalog is incomplete, so it was not migrated. ${read.problem}`, bodies: [] };
  const legacy = records.filter((file) => /^records\/.*\.json$/.test(file.path));
  if (legacy.length > 0) return { error: "Legacy record files are beside the catalog.", bodies: [] };
  return { bodies: read.heads.map((head) => head.body) };
}

function legacyBodies(records: StoredFile[]): JsonObject[] {
  const bodies: JsonObject[] = [];
  for (const file of records) {
    if (!/^records\/.*\.json$/.test(file.path) || !file.bytes) continue;
    let value: Json;
    let forbidden: { problem: string }[];
    try {
      ({ value, forbidden } = parseJson(new TextDecoder("utf-8", { fatal: true }).decode(file.bytes)));
    } catch (error) {
      if (error instanceof JsonUnreadable) throw new Error(`${file.path} cannot be read.`);
      throw error;
    }
    if (forbidden.length > 0 || !isObject(value) || typeof value.id !== "string") throw new Error(`${file.path} is not a record object.`);
    bodies.push(value);
  }
  bodies.sort((a, b) => compareCodePoints(String(a.id), String(b.id)));
  return bodies;
}

/**
 * The file changes that move a project onto the catalog. The digest does not change when those
 * changes are applied, so the same list applied again writes nothing. `commit` is HEAD when the
 * project has one, and is part of the digest so a later commit has to be listed again.
 */
export function planStorageMigration(input: {
  records: StoredFile[];
  sources: StoredFile[];
  catalog: StoredFile[];
  /** The catalog paths a complete tree must hold. `unverifiable` when Git and the journal cannot say. */
  expected?: readonly string[] | "unverifiable";
  /** The Git commit checked out, when there is one. */
  commit?: string;
}): StoragePlan {
  let found: { error?: string; bodies: JsonObject[] };
  try {
    found = recordBodies(input.records, input.catalog, input.expected);
  } catch (error) {
    const message = error instanceof Error ? error.message : "A record cannot be read.";
    return { error: message, digest: sha256(""), write: [], replace: [], remove: [], left: [] };
  }
  const empty: StoragePlan = { digest: "", write: [], replace: [], remove: [], left: [], ...(found.error ? { error: found.error } : {}) };
  if (found.error) return { ...empty, digest: sha256("") };
  const write: StoragePlan["write"] = [];
  const replace: StoragePlan["replace"] = [];
  const remove: string[] = [];
  const left: StoragePlan["left"] = [];
  const partIds: string[] = [];

  if (!catalogFilesOf(input.catalog)) {
    const lines = found.bodies.map((body) => putLine(body, []));
    write.push(...pack(lines));
    for (const file of input.records) if (/^records\/.*\.json$/.test(file.path)) remove.push(file.path);
  }

  for (const source of groupsOf(input.sources)) {
    const manifest = source.files.get(`${source.directory}/source.md`);
    const manifestText = manifest ? textOf(manifest) : undefined;
    if (!manifest?.bytes || manifestText === undefined) continue;
    const split = splitFrontMatter(manifestText);
    if ("problem" in split || !Array.isArray(split.front.pages)) continue;
    const pages = split.front.pages.filter(isObject);
    if (pages.length === 0) continue;
    for (const page of pages) partIds.push(`${String(split.front.id)}\t${page.index}\t${page.sha256}`);
    if (pages.every((page) => page.file === "text.md")) {
      if (!source.files.has(`${source.directory}/text.md`)) left.push({ path: source.directory, reason: "text not held" });
      continue;
    }
    const paged = split.front.paged === true;
    const slices: { index: number; text: string }[] = [];
    let damaged = "";
    for (const page of pages) {
      const index = Number(page.index);
      const expectedFile = partFile(paged, index);
      if (page.file !== expectedFile) damaged = `${source.directory} lists ${String(page.file)}, not a part file.`;
      const part = source.files.get(`${source.directory}/${expectedFile}`);
      const partText = part ? textOf(part) : undefined;
      if (!part?.bytes || partText === undefined) damaged = `${source.directory} is missing ${expectedFile}.`;
      else if (fileDigest(partText) !== page.sha256) damaged = `${source.directory} ${expectedFile} does not match its digest.`;
      else slices.push({ index, text: partText.replace(/\r\n/g, "\n").replace(/\r/g, "\n") });
    }
    if (damaged) {
      left.push({ path: source.directory, reason: damaged });
      continue;
    }
    const text = assembleMarkedText(slices);
    const lengths = new Map(slices.map((slice) => [slice.index, Buffer.byteLength(slice.text)]));
    const front = {
      ...split.front,
      pages: pages.map((page) => ({ ...page, file: "text.md", bytes: lengths.get(Number(page.index)) })),
    };
    replace.push({ path: manifest.path, text: serializeManifest(front, split.body), before: manifest.bytes });
    write.push({ path: `${source.directory}/text.md`, text });
    for (const page of pages) remove.push(`${source.directory}/${String(page.file)}`);
  }

  const identity = [
    ...found.bodies.map((body) => `record\t${body.id}\t${canonical(body)}`),
    ...partIds.map((part) => `part\t${part}`),
    ...(input.commit ? [`tree\t${input.commit}`] : []),
  ].sort(compareCodePoints);
  return { digest: sha256(`${identity.join("\n")}\n`), write, replace, remove: [...new Set(remove)].sort(compareCodePoints), left };
}
