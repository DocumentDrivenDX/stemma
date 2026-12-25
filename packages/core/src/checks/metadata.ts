import { blockText, type Corpus, fromRoman, idOf, isObject, isRetired, type JsonObject, type LoadedFile, toRoman } from "@stemma/records";
import { result } from "../findings.ts";
import { SourceTexts, type TextView } from "../matching/texts.ts";
import type { Evidence, Result } from "../report.ts";
import { byPerson, currentReview } from "../verification.ts";
import { activeWhere, once } from "../corpus-index.ts";
import { active, listedSources, resolveCitations } from "./bibliography.ts";
import { sourceBinding } from "./changed.ts";
import { itemOf, subjectOf } from "./records.ts";

const list = (value: unknown): JsonObject[] => (Array.isArray(value) ? value.filter(isObject) : []);
const text = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);

export const foldName = (value: string): string => value
  .replace(/(\p{L})[-‐]\s*\n\s*(?=\p{Ll})/gu, "$1")
  .normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
  .replace(/(?<=\p{L})(?=\p{N})/gu, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const holds = (within: string, words: string): boolean => words !== "" && ` ${within} `.includes(` ${words} `);
const mainTitle = (title: string): string => title.split(/(?<=\S)\s*[:.;]\s+/)[0]!;

export function titlesMatch(a: string, b: string): boolean {
  const [x, y] = [foldName(a), foldName(b)];
  return x === y || x === foldName(mainTitle(b)) || foldName(mainTitle(a)) === y;
}

export function headingMatches(name: string, heading: string): boolean {
  const filed = /^([^,.()]+?)\s*(?:\([^()]*\))?\.\s+([^,.()]+?)\.?$/.exec(heading.trim());
  if (!filed) return false;
  const [, parent, body] = filed;
  return [`${body} of ${parent}`, `${body} of the ${parent}`].some((spoken) => foldName(spoken) === foldName(name));
}

const namesWithin = (record: Described, stated: string[]): boolean => {
  const words = foldName(stated.join(" "));
  return record.authors.every((a) => holds(words, foldName(a)) || (record.bodies.includes(a) && stated.some((s) => headingMatches(a, s))));
};

export function catalogueTitleMatches(record: { title?: string; collection?: string }, theirs: string): boolean {
  if (record.title === undefined) return false;
  return titlesMatch(record.title, theirs)
    || (record.collection !== undefined && foldName(`${record.collection} ${record.title}`) === foldName(theirs));
}

function setVolume(lookup: JsonObject): { stated: string; from?: number; to?: number } | undefined {
  if (lookup.resolver !== "internet_archive" || typeof lookup.response !== "string") return undefined;
  let value: unknown;
  try {
    value = JSON.parse(lookup.response);
  } catch {
    return undefined;
  }
  const stated = isObject(value) ? text(value.volume) : undefined;
  if (!stated) return undefined;
  const years = /\(([^()]*)\)\s*$/.exec(stated)?.[1]?.match(/(?<!\d)1[5-9]\d\d(?!\d)|(?<!\d)20\d\d(?!\d)/g) ?? [];
  return years.length > 0 ? { stated, from: Number(years[0]), to: Number(years.at(-1)) } : { stated };
}

const FIELDS = ["title", "authors", "year", "venue"] as const;
type Field = (typeof FIELDS)[number];

export interface Said {
  field: Field;
  verdict: "agrees" | "differs" | "silent" | "set_date";
  mine: string;
  theirs: string;
  note?: string;
}

export function compareLookup(record: Described, lookup: JsonObject): Said[] {
  const says = lookup.found as JsonObject;
  const catalogue = {
    title: text(says.title), authors: (Array.isArray(says.contributors) ? says.contributors : []).map(String),
    year: /\d{4}/.exec(String(says.issued ?? ""))?.[0], venue: text(says.venue),
  };
  const out: Said[] = [];
  const judge = (field: Field, mine: string | undefined, theirs: string, same: () => boolean) => {
    if (mine !== undefined) out.push({ field, mine, theirs, verdict: theirs === "" ? "silent" : same() ? "agrees" : "differs" });
  };
  judge("title", record.title, catalogue.title ?? "", () => catalogueTitleMatches(record, catalogue.title!));
  judge("authors", record.authors.length > 0 ? record.authors.join("; ") : undefined, catalogue.authors.join("; "),
    () => namesWithin(record, catalogue.authors));
  const set = setVolume(lookup);
  if (set && record.year && catalogue.year && Number(record.year) > Number(catalogue.year)) {
    const dated = `the catalogue dates this item ${catalogue.year}, and it is the volume "${set.stated}" of a set`;
    const said = { field: "year" as const, mine: record.year, theirs: `${catalogue.year}; volume ${set.stated}` };
    if (set.to === undefined) out.push({ ...said, verdict: "set_date", note: `${dated}, with no years for the volume` });
    else if (set.from! >= Number(catalogue.year) && Number(record.year) === set.to) {
      out.push({ ...said, verdict: "agrees", note: `${dated}; the record's year is the last year the volume statement gives` });
    } else out.push({ ...said, verdict: "differs" });
  } else judge("year", record.year, catalogue.year ?? "", () => record.year === catalogue.year);
  judge("venue", record.venue, catalogue.venue ?? "", () => titlesMatch(record.venue!, catalogue.venue!));
  return out;
}

const foundLookups = (corpus: Corpus, source: string): LoadedFile[] =>
  newest(lookupsOf(corpus, source)).filter((l) => l.data!.outcome === "found" && isObject(l.data!.found));

const lookupName = (lookup: LoadedFile): string => {
  const identifier = isObject(lookup.data!.identifier) ? lookup.data!.identifier : {};
  return `the ${String(lookup.data!.resolver)} record of ${String(identifier.scheme)}:${String(identifier.value)} (${idOf(lookup)})`;
};

function corroboration(corpus: Corpus, source: string, record: Described, field: Field): string[] {
  const said = foundLookups(corpus, source).flatMap((lookup) => compareLookup(record, lookup.data!).filter((s) => s.field === field).map((s) => ({ ...s, lookup })));
  if (said.some((s) => s.verdict === "differs")) return [];
  return said.filter((s) => s.verdict === "agrees").map((s) => lookupName(s.lookup));
}

const coverageLine = (value: string): Evidence => meta("coverage", value);

export interface Described {
  title?: string; authors: string[]; year?: string; venue?: string;
  bodies: string[];
  collection?: string;
}

export function describe(source: JsonObject): Described {
  const title = isObject(source.title) ? text(source.title.value) : undefined;
  const names = list(source.contributions).filter((c) => c.role === "author" || c.role === "editor")
    .map((c) => (isObject(c.as_printed) ? c.as_printed : {}));
  const authors = names.flatMap((name) => text(name.family) ?? text(name.literal) ?? []);
  const bodies = names.flatMap((name) => (text(name.family) === undefined ? text(name.literal) ?? [] : []));
  const year = isObject(source.issued) ? /\d{4}/.exec(String(source.issued.edtf ?? ""))?.[0] : undefined;
  const bib = (name: string) => {
    const field = list(source.bib).find((b) => b.name === name);
    return field && isObject(field.value) ? text(field.value.value) : undefined;
  };
  const venue = bib("container-title");
  const collection = bib("collection-title");
  return {
    ...(title ? { title } : {}), authors, bodies, ...(year ? { year } : {}), ...(venue ? { venue } : {}),
    ...(collection ? { collection } : {}),
  };
}

const meta = (name: string, value: string): Evidence => ({ name, class: "metadata", value });
const location = (name: string, value: string): Evidence => ({ name, class: "location", value });

type Status = "agrees" | "differs" | "not_found";

const headedBy = (part: TextView["parts"][number], words: string): boolean =>
  part.part.blocks.some((b) => b.role === "heading" && b.level === "1" && holds(foldName(blockText(b)), words));

function titlePages(view: TextView, title: string): { indexes: number[]; text: string; raw: string } {
  const identity = isObject(view.loaded.manifest.data!.identity) ? view.loaded.manifest.data!.identity : {};
  const named = Array.isArray(identity.title_pages) ? identity.title_pages.map(Number) : [];
  const opening = view.parts.filter((p) => p.streams.main !== "" || p.streams.furniture !== "").slice(0, 2);
  const parts = named.length > 0 ? view.parts.filter((p) => named.includes(p.index))
    : view.parts.filter((p) => opening.includes(p) || headedBy(p, foldName(title)));
  const raw = parts.map((p) => `${p.streams.furniture}\n${p.streams.main}`).join("\n");
  return { indexes: parts.map((p) => p.index), text: foldName(raw), raw };
}

const WEB_TYPES = ["text/html", "application/xhtml+xml"];

export const isWebManifest = (data: JsonObject): boolean => isObject(data.conversion) && data.conversion.method === "markup"
  && isObject(data.original) && list(data.original.files).some((f) => WEB_TYPES.includes(String(f.media_type)));
export const isWebPage = (view: TextView): boolean => isWebManifest(view.loaded.manifest.data!);

interface Heading { text: string; top: boolean }

const headingsOf = (part: TextView["parts"][number]): Heading[] =>
  part.part.blocks.filter((b) => b.role === "heading").map((b) => ({ text: blockText(b), top: b.level === "1" }));

const unnumbered = (heading: string): string => heading.replace(/^(?:\d+(?:\.\d+)*\.?|\p{Lu}(?:\.\d+)+\.?)\s+/u, "");

const shows = (heading: Heading, title: string): boolean => heading.top
  ? titlesMatch(heading.text, title) || holds(foldName(heading.text), foldName(title))
  : [heading.text, unnumbered(heading.text)].some((t) => titlesMatch(t, title));

function ownPages(view: TextView, title: string): { indexes: number[]; text: string; raw: string } {
  const identity = isObject(view.loaded.manifest.data!.identity) ? view.loaded.manifest.data!.identity : {};
  const named = Array.isArray(identity.title_pages) ? identity.title_pages.map(Number) : [];
  const opening = view.parts.filter((p) => p.streams.main !== "").slice(0, 2);
  const parts = named.length > 0 ? view.parts.filter((p) => named.includes(p.index))
    : view.parts.filter((p) => opening.includes(p) || headingsOf(p).some((h) => h.top || (title !== "" && shows(h, title))));
  const raw = parts.map((p) => p.streams.main).join("\n");
  return { indexes: parts.map((p) => p.index), text: foldName(raw), raw };
}

function webTitle(title: string, htmlTitle: string | undefined, view: TextView, indexes: number[], shared: (title: string) => boolean):
  { status: Status; words: string; headings?: string; htmlTitle?: string } {
  const headings = view.parts.filter((p) => indexes.includes(p.index)).flatMap(headingsOf);
  const heading = headings.find((h) => shows(h, title));
  if (heading) return { status: "agrees", words: "found in the page's own heading", headings: heading.text };
  const top = headings.filter((h) => h.top).map((h) => h.text).join("; ");
  const same = htmlTitle !== undefined && foldName(htmlTitle) === foldName(title);
  const near = htmlTitle !== undefined && titlesMatch(htmlTitle, title);
  const stated = htmlTitle === undefined ? {} : { htmlTitle };
  if (top !== "") {
    return near
      ? { status: "not_found", words: "the page's HTML title shows it and the page's own heading does not; an HTML title is often the whole site's, so this settles nothing", headings: top, ...stated }
      : { status: "differs", words: "the page's own level-1 heading gives another title, and its HTML title does not show the record's", headings: top, ...stated };
  }
  if (same && !shared(htmlTitle!)) return { status: "agrees", words: "agrees with the title the page states; the page has no level-1 heading", ...stated };
  return { status: "not_found", ...stated, words: same
    ? "the page has no level-1 heading, and another captured page states the same HTML title, so it names a site rather than this page"
    : "no heading of the page's own shows it; an HTML title is often the whole site's, so another one contradicts nothing" };
}

function sharedTitles(corpus: Corpus): (title: string) => boolean {
  const stated = () => {
    const originals = new Map<string, Set<string>>();
    for (const loaded of corpus.texts.values()) {
      const data = loaded.manifest.data!;
      const title = isObject(data.identity) ? text(data.identity.title) : undefined;
      if (title === undefined || isRetired(data) || !isWebManifest(data)) continue;
      const files = list((data.original as JsonObject).files).map((f) => String(f.sha256)).join(" ");
      originals.set(foldName(title), (originals.get(foldName(title)) ?? new Set()).add(files));
    }
    return originals;
  };
  return (title) => (once(corpus, "shared web titles", stated).get(foldName(title))?.size ?? 0) > 1;
}

export function misreadRoman(text: string, year: number): string | undefined {
  const wanted = toRoman(year).toUpperCase();
  return (text.match(/(?<![\p{L}\p{N}])M[MDCLXVIirl1|!]{3,}(?![\p{L}\p{N}])/gu) ?? [])
    .find((token) => token.replace(/[irl1|!]/g, "I") === wanted);
}

export function imprintYears(text: string): string[] {
  return text.split("\n").flatMap((line) => {
    const figures = /(?:^|[,:;])\s*((?:1[5-9]|20)\d\d)\s*\.?\s*$/.exec(line.trim())?.[1];
    const numeral = /^(M[DCLXVI]{3,})\s*\.?$/.exec(line.trim())?.[1];
    const roman = numeral ? fromRoman(numeral.toLowerCase()) : undefined;
    return figures ? [figures] : roman !== undefined && roman >= 1500 && roman <= 2099 ? [String(roman)] : [];
  });
}

export function againstCopy(record: Described, view: TextView, shared: (title: string) => boolean = () => false): { statuses: Map<Field, Status>; evidence: Evidence[] } {
  const identity = isObject(view.loaded.manifest.data!.identity) ? view.loaded.manifest.data!.identity : {};
  const web = isWebPage(view);
  const pages = web ? ownPages(view, record.title ?? "") : titlePages(view, record.title ?? "");
  const statuses = new Map<Field, Status>();
  const evidence: Evidence[] = [
    location("source_text", view.loaded.manifest.path),
    ...(typeof identity.basis === "string" ? [meta("identity_basis", identity.basis)] : []),
    meta("title_page_parts", `index ${pages.indexes.join(", ")}`),
  ];
  const where = web ? "found in the page's own text" : "found on the title page";
  const unfound = web ? "not found in what the page states or in its own headings and text" : "not found in what the copy states or in its title page text";
  const stated = {
    title: text(identity.title), authors: (Array.isArray(identity.contributors) ? identity.contributors : []).map(String),
    year: /\d{4}/.exec(String(identity.issued ?? ""))?.[0], venue: text(identity.venue),
  };
  const judge = (field: Field, value: string, byIdentity: boolean | undefined, onPage: boolean, copySays: string | undefined, asRead?: string) => {
    const status: Status = byIdentity === true || onPage ? "agrees" : byIdentity === false || copySays !== undefined && byIdentity === undefined ? "differs" : "not_found";
    statuses.set(field, status);
    evidence.push(meta(`${field}_in_record`, value));
    if (status === "differs") evidence.push({ name: `${field}_the_copy_states`, class: "source_text", value: copySays! });
    evidence.push(meta(`${field}_result`, status === "agrees"
      ? [byIdentity === true ? "agrees with what the copy states" : "", onPage ? asRead ?? where : ""].filter(Boolean).join("; ")
      : status === "differs" ? `the copy states otherwise, and ${web ? "the page's own headings and text do" : "the title page text does"} not show the record's value` : unfound));
  };
  if (record.title && web) {
    const judged = webTitle(record.title, stated.title, view, pages.indexes, shared);
    statuses.set("title", judged.status);
    evidence.push(meta("title_in_record", record.title),
      ...(judged.headings === undefined ? [] : [{ name: judged.status === "differs" ? "title_the_page_heads" : "page_heading", class: "source_text" as const, value: judged.headings }]),
      ...(judged.htmlTitle === undefined ? [] : [{ name: "html_title", class: "source_text" as const, value: judged.htmlTitle }]),
      meta("title_result", judged.words));
  } else if (record.title) {
    judge("title", record.title, stated.title === undefined ? undefined : titlesMatch(record.title, stated.title), holds(pages.text, foldName(record.title)), stated.title);
  }
  if (record.authors.length > 0) {
    const byIdentity = stated.authors.length === 0 ? undefined : namesWithin(record, stated.authors);
    judge("authors", record.authors.join("; "), byIdentity, record.authors.every((a) => holds(pages.text, foldName(a))), stated.authors.join("; ") || undefined);
  }
  if (record.year) {
    const plain = holds(pages.text, record.year) || holds(pages.text, toRoman(Number(record.year)));
    const misread = plain ? undefined : misreadRoman(pages.raw, Number(record.year));
    const shown = plain || misread !== undefined;
    const other = !shown && stated.year === undefined && !web ? imprintYears(pages.raw).join("; ") || undefined : stated.year;
    judge("year", record.year, stated.year === undefined ? undefined : stated.year === record.year, shown, other,
      misread === undefined ? undefined : `found on the title page, in the roman numeral recognized as "${misread}"`);
  }
  if (record.venue) {
    judge("venue", record.venue, stated.venue === undefined ? undefined : titlesMatch(record.venue, stated.venue), holds(pages.text, foldName(record.venue)), stated.venue);
  }
  return { statuses, evidence };
}

export function describedSources(corpus: Corpus, texts: SourceTexts): LoadedFile[] {
  const used = new Set([...resolveCitations(corpus).flatMap((r) => r.matches), ...listedSources(corpus)].map(idOf));
  return active(corpus, "source").filter((s) => used.has(idOf(s)) || texts.idsOf(idOf(s)!).length > 0);
}

function confirmation(corpus: Corpus, source: LoadedFile, fields: Field[]): string | undefined {
  const binding = sourceBinding(source.data!);
  const found = activeWhere(corpus, "text_review", "source", idOf(source)).find((r) => {
    const data = r.data!;
    const loaded = corpus.texts.get(String(data.text));
    const covered = (Array.isArray(data.fields) ? data.fields : []).map(String);
    return data.scope === "source_details" && data.outcome === "agrees" && byPerson(data)
      && data.source_record_sha256 === binding && loaded !== undefined && currentReview(data, loaded) && fields.every((f) => covered.includes(f));
  });
  return found && idOf(found);
}

const confirmed = (result_: Result, review: string | undefined): Result =>
  review ? { ...result_, confirmed_by: review, open: false } : result_;

const shared = (check: string, source: LoadedFile) => ({
  check, subject: subjectOf(source), source: idOf(source)!, item: itemOf(source), locus: check,
});
const keyOf = (source: LoadedFile) => meta("key", String(source.data!.citation_key ?? idOf(source)));

export function sourceMetaResults(corpus: Corpus, texts = new SourceTexts(corpus)): Result[] {
  const check = "meta.source";
  return describedSources(corpus, texts).filter((s) => texts.idsOf(idOf(s)!).length > 0).map((source) => {
    const base = [location("source_file", source.path), keyOf(source)];
    const { views } = texts.of(idOf(source)!);
    if (views.length === 0) return result({ ...shared(check, source), outcome: "unverifiable", reason: texts.notHeld(texts.idsOf(idOf(source)!)) ? "text_not_held" : "source_damaged", evidence: base });
    const record = describe(source.data!);
    const judged = views.map((v) => againstCopy(record, v, sharedTitles(corpus))).sort((a, b) => score(a.statuses) - score(b.statuses))[0]!;
    const evidence = [...base, ...judged.evidence];
    const differing = [...judged.statuses].filter(([, s]) => s === "differs").map(([f]) => f);
    if (differing.length > 0) return result({ ...shared(check, source), outcome: "fail", reason: "mismatch", evidence });
    if (!record.title) return result({ ...shared(check, source), outcome: "unverifiable", reason: "nothing_to_compare", evidence, coverage: true });
    const unshown = [...judged.statuses].filter(([, s]) => s === "not_found").map(([f]) => f);
    const missing: Field[] = [];
    for (const field of unshown) {
      const by = corroboration(corpus, idOf(source)!, record, field);
      if (by.length === 0) missing.push(field);
      else {
        evidence.push(meta(`${field}_corroborated_by`, by.join("; ")),
          coverageLine(`the title page text does not show the ${field}; a saved catalogue record bears it out`));
      }
    }
    if (missing.length === 0) return result({ ...shared(check, source), outcome: "pass", evidence });
    const open = [...evidence, meta("not_found", missing.join(", ")),
      coverageLine(`not corroborated: neither the title page text nor a saved catalogue record shows the ${missing.join(" or the ")}`)];
    return confirmed(result({ ...shared(check, source), outcome: "unverifiable", reason: "not_found_in_copy", evidence: open, coverage: true }),
      confirmation(corpus, source, missing));
  });
}

const score = (statuses: Map<Field, Status>) => [...statuses.values()].reduce((n, s) => n + (s === "differs" ? 100 : s === "not_found" ? 1 : 0), 0);

const lookupsOf = (corpus: Corpus, source: string): LoadedFile[] =>
  [...activeWhere(corpus, "resolution", "source", source)]
    .sort((a, b) => String(b.data!.queried_at).localeCompare(String(a.data!.queried_at)) || (a.path < b.path ? -1 : 1));

const identifierKey = (value: unknown): string => (isObject(value) ? `${String(value.scheme).toLowerCase()}:${String(value.value).toLowerCase()}` : "");

const newest = (lookups: LoadedFile[]): LoadedFile[] => {
  const seen = new Map<string, LoadedFile>();
  for (const l of lookups) {
    const key = `${String(l.data!.resolver)} ${identifierKey(l.data!.identifier)}`;
    if (!seen.has(key)) seen.set(key, l);
  }
  return [...seen.values()];
};

export function resolverResults(corpus: Corpus, texts = new SourceTexts(corpus)): Result[] {
  const check = "meta.resolver";
  const copyShowsYear = (source: LoadedFile, record: Described) =>
    texts.of(idOf(source)!).views.some((view) => againstCopy(record, view).statuses.get("year") === "agrees");
  return describedSources(corpus, texts).map((source) => {
    const base = [location("source_file", source.path), keyOf(source)];
    const found = foundLookups(corpus, idOf(source)!);
    if (found.length === 0) {
      return result({ ...shared(check, source), outcome: "unverifiable", reason: "no_lookup", coverage: true,
        evidence: [...base, coverageLine("not compared with a catalogue: no lookup that found the work is saved")] });
    }
    const record = describe(source.data!);
    const compared = new Set<Field>();
    const differing = new Set<Field>();
    let yearOpen = false;
    const evidence: Evidence[] = [...base];
    for (const lookup of found) {
      evidence.push(location("lookup_file", lookup.path), meta("looked_up", `${String(lookup.data!.resolver)} on ${String(lookup.data!.queried_at).slice(0, 10)}`));
      for (const said of compareLookup(record, lookup.data!)) {
        const { field } = said;
        if (said.verdict === "silent") evidence.push(meta(`${field}_not_compared`, "this lookup does not state it"));
        else if (said.verdict === "set_date") {
          if (copyShowsYear(source, record)) {
            evidence.push(meta("year_not_compared", `${said.note}; the record's year is on the copy's title page`));
          } else {
            yearOpen = true;
            evidence.push(meta("year_in_record", said.mine), meta("year_not_compared", `${said.note}, and the copy's title page text does not show the record's year`));
          }
        } else {
          compared.add(field);
          if (said.note) evidence.push(meta("year_of_volume", said.note));
          if (said.verdict === "differs") {
            differing.add(field);
            evidence.push(meta(`${field}_in_record`, said.mine), { name: `${field}_in_lookup`, class: "source_text", value: said.theirs });
          }
        }
      }
    }
    if (differing.size > 0) return result({ ...shared(check, source), outcome: "fail", reason: "mismatch", evidence });
    evidence.push(meta("compared", [...compared].join(", ") || "nothing"));
    const open = (reason: string, line: string, fields: Field[]) => confirmed(
      result({ ...shared(check, source), outcome: "unverifiable", reason, evidence: [...evidence, coverageLine(line)], coverage: true }),
      confirmation(corpus, source, fields));
    if (yearOpen) return open("set_date", "not corroborated: the catalogue gives only the date of the set a volume belongs to, and the title page text does not show the year", ["year"]);
    if (compared.has("title")) return result({ ...shared(check, source), outcome: "pass", evidence });
    return open("lookup_silent", "not compared with a catalogue: the saved lookups state no title", ["title"]);
  });
}

export const identifiedSources = (corpus: Corpus, texts: SourceTexts) => describedSources(corpus, texts)
  .filter((s) => list(s.data!.identifiers).length > 0);

export function identifierResults(corpus: Corpus, texts = new SourceTexts(corpus)): Result[] {
  const check = "id.resolves";
  return identifiedSources(corpus, texts).flatMap((source) => list(source.data!.identifiers).map((identifier) => {
    const name = `${String(identifier.scheme)}:${String(identifier.value)}`;
    const base = [location("source_file", source.path), keyOf(source), meta("identifier", name)];
    const parts = { ...shared(check, source), locus: name };
    const lookup = lookupsOf(corpus, idOf(source)!).find((l) => identifierKey(l.data!.identifier) === identifierKey(identifier));
    const uncompared = (reason: string, line: string, evidence: Evidence[]) =>
      result({ ...parts, outcome: "unverifiable", reason, evidence: [...evidence, coverageLine(line)], coverage: true });
    if (!lookup || isRetired(lookup.data!)) return uncompared("no_lookup", "identifiers with no saved lookup", base);
    const evidence = [...base, location("lookup_file", lookup.path), meta("looked_up", `${String(lookup.data!.resolver)} on ${String(lookup.data!.queried_at).slice(0, 10)}`)];
    if (lookup.data!.outcome === "not_found") return result({ ...parts, outcome: "fail", reason: "not_found", evidence });
    if (lookup.data!.outcome !== "found") return uncompared("lookup_error", "identifiers whose saved lookup could not be read", evidence);
    const theirs = isObject(lookup.data!.found) ? text(lookup.data!.found.title) : undefined;
    const mine = describe(source.data!).title;
    if (!theirs || !mine) return uncompared("lookup_silent", "identifiers with no title on one side to compare", evidence);
    if (catalogueTitleMatches(describe(source.data!), theirs)) return result({ ...parts, outcome: "pass", evidence });
    return result({ ...parts, outcome: "fail", reason: "other_work", evidence: [...evidence, meta("title_in_record", mine), { name: "title_in_lookup", class: "source_text", value: theirs }] });
  }));
}
