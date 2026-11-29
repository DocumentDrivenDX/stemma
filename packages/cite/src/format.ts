// Notes and bibliography formatted by citeproc-js with the pinned Chicago style
// and locale (ADR-005, CONTRACT-006 G). Every citation is formatted in note
// order with its note number, so that first and shortened forms follow the
// style. Text Stemma puts before or after an item, such as a verbatim
// quotation, never passes through the processor: it is put in by a placeholder
// after formatting, so the processor cannot change a character of it. Output is
// Markdown with *italic*.
import CSL from "citeproc";
import { canonical, type Corpus, type JsonObject, printedPlaces } from "@stemma/records";
import { type Captured, withCaptured } from "./captured.ts";
import { cslItem, type CslItem, containerOf, sourceByKey } from "./csl.ts";
import style from "../vendor/chicago-notes-bibliography.csl" with { type: "text" };
import localeText from "../vendor/locales-en-US.xml" with { type: "text" };
import pins from "../vendor/pins.json";

export const CITEPROC_VERSION: string = pins.citeproc.version;
export const STYLE = { file: pins.style.file, title: pins.style.title, edition: pins.style.edition, commit: pins.style.commit, sha256: pins.style.sha256 };
export const LOCALE = { file: pins.locale.file, commit: pins.locale.commit, sha256: pins.locale.sha256 };

const ITALIC_OPEN = "";
const ITALIC_CLOSE = "";
// Some type declarations take an .xml import for a parsed document; it is text here.
const locale = localeText as unknown as string;
const HOLD_OPEN = "";
const HOLD_CLOSE = "";

// A plain-text output format whose only markup is italic, as two private-use
// characters that no record text may contain (checked below).
const formats = CSL.Output.Formats as Record<string, Record<string, unknown>>;
formats.stemma ??= {
  ...formats.text,
  "@font-style/italic": `${ITALIC_OPEN}%%STRING%%${ITALIC_CLOSE}`,
  "@font-style/oblique": `${ITALIC_OPEN}%%STRING%%${ITALIC_CLOSE}`,
};

export interface CiteItem {
  /** A citation key, a key alias, or a source record ID. */
  key: string;
  /** A CSL locator term and the printed value, such as page and 88–89. */
  label?: string;
  locator?: string;
  /** Markdown put before the formatted item, such as a quotation it supports. */
  before?: string;
  /** Markdown put after the formatted item, before the next item's separator. */
  after?: string;
  /** The version of the text that was read, which the citation shows (FR-99). */
  captured?: Captured;
  /** Leaves the author's name out, where the writer's own sentence gives it. */
  suppressAuthor?: boolean;
}
/** One citation: its items, and the note it is in (several citations may share a note). */
export interface Cluster { note: number; items: CiteItem[] }
export type Problem =
  | { note: number; key: string; problem: "no_source" }
  | { note: number; key: string; problem: "private_use_text" }
  | { note: number; key: string; problem: "version_differs"; record: string; read: string }
  | { note: number; key: string; problem: "number_differs"; record: string; read: string };

/** What a problem means, and what to do about it. None stops a build. */
export const problemWords = (p: Problem): string => (
  p.problem === "no_source" ? `no source has the key ${p.key}`
    : p.problem === "private_use_text" ? `the record of ${p.key} holds characters the formatter reserves`
    : p.problem === "version_differs"
      ? `the record of ${p.key} states the version ${p.record}, and the text quoted is version ${p.read}; the citation shows ${p.read}, the version that was read. Correct the record, or quote the version you mean to cite`
      : `the record of ${p.key} gives the number ${p.record}, and the text quoted is ${p.read}; the citation shows both. Check which request for comments you mean to cite`);

/** The form of a technical source's citation, for the forms that are labelled unverified (FR-106). */
export interface TechnicalForm {
  form: string;
  /** What the pinned style prints no place for in this item, so that a note adds it in parentheses after the citation. */
  added: string[];
}

/** What a command that formatted technical forms says about them. */
export const technicalWords = (works: number): string =>
  `Unverified: the citation forms of ${works} technical source(s) have not been compared with a style manual or approved.`;

export interface Formatted {
  /** One Markdown string for each cluster, in order. */
  citations: string[];
  bibliography: string[];
  /** For each cluster, its citation without the text its items put before them. */
  bare: string[];
  /** For each cluster, the sources its items name, with the source each is listed under in the bibliography. */
  cited: { source: string; listed: string }[][];
  /** For each bibliography entry, in order, the IDs of the sources the processor made it from. */
  bibliographyIds: string[][];
  problems: Problem[];
  /** The CSL-JSON items of the records cited and listed, by source ID, without any captured version. */
  items: Record<string, CslItem>;
  /** The technical forms used, by the ID of the source each work is listed under. */
  technical: Record<string, TechnicalForm>;
}

/** What kind of technical source an item is cited as, if any. A version that was read makes any work one. */
function technicalFormOf(item: CslItem, captured: Captured | undefined): string | undefined {
  const said = (name: string) => (typeof item[name] === "string" ? item[name] as string : "");
  if (item.type === "software") return captured?.commit !== undefined ? "source code at a commit" : "software";
  if (captured?.basis === "rfc_address" || /^RFC \d+$/.test(said("number")) || /request for comments/i.test(said("genre"))) return "request for comments";
  if (item.type === "standard") return "specification or standard";
  if (item.type === "dataset") return "dataset";
  if (captured?.basis === "arxiv_address" || (item.type === "article" && /preprint/i.test(said("genre")))) return "preprint";
  if (item.type === "webpage") {
    if (said("version") !== "" || captured?.commit !== undefined) return "documentation for a release";
    const authors = Array.isArray(item.author) ? item.author as JsonObject[] : [];
    return authors.some((a) => a.literal !== undefined) || said("publisher") !== "" ? "web page of an organization" : "web page";
  }
  if (captured?.commit !== undefined) return "source code at a commit";
  return captured ? "work cited at a version" : undefined;
}

const markdown = (s: string): string => s.replaceAll(ITALIC_OPEN, "*").replaceAll(ITALIC_CLOSE, "*");
/** A stretch of formatted text as the processor made it, from a `runs` result, with whether it is set in italics. */
export function italicRuns(formatted: string): { text: string; italic: boolean }[] {
  const out: { text: string; italic: boolean }[] = [];
  // The style turns italics off inside italics by marking the inner words again.
  let depth = 0;
  for (const piece of formatted.split(new RegExp(`(${ITALIC_OPEN}|${ITALIC_CLOSE})`))) {
    if (piece === ITALIC_OPEN) depth++;
    else if (piece === ITALIC_CLOSE) depth = Math.max(0, depth - 1);
    else if (piece !== "") out.push({ text: piece, italic: depth % 2 === 1 });
  }
  return out;
}

/** A `runs` result as plain words. */
export const plainRuns = (formatted: string): string => italicRuns(formatted).map((r) => r.text).join("");

const hasPrivate =(v: unknown): boolean => /[]/.test(JSON.stringify(v));
// While compiling a style, the processor looks up each macro it expands by
// walking the whole parsed style, which made that walk most of the time taken
// to format anything. The macros it holds do not change while it compiles, so
// they are listed once for each parsed style and looked up by name.
type StyleNode = { name?: string; attrs?: Record<string, string>; children?: unknown[] };
type NodeSearch = (this: unknown, node: StyleNode, name: string, nameValue?: string, found?: StyleNode[]) => StyleNode[];
const xml = (CSL as unknown as { XmlJSON: { prototype: { getNodesByName: NodeSearch; dataObj?: StyleNode } } }).XmlJSON.prototype;
const walk = xml.getNodesByName;
const macros = new WeakMap<StyleNode, Map<string, StyleNode[]>>();
xml.getNodesByName = function (node, name, nameValue, found) {
  if (name !== "macro" || !nameValue || found || node !== (this as { dataObj?: StyleNode }).dataObj) return walk.call(this, node, name, nameValue, found);
  let byName = macros.get(node);
  if (!byName) {
    byName = new Map();
    for (const macro of walk.call(this, node, name)) {
      const own = macro.attrs?.name ?? "";
      byName.set(own, [...(byName.get(own) ?? []), macro]);
    }
    macros.set(node, byName);
  }
  return [...(byName.get(nameValue) ?? [])];
};

// Each node of the style is given its formatting attributes in a fixed order,
// which the processor found by enumerating the keys of the array that lists the
// order, a third of the time taken to compile the style. The same attributes are
// taken in the same order by walking the array itself.
const processor = CSL as unknown as { FORMAT_KEY_SEQUENCE: string[]; setDecorations: (state: unknown, attributes: Record<string, unknown>) => [string, unknown][] };
processor.setDecorations = (_state, attributes) => {
  const ret: [string, unknown][] = [];
  for (const key of processor.FORMAT_KEY_SEQUENCE) {
    if (attributes[key]) {
      ret.push([key, attributes[key]]);
      delete attributes[key];
    }
  }
  return ret;
};

const engineFor = (items: Record<string, CslItem>) => {
  const engine = new CSL.Engine({ retrieveLocale: () => locale, retrieveItem: (id: string) => items[id] }, style, "en-US", true);
  engine.setOutputFormat("stemma");
  return engine;
};
const formatOne = (engine: ReturnType<typeof engineFor>, id: string, note: number, pre: [string, number][], shown = markdown): string => {
  const out = engine.processCitationCluster({ citationID: `x${note}`, citationItems: [{ id }], properties: { noteIndex: note } }, pre, []) as [unknown, [number, string, string][]];
  return shown(out[1].find((c) => c[2] === `x${note}`)?.[1] ?? "").replace(/\.$/, "");
};

/**
 * One engine for forming a single item on the side. Compiling the style is the
 * costly step, so it is made once and emptied before each item, so that no form
 * or item affects another.
 */
function sideEngine(): (item: CslItem) => ReturnType<typeof engineFor> {
  const items: Record<string, CslItem> = {};
  let made: ReturnType<typeof engineFor> | undefined;
  return (item) => {
    items[item.id] = item;
    made ??= engineFor(items);
    made.updateItems([]);
    return made;
  };
}

/**
 * A letter printed in a collection is cited as the collection, at the page,
 * with the letter's own description before it: "Charles Darwin to Karl Semper,
 * October 2, 1879, in …" the first time, "Darwin to Semper, October 2, 1879,
 * in …" after. The style's own short form of a letter names no volume or page,
 * so a reader of a later note could not find it; this way every note names
 * where the letter is printed. The descriptions are the style's own, formed for
 * the letter with nothing of its collection: in full, and in the short form
 * (which the style forms only for a letter it treats as published, so the
 * publisher is kept for that one).
 */
function letterDescriber(corpus: Corpus, engineWith: (item: CslItem) => ReturnType<typeof engineFor>, shown: (text: string) => string): (record: JsonObject) => { full: string; short: string } {
  const described = new Map<string, { full: string; short: string }>();
  return (record) => {
    const own = cslItem(corpus, record);
    const known = described.get(own.id);
    if (known) return known;
    const bare = { ...own };
    for (const v of ["container-title", "container-title-short", "editor", "volume", "publisher", "publisher-place", "issued", "container-author", "page", "collection-title", "edition"]) delete bare[v];
    const full = formatOne(engineWith(bare), own.id, 1, [], shown);
    const engine = engineWith({ ...bare, ...(own.publisher !== undefined ? { publisher: own.publisher } : {}) });
    formatOne(engine, own.id, 1, []);
    const made = { full, short: formatOne(engine, own.id, 2, [["x1", 1]], shown) };
    described.set(own.id, made);
    return made;
  };
}

/**
 * Formats citations in order. A key that names no source is shown, marked, and
 * reported (`cite.format`); nothing is made up for it. The bibliography lists
 * the cited sources and `include`; a letter in a published collection is listed
 * under the collection, as Chicago does. With `runs`, italics come as the
 * marks `italicRuns` reads instead of Markdown asterisks, so that an asterisk a
 * record holds is never taken for one.
 */
export function formatCitations(corpus: Corpus, clusters: Cluster[], include: string[] = [], options: { runs?: boolean } = {}): Formatted {
  const shown = options.runs ? (text: string) => text : markdown;
  const items: Record<string, CslItem> = {};
  const problems: Problem[] = [];
  const idOf = (key: string, note: number): string | undefined => {
    const source = sourceByKey(corpus, key);
    if (!source) {
      problems.push({ note, key, problem: "no_source" });
      return undefined;
    }
    const id = String(source.id);
    if (!items[id]) {
      const item = cslItem(corpus, source);
      if (hasPrivate(item)) problems.push({ note, key, problem: "private_use_text" });
      items[id] = item;
    }
    return id;
  };
  // What the processor is given: each work once for each form it takes, so that
  // two versions of one source read apart are cited, and listed, as two.
  const engineItems: Record<string, CslItem> = {};
  const variants = new Map<string, Map<string, string>>();
  const realIds = new Map<string, string>();
  const variantOf = (real: string, item: CslItem): string => {
    const own = variants.get(real) ?? new Map<string, string>();
    variants.set(real, own);
    const form = canonical({ ...item, id: real });
    let id = own.get(form);
    if (id === undefined) {
      id = own.size === 0 ? real : `${real}~${own.size + 1}`;
      own.set(form, id);
      realIds.set(id, real);
      engineItems[id] = { ...item, id };
    }
    return id;
  };
  const engine = engineFor(engineItems);
  const side = sideEngine();
  const describeLetter = letterDescriber(corpus, side, shown);
  const printedKnown = new Map<string, boolean>();
  /** Whether the style's full note of the item shows what the variable holds. */
  const printed = (id: string, variable: "version" | "number"): boolean => {
    let known = printedKnown.get(`${id} ${variable}`);
    if (known === undefined) {
      const item = engineItems[id]!;
      const without = { ...item };
      delete without[variable];
      known = formatOne(side(item), id, 1, []) !== formatOne(side(without), id, 1, []);
      printedKnown.set(`${id} ${variable}`, known);
    }
    return known;
  };
  const technical: Formatted["technical"] = {};
  const usedIds = new Set<string>();
  const lettersSeen = new Set<string>();
  const citations: string[] = [];
  const bare: string[] = [];
  const cited: Formatted["cited"] = [];
  const pre: [string, number][] = [];
  clusters.forEach((cluster, n) => {
    const holds: string[] = [];
    const hold = (text: string) => `${HOLD_OPEN}${holds.push(text) - 1}${HOLD_CLOSE}`;
    const befores = new Set<number>();
    /** The held places, which end in a heading's quotation marks when no paragraph follows. */
    const closing = new Set<number>();
    const named: Formatted["cited"][number] = [];
    const citationItems: object[] = [];
    const missing: string[] = [];
    const missingBare: string[] = [];
    for (const item of cluster.items) {
      const id = idOf(item.key, cluster.note);
      if (!id) {
        const mark = `[no source for the key ${item.key}]${item.after ?? ""}`;
        missing.push(`${item.before ?? ""}${mark}`);
        missingBare.push(mark);
        continue;
      }
      const record = corpus.byId.get(id)!.data!;
      const container = record.type === "personal_communication" ? containerOf(corpus, record) : undefined;
      let target = id;
      if (item.before) befores.add(holds.length);
      let prefix = item.before ? hold(item.before) : "";
      if (container) {
        const described = describeLetter(record);
        prefix += hold(`${lettersSeen.has(id) ? described.short : described.full}, in `);
        lettersSeen.add(id);
        target = String(container.id);
        items[target] ??= cslItem(corpus, container);
      }
      named.push({ source: id, listed: target });
      if (item.captured && hasPrivate(item.captured)) problems.push({ note: cluster.note, key: item.key, problem: "private_use_text" });
      const applied = item.captured && !hasPrivate(item.captured) ? withCaptured(items[target]!, item.captured) : undefined;
      const engineId = variantOf(target, applied?.item ?? items[target]!);
      usedIds.add(engineId);
      for (const d of applied?.differences ?? []) {
        const said = { note: cluster.note, key: item.key, record: d.record, read: d.read };
        problems.push(d.variable === "version" ? { ...said, problem: "version_differs" } : { ...said, problem: "number_differs" });
      }
      // What the style prints no place for, the note says after the citation, so that it always shows what was read.
      const added = (applied?.shown ?? []).filter((s) => s.variable === undefined || !printed(engineId, s.variable)).map((s) => s.held);
      const form = technicalFormOf(engineItems[engineId]!, item.captured);
      if (form !== undefined) {
        const known = technical[target] ??= { form, added: [] };
        known.added = [...new Set([...known.added, ...added])];
      }
      const after = `${added.length > 0 ? ` (${added.join(", ")})` : ""}${item.after ?? ""}`;
      // A section that Stemma names is printed as the place itself, "§ 4.2, para. 3": the
      // processor is given a stand-in under the label it puts no term before.
      const placed = item.locator && item.label === "section" ? printedPlaces(item.locator) : undefined;
      if (placed !== undefined) closing.add(holds.length);
      citationItems.push({
        id: engineId, ...(item.locator ? (placed !== undefined ? { locator: hold(placed), label: "page" } :{ locator: item.locator, label: item.label ?? "page" }) : {}),
        ...(prefix ? { prefix } : {}), ...(after ? { suffix: hold(after) } : {}),
        ...(item.suppressAuthor ? { "suppress-author": true } : {}),
      });
    }
    let text = "";
    let without = "";
    if (citationItems.length > 0) {
      const id = `c${n}`;
      const [, changed] = engine.processCitationCluster({ citationID: id, citationItems, properties: { noteIndex: cluster.note } }, pre, []) as [unknown, [number, string, string][]];
      pre.push([id, cluster.note]);
      const made = shown(changed.find((c) => c[2] === id)?.[1] ?? "");
      // The style's comma or full stop goes inside the marks that end a heading held here.
      const fill = (put: (i: number) => string) => made.replace(new RegExp(`${HOLD_OPEN}(\\d+)${HOLD_CLOSE}([,.]?)`, "g"), (_, i: string, stop: string) => {
        const held = put(Number(i));
        return stop !== "" && closing.has(Number(i)) && held.endsWith("”") ? `${held.slice(0, -1)}${stop}”` : `${held}${stop}`;
      });
      text = fill((i) => holds[i]!);
      without = fill((i) => (befores.has(i) ? "" : holds[i]!));
    }
    citations.push([text, ...missing].filter(Boolean).join(" "));
    bare.push([without, ...missingBare].filter(Boolean).join(" "));
    cited.push(named);
  });
  // The bibliography: a letter is listed under its collection.
  const listed = new Set<string>(usedIds);
  for (const key of include) {
    const id = idOf(key, 0);
    const record = id === undefined ? undefined : corpus.byId.get(id)?.data as JsonObject | undefined;
    if (!record) continue;
    const target = (record.type === "personal_communication" ? containerOf(corpus, record) : undefined) ?? record;
    const targetId = String(target.id);
    // A work already listed as it was cited is not listed a second time without its version.
    if ([...usedIds].some((used) => realIds.get(used) === targetId)) continue;
    items[targetId] ??= cslItem(corpus, target);
    const engineId = variantOf(targetId, items[targetId]!);
    const form = technicalFormOf(engineItems[engineId]!, undefined);
    if (form !== undefined) technical[targetId] ??= { form, added: [] };
    listed.add(engineId);
  }
  engine.updateItems([...listed].sort());
  const made = engine.makeBibliography() as [{ entry_ids: unknown[][] }, string[]] | false;
  const bibliography = made ? made[1].map((e) => shown(e.trim())) : [];
  const bibliographyIds = made ? made[0].entry_ids.map((ids) => ids.map((id) => realIds.get(String(id)) ?? String(id))) : [];
  return { citations, bibliography, bare, cited, bibliographyIds, problems, items, technical };
}

export type { CslItem };
