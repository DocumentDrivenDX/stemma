// How far back a removed catalog line is checked (CONTRACT-001 Catalog).
// The selected commit's own tree must still hold every line that a reachable parent
// segment lost or replaced, unless an authorized revert removed it, left valid links,
// and no descendant of that revert in the selected history contains the line.
// A reverted line that is still in the selected tree is reported when a walk back
// through prev from a current head reaches it. The walk stops at a save whose
// after_revert names that line. Pending saves are not part of this check.
// A shallow history, or a blob the walk needs, is unverifiable.
import { canonical, isObject, parseJson, type CatalogLine, type CatalogRevertFinding, type CatalogLoss, linkProblem, currentHeads, revertedHeads, segmentHash, segmentLines, sha256, versionsById } from "@stemma/records";
import { catalogEntries, catalogGit as git, readBlobs } from "./catalog-git.ts";

const FULL_OID = "(?:[0-9a-f]{40}|[0-9a-f]{64})";

interface Touch { commit: string; removed: Map<string, string>; added: Map<string, string> }
interface Hist {
  demanded: Set<string>;
  excused: Map<string, Set<string>>;
  voided: Map<string, Set<string>>;
  reverted: Map<string, Set<string>>;
  rolledBack: Set<string>;
}

export type { CatalogRevertFinding as CatalogResurrection };
export type CatalogHistory = { unverifiable: true } | { loss: CatalogLoss[]; resurrected: CatalogRevertFinding[]; reverted: ReadonlyMap<string, Set<string>>; rolledBack: ReadonlySet<string> };
const NO_HISTORY: CatalogHistory = { loss: [], resurrected: [], reverted: new Map(), rolledBack: new Set() };

function lineSet(bytes: Buffer): Set<string> {
  const lines = new Set<string>();
  let start = 0;
  for (let end = bytes.indexOf(0x0a); end >= 0; end = bytes.indexOf(0x0a, start)) {
    if (end > start) lines.add(sha256(bytes.subarray(start, end)));
    start = end + 1;
  }
  // A complete row may have lost only its final LF. A torn JSON suffix is not a row.
  if (start < bytes.length) {
    const last = bytes.subarray(start);
    try {
      JSON.parse(last.toString("utf8"));
      lines.add(sha256(last));
    } catch { /* incomplete final row */ }
  }
  return lines;
}

function blobLines(root: string, shas: string[]): Map<string, Set<string>> | undefined {
  const blobs = readBlobs(root, shas);
  return blobs && new Map([...blobs].map(([sha, bytes]) => [sha, lineSet(bytes)]));
}

function headLines(root: string, entries: Map<string, string>): Set<string> | undefined {
  const blobs = blobLines(root, [...entries.values()]);
  if (!blobs) return undefined;
  const lines = new Set<string>();
  for (const set of blobs.values()) for (const line of set) lines.add(line);
  return lines;
}

/** Reuse immutable blob evidence across reverts in this read. Nothing is cached on disk. */
class HistoryTrees {
  private readonly bytes = new Map<string, Buffer>();
  private readonly raw = new Map<string, Set<string>>();
  private readonly parsed = new Map<string, ReturnType<typeof segmentLines>>();
  constructor(readonly root: string) {}

  private load(oids: string[]): boolean {
    const missing = oids.filter((oid) => !this.bytes.has(oid));
    const read = readBlobs(this.root, missing);
    if (!read) return false;
    for (const [oid, bytes] of read) this.bytes.set(oid, bytes);
    return true;
  }

  hashes(oids: string[]): Set<string> | undefined {
    if (!this.load(oids)) return undefined;
    const result = new Set<string>();
    for (const oid of oids) {
      let lines = this.raw.get(oid);
      if (!lines) {
        lines = lineSet(this.bytes.get(oid)!);
        this.raw.set(oid, lines);
      }
      for (const line of lines) result.add(line);
    }
    return result;
  }

  records(entries: Map<string, string>): { valid: boolean; lines: CatalogLine[] } | undefined {
    if (!this.load([...entries.values()])) return undefined;
    const lines: CatalogLine[] = [];
    let valid = true;
    for (const [path, oid] of entries) {
      const key = `${path}:${oid}`;
      let parsed = this.parsed.get(key);
      if (!parsed) {
        parsed = segmentLines(path, this.bytes.get(oid)!);
        this.parsed.set(key, parsed);
      }
      if (parsed.problems.length > 0) valid = false;
      for (const line of parsed.lines) lines.push(line);
    }
    return { valid, lines };
  }
}

function parseTouches(text: string): Touch[] {
  const byCommit = new Map<string, Touch>();
  const order: string[] = [];
  let current: Touch | undefined;
  for (const line of text.split("\n")) {
    if (line.startsWith("COMMIT ")) {
      const commit = line.slice(7);
      if (!commit) continue;
      const existing = byCommit.get(commit);
      if (existing) current = existing;
      else {
        current = { commit, removed: new Map(), added: new Map() };
        byCommit.set(commit, current);
        order.push(commit);
      }
      continue;
    }
    const match = /^:(\d+) (\d+) ([0-9a-f]+) ([0-9a-f]+) ([A-Z])\t(.+)$/.exec(line);
    if (!match || !current || !segmentHash(match[6]!)) continue;
    if (match[5] !== "A") current.removed.set(match[3]!, match[6]!);
    if (match[5] !== "D") current.added.set(match[6]!, match[4]!);
  }
  return order.map((commit) => byCommit.get(commit)!);
}

function parentsOf(root: string, commit: string): string[] | undefined {
  const listed = git(root, ["cat-file", "-p", commit]);
  if (listed.status !== 0) return undefined;
  const parents: string[] = [];
  for (const line of listed.stdout.toString().split("\n")) {
    if (line === "") break;
    if (line.startsWith("parent ")) parents.push(line.slice(7).trim());
  }
  return parents;
}

function commitBodies(root: string): Map<string, string> | undefined {
  const result = git(root, ["log", "--no-show-signature", "--format=%x1e%H%x1f%B", "HEAD"]);
  if (result.status !== 0) return undefined;
  const bodies = new Map<string, string>();
  for (const record of result.stdout.toString().split("\x1e")) {
    const tab = record.indexOf("\x1f");
    if (tab < 0) continue;
    const commit = record.slice(0, tab).replace(/^\n/, "").trim();
    if (commit) bodies.set(commit, record.slice(tab + 1));
  }
  return bodies;
}

function legacyRecords(root: string, commit: string): Map<string, string> | undefined {
  const listed = git(root, ["ls-tree", "-r", "-z", commit, "--", "records/"]);
  if (listed.status !== 0) return undefined;
  const files = new Map<string, string>();
  for (const entry of listed.stdout.toString().split("\0")) {
    const match = /^100(?:644|755) blob ([0-9a-f]+)\t([\s\S]+\.json)$/.exec(entry);
    if (match) files.set(match[2]!, match[1]!);
  }
  return files;
}

/** Identify the operations that carried the restored legacy records into the
 * catalog. A save included beside the conversion still counts as a revert. */
function conversionRollback(root: string, base: string, converted: string, revert: string, added: Map<string, string>, trees: HistoryTrees, earlier: ReadonlySet<string>): Set<string> {
  const none = new Set<string>();
  const old = legacyRecords(root, base);
  if (!old?.size || legacyRecords(root, converted)?.size !== 0) return none;
  const restored = legacyRecords(root, revert);
  if (restored?.size !== old.size || [...old].some(([path, oid]) => restored.get(path) !== oid)) return none;

  const blobs = readBlobs(root, [...old.values()]);
  const catalog = trees.records(added);
  if (!blobs || !catalog?.valid) return none;
  const groups = versionsById(catalog.lines);
  if ([...groups.values()].some((group) => linkProblem(group))) return none;
  const bodies = new Map<string, string>();
  for (const oid of old.values()) {
    try {
      const { value, forbidden } = parseJson(blobs.get(oid)!.toString("utf8"));
      if (forbidden.length || !isObject(value) || typeof value.id !== "string" || bodies.has(value.id)) return none;
      bodies.set(value.id, canonical(value));
    } catch { return none; }
  }
  const migrated = new Set<string>();
  for (const [id, body] of bodies) {
    const group = groups.get(id) ?? [];
    const previous = group.filter((line) => earlier.has(line.line));
    const earlierDigests = new Set(previous.map((line) => line.digest));
    const matches = group.filter((line) => canonical(line.body) === body);
    const carry = new Set(matches.filter((line) => !earlier.has(line.line)
      && line.prev.every((prev) => earlierDigests.has(prev))).map((line) => line.line));
    if (carry.size > 1 || (carry.size === 0 && !matches.some((line) => earlier.has(line.line)))) continue;
    for (const line of previous) migrated.add(line.line);
    for (const line of carry) migrated.add(line);
  }
  return migrated;
}

/**
 * Lines the reverted commit introduced relative to the parent it names.
 * Absence is excused only for those this revert itself removed, and only when
 * the revert left a catalog whose links still resolve. Git's revert text may
 * wrap. Both object IDs must be complete. A named mainline must be a parent of
 * the reverted commit. A message whose target was unreachable from the revert
 * contributes no evidence.
 */
function classifiedRevert(root: string, commit: string, body: string, trees: HistoryTrees, touches: Map<string, Touch>, earlier: ReadonlySet<string>): { introduced: string[]; excused: string[]; rollback?: Set<string> } | "no" | "unverifiable" {
  const match = new RegExp(`^This reverts commit (${FULL_OID})(?:,\\s+reversing\\s+changes made to\\s+(${FULL_OID}))?\\.$`, "m").exec(body);
  if (!match) return "no";
  const named = match[1]!;
  const reverted = git(root, ["rev-parse", "--verify", `${named}^{commit}`]).stdout.toString().trim();
  if (reverted !== named || git(root, ["merge-base", "--is-ancestor", reverted, commit]).status !== 0) return "no";
  const parents = parentsOf(root, reverted);
  const base = match[2] ?? parents?.[0] ?? "";
  if (!parents) return "unverifiable";
  if ((match[2] && !parents.includes(base)) || (parents.length > 1 && !match[2])) return "no";
  const added = touches.get(reverted)?.added;
  if (!added?.size) return { introduced: [], excused: [] };
  const candidate = trees.hashes([...added.values()]);
  const parentTree = base ? catalogEntries(root, base) : new Map<string, string>();
  if (!candidate || !parentTree) return "unverifiable";
  const before = trees.hashes([...parentTree.values()]);
  if (!before) return "unverifiable";
  const introduced = [...candidate].filter((line) => !before.has(line));

  const removals = touches.get(commit)!.removed;
  if (introduced.length === 0 || removals.size === 0) return { introduced, excused: [] };
  const prior = parentsOf(root, commit);
  if (!prior?.length) return "unverifiable";
  // A merge diff contains changes to every parent. Use its first parent's tree
  // when determining what this revert itself removed.
  const firstParent = prior.length > 1 ? catalogEntries(root, prior[0]!) : undefined;
  if (prior.length > 1 && !firstParent) return "unverifiable";
  const removed = trees.hashes([...(firstParent?.values() ?? removals.keys())]);
  const resultTree = catalogEntries(root, commit);
  if (!removed || !resultTree) return "unverifiable";
  const now = trees.hashes([...resultTree.values()]);
  const records = trees.records(resultTree);
  if (!now || !records) return "unverifiable";
  const valid = records.valid && [...versionsById(records.lines).values()].every((group) => !linkProblem(group));
  const excused = valid ? introduced.filter((line) => removed.has(line) && !now.has(line)) : [];
  if (base && parentTree.size === 0 && resultTree.size === 0 && introduced.length === excused.length) {
    const rollback = conversionRollback(root, base, reverted, commit, added, trees, earlier);
    if (rollback.size) return { introduced: introduced.filter((line) => !rollback.has(line)), excused, rollback };
  }
  return { introduced, excused };
}

function addMembers(map: Map<string, Set<string>>, key: string, members: Iterable<string>): void {
  let set = map.get(key);
  if (!set) map.set(key, set = new Set());
  for (const member of members) set.add(member);
}

function unionMaps(into: Map<string, Set<string>>, from: Map<string, Set<string>>): void {
  for (const [key, members] of from) addMembers(into, key, members);
}

/** Reverted lines present in HEAD that a current head still reaches. Empty when the catalog itself cannot be read. */
function resurrectedAt(tree: Map<string, string>, reverted: Map<string, Set<string>>, trees: HistoryTrees): CatalogRevertFinding[] | undefined {
  const records = trees.records(tree);
  if (!records) return undefined;
  return revertedHeads(records.lines, [...versionsById(records.lines).values()].filter((group) => !linkProblem(group)).flatMap(currentHeads), reverted);
}

function catalogTouches(root: string): Map<string, Touch> | undefined {
  const raw = git(root, ["log", "--no-show-signature", "--full-history", "-m", "--no-renames", "--relative", "--format=COMMIT %H",
    "--raw", "--no-abbrev", "HEAD", "--", "catalog"]);
  if (raw.status !== 0) return undefined;
  return new Map(parseTouches(raw.stdout.toString()).filter((touch) => touch.added.size || touch.removed.size)
    .map((touch) => [touch.commit, touch]));
}

/** Look up named historical catalog operations without opening each historical tree. */
export function historicalVersions(root: string, wanted: ReadonlySet<string>, byExactLine = false): CatalogLine[] {
  if (wanted.size === 0) return [];
  const touches = catalogTouches(root);
  if (!touches) return [];
  const names = new Map<string, string>();
  for (const touch of touches.values()) {
    for (const [path, oid] of touch.added) names.set(oid, path);
  }
  const blobs = readBlobs(root, [...names.keys()]);
  if (!blobs) return [];
  const found = new Map<string, CatalogLine>();
  for (const [oid, bytes] of blobs) {
    for (const line of segmentLines(names.get(oid)!, bytes).lines) {
      if (wanted.has(byExactLine ? line.line : line.digest)) found.set(line.digest, line);
    }
  }
  return [...found.values()];
}

/**
 * Loss is a line removed anywhere in HEAD's reachable history that the selected
 * tree no longer holds and that no authorized revert still excuses. A revert's
 * excuse ends once any descendant contains the line. Pending saves cannot fill
 * that gap. Without Git, or with a shallow clone, the check is unverifiable
 * once a catalog exists. A project that has never had a catalog is fine.
 */
export function catalogHistory(root: string, onDisk: boolean, tree: Map<string, string> | undefined): CatalogHistory {
  if (!tree) return onDisk ? { unverifiable: true } : NO_HISTORY;
  const touches = catalogTouches(root);
  if (!touches) return { unverifiable: true };
  const shallow = git(root, ["rev-parse", "--is-shallow-repository"]).stdout.toString().trim() === "true";
  if (shallow) return onDisk || touches.size > 0 || tree.size > 0 ? { unverifiable: true } : NO_HISTORY;
  if (touches.size === 0 && tree.size === 0) return NO_HISTORY;

  const rev = git(root, ["rev-list", "--reverse", "--topo-order", "--parents", "HEAD"]);
  if (rev.status !== 0) return { unverifiable: true };
  const commits = rev.stdout.toString().trim().split("\n").map((line) => {
    const [commit, ...parents] = line.split(" ");
    return { commit: commit!, parents };
  });
  const headId = commits.at(-1)!.commit;
  const blobs = blobLines(root, [...touches.values()].flatMap((touch) => [...touch.removed.keys()]));
  if (!blobs) return { unverifiable: true };
  const bodies = commitBodies(root);
  if (!bodies) return { unverifiable: true };
  const state = new Map<string, Hist>();
  const trees = new HistoryTrees(root);
  const removedAt = new Map<string, CatalogLoss>();

  const children = new Map<string, number>();
  for (const { parents } of commits) {
    for (const parent of parents) children.set(parent, (children.get(parent) ?? 0) + 1);
  }
  for (const { commit, parents } of commits) {
    const priorStates = parents.map((parent) => {
      const prior = state.get(parent)!;
      const left = children.get(parent)! - 1;
      if (left === 0) state.delete(parent);
      else children.set(parent, left);
      return prior;
    });
    const touch = touches.get(commit);
    // An ordinary commit on one branch contributes no new catalog evidence.
    if (!touch && priorStates.length === 1) {
      state.set(commit, priorStates[0]!);
      continue;
    }
    const demanded = new Set<string>();
    const excused = new Map<string, Set<string>>();
    const voided = new Map<string, Set<string>>();
    const reverted = new Map<string, Set<string>>();
    const rolledBack = new Set<string>();
    for (const prior of priorStates) {
      for (const line of prior.demanded) demanded.add(line);
      unionMaps(excused, prior.excused);
      unionMaps(voided, prior.voided);
      unionMaps(reverted, prior.reverted);
      for (const line of prior.rolledBack) rolledBack.add(line);
    }
    if (touch) {
      for (const [blob, path] of touch.removed) {
        const lines = blobs.get(blob);
        if (!lines) return { unverifiable: true };
        for (const line of lines) {
          demanded.add(line);
          if (!removedAt.has(line)) removedAt.set(line, { line, path, commit, blob });
        }
      }
    }
    // An excuse can be voided only when a descendant adds a segment containing the line.
    // A commit with no catalog additions cannot return a line absent from all its parents.
    if (excused.size > 0 && touch?.added.size) {
      const added = blobLines(root, [...touch.added.values()]);
      if (!added) return { unverifiable: true };
      for (const lines of added.values()) for (const line of lines) {
        for (const revert of excused.get(line) ?? []) addMembers(voided, line, [revert]);
      }
    }
    const found = touch ? classifiedRevert(root, commit, bodies.get(commit) ?? "", trees, touches, rolledBack) : "no";
    if (found === "unverifiable") return { unverifiable: true };
    if (found !== "no") {
      for (const line of found.introduced) addMembers(reverted, line, [commit]);
      for (const line of found.excused) addMembers(excused, line, [commit]);
      for (const line of found.rollback ?? []) rolledBack.add(line);
    }
    state.set(commit, { demanded, excused, voided, reverted, rolledBack });
  }

  const atHead = state.get(headId) ?? { demanded: new Set<string>(), excused: new Map(), voided: new Map(), reverted: new Map(), rolledBack: new Set<string>() };
  const present = headLines(root, tree);
  if (!present) return { unverifiable: true };
  const stillExcused = (line: string): boolean => {
    const reverts = atHead.excused.get(line);
    if (!reverts) return false;
    const gone = atHead.voided.get(line);
    for (const revert of reverts) if (!gone?.has(revert)) return true;
    return false;
  };
  const loss = [...atHead.demanded].filter((line) => !present.has(line) && !stillExcused(line)).sort()
    .map((line) => removedAt.get(line)!);
  const lostBlobs = readBlobs(root, loss.map((entry) => entry.blob));
  if (!lostBlobs) return { unverifiable: true };
  const lostByBlob = new Map<string, Map<string, string>>();
  for (const entry of loss) {
    let ids = lostByBlob.get(entry.blob);
    if (!ids) {
      ids = new Map(segmentLines(entry.path, lostBlobs.get(entry.blob)!).lines.map((line) => [line.line, line.id]));
      lostByBlob.set(entry.blob, ids);
    }
    const id = ids.get(entry.line);
    if (id !== undefined) entry.id = id;
  }
  const resurrected = atHead.reverted.size > 0 ? resurrectedAt(tree, atHead.reverted, trees) : [];
  if (!resurrected) return { unverifiable: true };
  return { loss, resurrected, reverted: atHead.reverted, rolledBack: atHead.rolledBack };
}
