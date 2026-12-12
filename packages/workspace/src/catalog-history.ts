// How far back a removed catalog line is checked (CONTRACT-001 Catalog).
// The selected commit's own tree must still hold every line that a reachable parent
// segment lost or replaced, unless an authorized revert removed it, left valid links,
// and no descendant of that revert in the selected history contains the line.
// A reverted line that is still in the selected tree is reported when a walk back
// through prev from a current head reaches it. The walk stops at a save whose
// after_revert names that line. Pending saves are not part of this check.
// A shallow history, or a blob the walk needs, is unverifiable.
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type CatalogLine, type CatalogRevertFinding, linkProblem, segmentLines, sha256 } from "@stemma/records";

const CACHE = ".stemma/catalog-history.json";
const CACHE_VERSION = 3;
const FULL_OID = "(?:[0-9a-f]{40}|[0-9a-f]{64})";

interface Evidence {
  demanded: string[];
  excused: [string, string][];
  voided: [string, string][];
  reverted: [string, string][];
}
interface CacheFile { version: number; commits: Record<string, Evidence> }
interface Touch { commit: string; parents: string[]; subject: string; removed: string[] }
interface Hist {
  demanded: Set<string>;
  excused: Map<string, Set<string>>;
  voided: Map<string, Set<string>>;
  reverted: Map<string, Set<string>>;
}

export type { CatalogRevertFinding as CatalogResurrection };
export type CatalogHistory = { ok: true } | { unverifiable: true } | { loss: string[]; resurrected: CatalogRevertFinding[] };

function git(root: string, args: string[], input?: Buffer | string): { status: number | null; stdout: Buffer } {
  const result = spawnSync("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "-C", root, ...args], {
    input, maxBuffer: 256 * 1024 * 1024,
  });
  return { status: result.status, stdout: Buffer.isBuffer(result.stdout) ? result.stdout : Buffer.alloc(0) };
}

function ownRepo(root: string): boolean {
  try {
    const project = realpathSync(root);
    const top = git(project, ["rev-parse", "--show-toplevel"]);
    return top.status === 0;
  } catch {
    return false;
  }
}

function lineSet(bytes: Buffer): Set<string> | undefined {
  if (bytes.length === 0 || bytes[bytes.length - 1] !== 0x0a) return undefined;
  const rows = bytes.subarray(0, -1).toString("utf8").split("\n");
  if (rows.some((row) => row === "")) return undefined;
  return new Set(rows.map((row) => sha256(row)));
}

function readBlobs(root: string, shas: string[]): Map<string, Buffer> | undefined {
  const unique = [...new Set(shas)];
  const found = new Map<string, Buffer>();
  if (unique.length === 0) return found;
  const result = git(root, ["cat-file", "--batch"], Buffer.from(unique.map((sha) => `${sha}\n`).join("")));
  if (result.status !== 0) return undefined;
  let offset = 0;
  const bytes = result.stdout;
  for (const sha of unique) {
    const headerEnd = bytes.indexOf(0x0a, offset);
    if (headerEnd < 0) return undefined;
    const header = bytes.subarray(offset, headerEnd).toString();
    offset = headerEnd + 1;
    if (header.endsWith(" missing")) return undefined;
    const size = Number(header.split(" ")[2]);
    if (!Number.isInteger(size) || offset + size > bytes.length) return undefined;
    found.set(sha, Buffer.from(bytes.subarray(offset, offset + size)));
    offset += size + 1;
  }
  return found;
}

function blobLines(root: string, shas: string[]): Map<string, Set<string>> | undefined {
  const blobs = readBlobs(root, shas);
  if (!blobs) return undefined;
  const found = new Map<string, Set<string>>();
  for (const [sha, bytes] of blobs) {
    const lines = lineSet(bytes);
    if (!lines) return undefined;
    found.set(sha, lines);
  }
  return found;
}

function catalogEntries(root: string, commit: string): { path: string; sha: string }[] | undefined {
  const listed = git(root, ["ls-tree", "-r", "-z", commit, "--", "catalog"]);
  if (listed.status !== 0) return undefined;
  return listed.stdout.toString().split("\0").filter(Boolean).flatMap((entry) => {
    const tab = entry.indexOf("\t");
    const path = tab >= 0 ? entry.slice(tab + 1) : "";
    const sha = entry.split(/\s+/)[2];
    return sha && path.startsWith("catalog/seg-") ? [{ path, sha }] : [];
  });
}

function headLines(root: string): Set<string> | undefined {
  const entries = catalogEntries(root, "HEAD");
  if (!entries) return undefined;
  const blobs = blobLines(root, entries.map((entry) => entry.sha));
  if (!blobs) return undefined;
  const lines = new Set<string>();
  for (const set of blobs.values()) for (const line of set) lines.add(line);
  return lines;
}

/** Undefined when a blob is missing. A parse or link problem is false: the revert did not leave valid links. */
function linksValid(root: string, commit: string): boolean | undefined {
  const entries = catalogEntries(root, commit);
  if (!entries) return undefined;
  const blobs = readBlobs(root, entries.map((entry) => entry.sha));
  if (!blobs) return undefined;
  const lines: CatalogLine[] = [];
  for (const entry of entries) {
    const parsed = segmentLines(entry.path, blobs.get(entry.sha)!);
    if (parsed.problem) return false;
    lines.push(...parsed.lines);
  }
  return linkProblem(lines) === undefined;
}

function parseTouches(text: string): Touch[] {
  const byCommit = new Map<string, Touch>();
  const order: string[] = [];
  let current: Touch | undefined;
  for (const line of text.split("\n")) {
    if (line.startsWith("COMMIT ")) {
      const [commit, parents, subject] = line.slice(7).split("\x1f");
      if (!commit) continue;
      const existing = byCommit.get(commit);
      if (existing) current = existing;
      else {
        current = { commit, parents: parents ? parents.split(" ").filter(Boolean) : [], subject: subject ?? "", removed: [] };
        byCommit.set(commit, current);
        order.push(commit);
      }
      continue;
    }
    const match = /^:(\d+) (\d+) ([0-9a-f]+) ([0-9a-f]+) ([A-Z][0-9]*)\t/.exec(line);
    if (!match || !current) continue;
    const oldBlob = match[3]!;
    const status = match[5]!;
    if (/^0+$/.test(oldBlob) || status.startsWith("A")) continue;
    current.removed.push(oldBlob);
  }
  return order.map((commit) => byCommit.get(commit)!);
}

function commitLines(root: string, commit: string, cache: Map<string, Set<string>>): Set<string> | undefined {
  const hit = cache.get(commit);
  if (hit) return hit;
  const entries = catalogEntries(root, commit);
  if (!entries) return undefined;
  const blobs = blobLines(root, entries.map((entry) => entry.sha));
  if (!blobs) return undefined;
  const lines = new Set<string>();
  for (const set of blobs.values()) for (const line of set) lines.add(line);
  cache.set(commit, lines);
  return lines;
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
  const result = git(root, ["log", "--format=%x1e%H%x1f%B", "HEAD"]);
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

/**
 * Lines the reverted commit introduced relative to the parent it names.
 * Absence is excused only for those this revert itself removed, and only when
 * the revert left a catalog whose links still resolve. Git's revert text may
 * wrap. Both object IDs must be complete. A named mainline must be a parent of
 * the reverted commit. A matching message that cannot be verified is unverifiable.
 * A message that does not match is not a revert.
 */
function classifiedRevert(root: string, commit: string, body: string, linesAt: Map<string, Set<string>>): { introduced: string[]; excused: string[] } | "no" | "unverifiable" {
  const match = new RegExp(`Thisrevertscommit(${FULL_OID})(?:,reversingchangesmadeto(${FULL_OID}))?`).exec(body.replace(/\s+/g, ""));
  if (!match) return "no";
  const named = match[1]!;
  const reverted = git(root, ["rev-parse", "--verify", `${named}^{commit}`]).stdout.toString().trim();
  if (reverted !== named || git(root, ["merge-base", "--is-ancestor", reverted, "HEAD"]).status !== 0) return "unverifiable";
  const parents = parentsOf(root, reverted);
  const base = match[2] ?? parents?.[0] ?? "";
  if (!parents || !parents.includes(base) || git(root, ["merge-base", "--is-ancestor", base, "HEAD"]).status !== 0) return "unverifiable";
  const after = commitLines(root, reverted, linesAt);
  const before = commitLines(root, base, linesAt);
  const now = commitLines(root, commit, linesAt);
  if (!after || !before || !now) return "unverifiable";
  const introduced = [...after].filter((line) => !before.has(line));
  const valid = linksValid(root, commit);
  if (valid === undefined) return "unverifiable";
  const excused = valid ? introduced.filter((line) => !now.has(line)) : [];
  return { introduced, excused };
}

function readCache(root: string): Record<string, Evidence> {
  try {
    const value = JSON.parse(readFileSync(join(root, CACHE), "utf8")) as CacheFile;
    return value.version === CACHE_VERSION && value.commits ? value.commits : {};
  } catch {
    return {};
  }
}

function writeCache(root: string, commits: Record<string, Evidence>): void {
  const path = join(root, CACHE);
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify({ version: CACHE_VERSION, commits })}\n`);
  renameSync(temporary, path);
}

function addMembers(map: Map<string, Set<string>>, key: string, members: Iterable<string>): void {
  let set = map.get(key);
  if (!set) map.set(key, set = new Set());
  for (const member of members) set.add(member);
}

function unionMaps(into: Map<string, Set<string>>, from: Map<string, Set<string>>): void {
  for (const [key, members] of from) addMembers(into, key, members);
}

function pairsOf(map: Map<string, Set<string>>): [string, string][] {
  const pairs: [string, string][] = [];
  for (const [key, members] of map) for (const member of members) pairs.push([key, member]);
  return pairs.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0);
}

function mapOf(pairs: [string, string][] | undefined): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const [key, member] of pairs ?? []) addMembers(map, key, [member]);
  return map;
}

function sets(entry: Evidence): Hist {
  return { demanded: new Set(entry.demanded ?? []), excused: mapOf(entry.excused), voided: mapOf(entry.voided), reverted: mapOf(entry.reverted) };
}

function evidenceOf(hist: Hist): Evidence {
  return { demanded: [...hist.demanded].sort(), excused: pairsOf(hist.excused), voided: pairsOf(hist.voided), reverted: pairsOf(hist.reverted) };
}

function reaches(start: string, target: string, byDigest: Map<string, CatalogLine>): boolean {
  const seen = new Set<string>();
  const stack = [start];
  while (stack.length > 0) {
    const digest = stack.pop()!;
    if (seen.has(digest)) continue;
    seen.add(digest);
    const line = byDigest.get(digest);
    if (!line) return false;
    if (line.after.includes(target)) continue;
    if (digest === target) return true;
    for (const prev of line.prev) stack.push(prev);
  }
  return false;
}

/** Reverted lines present in HEAD that a current head still reaches. Empty when the catalog itself cannot be read. */
function resurrectedAt(root: string, reverted: Map<string, Set<string>>, present: Set<string>): CatalogRevertFinding[] | undefined {
  const entries = catalogEntries(root, "HEAD");
  if (!entries) return undefined;
  const blobs = readBlobs(root, entries.map((entry) => entry.sha));
  if (!blobs) return undefined;
  const lines: CatalogLine[] = [];
  for (const entry of entries) {
    const parsed = segmentLines(entry.path, blobs.get(entry.sha)!);
    if (parsed.problem) return [];
    lines.push(...parsed.lines);
  }
  if (linkProblem(lines)) return [];
  const byDigest = new Map<string, CatalogLine>();
  const paths = new Map<string, string[]>();
  const byId = new Map<string, CatalogLine[]>();
  for (const line of lines) {
    if (!byDigest.has(line.digest)) byDigest.set(line.digest, line);
    const at = paths.get(line.digest) ?? [];
    at.push(line.path);
    paths.set(line.digest, at);
    const group = byId.get(line.id) ?? [];
    group.push(line);
    byId.set(line.id, group);
  }
  const headsOfId = (id: string): CatalogLine[] => {
    const known = new Map<string, CatalogLine>();
    for (const line of byId.get(id) ?? []) if (!known.has(line.digest)) known.set(line.digest, line);
    const superseded = new Set([...known.values()].flatMap((line) => line.prev));
    return [...known.values()].filter((line) => !superseded.has(line.digest));
  };
  const findings: CatalogRevertFinding[] = [];
  const seenLine = new Map<string, CatalogLine>();
  for (const line of lines) if (!seenLine.has(line.line)) seenLine.set(line.line, line);
  for (const [raw, reverts] of reverted) {
    if (!present.has(raw)) continue;
    const sample = seenLine.get(raw);
    if (!sample) continue;
    const location = [...new Set(paths.get(sample.digest) ?? [])].sort()[0] ?? sample.path;
    for (const head of headsOfId(sample.id)) {
      if (!reaches(head.digest, sample.digest, byDigest)) continue;
      for (const revert of reverts) findings.push({ digest: sample.digest, line: raw, id: sample.id, head: head.digest, path: location, revert });
    }
  }
  findings.sort((a, b) => a.line < b.line ? -1 : a.line > b.line ? 1 : a.head < b.head ? -1 : a.head > b.head ? 1 : a.revert < b.revert ? -1 : a.revert > b.revert ? 1 : 0);
  return findings;
}

/**
 * Loss is a line removed anywhere in HEAD's reachable history that the selected
 * tree no longer holds and that no authorized revert still excuses. A revert's
 * excuse ends once any descendant contains the line. Pending saves cannot fill
 * that gap. Without Git, or with a shallow clone, the check is unverifiable
 * once a catalog exists. A project that has never had a catalog is fine.
 */
export function catalogHistory(root: string): CatalogHistory {
  let onDisk = false;
  try {
    onDisk = readdirSync(join(root, "catalog")).some((name) => /^seg-[0-9a-f]{64}\.jsonl$/.test(name));
  } catch { /* no catalog directory */ }
  if (!ownRepo(root)) return onDisk ? { unverifiable: true } : { ok: true };
  const head = git(root, ["rev-parse", "--verify", "HEAD"]);
  if (head.status !== 0) return onDisk ? { unverifiable: true } : { ok: true };
  const shallow = git(root, ["rev-parse", "--is-shallow-repository"]).stdout.toString().trim() === "true";
  const touched = git(root, ["log", "-1", "--pretty=format:%H", "HEAD", "--", "catalog"]).stdout.toString().trim() !== "";
  if (shallow) return onDisk || touched ? { unverifiable: true } : { ok: true };
  if (!touched) return { ok: true };

  const headId = head.stdout.toString().trim();
  const cache = readCache(root);
  const rev = git(root, ["rev-list", "--reverse", "--topo-order", "--parents", "HEAD"]).stdout.toString();
  const commits = rev.split("\n").filter(Boolean).map((line) => {
    const [commit, ...parents] = line.split(" ");
    return { commit: commit!, parents };
  });
  const raw = git(root, ["log", "--reverse", "--topo-order", "--pretty=format:COMMIT %H%x1f%P%x1f%s", "--raw", "--no-abbrev", "-m", "HEAD", "--", "catalog"]);
  if (raw.status !== 0) return { unverifiable: true };
  const touches = new Map(parseTouches(raw.stdout.toString()).map((touch) => [touch.commit, touch]));
  const blobs = blobLines(root, [...touches.values()].flatMap((touch) => touch.removed));
  if (!blobs) return { unverifiable: true };
  const bodies = commitBodies(root);
  if (!bodies) return { unverifiable: true };
  const linesAt = new Map<string, Set<string>>();
  const state = new Map<string, Hist>();

  for (const { commit, parents } of commits) {
    const cached = cache[commit];
    if (cached && parents.every((parent) => state.has(parent) || cache[parent])) {
      for (const parent of parents) if (!state.has(parent) && cache[parent]) state.set(parent, sets(cache[parent]!));
      state.set(commit, sets(cached));
      continue;
    }
    const demanded = new Set<string>();
    const excused = new Map<string, Set<string>>();
    const voided = new Map<string, Set<string>>();
    const reverted = new Map<string, Set<string>>();
    for (const parent of parents) {
      const prior = state.get(parent);
      if (!prior) continue;
      for (const line of prior.demanded) demanded.add(line);
      unionMaps(excused, prior.excused);
      unionMaps(voided, prior.voided);
      unionMaps(reverted, prior.reverted);
    }
    const touch = touches.get(commit);
    if (touch) {
      for (const blob of touch.removed) {
        const lines = blobs.get(blob);
        if (!lines) return { unverifiable: true };
        for (const line of lines) demanded.add(line);
      }
    }
    const now = commitLines(root, commit, linesAt);
    if (!now) return { unverifiable: true };
    for (const [line, reverts] of excused) {
      if (!now.has(line)) continue;
      for (const revert of reverts) if (revert !== commit) addMembers(voided, line, [revert]);
    }
    const found = classifiedRevert(root, commit, bodies.get(commit) ?? "", linesAt);
    if (found === "unverifiable") return { unverifiable: true };
    if (found !== "no") {
      for (const line of found.introduced) addMembers(reverted, line, [commit]);
      for (const line of found.excused) addMembers(excused, line, [commit]);
    }
    const hist = { demanded, excused, voided, reverted };
    state.set(commit, hist);
    cache[commit] = evidenceOf(hist);
  }

  try {
    writeCache(root, cache);
  } catch {
    // The check stands without the cache. The next read walks again.
  }
  const atHead = state.get(headId) ?? { demanded: new Set<string>(), excused: new Map(), voided: new Map(), reverted: new Map() };
  const present = headLines(root);
  if (!present) return { unverifiable: true };
  const stillExcused = (line: string): boolean => {
    const reverts = atHead.excused.get(line);
    if (!reverts) return false;
    const gone = atHead.voided.get(line);
    for (const revert of reverts) if (!gone?.has(revert)) return true;
    return false;
  };
  const loss = [...atHead.demanded].filter((line) => !present.has(line) && !stillExcused(line)).sort();
  const resurrected = resurrectedAt(root, atHead.reverted, present);
  if (!resurrected) return { unverifiable: true };
  return loss.length === 0 && resurrected.length === 0 ? { ok: true } : { loss, resurrected };
}
