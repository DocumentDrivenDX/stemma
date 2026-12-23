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
const locale = localeText as unknown as string;
const HOLD_OPEN = "";
const HOLD_CLOSE = "";

const formats = CSL.Output.Formats as Record<string, Record<string, unknown>>;
formats.stemma ??= {
  ...formats.text,
  "@font-style/italic": `${ITALIC_OPEN}%%STRING%%${ITALIC_CLOSE}`,
  "@font-style/oblique": `${ITALIC_OPEN}%%STRING%%${ITALIC_CLOSE}`,
};

export interface CiteItem {
  key: string;
  label?: string;
  locator?: string;
  before?: string;
  after?: string;
  captured?: Captured;
  suppressAuthor?: boolean;
}
export interface Cluster { note: number; items: CiteItem[] }
export type Problem =
  | { note: number; key: string; problem: "no_source" }
  | { note: number; key: string; problem: "private_use_text" }
  | { note: number; key: string; problem: "version_differs"; record: string; read: string }
  | { note: number; key: string; problem: "number_differs"; record: string; read: string };

export const problemWords = (p: Problem): string => (
  p.problem === "no_source" ? `no source has the key ${p.key}`
    : p.problem === "private_use_text" ? `the record of ${p.key} holds characters the formatter reserves`
    : p.problem === "version_differs"
      ? `the record of ${p.key} states the version ${p.record}, and the text quoted is version ${p.read}; the citation shows ${p.read}, the version that was read. Correct the record, or quote the version you mean to cite`
      : `the record of ${p.key} gives the number ${p.record}, and the text quoted is ${p.read}; the citation shows both. Check which request for comments you mean to cite`);

export interface TechnicalForm {
  form: string;
  added: string[];
}

export const technicalWords = (works: number): string =>
  `Unverified: the citation forms of ${works} technical source(s) have not been compared with a style manual or approved.`;

export interface Formatted {
  citations: string[];
  bibliography: string[];
  bare: string[];
  cited: { source: string; listed: string }[][];
  bibliographyIds: string[][];
  problems: Problem[];
  items: Record<string, CslItem>;
  technical: Record<string, TechnicalForm>;
}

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
export function italicRuns(formatted: string): { text: string; italic: boolean }[] {
  const out: { text: string; italic: boolean }[] = [];
  let depth = 0;
  for (const piece of formatted.split(new RegExp(`(${ITALIC_OPEN}|${ITALIC_CLOSE})`))) {
    if (piece === ITALIC_OPEN) depth++;
    else if (piece === ITALIC_CLOSE) depth = Math.max(0, depth - 1);
    else if (piece !== "") out.push({ text: piece, italic: depth % 2 === 1 });
  }
  return out;
}

export const plainRuns = (formatted: string): string => italicRuns(formatted).map((r) => r.text).join("");

const hasPrivate =(v: unknown): boolean => /[]/.test(JSON.stringify(v));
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
      const added = (applied?.shown ?? []).filter((s) => s.variable === undefined || !printed(engineId, s.variable)).map((s) => s.held);
      const form = technicalFormOf(engineItems[engineId]!, item.captured);
      if (form !== undefined) {
        const known = technical[target] ??= { form, added: [] };
        known.added = [...new Set([...known.added, ...added])];
      }
      const after = `${added.length > 0 ? ` (${added.join(", ")})` : ""}${item.after ?? ""}`;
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
  const listed = new Set<string>(usedIds);
  for (const key of include) {
    const id = idOf(key, 0);
    const record = id === undefined ? undefined : corpus.byId.get(id)?.data as JsonObject | undefined;
    if (!record) continue;
    const target = (record.type === "personal_communication" ? containerOf(corpus, record) : undefined) ?? record;
    const targetId = String(target.id);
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
