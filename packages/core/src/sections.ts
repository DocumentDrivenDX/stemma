// Places a reader can find in a source with no pages (CONTRACT-001 G; FR-101):
// its sections, each with the number or heading the document states and its own
// anchor, and the paragraphs counted within each. Nothing here is made up: a
// section number is one a heading states, and a section that no number or
// heading tells apart is given no name.
import {
  blockText, type Corpus, innerHeading, isObject, type JsonObject, paragraphList, PARAGRAPH_ROLES, type Place, PLACE_ANCHOR, readPlaces, recordedConverter,
  rulesFor, SECTION_NUMBER, writePlaces,
} from "@stemma/records";
import { blockSpans, type TextView } from "./matching/texts.ts";
import { activeWhere } from "./corpus-index.ts";

export interface Section {
  /** The heading's words, on one line, without a mark a page puts beside it to link to it. */
  heading: string;
  /** The number the document states for it. */
  number?: string;
  /** What follows the stated number in the heading. */
  title: string;
  level: number;
  anchor?: string;
  /** The sections it lies under, outermost first, as positions in the list. */
  under: number[];
  /** Where it lies in the joined main stream, from its heading to the next heading. */
  start: number;
  end: number;
  paragraphs: { start: number; end: number }[];
}

const headingWords = (text: string): string =>
  text.replace(/\p{Co}/gu, "").replace(/\s+/g, " ").trim().replace(/(?:\s+[#§]|\s*¶)+$/u, "");

const NUMBER = "(?:\\d{1,3}|[A-Z])(?:\\.\\d{1,3})*";
/** "§ 4.2", "Section 4.2". */
const MARKED = new RegExp(`^(?:§\\s*|(?:Section|SECTION|Sec\\.)\\s+)(${NUMBER})(?:\\.(?=\\s|$)|(?=\\s|:|$))[:\\s]*(.*)$`, "u");
/** "4.", "4.2.", "E.1.": the full stop after a number sets it off. A letter alone is an initial, not a number. */
const STOPPED = /^((?:\d{1,3}|[A-Z](?=\.\d))(?:\.\d{1,3})*)\.\s+(?=[\p{L}"'‘“(`[_])(.*)$/u;
/** "4.2 Locks": with no full stop, a number counts only in a chain of numbers where a heading sets one off or marks it. */
const BARE = /^(\d{1,3}(?:\.\d{1,3})*|[A-Z](?:\.\d{1,3})+)\s+(?=[\p{Lu}\p{Lo}"‘“(`[_])(.*)$/u;

/** The section number each heading states, in order. A number that may be a quantity or a version is not taken for one. */
function statedNumbers(headings: string[]): ({ number: string; title: string } | undefined)[] {
  const read = headings.map((heading) => {
    const sure = MARKED.exec(heading) ?? STOPPED.exec(heading);
    if (sure) return { number: sure[1]!, title: sure[2]!, sure: true };
    const bare = BARE.exec(heading);
    return bare ? { number: bare[1]!, title: bare[2]!, sure: false } : undefined;
  });
  // A number belongs to the chain of the numbers above and below it that headings also state. Bare numbers vouch
  // for nothing between themselves, as "16 Released" and "16.1 Changes" would: somewhere in a chain a heading has
  // to set a number off with a full stop or mark it.
  const all = new Set(read.flatMap((r) => r?.number ?? []));
  const chainOf = (number: string): string => {
    const dot = number.lastIndexOf(".");
    return dot >= 0 && all.has(number.slice(0, dot)) ? chainOf(number.slice(0, dot)) : number;
  };
  const sureChains = new Set(read.flatMap((r) => (r?.sure ? [chainOf(r.number)] : [])));
  return read.map((r) => (r && (r.sure || sureChains.has(chainOf(r.number))) ? { number: r.number, title: r.title } : undefined));
}

const made = new WeakMap<TextView, Section[]>();

/** The sections of a source file with no pages, in reading order: one for each heading. */
export function sectionsOf(view: TextView): Section[] {
  const known = made.get(view);
  if (known) return known;
  const headings: { heading: string; level: number; anchor?: string; start: number }[] = [];
  const paragraphs: { start: number; end: number }[] = [];
  for (const span of view.paged ? [] : view.streams.main.spans) {
    const part = view.part(span.index)!;
    for (const { block, start, end } of blockSpans(part.part, part.streams.main)) {
      if (PARAGRAPH_ROLES.includes(block.role)) paragraphs.push({ start: span.start + start, end: span.start + end });
      if (block.role !== "heading") continue;
      headings.push({
        heading: headingWords(blockText(block)), level: Number(block.level) || 6, start: span.start + start,
        ...(block.anchor ? { anchor: block.anchor } : {}),
      });
    }
  }
  const numbers = statedNumbers(headings.map((h) => h.heading));
  const open: number[] = [];
  let next = 0;
  const sections = headings.map((h, i): Section => {
    while (open.length > 0 && headings[open.at(-1)!]!.level >= h.level) open.pop();
    const under = [...open];
    open.push(i);
    const end = headings[i + 1]?.start ?? view.streams.main.text.length;
    while (next < paragraphs.length && paragraphs[next]!.start < h.start) next++;
    const first = next;
    while (next < paragraphs.length && paragraphs[next]!.start < end) next++;
    return {
      ...h, under, end, paragraphs: paragraphs.slice(first, next),
      ...(numbers[i] ? { number: numbers[i]!.number, title: numbers[i]!.title } : { title: h.heading }),
    };
  });
  made.set(view, sections);
  return sections;
}

/** The formats whose headings say where a passage lies: web pages and Markdown. */
const SECTIONED = ["text/html", "application/xhtml+xml", "text/markdown"];

/**
 * Whether a passage copied now from this source file is located by section. Only
 * text converted under rules version 3 is, so a source file made before keeps
 * the chapter or paragraph it was cited by (CONTRACT-001 G).
 */
export function citesBySection(view: TextView): boolean {
  const manifest = view.loaded.manifest.data!;
  const recorded = recordedConverter(manifest);
  const original = isObject(manifest.original) ? manifest.original : {};
  const files = Array.isArray(original.files) ? original.files.filter(isObject) : [];
  return !view.paged && recorded !== undefined && rulesFor(recorded) !== "2" && files.some((f) => SECTIONED.includes(String(f.media_type)));
}

const countBy = (values: string[]): Map<string, number> => {
  const counted = new Map<string, number>();
  for (const value of values) counted.set(value, (counted.get(value) ?? 0) + 1);
  return counted;
};

const names = new WeakMap<Section[], (at: number) => Pick<Place, "number" | "headings" | "anchor"> | undefined>();

/**
 * What names each section so that a reader can find it: its number where no
 * other section states the same one; else its heading, with as many of the
 * headings above it as it takes to be the only one; else, as where a page's tabs
 * repeat its headings, the same from the anchor of the first heading listed.
 * Undefined where none does.
 */
function namer(sections: Section[]): (at: number) => Pick<Place, "number" | "headings" | "anchor"> | undefined {
  const known = names.get(sections);
  if (known) return known;
  const numbered = countBy(sections.flatMap((s) => s.number ?? []));
  const chain = (at: number, depth: number): string[] => [...sections[at]!.under.slice(sections[at]!.under.length - depth), at].map((i) => innerHeading(sections[i]!.heading));
  /** The anchor of the first heading a chain of this depth lists, where a place can name it. */
  const anchorAt = (at: number, depth: number): string | undefined => {
    const { anchor } = sections[depth === 0 ? at : sections[at]!.under.at(-depth)!]!;
    return anchor !== undefined && PLACE_ANCHOR.test(anchor) ? anchor : undefined;
  };
  const chains: Map<string, number>[] = [];
  const among = (depth: number): Map<string, number> => (chains[depth] ??=
    countBy(sections.flatMap((s, i) => (s.under.length >= depth ? [JSON.stringify(chain(i, depth))] : []))));
  const anchored: Map<string, number>[] = [];
  const amongAnchored = (depth: number): Map<string, number> => (anchored[depth] ??=
    countBy(sections.flatMap((s, i) => (s.under.length >= depth && anchorAt(i, depth) ? [JSON.stringify([anchorAt(i, depth), ...chain(i, depth)])] : []))));
  const name = (at: number): Pick<Place, "number" | "headings" | "anchor"> | undefined => {
    const { number, heading, under } = sections[at]!;
    if (number !== undefined && SECTION_NUMBER.test(number) && numbered.get(number) === 1) return { number };
    if (heading === "") return undefined;
    for (let depth = 0; depth <= under.length; depth++) {
      const headings = chain(at, depth);
      if (headings.every(Boolean) && among(depth).get(JSON.stringify(headings)) === 1) return { headings };
    }
    for (let depth = 0; depth <= under.length; depth++) {
      const headings = chain(at, depth);
      const anchor = anchorAt(at, depth);
      if (anchor && headings.every(Boolean) && amongAnchored(depth).get(JSON.stringify([anchor, ...headings])) === 1) return { anchor, headings };
    }
    return undefined;
  };
  names.set(sections, name);
  return name;
}

/** The sections a span of the main stream touches, each with the paragraphs of it that the span touches. */
export function sectionsTouched(view: TextView, start: number, end: number): { at: number; paragraphs: number[] }[] {
  return sectionsOf(view).flatMap((s, at) => (s.start < end && s.end > start
    ? [{ at, paragraphs: s.paragraphs.flatMap((p, i) => (p.start < end && p.end > start ? [i + 1] : [])) }]
    : []));
}

export interface SectionLocator { label: "section"; value: string; anchor?: string }

/**
 * The locator of a span by section and paragraph within it, with the anchor of
 * the section it starts in. Undefined where the span starts before the first
 * heading, or lies in a section that nothing tells apart.
 */
export function sectionLocator(view: TextView, start: number, end: number): SectionLocator | undefined {
  const sections = sectionsOf(view);
  if (sections.length === 0 || start < sections[0]!.start) return undefined;
  const name = namer(sections);
  const touched = sectionsTouched(view, start, end);
  const places: Place[] = [];
  for (const { at, paragraphs } of touched) {
    const named = name(at);
    if (!named) return undefined;
    places.push({ ...named, ...(paragraphs.length > 0 ? { paragraphs } : {}) });
  }
  if (places.length === 0) return undefined;
  const { anchor } = sections[touched[0]!.at]!;
  return { label: "section", value: writePlaces(places), ...(anchor ? { anchor } : {}) };
}

/** A number an author may cite: the forms `statedNumbers` takes, and longer ones such as a statute's. */
const CITED_NUMBER = /^(?:\d{1,5}|[A-Z])(?:\.\d{1,5})*$/;

/**
 * The places a `section` locator names: as a passage writes them, or as an
 * author may type one, such as `4.2`, `§ 4.2, para. 3` or a heading's words.
 * Undefined for a form that cannot be compared, such as a range of sections.
 */
export function citedPlaces(locator: JsonObject): Place[] | undefined {
  if (locator.label !== "section" || typeof locator.value !== "string" || locator.end !== undefined) return undefined;
  const value = locator.value.trim();
  const written = readPlaces(value);
  if (written) return written;
  const out: Place[] = [];
  for (const piece of value.split(/;\s*/)) {
    const [, before = "", list] = /^(.*?)(?:,?\s*(?:paras?\.|paragraphs?|¶¶?)\s*(\d[\d\s,–—-]*))?$/su.exec(piece.trim())!;
    const name = before.replace(/^(?:§\s*|(?:section|sec\.)\s+)/i, "").replace(/[,.]$/, "").trim();
    const paragraphs = list === undefined ? undefined : paragraphList(list);
    if (name === "" || (list !== undefined && !paragraphs) || /^\d[\d.]*\s*(?:ff?\.?|[-–—])/u.test(name) || name.startsWith("§")) return undefined;
    const quoted = /^[“"](.*)[”"]$/su.exec(name);
    out.push({
      ...(CITED_NUMBER.test(name) ? { number: name } : { headings: quoted ? quoted[1]!.split(/[”"] > [“"]/) : [name] }),
      ...(paragraphs ? { paragraphs } : {}),
    });
  }
  return out;
}

/** Headings compared whatever their case and the kind of their quotation marks. */
const alike = (text: string): string => text.normalize("NFC").replace(/[“”"‘’]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();

const startsNumbered = /^(?:§\s*|(?:Section|Appendix)\s+)?(?:\d|[A-Z]\.\d)/;

/** Whether any heading here begins with a number, so that a cited number can be looked for. */
const numbersHeadings = (view: TextView): boolean => sectionsOf(view).some((s) => s.number !== undefined || startsNumbered.test(s.heading));

/** The sections of a source file that a cited place may be, by position. */
function sectionsNamed(view: TextView, place: Place): number[] {
  const sections = sectionsOf(view);
  const all = sections.map((_, i) => i);
  if (place.number !== undefined) {
    const number = place.number;
    const stated = all.filter((i) => sections[i]!.number === number);
    if (stated.length > 0) return stated;
    // A heading may begin with the number in a form the rule for stated numbers does not take.
    const begins = new RegExp(`^(?:§\\s*|(?:Section|Appendix)\\s+)?${number.replace(/\./g, "\\.")}(?!\\.?[\\p{L}\\p{N}])`, "u");
    return all.filter((i) => begins.test(sections[i]!.heading));
  }
  const wanted = (place.headings ?? []).map(alike);
  const own = wanted.pop();
  const matches = all.filter((i) => {
    const s = sections[i]!;
    if (alike(s.heading) !== own && alike(s.title) !== own) return false;
    let from = 0;
    return wanted.every((above) => {
      const at = s.under.slice(from).findIndex((u) => alike(sections[u]!.heading) === above);
      from += at + 1;
      return at >= 0;
    });
  });
  // As a passage names it: the headings given are the ones directly above.
  const nearest = matches.filter((i) => {
    const above = sections[i]!.under.slice(sections[i]!.under.length - wanted.length);
    return above.length === wanted.length && above.every((u, n) => alike(sections[u]!.heading) === wanted[n]);
  });
  // An anchor names the first heading listed, which a page that repeats its headings tells apart by it.
  if (place.anchor !== undefined) return nearest.filter((i) => sections[wanted.length === 0 ? i : sections[i]!.under.at(-wanted.length)!]!.anchor === place.anchor);
  return nearest.length > 0 ? nearest : matches;
}

/** The source files of a source whose sections a `section` locator can be compared with. */
export const sectionedViews = (views: TextView[]): TextView[] => views.filter((v) => !v.paged && sectionsOf(v).length > 0);

export interface SectionVerdict {
  outcome: "pass" | "fail" | "unverifiable";
  reason?: "section_not_found" | "no_extent" | "unparsable_locator";
  problems: string[];
}

/** Whether the sections a locator names, and the paragraphs it counts within them, are in these source files. */
export function judgeSections(views: TextView[], other: boolean, locator: JsonObject): SectionVerdict {
  const places = citedPlaces(locator);
  if (!places) return { outcome: "unverifiable", reason: "unparsable_locator", problems: [] };
  const problems: string[] = [];
  let open = false;
  for (const place of places) {
    const matches = views.flatMap((view) => sectionsNamed(view, place).map((at) => sectionsOf(view)[at]!));
    const shown = place.number !== undefined ? `section ${place.number}`
      : `the heading ${(place.headings ?? []).map((h) => `“${h}”`).join(" > ")}${place.anchor !== undefined ? ` at the anchor #${place.anchor}` : ""}`;
    if (matches.length === 0) {
      // Another source file with no such headings may hold the place, and headings with no numbers show none to compare.
      if (other || (place.number !== undefined && !views.some(numbersHeadings))) open = true;
      else problems.push(`${shown} is not among the headings`);
      continue;
    }
    const most = Math.max(...matches.map((s) => s.paragraphs.length));
    if (Math.max(0, ...(place.paragraphs ?? [])) > most) problems.push(`${shown} has ${most} paragraph(s) before the next heading`);
  }
  if (problems.length > 0) return { outcome: "fail", reason: "section_not_found", problems };
  return open ? { outcome: "unverifiable", reason: "no_extent", problems } : { outcome: "pass", problems };
}

/**
 * Where a span of a source file's main stream lies against cited places. A
 * place with no paragraph takes in the sections under it; paragraphs are those
 * of the named section itself.
 */
export function spanAmongSections(view: TextView, start: number, end: number, places: Place[]): "covered" | "partly" | "elsewhere" | "unknown" {
  const sections = sectionedViews([view]).length > 0 ? sectionsOf(view) : [];
  if (sections.length === 0) return "unknown";
  const named = places.map((place) => ({ place, at: new Set(sectionsNamed(view, place)) }));
  if (named.some((n) => n.at.size === 0 && n.place.number !== undefined) && !numbersHeadings(view)) return "unknown";
  const pieces: boolean[] = sectionsTouched(view, start, end).flatMap(({ at, paragraphs }) =>
    (paragraphs.length > 0 ? paragraphs : [undefined]).map((n) => named.some((c) => (c.place.paragraphs
      ? c.at.has(at) && n !== undefined && c.place.paragraphs.includes(n)
      : [at, ...sections[at]!.under].some((s) => c.at.has(s))))));
  // Words before the first heading lie in no section.
  if (start < sections[0]!.start) pieces.push(false);
  return pieces.every(Boolean) ? "covered" : pieces.some(Boolean) ? "partly" : "elsewhere";
}

/**
 * The address that opens a passage's section in the original: the address the
 * original was retrieved from, with the section's own anchor. Undefined without
 * both.
 */
export function placeLink(corpus: Corpus, text: string, locator: unknown): string | undefined {
  const anchor = isObject(locator as JsonObject) ? (locator as JsonObject).anchor : undefined;
  const manifest = corpus.texts.get(text)?.manifest.data;
  if (typeof anchor !== "string" || !manifest || !isObject(manifest.original)) return undefined;
  const files = Array.isArray(manifest.original.files) ? manifest.original.files.filter(isObject) : [];
  const hashes = new Set(files.map((f) => f.sha256));
  const address = activeWhere(corpus, "upstream", "source", manifest.source).map((f) => f.data!)
    .find((d) => typeof d.url === "string" && /^https?:\/\//i.test(d.url) && hashes.has(d.sha256))?.url;
  if (typeof address !== "string") return undefined;
  const fragment = encodeURI(anchor).replace(/[#()<>[\]|`'"]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`)
    // A name already written with escapes keeps them.
    .replace(/%25(?=[0-9A-Fa-f]{2})/g, "%");
  return `${address.split("#")[0]!.replace(/[<>|`\s]/g, (c) => encodeURIComponent(c))}#${fragment}`;
}
