// `ingest` (CONTRACT-002 B; PRD Core Pipeline, stages 1 and 2): capture what a
// plan lists, then for every upstream record find its original, convert it again
// and compare, make the lookups that are listed and missing, and check. Run
// again at any time; it adds only what is missing or out of date.
import { dirname, resolve } from "node:path";
import {
  assertValid, capturedTitle, checkRepositoryName, currentRun, InvalidInput, recordedValue, sourceIdOf, LIMITS, printable, reconversions, repositoryFile, type RepositoryName, type Resolver, RESOLVERS,
  resolverFor, sameRepositoryFile,
} from "@stemma/core";
import {
  canonical, type Corpus, isObject, isRetired, isVersionPath, type JsonObject, KINDS, parseJson, rawAddressProblem, readVersion, RECORD_SCHEMA, recordPath, versionWords,
} from "@stemma/records";
import {
  cacheOriginal, FetchRefused, fetchBytes, findOriginal, mediaType, type Original, randomToken, readOriginal, repositoryOriginal, writeProjectFile,
} from "@stemma/workspace";
import { createHash } from "node:crypto";
import { pageDatesIn, pageDateWords } from "@stemma/extract";
import { CommandError, namedFile, namedPath, openCorpus, type Options, requireActor, requireProject, tools, usageError, USER_AGENT } from "./context.ts";
import { fetchOriginal, type Other, privateLabels } from "./locate.ts";
import { restoreText } from "./restore.ts";
import { convertAndWrite, heldAs, lookUp, reconvert, repositoryLines, repositoryOf, type SourceVersion } from "./sources.ts";

const list = (value: unknown): JsonObject[] => (Array.isArray(value) ? value.filter(isObject) : []);
const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const active = (corpus: Corpus, kind: string) => corpus.records.filter((f) => f.state === "ok" && f.data?.kind === kind && !isRetired(f.data));

function planEntries(options: Options, root: string): { entries: JsonObject[]; base: string } {
  if (!options.plan) return { entries: [], base: root };
  const path = namedPath(root, options.plan);
  const bytes = namedFile(root, options.plan, LIMITS.page_map_bytes)!;
  let value;
  try {
    value = parseJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes)).value;
  } catch {
    throw new InvalidInput("The plan is not readable JSON.");
  }
  if (!isObject(value) || !Array.isArray(value.captures)) throw new InvalidInput('A plan is an object with a "captures" list.');
  return { entries: list(value.captures), base: dirname(path) };
}

const asOriginal = (bytes: Uint8Array, name: string): Original => {
  const type = mediaType(bytes, name);
  if (!type) throw new InvalidInput(`What was fetched from ${name} is not a kind of file Stemma reads.`);
  return { bytes, sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length, media_type: type };
};

/** A plan entry's `repository_file`: which file of which repository the author says it is. */
function planRepository(entry: JsonObject, label: string): RepositoryName | undefined {
  if (entry.repository_file === undefined) return undefined;
  const held = isObject(entry.repository_file) ? entry.repository_file : {};
  const [repository, commit, path] = [text(held.repository), text(held.commit), text(held.path)];
  if (repository === undefined || commit === undefined || path === undefined) {
    throw usageError(`Plan entry ${label}: repository_file is an object with "repository", "commit" and "path".`);
  }
  try {
    checkRepositoryName({ repository, commit, path });
  } catch (error) {
    if (!(error instanceof InvalidInput)) throw error;
    throw new CommandError(5, "invalid_input", `Plan entry ${label}: ${error.message} Nothing was written for it; what ingest wrote before it stays.`);
  }
  return { repository, commit, path };
}

/** What a raw address gave is taken for the file only if it was not led elsewhere, and is not a page about it. */
function refuseUnlessRaw(response: { bytes: Uint8Array; url: string }, file: RepositoryName): void {
  const problem = rawAddressProblem(response.url, file);
  if (problem) throw new FetchRefused(`The address led to ${printable(response.url)}. ${problem}`);
  const type = mediaType(response.bytes, file.path);
  if ((type === "text/html" || type === "application/xhtml+xml") && !/\.(x?html?|svg)$/i.test(file.path)) {
    throw new FetchRefused("The address gave a web page, and the file's name is not that of one, so it was not taken for the file.");
  }
}

/** A file that cannot be converted stops ingest. What it finished before that file is whole, and stays. */
const during = <T>(work: Promise<T>): Promise<T> => work.catch((error) => {
  if (!(error instanceof InvalidInput)) throw error;
  throw new CommandError(5, "invalid_input", `${error.message} No source file or record was written for it; what ingest wrote before it stays.`);
});

export async function ingest(options: Options, check: (options: Options) => number | Promise<number>): Promise<number> {
  const actor = requireActor(options, "ingest records who ran it");
  const root = requireProject(options);
  const places = (options.originals ?? []).map((p) => namedPath(root, p));
  // FEAT-002 PIP-03: by default one line per source and a summary; --full prints each stage's lines as they come.
  const full = options.full === true;
  const say = (line: string) => {
    if (options.format === "text") process.stdout.write(`${line}\n`);
  };
  /** A stage's heading or total: printed where it happens with --full, and in the summary otherwise. */
  const totals: string[] = [];
  const total = (line: string) => (full ? say(line) : totals.push(line));
  const heading = (line: string) => full && say(line);
  /** What was done for one source. `brief` is its part of the source's one line; null leaves it to --full. */
  const bySource = new Map<string, string[]>();
  const about = (label: string, detail: string, brief: string | null = detail) => {
    if (full) return say(`  ${label}: ${detail}`);
    const said = bySource.get(label) ?? [];
    if (brief !== null) said.push(brief);
    bySource.set(label, said);
  };
  /** A part of a source's one line that --full does not print. */
  const brief = (label: string, line: string) => full || about(label, line);
  const unversioned: string[] = [];
  const { entries: given, base } = planEntries(options, root);
  // A plan names each source by its ID or a citation key (FEAT-002 ITR-05). All are resolved before anything is captured.
  const named = openCorpus(root);
  const entries = given.map((entry, n): JsonObject & { source: string } => {
    const source = text(entry.source);
    if (!source) throw usageError(`Plan entry ${n + 1} names no source.`);
    try {
      return { ...entry, source: sourceIdOf(named, source) };
    } catch (error) {
      if (!(error instanceof InvalidInput)) throw error;
      throw usageError(`Plan entry ${n + 1}: ${error.message}`);
    }
  });

  heading("== 1. Capture");
  for (const entry of entries) {
    const corpus = openCorpus(root);
    const source = entry.source;
    const record = corpus.byId.get(source)!.data!;
    const label = String(record.citation_key ?? source);
    const url = text(entry.url);
    const upstreams = active(corpus, "upstream").filter((u) => u.data!.source === source);
    if (url && upstreams.some((u) => u.data!.url === url)) continue;
    const versionPath = text(entry.version_path);
    if (versionPath !== undefined && !isVersionPath(versionPath)) {
      throw usageError(`Plan entry ${label}: version_path is an address with {version} standing for one whole step of its path, such as https://docs.example.org/engine/{version}/.`);
    }
    let original: Original;
    let retrieved = text(entry.retrieved_at);
    const file = text(entry.file);
    // The addresses the original came from: the one asked and, where it was fetched, the one that answered.
    const cameFrom = url ? [url] : [];
    const repository = planRepository(entry, label);
    // A repository file's address is fetched again later, so only its raw address at the commit is ever recorded.
    const wrongAddress = repository && url ? rawAddressProblem(url, repository) : undefined;
    if (wrongAddress) {
      about(label, `${printable(wrongAddress)} Nothing was asked and nothing was captured.`);
      continue;
    }
    if (file) {
      original = readOriginal(resolve(base, file), LIMITS.input_bytes, repository !== undefined);
      if (!retrieved) throw usageError(`Plan entry ${label} gives a file, so it must say when it was retrieved (retrieved_at); that is never guessed.`);
    } else if (url && options.fetch) {
      try {
        const response = await fetchBytes(url, USER_AGENT);
        if (response.status !== 200) throw new FetchRefused(`The address answered ${response.status}.`);
        if (repository) refuseUnlessRaw(response, repository);
        original = repository ? repositoryOriginal(response.bytes) : asOriginal(response.bytes, new URL(url).pathname);
        cameFrom.push(response.url);
        retrieved = new Date().toISOString().replace(/\.\d+Z$/, "Z");
      } catch (error) {
        if (!(error instanceof FetchRefused)) throw error;
        about(label, `${error.message} Nothing was retried another way. Obtain the file yourself and name it in the plan.`);
        continue;
      }
    } else {
      about(label, "no file is named, and fetching was not asked for (--fetch).");
      continue;
    }
    const same = upstreams.find((u) => u.data!.sha256 === original.sha256);
    if (same) {
      const held = repositoryOf(same.data);
      if (repository && held && !sameRepositoryFile(repository, held)) about(label, `${printable(heldAs(held))} Nothing was added.`);
      continue;
    }
    const repositoryHeld = repository ? repositoryFile(repository, original.bytes) : undefined;
    const auxiliary: JsonObject[] = [];
    let pageNumbers: string | undefined;
    for (const aux of list(entry.auxiliary)) {
      const path = text(aux.file);
      if (!path || !text(aux.url)) continue;
      const found = namedFile(base, path, LIMITS.page_map_bytes)!;
      auxiliary.push({ role: String(aux.role), url: String(aux.url), sha256: createHash("sha256").update(found).digest("hex"), size: found.length });
      if (aux.role === "page_numbers") pageNumbers = resolve(base, path);
    }
    // Stated, or read by a rule; never guessed (FR-99).
    const stated = text(entry.version);
    const read = readVersion(cameFrom, versionPath);
    // A repository file's commit, which the plan gives, is its version unless the plan states another.
    const planned = stated ?? repository?.commit;
    const version: SourceVersion | undefined = planned ? { version: planned, version_basis: "plan" } : read;
    // What the page states about itself, read by script (CONTRACT-001 G, "Page dates").
    const dates = repository ? [] : pageDatesIn(original.bytes, original.media_type);
    const id = `${KINDS.upstream!.prefix}${randomToken()}`;
    const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
    const upstream = {
      schema: RECORD_SCHEMA, id, kind: "upstream", created: { at: now, by: { ...actor } }, source,
      ...(url ? { url } : {}), retrieved_at: retrieved!, retrieved_by: { ...actor }, sha256: original.sha256, size: original.size,
      media_type: original.media_type, ...version, ...(dates.length > 0 ? { page_dates: dates.map((d) => ({ ...d })) } : {}),
      ...(repositoryHeld ? { repository_file: { ...repositoryHeld } } : {}),
      ...(Array.isArray(entry.identifiers) ? { identifiers: entry.identifiers } : {}),
      ...(auxiliary.length > 0 ? { auxiliary } : {}), ...(Array.isArray(entry.lookups) ? { lookups: entry.lookups } : {}),
      ...(text(entry.note) ? { note: text(entry.note)! } : {}),
    };
    assertValid("Upstream", "upstream", canonical(upstream));
    cacheOriginal(root, original.bytes, original.sha256);
    const held = [...corpus.texts.values()].some((t) => t.manifest.data!.source === source && !isRetired(t.manifest.data!)
      && list((t.manifest.data!.original as JsonObject).files).some((f) => f.sha256 === original.sha256));
    if (!held) {
      const convert = isObject(entry.convert) ? entry.convert : {};
      const done = await during(convertAndWrite({
        root, corpus, originals: [original], named: file ?? url!, actor,
        ...(isObject(convert.identity) ? { identity: convert.identity } : {}), ...(version ? { version } : {}), ...(repository ? { repository } : {}),
        options: {
          format: "json", source, "acquired-at": retrieved!, origin: url ?? text(convert.obtained_from) ?? "supplied by the author",
          ...(text(convert.method) ? { method: text(convert.method)! } : {}),
          ...(text(convert.recognition) ? { recognition: text(convert.recognition)! } : {}),
          ...(text(convert.name) ? { name: text(convert.name)! } : {}),
          ...(text(convert.coverage_note) ? { "coverage-note": text(convert.coverage_note)! } : {}),
          ...(text(convert.page_map) ? { "page-map": resolve(base, text(convert.page_map)!) } : original.media_type === "application/pdf" ? { "auto-pages": true } : {}),
          ...(pageNumbers ? { "page-numbers": pageNumbers } : {}),
        },
      }));
      about(label, `${done.plan.parts} ${done.plan.paged ? "pages" : "sections"} written to ${done.plan.directory}/ (${done.converted.method}${done.plan.paged ? `, ${done.labelled} labelled` : ""})`);
      if (!done.repeated && done.few) about(label, `warning: ${done.few.message}`, `warning: only ${done.few.words} word(s) of content; look at the page before citing it`);
    }
    writeProjectFile(root, recordPath("upstream", id), canonical(upstream));
    if (repositoryHeld && full) for (const line of repositoryLines(repositoryHeld)) say(line);
    else if (repositoryHeld) brief(label, printable(`repository file ${repositoryHeld.path} at commit ${repositoryHeld.commit}`));
    if (version) about(label, `version ${printable(versionWords(version.version, version.version_basis))}`, `version ${printable(version.version)}`);
    else if (url) {
      about(label, `no version is recorded: the plan states none, and no rule reads one from the address${cameFrom.some((a) => a !== url) ? " asked and the address that answered, taken together" : ""}. This is coverage, not a problem.`, null);
      unversioned.push(label);
    }
    for (const date of dates) about(label, `page date ${printable(pageDateWords(date))}`, null);
    if (stated && read && read.version !== stated) about(label, `the address reads as version ${printable(read.version)}; the plan's ${printable(stated)} is what was recorded.`);
  }

  heading("== 2. Reverify against originals");
  const upstreams = active(openCorpus(root), "upstream");
  let compared = 0;
  let current = 0;
  const unavailable: string[] = [];
  for (const upstream of upstreams) {
    const data = upstream.data!;
    const corpus = openCorpus(root);
    const label = String(corpus.byId.get(String(data.source))?.data?.citation_key ?? data.source);
    const mine = [...corpus.texts].filter(([, t]) => t.manifest.data!.source === data.source && !isRetired(t.manifest.data!)
      && list((t.manifest.data!.original as JsonObject).files).some((f) => f.sha256 === data.sha256));
    // A current comparison need not be made again; --reconvert makes it all the same.
    const wanted = { sha256: String(data.sha256), size: Number(data.size) };
    let path = findOriginal(root, wanted, places);
    const others: Other[] = [];
    const absent = mine.filter(([, t]) => t.notHeld);
    const markedLayout = (corpus.catalog?.lines.length ?? 0) > 0;
    const prefix = `  ${label}: `;
    const told = (line: string) => about(label, line.startsWith(prefix) ? line.slice(prefix.length) : line.trim());
    if (!path && options.fetch) path = await fetchOriginal(root, data, label, told, absent.length > 0 ? others : undefined);
    else if (path && absent.length > 0 && Array.isArray(data.locations)) about(label, "the recorded original is in .stemma/originals/ or a place given with --originals, so no address was asked.", null);
    // The digest was matched when the file was found; it is read as that kind of original.
    const fromRepository = isObject(data.repository_file);
    const original = path ? { ...readOriginal(path, LIMITS.input_bytes, fromRepository), media_type: String(data.media_type), name: path } : undefined;
    // Text that is not here is written again first, so that it can then be compared like any other.
    for (const [, loaded] of absent) {
      const entry = entries.find((e) => e.source === data.source && text(e.url) === text(data.url));
      if (original) {
        about(label, (await restoreText(root, loaded, original, entry, base, markedLayout)).said);
        continue;
      }
      // Bytes that are not the original may still hold the same text. Only the manifest's digests can say so.
      let restored = false;
      for (const other of others) {
        // A repository file is read as lines whatever its content looks like.
        if (!fromRepository && mediaType(other.bytes, new URL(other.url).pathname) !== data.media_type) continue;
        const done = await restoreText(root, loaded, { ...other, size: other.bytes.length, media_type: String(data.media_type), name: other.url }, entry, base, markedLayout, other.url);
        about(label, done.said);
        if ((restored = done.restored)) break;
      }
      if (!restored) about(label, `the text of ${loaded.directory}/ is not held here, and its original was not available, so it was not restored.`);
    }
    const now = openCorpus(root);
    const todo = mine.map(([id]) => {
      const loaded = now.texts.get(id)!;
      return { id, loaded, standing: reconversions(now, id).find((r) => currentRun(r.data!, loaded, tools()))?.data };
    }).filter((m) => options.reconvert || !m.standing);
    current += mine.length - todo.length;
    if (!original) {
      for (const privately of privateLabels(data)) about(label, `a private copy is recorded as "${privately}", and no file with the original's digest was found. Give the copy or its folder with --originals.`);
      brief(label, "no original here, so its text was not compared with it");
      unavailable.push(label);
      continue;
    }
    if (mine.length > 0 && todo.length === 0) brief(label, "comparison current");
    for (const { id, loaded, standing } of todo) {
      // Already reported above.
      if (loaded.notHeld) continue;
      if (!loaded.usable) {
        about(label, `${loaded.directory} is damaged, so it was not compared.`);
        continue;
      }
      const done = await during(reconvert(root, openCorpus(root), id, original, actor, standing, false));
      if (!done.reconvertible) about(label, "its text was supplied, so it cannot be made again from the original.");
      else {
        compared++;
        about(label, `converted again; ${done.parts - done.differing.length} of ${done.parts} parts agree${done.recorded ? "" : done.run ? ", as already recorded" : "; nothing differs, so no comparison was recorded"}`);
      }
    }
  }
  total(`  ${compared} source file(s) converted again, ${current} already had a current comparison.`);
  if (unavailable.length > 0) {
    total(`  No original was available for: ${unavailable.join(", ")}. Their text was not compared with it. Give --originals <dir>, or --fetch to fetch from the recorded addresses.`);
  }

  heading("== 3. Catalogue lookups");
  const refresh = options["refresh-lookups"] === true;
  let made = 0;
  let saved = 0;
  for (const upstream of upstreams) {
    for (const lookup of list(upstream.data!.lookups)) {
      const identifier = isObject(lookup.identifier) ? lookup.identifier : {};
      const [resolver, scheme, value] = [String(lookup.resolver) as Resolver, String(identifier.scheme), String(identifier.value)];
      const source = String(upstream.data!.source);
      const label = String(openCorpus(root).byId.get(source)?.data?.citation_key ?? source);
      const have = active(openCorpus(root), "resolution").some((r) => r.data!.source === source && r.data!.resolver === resolver && isObject(r.data!.identifier) && r.data!.identifier.value === value);
      if (have && !refresh) {
        saved++;
        continue;
      }
      if (!options.fetch && !refresh) {
        about(label, `${resolver} ${value}: no saved response, and the network was not asked for (--fetch).`);
        continue;
      }
      if (!RESOLVERS.includes(resolver) || resolverFor(scheme) !== resolver) {
        about(label, `${resolver} ${value}: this version does not make that lookup.`);
        continue;
      }
      try {
        await lookUp(root, source, resolver, scheme, value, actor);
        made++;
      } catch (error) {
        if (!(error instanceof FetchRefused)) throw error;
        about(label, `${resolver} ${value}: ${error.message} Nothing was retried another way.`);
      }
    }
  }
  total(`  ${made} lookup(s) made, ${saved} already saved.`);

  // A source whose record has no title, where its capture states one, is offered the copy (FEAT-002 ITR-06).
  const titled = openCorpus(root);
  const untitled: string[] = [];
  for (const source of new Set(upstreams.map((u) => String(u.data!.source)))) {
    const data = titled.byId.get(source)?.data;
    const found = data && recordedValue(data, "title") === undefined ? capturedTitle(titled, source) : undefined;
    if (!data || !found) continue;
    const label = String(data.citation_key ?? source);
    untitled.push(label);
    about(label, `no title is recorded; its capture gives ${printable(JSON.stringify(found.title))} (${found.where}). To copy it: source title ${label} --actor <kind>:<name>`,
      `no title is recorded; its capture gives ${printable(JSON.stringify(found.title))}`);
  }
  if (untitled.length > 0) {
    total(`  ${untitled.length} source(s) have no title, and their capture states one: ${untitled.sort().join(", ")}. \`source title --all --actor <kind>:<name>\` copies each into its record, logged as derived by script; a recorded title is never replaced.`);
  }
  if (unversioned.length > 0 && !full) {
    total(`  No version is recorded for ${unversioned.length} source(s): the plan states none, and no rule reads one from the address. This is coverage, not a problem.`);
  }
  if (!full) {
    say("== 1-3. Capture, reverify against originals, catalogue lookups: one line per source (--full prints every step)");
    for (const [label, said] of [...bySource].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) say(printable(`  ${label}: ${said.length > 0 ? said.map((s, i) => (i < said.length - 1 ? s.replace(/\.$/, "") : s)).join("; ") : "nothing to do"}`));
    say("== Summary");
    for (const line of totals) say(line);
  }

  say("== 4. Check");
  return check(options);
}
