// The catalog layout (CONTRACT-001 Catalog).
// A segment is immutable. Currency is the prev links, not file names, line order, or clocks.
// Completeness of the file set is Git's tree plus the write journal, which the caller passes as `expected`.
import { canonical, compareCodePoints, type Json, type JsonObject, JsonUnreadable, parseJson, sha256 } from "./json.ts";
import { KINDS, recordPath } from "./kinds.ts";

/** A line plus its LF must fit in this many bytes. The digest does not include the LF. */
export const LINE_CAP = 50_331_648;

const HEX = /^[0-9a-f]{64}$/;
const SEGMENT = /^catalog\/seg-([0-9a-f]{64})\.jsonl$/;

export interface StoredFile { path: string; bytes?: Uint8Array }

export interface CatalogLine {
  path: string;
  row: number;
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

function encodeLine(fields: Record<string, unknown>): { text: string; digest: string } {
  const digest = lineDigest(fields);
  return { digest, text: `${compact({ ...fields, digest })}\n` };
}

/** True only when a real immutable segment marks this project as converted. */
export const segmentHash = (path: string): string | undefined => SEGMENT.exec(path)?.[1];

export function catalogFilesOf(files: StoredFile[]): boolean {
  return files.some((file) => SEGMENT.test(file.path));
}

export interface CatalogLoss {
  line: string;
  path: string;
  /** Commit that removed the segment. The named blob is from a parent. */
  commit: string;
  blob: string;
  id?: string;
}

export interface CatalogProblem {
  path: string;
  detail: string;
  id?: string;
  loss?: CatalogLoss;
}

export interface CatalogRead {
  problems: CatalogProblem[];
  lines: CatalogLine[];
  heads: CatalogLine[];
}

export function readCatalog(files: StoredFile[], expected?: readonly string[]): CatalogRead {
  const disk = new Set(files.map((file) => file.path));
  const want = expected && new Set(expected);
  const problems: CatalogProblem[] = [];
  const lines: CatalogLine[] = [];
  for (const path of want ?? []) {
    if (!disk.has(path)) problems.push({ path, detail: "The expected segment is missing." });
  }
  for (const file of files) {
    if (want && !want.has(file.path)) {
      problems.push({ path: file.path, detail: "This path is outside HEAD and the pending saves on this branch." });
      continue;
    }
    if (!file.bytes) {
      problems.push({ path: file.path, detail: "The segment could not be opened." });
      continue;
    }
    const parsed = segmentLines(file.path, file.bytes);
    problems.push(...parsed.problems);
    lines.push(...parsed.lines);
  }
  const invalid = new Set(problems.flatMap((problem) => problem.id ? [problem.id] : []));
  const heads: CatalogLine[] = [];
  for (const [id, group] of versionsById(lines)) {
    const problem = linkProblem(group);
    if (problem) problems.push({ path: group[0]!.path, id, detail: problem });
    else if (!invalid.has(id)) heads.push(...currentHeads(group));
  }
  return { problems, lines, heads };
}

/** Parse valid rows independently after checking the segment's exact bytes. */
export function segmentLines(path: string, bytes: Uint8Array): { problems: CatalogProblem[]; lines: CatalogLine[] } {
  const badSegment = (detail: string) => ({ lines: [], problems: [{ path, detail }] });
  const hash = segmentHash(path);
  if (!hash || bytes.length > LINE_CAP || sha256(bytes) !== hash) return badSegment("The segment's name, size or bytes are invalid.");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return badSegment("The segment is not UTF-8.");
  }
  if (!text.endsWith("\n") || text.startsWith("\uFEFF")) return badSegment("The segment must end in LF and start without a BOM.");
  const rows = text.slice(0, -1).split("\n");
  const lines: CatalogLine[] = [];
  const problems: CatalogProblem[] = [];
  for (const [index, text] of rows.entries()) {
    const row = index + 1;
    const parsed = parseLine(text, path, row);
    if ("detail" in parsed) problems.push(parsed);
    else lines.push(parsed);
  }
  return { lines, problems };
}

function parseLine(text: string, path: string, row: number): CatalogLine | CatalogProblem {
  const bad: CatalogProblem = { path: `${path}:${row}`, detail: "This catalog line is invalid." };
  let value: Json;
  let forbidden: { problem: string }[];
  try {
    ({ value, forbidden } = parseJson(text));
  } catch (error) {
    if (error instanceof JsonUnreadable) return bad;
    throw error;
  }
  if (forbidden.length > 0 || !isObject(value)) return bad;
  if (typeof value.id === "string" && value.id) bad.id = value.id;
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
    if (compact(value) !== text) return bad;
  } catch {
    return bad;
  }
  if (value.digest !== digest) return bad;
  return { path, row, id: value.id, digest, line: sha256(text), prev: listed, after, body: value.body };
}

export function versionsById(lines: CatalogLine[]): Map<string, CatalogLine[]> {
  const versions = new Map<string, CatalogLine[]>();
  for (const line of lines) {
    const group = versions.get(line.id) ?? [];
    group.push(line);
    versions.set(line.id, group);
  }
  return versions;
}

export function currentHeads(lines: CatalogLine[]): CatalogLine[] {
  const unique = new Map(lines.map((line) => [line.digest, line]));
  const superseded = new Set([...unique.values()].flatMap((line) => line.prev));
  return [...unique.values()].filter((line) => !superseded.has(line.digest));
}

/** Validate one record's links without recursing into long edit histories. */
export function linkProblem(lines: CatalogLine[]): string | undefined {
  const known = new Map(lines.map((line) => [line.digest, line.prev.length]));
  const children = new Map<string, string[]>();
  const roots: string[] = [];
  const once = new Map(lines.map((line) => [line.digest, line]));
  for (const line of once.values()) {
    if (line.prev.length === 0) roots.push(line.digest);
    for (const prev of line.prev) {
      if (!known.has(prev)) return `The earlier version ${prev} of ${line.id} is missing or belongs to another record.`;
      const also = children.get(prev) ?? [];
      also.push(line.digest);
      children.set(prev, also);
    }
  }
  for (const root of roots) {
    for (const child of children.get(root) ?? []) {
      const left = known.get(child)! - 1;
      known.set(child, left);
      if (left === 0) roots.push(child);
    }
  }
  if (roots.length !== known.size) return "The catalog links form a cycle.";
}

/** Whether a current head reaches a version without an explicit acknowledgement on that path. */
export function reachesVersion(start: string, target: string, versions: ReadonlyMap<string, CatalogLine>): boolean {
  const seen = new Set<string>();
  const stack = [start];
  while (stack.length > 0) {
    const digest = stack.pop()!;
    if (seen.has(digest)) continue;
    seen.add(digest);
    const line = versions.get(digest);
    if (!line || line.after.includes(target)) continue;
    if (digest === target) return true;
    stack.push(...line.prev);
  }
  return false;
}

export function revertedHeads(lines: CatalogLine[], heads: CatalogLine[], reverted: ReadonlyMap<string, Set<string>>): CatalogRevertFinding[] {
  const versions = new Map(lines.map((line) => [line.digest, line]));
  const byId = versionsById(heads);
  const findings: CatalogRevertFinding[] = [];
  for (const line of versions.values()) {
    const reverts = reverted.get(line.line);
    if (!reverts) continue;
    for (const head of byId.get(line.id) ?? []) {
      if (!reachesVersion(head.digest, line.digest, versions)) continue;
      for (const revert of reverts) findings.push({ id: line.id, digest: line.digest, line: line.line,
        head: head.digest, path: `${line.path}:${line.row}`, revert });
    }
  }
  return findings;
}

/** The logical path a head is shown as. Callers still say `records/<kind>/<id>.json`. */
export function headPath(body: JsonObject): string {
  const kind = String(body.kind);
  const id = String(body.id);
  return Object.hasOwn(KINDS, kind) && kind !== "source_text" ? recordPath(kind, id) : `records/unknown/${id}.json`;
}

interface SaveFile { path: string; text: string }

function pack(lines: { text: string; digest: string }[]): SaveFile[] {
  const ordered = lines.sort((a, b) => compareCodePoints(a.digest, b.digest));
  const files: SaveFile[] = [];
  let text = "";
  let size = 0;
  const flush = () => {
    if (text === "") return;
    files.push({ path: `catalog/seg-${sha256(text)}.jsonl`, text });
    text = "";
    size = 0;
  };
  for (const line of ordered) {
    const bytes = Buffer.byteLength(line.text);
    if (bytes > LINE_CAP) throw new Error("line_too_large");
    if (size + bytes > LINE_CAP) flush();
    text += line.text;
    size += bytes;
  }
  flush();
  return files;
}

function putLine(body: JsonObject, prev: string[], after: string[] = []) {
  const fields: Record<string, unknown> = { body, id: body.id, op: "put" };
  if (after.length > 0) fields.after_revert = [...after].sort(compareCodePoints);
  if (prev.length > 0) fields.prev = [...prev].sort(compareCodePoints);
  return encodeLine(fields);
}

/** One catalog put, including an explicit acknowledgement of reverted digests. */
export function catalogPut(body: JsonObject, prev: string[] = [], after: string[] = []): string {
  return putLine(body, prev, after).text;
}

/** Convert the legacy records, reusing previously converted operations so
 * branches based on an earlier conversion keep the same record ancestry. */
export function migrationSegments(records: JsonObject[], recovered: CatalogLine[], returning: CatalogLine[], afterRevert: ReadonlyMap<string, string[]>): SaveFile[] {
  const heads = versionsById([...recovered, ...returning]);
  const lines = returning.map((line) => putLine(line.body, line.prev, line.after));
  for (const body of records) {
    const id = String(body.id);
    const versions = currentHeads(heads.get(id) ?? []);
    const after = afterRevert.get(id) ?? [];
    const current = versions.length === 1 ? versions[0] : undefined;
    if (current && canonical(current.body) === canonical(body) && after.every((digest) => current.after.includes(digest))) continue;
    lines.push(putLine(body, versions.map((line) => line.digest), after));
  }
  return pack(lines);
}

/**
 * The next save once a catalog exists: new segment files of these records.
 * `expected` is the catalog Git and the journal currently require. A legacy path is not written.
 */
export function nextCatalogSave(existing: StoredFile[], records: SaveFile[], expected?: readonly string[], options: {
  afterRevert?: ReadonlyMap<string, string[]>;
  replacing?: ReadonlyMap<string, Uint8Array>;
  keep?: boolean;
} = {}): SaveFile[] {
  const read = readCatalog(existing, expected);
  if (read.problems.length > 0) {
    const { path, detail } = read.problems[0]!;
    throw new Error(`The catalog is incomplete at ${path}. ${detail}`);
  }
  const heads = versionsById(read.heads);
  const lines = [];
  const saved = new Set<string>();
  for (const record of records) {
    const { value, forbidden } = parseJson(record.text);
    if (forbidden.length > 0 || !isObject(value) || typeof value.id !== "string" || typeof value.kind !== "string" || headPath(value) !== record.path) {
      throw new Error("A catalog line needs a record object whose ID and kind match its logical path.");
    }
    const current = heads.get(value.id) ?? [];
    if (saved.has(value.id) || (current.length > 1 && !options.keep)) {
      throw new Error(`There is more than one version for ${value.id}. Inspect the heads and choose one with record edit --keep.`);
    }
    if (options.replacing) {
      const before = options.replacing.get(record.path);
      if ((!before && current.length > 0) || (before && (!current[0] || !Buffer.from(canonical(current[0].body)).equals(before)))) {
        throw new Error(`${record.path} changed since the request was read, or already exists.`);
      }
    }
    lines.push(putLine(value, current.map((head) => head.digest), options.afterRevert?.get(value.id)));
    saved.add(value.id);
  }
  return pack(lines);
}
