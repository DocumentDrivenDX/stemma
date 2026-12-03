// `source refetch` (FR-99; CONTRACT-002 B2, "Fetching web pages again"): ask
// each web page's address again, keep a page that changed as a new capture
// beside the old one, and report what changed and where each passage's words
// stand now. It is a report: it moves, changes and blocks nothing, and the old
// captures and their passages keep checking.
import { createHash } from "node:crypto";
import { assertValid, findSource, InvalidInput, printable, searchPassages, SourceTexts } from "@stemma/core";
import { pageDatesIn, pageDateWords } from "@stemma/extract";
import { canonical, type Corpus, isObject, isRetired, type JsonObject, KINDS, readVersion, RECORD_SCHEMA, recordPath, versionWords } from "@stemma/records";
import { cacheOriginal, FetchRefused, fetchBytes, mediaType, randomToken, writeProjectFile } from "@stemma/workspace";
import { emit, openCorpus, type Options, requireActor, requireProject, USER_AGENT } from "./context.ts";
import { convertAndWrite } from "./sources.ts";

const WEB_PAGES = ["text/html", "application/xhtml+xml"];
const GONE = [404, 410];

type PageStatus = "unchanged" | "changed" | "same_text" | "gone" | "not_fetched";
type PassageStatus = "same_place" | "elsewhere" | "not_found";

interface Capture { upstream?: string; text?: string; sha256?: string; retrieved_at?: string; version?: string; version_basis?: string; page_dates: JsonObject[] }
interface PassageResult { passage: string; locator: string; status: PassageStatus; found: string[]; words: string }
interface PageResult {
  source: string; key?: string; url: string; status: PageStatus; reason?: string;
  previous: Capture; current?: Capture; issued?: string; passages: PassageResult[]; dates_added?: boolean;
}

const stamp = (): string => new Date().toISOString().replace(/\.\d+Z$/, "Z");
const list = (value: unknown): JsonObject[] => (Array.isArray(value) ? value.filter(isObject) : []);
const locatorText = (locator: unknown): string => (isObject(locator) ? `${String(locator.label)} ${String(locator.value)}` : "no locator");

const captureOf = (data: JsonObject): Capture => ({
  upstream: String(data.id), sha256: String(data.sha256), retrieved_at: String(data.retrieved_at),
  ...(typeof data.version === "string" ? { version: data.version } : {}),
  ...(typeof data.version_basis === "string" ? { version_basis: data.version_basis } : {}),
  page_dates: list(data.page_dates),
});

/** What a person recorded as the work's date on the source record, as it is written there. */
function issuedOf(source: JsonObject | undefined): string | undefined {
  const issued = source?.issued;
  if (!isObject(issued)) return undefined;
  const value = issued.edtf ?? issued.as_printed ?? issued.literal;
  return typeof value === "string" ? value : undefined;
}

/** The web pages captured from an address, by source and address, each with its captures oldest first. */
function pagesOf(corpus: Corpus, sources: Set<string> | undefined): { source: string; url: string; captures: JsonObject[] }[] {
  const groups = new Map<string, { source: string; url: string; captures: JsonObject[] }>();
  for (const file of corpus.records) {
    const data = file.data;
    if (file.state !== "ok" || data?.kind !== "upstream" || isRetired(data) || isObject(data.repository_file)) continue;
    const [source, url] = [String(data.source), data.url];
    if ((sources && !sources.has(source)) || typeof url !== "string" || !url.startsWith("https://") || !WEB_PAGES.includes(String(data.media_type))) continue;
    const key = `${source}\n${url}`;
    if (!groups.has(key)) groups.set(key, { source, url, captures: [] });
    groups.get(key)!.captures.push(data);
  }
  const ordered = [...groups.values()];
  for (const group of ordered) group.captures.sort((a, b) => String(a.retrieved_at).localeCompare(String(b.retrieved_at)) || String(a.id).localeCompare(String(b.id)));
  return ordered.sort((a, b) => a.source.localeCompare(b.source) || a.url.localeCompare(b.url));
}

/** Where each passage on an earlier capture's text stands in the text the page gives now. */
function comparePassages(corpus: Corpus, source: string, captures: JsonObject[], now: string): PassageResult[] {
  const digests = new Set(captures.map((c) => String(c.sha256)));
  const earlier = new Set([...corpus.texts].filter(([, t]) => t.manifest.data!.source === source && !isRetired(t.manifest.data!)
    && list((t.manifest.data!.original as JsonObject | undefined)?.files).some((f) => digests.has(String(f.sha256)))).map(([id]) => id));
  const texts = new SourceTexts(corpus);
  const out: PassageResult[] = [];
  for (const file of corpus.records) {
    const passage = file.data;
    if (file.state !== "ok" || passage?.kind !== "passage" || isRetired(passage) || !earlier.has(String(passage.text))) continue;
    const words = isObject(passage.quote) ? String(passage.quote.exact) : "";
    const found = words === "" ? [] : searchPassages(corpus, source, words, Number.MAX_SAFE_INTEGER, texts).found
      .filter((f) => f.text === now && f.match !== "loose");
    const wanted = locatorText(passage.locator);
    const places = [...new Set(found.map((f) => locatorText(f.locator)))];
    out.push({
      passage: String(passage.id), locator: wanted, words,
      status: found.length === 0 ? "not_found" : places.includes(wanted) ? "same_place" : "elsewhere", found: places,
    });
  }
  return out.sort((a, b) => a.passage.localeCompare(b.passage));
}

async function refetchPage(root: string, actor: { kind: "person" | "model" | "software"; name: string }, page: { source: string; url: string; captures: JsonObject[] }): Promise<PageResult> {
  const corpus = openCorpus(root);
  const record = corpus.byId.get(page.source)?.data;
  const latest = page.captures.at(-1)!;
  const issued = issuedOf(record);
  const base: PageResult = {
    source: page.source, ...(typeof record?.citation_key === "string" ? { key: record.citation_key } : {}), url: page.url,
    status: "not_fetched", previous: captureOf(latest), ...(issued ? { issued } : {}), passages: [],
  };
  let response;
  try {
    response = await fetchBytes(page.url, USER_AGENT, undefined, GONE);
  } catch (error) {
    if (!(error instanceof FetchRefused)) throw error;
    return { ...base, reason: `${error.message} Nothing was retried another way.` };
  }
  if (GONE.includes(response.status)) return { ...base, status: "gone", reason: `The address answered ${response.status}.` };
  if (response.status !== 200) return { ...base, reason: `The address answered ${response.status}.` };
  const sha256 = createHash("sha256").update(response.bytes).digest("hex");
  if (sha256 === latest.sha256) {
    cacheOriginal(root, response.bytes, sha256);
    // The same bytes state the same dates, so they are added where the capture holds none; nothing else is changed.
    const dates = pageDatesIn(response.bytes, String(latest.media_type));
    const add = !Array.isArray(latest.page_dates) && dates.length > 0;
    if (add) {
      const text = canonical({ ...latest, page_dates: dates.map((d) => ({ ...d })), changed: { at: stamp(), by: { ...actor } } });
      assertValid("Upstream", "upstream", text);
      writeProjectFile(root, recordPath("upstream", String(latest.id)), text);
    }
    return { ...base, status: "unchanged", previous: { ...base.previous, page_dates: add ? dates.map((d) => ({ ...d })) : base.previous.page_dates }, dates_added: add };
  }
  const type = mediaType(response.bytes, new URL(response.url).pathname);
  if (!type) return { ...base, status: "changed", reason: "The page now gives a kind of file Stemma does not read, so nothing was written." };
  const original = { bytes: response.bytes, sha256, size: response.bytes.length, media_type: type };
  // Only a rule reads the new capture's version; a version a person stated for an earlier one says nothing about this one.
  const version = readVersion([page.url, response.url]);
  const dates = pageDatesIn(response.bytes, type).map((d) => ({ ...d }));
  const retrieved = stamp();
  let done;
  try {
    done = await convertAndWrite({
      root, corpus, originals: [original], named: page.url, actor, ...(version ? { version } : {}),
      options: { format: "json", source: page.source, "acquired-at": retrieved, origin: page.url },
    });
  } catch (error) {
    if (!(error instanceof InvalidInput)) throw error;
    return { ...base, status: "changed", reason: `Its text could not be made: ${error.message} Nothing was written.` };
  }
  const current: Capture = { text: done.plan.text, sha256, ...(version ? { version: version.version, version_basis: version.version_basis } : {}), page_dates: dates };
  if (done.repeated) {
    return { ...base, status: "same_text", current, passages: comparePassages(openCorpus(root), page.source, page.captures, done.plan.text) };
  }
  const id = `${KINDS.upstream!.prefix}${randomToken()}`;
  const upstream = {
    schema: RECORD_SCHEMA, id, kind: "upstream", created: { at: retrieved, by: { ...actor } }, source: page.source, url: page.url,
    retrieved_at: retrieved, retrieved_by: { ...actor }, sha256, size: original.size, media_type: type, ...version,
    ...(dates.length > 0 ? { page_dates: dates } : {}),
  };
  const text = canonical(upstream);
  assertValid("Upstream", "upstream", text);
  cacheOriginal(root, response.bytes, sha256);
  writeProjectFile(root, recordPath("upstream", id), text);
  return {
    ...base, status: "changed", current: { ...current, upstream: id, retrieved_at: retrieved },
    passages: comparePassages(openCorpus(root), page.source, page.captures, done.plan.text),
  };
}

const STATUS_WORDS: Record<PageStatus, string> = {
  unchanged: "unchanged: the address gives the bytes of the latest capture",
  changed: "changed: the address gives other bytes",
  same_text: "changed bytes, same text: the address gives other bytes, which convert to text this source already holds, so nothing was written",
  gone: "gone",
  not_fetched: "not fetched",
};

const PASSAGE_WORDS: Record<PassageStatus, string> = {
  same_place: "found at the same place",
  elsewhere: "found elsewhere",
  not_found: "not found in the text the page gives now",
};

const versionText = (c: Capture): string => versionWords(c.version, c.version_basis);
const datesText = (c: Capture): string => (c.page_dates.length === 0 ? "none stated" : c.page_dates.map(pageDateWords).join("; "));
const short = (words: string): string => {
  const flat = words.replace(/\s+/g, " ").trim();
  return flat.length > 80 ? `${flat.slice(0, 77)}...` : flat;
};

function pageLines(page: PageResult): string[] {
  const lines = [printable(`${page.key ?? page.source}  ${page.url}`)];
  lines.push(printable(`  ${STATUS_WORDS[page.status]}${page.reason ? `. ${page.reason}` : ""}`));
  lines.push(printable(`  latest capture: ${page.previous.upstream}, retrieved ${page.previous.retrieved_at}`));
  if (page.current?.upstream) lines.push(printable(`  new capture: ${page.current.upstream}, with source file ${page.current.text}, beside the latest; it replaces nothing`));
  lines.push(printable(`  version: ${versionText(page.previous)}${page.current ? `; now: ${versionText(page.current)}` : ""}`));
  lines.push(printable(`  page dates: ${datesText(page.previous)}${page.dates_added ? " (added to the latest capture now, from the same bytes)" : ""}`));
  if (page.current) lines.push(printable(`  page dates now: ${datesText(page.current)}`));
  if (page.issued) lines.push(printable(`  issued, as the source record states it: ${page.issued}`));
  if (page.status === "changed" || page.status === "same_text") {
    if (page.current?.text && page.passages.length === 0) lines.push("  no passage was captured from an earlier capture of this page");
    for (const p of page.passages) {
      const where = p.status === "elsewhere" ? `: ${p.found.join(", ")}` : "";
      lines.push(printable(`  passage ${p.passage} (${p.locator}): ${PASSAGE_WORDS[p.status]}${where}`));
      if (p.status !== "same_place") lines.push(printable(`    "${short(p.words)}"`));
    }
  }
  return lines;
}

export async function sourceRefetch(options: Options, names: string[]): Promise<number> {
  const actor = requireActor(options, "source refetch records who fetched the pages");
  const root = requireProject(options);
  const corpus = openCorpus(root);
  const wanted = names.length > 0 ? new Set(names.map((n) => String(findSource(corpus, n).data!.id))) : undefined;
  const pages: PageResult[] = [];
  for (const page of pagesOf(corpus, wanted)) pages.push(await refetchPage(root, actor, page));
  const count = (status: PageStatus) => pages.filter((p) => p.status === status).length;
  const lines = pages.length === 0
    ? ["No web page captured from an https address was found for these sources. Pages are captured with ingest --plan --fetch."]
    : [
      ...pages.flatMap((p) => [...pageLines(p), ""]),
      `${pages.length} page(s): ${count("unchanged")} unchanged, ${count("changed")} changed, ${count("same_text")} with the same text, ${count("gone")} gone, ${count("not_fetched")} not fetched.`,
      "This is a report, not a check: nothing in it is a finding. Earlier captures and their passages are unchanged and keep checking. To cite the new text, capture its passages with passage find and passage capture.",
    ];
  emit(options, { schema: "stemma.refetch/0", pages }, `${lines.join("\n")}\n`);
  return 0;
}
