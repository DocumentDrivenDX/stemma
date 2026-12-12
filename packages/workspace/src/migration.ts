// The migration plan is bound to Git and to the bytes the reader will use.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  assembleMarkedText, canonical, decodeUtf8, fileDigest, headPath, isObject, loadCorpus, migrationSegments,
  parseJson, type JsonObject, type ProjectContent, type SourceFile, readMarkedSlices, segmentHash, segmentLines,
  serializeManifest, sha256, splitFrontMatter, validateRecord,
} from "@stemma/records";
import { catalogGit, checkMigrationIgnores, checkMigrationSparseOutputs, gitIgnored, MigrationRefused, readBlobs } from "./catalog-git.ts";
import { historicalVersions } from "./catalog-history.ts";
import { readProject, safeTarget } from "./index.ts";
import { pendingOrigin } from "./pending-catalog.ts";
import { treeState } from "./tree-state.ts";

export { MigrationRefused } from "./catalog-git.ts";
interface MoveFile { path: string; bytes: Uint8Array; before?: string }
const refuse = (message: string): never => { throw new MigrationRefused(message); };
const lf = (text: string) => text.replace(/\r\n/g, "\n");
const encode = (text: string) => new TextEncoder().encode(text);
const textOf = (file: SourceFile): string => {
  if (!file.bytes) return refuse(`${file.path} cannot be read as a regular file.`);
  try {
    return decodeUtf8(file.bytes);
  } catch {
    return refuse(`${file.path} cannot be read as UTF-8.`);
  }
};

function checkSparseInputs(root: string): void {
  const listed = catalogGit(root, ["ls-files", "-t", "-z", "--", "records/", "sources/", "catalog/", ".gitattributes", "stemma.json"]);
  if (listed.status !== 0) refuse("Git could not list the files needed for migration.");
  const hidden = listed.stdout.toString().split("\0").filter((entry) => entry.startsWith("S "))
    .map((entry) => entry.slice(2))
    .filter((path) => (path === ".gitattributes" || path === "stemma.json" || segmentHash(path)
      || (path.startsWith("records/") && path.endsWith(".json") && !path.includes("/."))
      || /^sources\/[a-z0-9][a-z0-9-]{0,79}\/(?:source\.md|text\.md|(?:pages\/p|sections\/s)\d{4,}\.md)$/.test(path))
      && !existsSync(join(root, path)));
  if (hidden.length) refuse(`The sparse checkout hides files needed for migration: ${hidden.map((path) => JSON.stringify(path)).join(", ")}. Run git sparse-checkout disable to show them, then list the migration again.`);
}

export function planMigration(root: string) {
  const origin = pendingOrigin(root);
  if (origin?.head) checkSparseInputs(root);
  const content = readProject(root);
  const state = treeState(root);
  const legacy = content.records.filter((file) => file.path.endsWith(".json"));
  const strays = content.records.filter((file) => !file.path.endsWith(".json"));
  const attributes = safeTarget(root, ".gitattributes");
  const attributeBytes = existsSync(attributes) ? readFileSync(attributes) : undefined;
  const old = loadCorpus(content);
  if (!old.settings.data || old.settings.state !== "ok") refuse("stemma.json cannot be read.");
  for (const file of [...strays, ...content.sources, ...content.catalog ?? []]) {
    if (!file.bytes) refuse(`${file.path} cannot be read as a regular file. Restore it or replace the link with a plain file.`);
  }
  if (content.catalogExpectation && legacy.length > 0) {
    if (content.catalog?.length) refuse("Catalog segments and legacy record files are both present. Restore a complete project layout before migrating.");
    const saves = content.catalogSaves ?? [];
    if (saves.length > 0) {
      refuse(`Legacy records are here, but catalog segments from these pending saves are missing: ${saves.map((save) => save.id).join(", ")}. Run check for the missing segments. If you meant to discard a save, run catalog discard-pending with its save ID.`);
    }
    refuse("Legacy records are here, but Git expects catalog segments that are missing. Restore a complete project layout before migrating.");
  }
  if (content.catalogExpectation && old.catalog?.problems.some((problem) => !problem.loss)) refuse("The catalog is incomplete. Run check and recover the affected segments before migrating.");
  const changes: MoveFile[] = [];
  const remove: { path: string; before: string }[] = [];
  const left = strays.map((file) => ({ path: file.path, reason: "This file is not a legacy record. It stays where it is." }));
  const output = (path: string, bytes: Uint8Array, before?: Uint8Array) => {
    safeTarget(root, path);
    if (!before && existsSync(safeTarget(root, path))) refuse(`${path} already exists. Move it aside if it is unrelated to Stemma.`);
    changes.push({ path, bytes, ...(before ? { before: sha256(before) } : {}) });
  };
  const drop = (file: SourceFile) => remove.push({ path: file.path, before: sha256(file.bytes!) });

  const records = new Map<string, JsonObject>();
  const invalid: string[] = [];
  const recordPaths = new Map<string, string>();
  for (const file of legacy) {
    const path = JSON.stringify(file.path);
    if (/[\x00-\x1f\x7f]/.test(file.path)) {
      invalid.push(`${path} contains a line break or other control character. Rename it without that character and commit the rename.`);
      continue;
    }
    if (file.path !== file.path.normalize("NFC")) {
      invalid.push(`${path} uses decomposed Unicode. Rename it using composed characters or ASCII and commit the rename.`);
      continue;
    }
    if (!file.bytes) {
      invalid.push(`${path} cannot be read as a regular file. Restore it or replace the link with a plain file.`);
      continue;
    }
    let text: string;
    let parsed: ReturnType<typeof parseJson>;
    try {
      text = decodeUtf8(file.bytes);
      parsed = parseJson(text);
    } catch {
      invalid.push(`${path} is not readable UTF-8 JSON.`);
      continue;
    }
    const body = parsed.value;
    if (parsed.forbidden.length || !isObject(body) || typeof body.id !== "string" || !body.id || typeof body.kind !== "string" || !body.kind) {
      invalid.push(`${path} needs a record with a kind and a nonempty ID and no forbidden fields.`);
      continue;
    }
    // Unknown fields survive the move and keep their original record finding.
    if (validateRecord(body, headPath(body)).problems.some((problem) => problem.reason === "record_invalid" && problem.code !== "unknown_field")) {
      invalid.push(`${path} does not hold a valid record. Run check for the record rules it breaks.`);
      continue;
    }
    if (lf(text) !== canonical(body)) {
      invalid.push(`${path} is not in canonical form. Run fmt on the file and commit it before migrating.`);
      continue;
    }
    const other = recordPaths.get(body.id);
    if (other) {
      invalid.push(`${path} and ${other} both name ${body.id}. Resolve the duplicate before migrating.`);
      continue;
    }
    records.set(body.id, body);
    recordPaths.set(body.id, path);
    drop(file);
  }
  if (invalid.length) refuse(`Fix these legacy records before migrating:\n${invalid.join("\n")}`);
  const history = content.catalogHistory;
  if (records.size > 0 && history && "unverifiable" in history) refuse("Catalog history is unavailable. Use a complete Git checkout.");
  const lost = !content.catalogExpectation && history && "loss" in history ? history.loss : [];
  const recovered = [];
  if (lost.length > 0) {
    if (content.catalogExpectation || records.size === 0) refuse("Recover the lost catalog segments with Git before migrating.");
    const blobs = readBlobs(root, lost.map((entry) => entry.blob));
    if (!blobs) return refuse("The earlier catalog segment blobs are unavailable.");
    const paths = new Set<string>();
    for (const entry of lost) {
      if (paths.has(entry.path)) continue;
      paths.add(entry.path);
      const bytes = blobs.get(entry.blob)!;
      const parsed = segmentLines(entry.path, bytes);
      if (parsed.problems.length || parsed.lines.some((line) => !records.has(line.id))) {
        refuse(`Earlier segment ${entry.path} contains damaged history or records missing from the legacy files. If a Git revert brought back the old layout, undo that revert first, then restore the missing segment from Git if needed. Run check to see any remaining catalog findings.`);
      }
      recovered.push(...parsed.lines);
      output(entry.path, bytes);
    }
  }
  const acknowledged = new Map<string, string[]>();
  const returning = [];
  if (records.size > 0 && history && "reverted" in history) {
    const earlier = new Set([...history.reverted.keys(), ...history.rolledBack ?? []]);
    const prior = historicalVersions(root, earlier, true);
    if (prior.length !== earlier.size) refuse("Earlier converted or reverted versions could not all be read from Git.");
    const recoveredLines = new Set(recovered.map((line) => line.line));
    for (const line of prior) {
      if (!records.has(line.id)) continue;
      if (history.reverted.has(line.line)) {
        const digests = acknowledged.get(line.id) ?? [];
        digests.push(line.digest);
        acknowledged.set(line.id, digests);
      } else if (!recoveredLines.has(line.line)) {
        returning.push(line);
      }
    }
  }
  try {
    for (const file of migrationSegments([...records.values()], recovered, returning, acknowledged)) output(file.path, encode(file.text));
  } catch (error) {
    return refuse(error instanceof Error ? error.message : "The records cannot be encoded as catalog segments.");
  }

  const files = new Map(content.sources.map((file) => [file.path, file]));
  const ignoredSources = new Set((origin?.head ? gitIgnored(root, [...files.keys()], false) : [])
    ?.map(({ path }) => path));
  for (const source of old.texts.values()) {
    const manifest = source.manifest.data!;
    const pages = Array.isArray(manifest.pages) ? manifest.pages.filter(isObject) : [];
    if (pages.length === 0 || pages.every((part) => part.file === "text.md")) continue;
    if (!source.usable) {
      left.push({ path: source.directory, reason: source.notHeld ? "Source text is not held." : "Source text is damaged." });
      continue;
    }
    if ([source.manifest.path, ...pages.map(({ file }) => `${source.directory}/${file}`)].some((path) => ignoredSources.has(path))) {
      left.push({ path: source.directory, reason: "Some source text files are kept out of Git." });
      continue;
    }
    const oldManifest = files.get(source.manifest.path)!;
    const front = splitFrontMatter(textOf(oldManifest));
    if ("problem" in front) return refuse(`${oldManifest.path} cannot be read as a source manifest.`);
    const parts = pages.map((entry) => {
      const original = files.get(`${source.directory}/${entry.file}`)!;
      const text = lf(textOf(original));
      if (fileDigest(text) !== entry.sha256) refuse(`${original.path} differs from its recorded digest.`);
      return { original, text, index: Number(entry.index), bytes: Buffer.byteLength(text) };
    });
    const marked = assembleMarkedText(parts);
    const sliced = readMarkedSlices(marked, parts);
    if ("problem" in sliced || parts.some((part, i) => part.text !== sliced.slices[i])) {
      refuse(`The new text does not reproduce every part of ${source.directory}.`);
    }
    output(`${source.directory}/text.md`, encode(marked));
    output(oldManifest.path, encode(serializeManifest({
      ...front.front, pages: pages.map((entry, i) => ({ ...entry, file: "text.md", bytes: parts[i]!.bytes })),
    }, front.body)), oldManifest.bytes);
    for (const part of parts) drop(part.original);
  }
  if (changes.some((file) => segmentHash(file.path))) {
    const existing = attributeBytes ? textOf({ path: ".gitattributes", bytes: attributeBytes }) : "";
    const rule = "catalog/seg-*.jsonl text eol=lf";
    if (!lf(existing).split("\n").includes(rule)) {
      output(".gitattributes", encode(`${existing}${existing && !existing.endsWith("\n") ? "\n" : ""}${rule}\n`), attributeBytes);
    }
  }
  if (changes.length > 0 && (!origin?.head || !state.available || state.commit !== origin.head || state.changed.length > 0)) {
    refuse(`Migration needs a committed, clean Git checkout. Commit or move these changes before listing the migration${state.changed.length ? ` (${state.changed.join(", ")})` : ""}.`);
  }

  if (changes.length > 0) {
    const additions = changes.filter((file) => !file.before).map((file) => file.path);
    checkMigrationIgnores(root, additions);
    checkMigrationSparseOutputs(root, additions);
    const originals = new Map([...remove, ...changes.flatMap((file) => file.before ? [{ path: file.path, before: file.before }] : [])]
      .map((file) => [file.path, file.before]));
    const index = catalogGit(root, ["ls-files", "--stage", "-z", "--", "records", "sources", ".gitattributes"]);
    if (index.status !== 0) refuse("Git could not list the committed inputs to migrate.");
    const objects = new Map<string, string>();
    for (const entry of index.stdout.toString().split("\0")) {
      const m = /^100(?:644|755) ([a-f0-9]+) 0\t([\s\S]+)$/.exec(entry);
      if (m && originals.has(m[2]!)) objects.set(m[2]!, m[1]!);
    }
    const committed = readBlobs(root, [...objects.values()]);
    for (const [path, before] of originals) {
      const blob = committed?.get(objects.get(path) ?? "");
      if (!blob || (sha256(blob) !== before && sha256(decodeUtf8(blob).replace(/\r?\n/g, "\r\n")) !== before
        && sha256(lf(decodeUtf8(blob))) !== before)) {
        refuse(`${path} does not match a committed file. Preserve it in Git before migrating.`);
      }
    }
  }

  const gone = new Set(remove.map((file) => file.path));
  function validate(staged: { path: string; bytes: Uint8Array }[]): void {
    const paths = new Map(staged.map((file) => [file.path, file]));
    const overlay = (held: SourceFile[], prefix: string) => [
      ...held.filter((file) => !gone.has(file.path) && !paths.has(file.path)),
      ...staged.filter((file) => file.path.startsWith(prefix)),
    ];
    const catalog = overlay(content.catalog ?? [], "catalog/");
    const preview: ProjectContent = {
      ...content, records: overlay(content.records, "records/"), sources: overlay(content.sources, "sources/"), catalog,
      ...(catalog.length ? { catalogExpectation: { paths: catalog.map((file) => file.path) } } : {}),
      // Pending output can be checked against the proposed tree. The existing
      // commit still reports its own losses until the author commits the repair.
      ...(history && "loss" in history ? { catalogHistory: { ...history, loss: [], resurrected: [] } } : {}),
    };
    const result = loadCorpus(preview);
    if (result.catalog?.problems.length || result.catalogRevert && "findings" in result.catalogRevert) {
      refuse("The staged catalog would have an incomplete or reverted version.");
    }
    for (const [id, body] of records) {
      const read = result.byId.get(id)?.data;
      if (!read || canonical(read) !== canonical(body)) refuse(`The staged catalog does not reproduce ${id}.`);
    }
    for (const [id, source] of old.texts) {
      const next = result.texts.get(id);
      if (!next || source.usable !== next.usable || source.notHeld !== next.notHeld
        || source.parts.length !== next.parts.length || source.parts.some((part, i) =>
          canonical([part.front, part.blocks]) !== canonical([next.parts[i]?.front, next.parts[i]?.blocks]))) {
        refuse(`The staged result does not reproduce source ${source.directory}.`);
      }
    }
  }
  if (changes.length > 0) validate(changes);
  const digest = sha256(canonical({
    origin: origin ?? {},
    inputs: [...content.records, ...content.sources, ...content.catalog ?? [], content.settings]
      .map((file) => [file.path, sha256(file.bytes!)]).sort(([a], [b]) => a! < b! ? -1 : a! > b! ? 1 : 0),
    changes: changes.map(({ path, before, bytes }) => ({ path, before, after: sha256(bytes) })),
    remove, left,
  }));
  return { digest, origin, changes, remove, left, validate };
}
