// The migration plan is bound to Git and to the bytes the reader will use.
import { existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  assembleMarkedText, canonical, CATALOG_PROJECT_FORMAT, decodeUtf8, fileDigest, headPath, isObject, loadCorpus, migrationSegments,
  parseJson, type JsonObject, type ProjectContent, type SourceFile, readMarkedSlices, segmentHash, segmentLines,
  serializeManifest, sha256, splitFrontMatter, validateRecord,
} from "@stemma/records";
import {
  catalogGit, checkAutoConvertDivergence, checkMigrationGitOperation, checkMigrationIgnores, checkMigrationSparseOutputs,
  gitIgnored, MigrationRefused, type MigrationRefusalCode, readBlobs,
} from "./catalog-git.ts";
import { historicalVersions } from "./catalog-history.ts";
import { listCatalogFiles, listFiles, readProject, safeTarget, writeProjectFile } from "./index.ts";
import { migrationReceipt, pendingOrigin, type PendingOrigin } from "./pending-catalog.ts";
import { assertWriteLock, MigrationStorageError, writeMigration } from "./staged.ts";
import { treeState } from "./tree-state.ts";

export { MigrationRefused, type MigrationRefusalCode } from "./catalog-git.ts";
interface MoveFile { path: string; bytes: Uint8Array; before?: string }
const refuse = (message: string, code: MigrationRefusalCode = "other"): never => { throw new MigrationRefused(message, code); };
const lf = (text: string) => text.replace(/\r\n/g, "\n");
const encode = (text: string) => new TextEncoder().encode(text);
const textOf = (file: SourceFile): string => {
  if (!file.bytes) return refuse(`${file.path} cannot be read as a regular file.`, "invalid_records");
  try {
    return decodeUtf8(file.bytes);
  } catch {
    return refuse(`${file.path} cannot be read as UTF-8.`, "invalid_records");
  }
};

const AUTO_CONVERT_NOTICE = ".stemma/auto-convert-notice.json";

/** Whether `root` lies inside a Git repository or linked worktree. */
export function hasGitCheckout(root: string): boolean {
  let at = realpathSync(root);
  for (;;) {
    if (existsSync(join(at, ".git"))) return true;
    const parent = dirname(at);
    if (parent === at) return false;
    at = parent;
  }
}

/** Fast check for legacy record files or legacy per-part source directories before inspecting Git. */
export function hasLegacyStorage(root: string): boolean {
  if (listFiles(root, "records").some((file) => file.path.endsWith(".json"))) return true;
  return listFiles(root, "sources").some((file) => /\/(?:pages|sections)\//.test(file.path));
}

function checkSparseInputs(root: string): void {
  const listed = catalogGit(root, ["ls-files", "-t", "-z", "--", "records/", "sources/", "catalog/", ".gitattributes", "stemma.json"]);
  if (listed.status !== 0) refuse("Git could not list the files needed for migration.", "sparse_checkout");
  const hidden = listed.stdout.toString().split("\0").filter((entry) => entry.startsWith("S "))
    .map((entry) => entry.slice(2))
    .filter((path) => (path === ".gitattributes" || path === "stemma.json" || segmentHash(path)
      || (path.startsWith("records/") && path.endsWith(".json") && !path.includes("/."))
      || /^sources\/[a-z0-9][a-z0-9-]{0,79}\/(?:source\.md|text\.md|(?:pages\/p|sections\/s)\d{4,}\.md)$/.test(path))
      && !existsSync(join(root, path)));
  if (hidden.length) refuse(`The sparse checkout hides files needed for migration: ${hidden.map((path) => JSON.stringify(path)).join(", ")}. Run git sparse-checkout disable to show them, then list the migration again.`, "sparse_checkout");
}

export function planMigration(root: string) {
  if (hasLegacyStorage(root)) checkMigrationGitOperation(root);
  const origin = pendingOrigin(root);
  if (origin?.head) checkSparseInputs(root);
  const content = readProject(root);
  const state = treeState(root);
  const legacy = content.records.filter((file) => file.path.endsWith(".json"));
  const strays = content.records.filter((file) => !file.path.endsWith(".json"));
  const attributes = safeTarget(root, ".gitattributes");
  const attributeBytes = existsSync(attributes) ? readFileSync(attributes) : undefined;
  const old = loadCorpus(content);
  if (!old.settings.data || old.settings.state !== "ok") refuse("stemma.json cannot be read.", "invalid_records");
  for (const file of [...strays, ...content.sources, ...content.catalog ?? []]) {
    if (!file.bytes) refuse(`${file.path} cannot be read as a regular file. Restore it or replace the link with a plain file.`, "invalid_records");
  }
  if (content.catalogExpectation && legacy.length > 0) {
    if (content.catalog?.length) refuse("Catalog segments and legacy record files are both present. Restore a complete project layout before migrating.", "mixed_layout");
    const saves = content.catalogSaves ?? [];
    if (saves.length > 0) {
      refuse(`Legacy records are here, but catalog segments from these pending saves are missing: ${saves.map((save) => save.id).join(", ")}. Run check for the missing segments. If you meant to discard a save, run catalog discard-pending with its save ID.`, "mixed_layout");
    }
    refuse("Legacy records are here, but Git expects catalog segments that are missing. Restore a complete project layout before migrating.", "mixed_layout");
  }
  if (content.catalogExpectation && old.catalog?.problems.some((problem) => !problem.loss)) refuse("The catalog is incomplete. Run check and recover the affected segments before migrating.", "catalog_incomplete");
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
  if (invalid.length) refuse(`Fix these legacy records before migrating:\n${invalid.join("\n")}`, "invalid_records");
  const history = content.catalogHistory;
  if (records.size > 0 && history && "unverifiable" in history) refuse("Catalog history is unavailable. Use a complete Git checkout.", "history_unavailable");
  const lost = !content.catalogExpectation && history && "loss" in history ? history.loss : [];
  const recovered = [];
  if (lost.length > 0) {
    if (content.catalogExpectation || records.size === 0) refuse("Recover the lost catalog segments with Git before migrating.", "catalog_incomplete");
    const blobs = readBlobs(root, lost.map((entry) => entry.blob));
    if (!blobs) return refuse("The earlier catalog segment blobs are unavailable.", "history_unavailable");
    const paths = new Set<string>();
    for (const entry of lost) {
      if (paths.has(entry.path)) continue;
      paths.add(entry.path);
      const bytes = blobs.get(entry.blob)!;
      const parsed = segmentLines(entry.path, bytes);
      if (parsed.problems.length || parsed.lines.some((line) => !records.has(line.id))) {
        refuse(`Earlier segment ${entry.path} contains damaged history or records missing from the legacy files. If a Git revert brought back the old layout, undo that revert first, then restore the missing segment from Git if needed. Run check to see any remaining catalog findings.`, "catalog_incomplete");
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
    if (prior.length !== earlier.size) refuse("Earlier converted or reverted versions could not all be read from Git.", "history_unavailable");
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
    return refuse(error instanceof Error ? error.message : "The records cannot be encoded as catalog segments.", "invalid_records");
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
    if ("problem" in front) return refuse(`${oldManifest.path} cannot be read as a source manifest.`, "invalid_records");
    const parts = pages.map((entry) => {
      const original = files.get(`${source.directory}/${entry.file}`)!;
      const text = lf(textOf(original));
      if (fileDigest(text) !== entry.sha256) refuse(`${original.path} differs from its recorded digest.`, "invalid_records");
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
  if (changes.length > 0 && Number(old.settings.data!.format) < CATALOG_PROJECT_FORMAT) {
    output("stemma.json", encode(canonical({ ...old.settings.data!, format: CATALOG_PROJECT_FORMAT })), content.settings.bytes);
  }
  if (changes.length > 0) {
    checkMigrationGitOperation(root);
    if (!origin?.head) {
      return refuse(
        `Migration needs a committed, clean Git checkout. Commit or move these changes before listing the migration${state.changed.length ? ` (${state.changed.join(", ")})` : ""}.`,
        hasGitCheckout(root) ? "uncommitted_changes" : "not_git",
      );
    }
    if (!origin.branch) {
      return refuse("HEAD is detached (not on a branch). Switch to or create a branch before migrating.", "detached_head");
    }
    const additions = changes.filter((file) => !file.before).map((file) => file.path);
    checkMigrationIgnores(root, additions);
    checkMigrationSparseOutputs(root, additions);
    if (!state.available || state.commit !== origin.head || state.changed.length > 0) {
      return refuse(
        `Migration needs a committed, clean Git checkout. Commit or move these changes before listing the migration${state.changed.length ? ` (${state.changed.join(", ")})` : ""}.`,
        "uncommitted_changes",
      );
    }
    const originals = new Map([...remove, ...changes.flatMap((file) => file.before ? [{ path: file.path, before: file.before }] : [])]
      .map((file) => [file.path, file.before]));
    const index = catalogGit(root, ["ls-files", "--stage", "-z", "--", "records", "sources", ".gitattributes", "stemma.json"]);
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
        refuse(`${path} does not match a committed file. Preserve it in Git before migrating.`, "uncommitted_changes");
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
      ...content,
      settings: paths.get("stemma.json") ?? content.settings,
      records: overlay(content.records, "records/"),
      sources: overlay(content.sources, "sources/"),
      catalog,
      ...(catalog.length ? { catalogExpectation: { paths: catalog.map((file) => file.path) } } : {}),
      // Pending output can be checked against the proposed tree. The existing
      // commit still reports its own losses until the author commits the repair.
      ...(history && "loss" in history ? { catalogHistory: { ...history, loss: [], resurrected: [] } } : {}),
    };
    const result = loadCorpus(preview);
    if (result.settings.state !== "ok") refuse("The staged stemma.json cannot be read.");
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
  // The digest binds the plan to the bytes on disk, not to the order the
  // filesystem enumerates them in. Git commands such as `sparse-checkout disable`
  // rewrite files and change directory entry order without changing a byte, so
  // every array folded into the digest is put in a stable order first.
  const byPathThenContent = (a: { path?: string }, b: { path?: string }): number => {
    const pa = a.path ?? "";
    const pb = b.path ?? "";
    if (pa !== pb) return pa < pb ? -1 : 1;
    const sa = JSON.stringify(a);
    const sb = JSON.stringify(b);
    return sa === sb ? 0 : sa < sb ? -1 : 1;
  };
  const digest = sha256(canonical({
    origin: origin ?? {},
    inputs: [...content.records, ...content.sources, ...content.catalog ?? [], content.settings]
      .map((file) => [file.path, sha256(file.bytes!)]).sort(([a], [b]) => a! < b! ? -1 : a! > b! ? 1 : 0),
    changes: changes.map(({ path, before, bytes }) => ({ path, before, after: sha256(bytes) })).sort(byPathThenContent),
    remove: [...remove].sort(byPathThenContent),
    left: [...left].sort(byPathThenContent),
  }));
  const previouslyReverted = !content.catalogExpectation && records.size > 0
    && Boolean(history && !("unverifiable" in history) && (history.reverted.size > 0 || (history.rolledBack?.size ?? 0) > 0));
  return { digest, origin, changes, remove, left, validate, previouslyReverted };
}

export type AutoConvertRefusalCode = MigrationRefusalCode | "previously_undone" | "not_writable";

export type AutoConvertResult =
  | { status: "not_needed" }
  | {
    status: "converted";
    add: string[];
    replace: string[];
    remove: string[];
    left: { path: string; reason: string }[];
    digest: string;
    settingsBumped?: { before: Uint8Array; after: Uint8Array };
  }
  | { status: "refused"; code: AutoConvertRefusalCode; message: string; notify: boolean };

interface AutoConvertNotice { worktree: string; head: string; code: AutoConvertRefusalCode }

function localConversionUndone(root: string, origin: PendingOrigin | undefined): boolean {
  const receipt = migrationReceipt(root);
  if (!receipt?.remove?.length || !origin) return false;
  const sameBranch = Boolean(origin.branch && receipt.origin.branch === origin.branch);
  const sameCommit = Boolean(origin.head && receipt.origin.head === origin.head);
  if (!sameBranch && !sameCommit) return false;
  return receipt.publish.some((file) => !existsSync(join(root, file.path)))
    && receipt.remove.some((file) => existsSync(join(root, file.path)));
}

function shouldNotifyRefusal(root: string, head: string, code: AutoConvertRefusalCode): boolean {
  const worktree = realpathSync.native(root);
  const noticePath = join(root, AUTO_CONVERT_NOTICE);
  try {
    const existing = JSON.parse(readFileSync(noticePath, "utf8")) as Partial<AutoConvertNotice>;
    if (existing.worktree === worktree && existing.head === head && (existing.code === code || code === "uncommitted_changes")) return false;
  } catch { /* First notice, or unreadable notice file. */ }
  try {
    // writeProjectFile replaces through a random temp file opened with `wx`,
    // so a link planted at the notice path is never followed.
    writeProjectFile(root, AUTO_CONVERT_NOTICE, `${JSON.stringify({ worktree, head, code })}\n`);
  } catch { /* Local notice tracking is advisory only. */ }
  return true;
}

function clearAutoConvertNotice(root: string): void {
  try {
    rmSync(join(root, AUTO_CONVERT_NOTICE), { force: true });
  } catch { /* Ignore cleanup failure on notice file. */ }
}

/**
 * Automatically convert an eligible old project using the exact same
 * `planMigration` and `writeMigration` path as `stemma migrate`. Must only be
 * called while holding the project write lock.
 */
export function autoConvertProject(root: string): AutoConvertResult {
  assertWriteLock(root, ".stemma/journal.json");
  if (!hasLegacyStorage(root)) return { status: "not_needed" };
  // An already-converted project with stray/conflicted legacy records (e.g. a
  // stopped rebase or older-Stemma write) is a mixed-layout problem, not an
  // eligible legacy checkout.
  if (listCatalogFiles(root).length > 0 && listFiles(root, "records").some((file) => file.path.endsWith(".json"))) {
    return { status: "not_needed" };
  }
  if (!hasGitCheckout(root)) {
    return { status: "refused", code: "not_git", message: "Migration needs a committed, clean Git checkout.", notify: false };
  }
  const origin = pendingOrigin(root);
  const head = origin?.head ?? "";
  if (localConversionUndone(root, origin)) {
    const message = "A previous storage conversion was undone on this worktree. Run `migrate --list` and `migrate --apply <digest>` when you are ready to convert again.";
    return { status: "refused", code: "previously_undone", message, notify: shouldNotifyRefusal(root, head, "previously_undone") };
  }
  const settingsPath = join(root, "stemma.json");
  const settingsBefore = existsSync(settingsPath) ? new Uint8Array(readFileSync(settingsPath)) : undefined;
  let plan: ReturnType<typeof planMigration>;
  try {
    checkMigrationGitOperation(root);
    if (origin?.head && origin.branch) checkAutoConvertDivergence(root, origin.branch, origin.head);
    plan = planMigration(root);
  } catch (error) {
    if (error instanceof MigrationRefused) {
      return { status: "refused", code: error.code, message: error.message, notify: shouldNotifyRefusal(root, head, error.code) };
    }
    throw error;
  }
  if (plan.changes.length === 0) {
    clearAutoConvertNotice(root);
    return { status: "not_needed" };
  }
  if (plan.previouslyReverted) {
    const message = "A previous storage conversion was reverted in Git. Run `migrate --list` and `migrate --apply <digest>` when you are ready to convert again.";
    return { status: "refused", code: "previously_undone", message, notify: shouldNotifyRefusal(root, plan.origin?.head ?? head, "previously_undone") };
  }
  try {
    writeMigration(root, { ...plan, origin: plan.origin! });
  } catch (error) {
    if (error instanceof MigrationStorageError && error.precheck) {
      const where = error.path ? ` (${error.path})` : "";
      const message = `Part of the project folder${where} is not writable, so conversion could not run. Make it writable before converting.`;
      return { status: "refused", code: "not_writable", message, notify: shouldNotifyRefusal(root, plan.origin?.head ?? head, "not_writable") };
    }
    throw error;
  }
  clearAutoConvertNotice(root);
  const add = plan.changes.filter((file) => !file.before).map((file) => file.path);
  const replace = plan.changes.filter((file) => file.before).map((file) => file.path);
  const remove = plan.remove.map((file) => file.path);
  const bumped = plan.changes.find((file) => file.path === "stemma.json");
  const settingsBumped = bumped && settingsBefore ? { before: settingsBefore, after: bumped.bytes } : undefined;
  return { status: "converted", add, replace, remove, left: plan.left, digest: plan.digest, ...(settingsBumped ? { settingsBumped } : {}) };
}
