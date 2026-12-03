// A research report assembled from its manuscript and the project's passage and
// source records (CONTRACT-006 I). Every quotation is copied from a source file
// by the address in a passage record, never typed; notes and bibliography are
// formatted by citeproc-js; the outputs are Markdown, Typst source, and a
// verification table kept apart from the publication. The same inputs give the
// same bytes.
import { type Captured, type Cluster, containerOf, formatCitations, type Formatted, problemWords, sourceByKey, type TextVersion, versionOfText } from "@stemma/cite";
import { keepsLayout, layoutAt, type LayoutPiece, placeLink, preformatted, recordedLayout, runInQuotation, SourceTexts, textAt, type TextView, unitAt } from "@stemma/core";
import { type Corpus, isLocalPath, isObject, isRetired, joinPlaces, type JsonObject, versionWords } from "@stemma/records";
import { blockPlain, mapBlock, markdownBlock, markdownLimits, type QuoteBlock, quoteBlocks, type Segment as QuotedSegment, typstBlock, typstLimits } from "./blocks.ts";

export class ReportError extends Error {}

export interface QuotationSpec {
  id: string;
  /** The citation key (or source ID) of the work the quotation is cited to. */
  cites: string;
  passages: { passage: string; join?: string; join_note?: string }[];
  /** The passage is a note on its page: the locator gains "n". */
  note?: boolean;
  corrections?: { was: string; now: string; by: string; basis: string }[];
  italic?: string[];
  keep_hyphens?: string[];
  /** How the quotation and its page were compared with the page. */
  checked?: string;
}
export interface ReportSpec {
  manuscript: string;
  /** The author's name for this version of the report. Authorship marks apply to the version they name. */
  version?: string;
  quotations: QuotationSpec[];
  verification?: { preamble?: string[] };
}

export interface Rendered {
  id: string; cites: string; text: string; locator: string;
  /** The kind of place the passages give, such as page or paragraph (CONTRACT-006 G). */
  label: string; joined: string[]; spec: QuotationSpec;
  provenance: { passage: string; address: string; labelBasis: string[] }[];
  /** Addresses that open the cited sections in the originals, where the passages keep their anchors. */
  links?: string[];
  /** Copied from a passage record, because the source text is not held here to compare it with. */
  uncompared?: true;
  /** The version of the text quoted, as its records give it, which the citation shows. */
  captured?: Captured;
  /** Versions recorded for the texts quoted with no record of how they were learned, which no citation shows. */
  untraced?: string[];
  /** The versions of passages that do not come from one version, so that the citation shows none. */
  versionsDiffer?: string[];
  /** A version recorded for a text quoted looks like a path on someone's machine, so no output gives it. */
  versionWithheld?: true;
  /** For a quotation of preformatted text or a table, what it prints as, instead of in quotation marks (FR-108). */
  blocks?: QuoteBlock[];
  /** Of the layout, what the build could not keep or could not tell. */
  layoutLost?: string[];
}

const INDENT_NOT_KEPT = "the passage starts after the indent of its first line, so that indent is missing from the block: capture the lines again";
const LAYOUT_UNKNOWN = "its source text is not held here and its passage record does not say whether the words are preformatted text or a table, so they are printed as running text, which may not be their layout";
const ITALIC_NOT_SET = "italics are not set within preformatted text or a table";

/** Whether a passage of several lines begins just after the indent of a line of preformatted text. */
function indentLeftOut(view: TextView, passage: JsonObject, layout: LayoutPiece[], exact: string): boolean {
  const first = (passage.anchor as JsonObject[])[0]!;
  if (layout[0]?.role !== "preformatted" || layout[0].start !== 0 || first.stream !== "main" || !exact.trim().includes("\n")) return false;
  const span = view.streams.main.spans.find((s) => s.index === Number(first.index))!;
  const at = span.start + unitAt(view.part(Number(first.index))!.streams.main, Number(first.start));
  const holder = preformatted(view).find((r) => r.start <= at && at < r.end);
  if (!holder) return false;
  const before = view.streams.main.text.slice(Math.max(holder.start, view.streams.main.text.lastIndexOf("\n", at - 1) + 1), at);
  return /^[ \t]+$/.test(before);
}
export interface Note { number: number; clusters: Cluster[]; passages: string[]; inline: string[]; comment?: string; text: string }

const QUOTE = /\{\{q:([A-Za-z0-9-]+)\}\}/g;
const NOTE = /\[\^([A-Za-z0-9,-]*)(?:\|((?:[^\]{]|\{\{q:[A-Za-z0-9-]+\}\})*))?\]/g;
const WORD = "[\\p{L}\\p{N}\\p{M}_]";

/** Chicago inclusive numbers: 510–11, 247–48, 93–94, 899–900. */
export function pageRange(a: string, b: string): string {
  if (!/^\d+$/.test(a) || !/^\d+$/.test(b)) return `${a}–${b}`;
  if (Number(a) < 100 || Number(a) % 100 === 0 || a.length !== b.length) return `${a}–${b}`;
  let keep = b.length;
  while (keep > 2 && a.slice(0, a.length - keep + 1) === b.slice(0, b.length - keep + 1)) keep--;
  return `${a}–${b.slice(-keep)}`;
}

/** One locator for several passages of a work: a page range when all are plain page numbers. */
export function span(locs: string[]): string {
  const bases = new Set(locs.map((l) => (l.endsWith(" n") ? l.slice(0, -2) : l)));
  if (bases.size === 1 && locs.length === 2) return `${[...bases][0]} and n`;
  const nums: number[] = [];
  for (const loc of locs) {
    const bare = loc.replace(/n+$/, "");
    if (bare.split("–").some((p) => !/^\d+$/.test(p))) return locs.join(", ");
    const first = bare.split("–")[0]!;
    let last = bare.split("–").at(-1)!;
    if (last.length < first.length) last = first.slice(0, first.length - last.length) + last;
    nums.push(Number(first), Number(last));
  }
  const [lo, hi] = [Math.min(...nums), Math.max(...nums)];
  return lo === hi ? String(lo) : pageRange(String(lo), String(hi));
}

export function render(corpus: Corpus, texts: SourceTexts, spec: QuotationSpec, options: { fromRecords?: boolean } = {}): Rendered {
  let uncompared = false;
  const cited = sourceByKey(corpus, spec.cites);
  if (!cited) throw new ReportError(`${spec.id}: no source record has the key ${spec.cites}`);
  const container = containerOf(corpus, cited);
  const pieces: string[] = [];
  const locators: string[] = [];
  const labels = new Set<string>();
  const links = new Set<string>();
  const versions: TextVersion[] = [];
  const segments: QuotedSegment[] = [];
  const layoutLost = new Set<string>();
  const provenance: Rendered["provenance"] = [];
  spec.passages.forEach((segment, n) => {
    const passage = corpus.byId.get(segment.passage)?.data;
    if (passage?.kind !== "passage" || isRetired(passage)) throw new ReportError(`${spec.id}: no passage record in effect has the ID ${segment.passage}`);
    if (passage.source !== cited.id && passage.source !== container?.id) {
      throw new ReportError(`${spec.id}: ${segment.passage} is a passage of ${String(passage.source)}, not of ${spec.cites} or the work it is part of`);
    }
    const at = textAt(texts, passage);
    if (at.state === "changed") throw new ReportError(`${spec.id}: page ${at.index} of ${String(passage.text)} has changed since ${segment.passage} was captured`);
    // Text this copy simply does not hold stops nothing: the words a script
    // copied into the passage record stand in, and the build says so. Text that
    // is damaged, or that differs from the record, still stops the build.
    const absent = at.state === "unavailable" && texts.notHeld([String(passage.text)]);
    if (at.state === "unavailable" && !(absent && options.fromRecords)) {
      const why = absent ? "it is not held here" : "a part of it is missing or damaged";
      throw new ReportError(`${spec.id}: the text of ${String(passage.text)} cannot be read, so ${segment.passage} cannot be copied from it; ${why}, as \`check\` explains`);
    }
    const recorded = isObject(passage.quote) && typeof passage.quote.exact === "string" ? passage.quote.exact : undefined;
    if (recorded === undefined || (at.state === "ok" && at.text !== recorded)) {
      throw new ReportError(`${spec.id}: the source file no longer gives the text ${segment.passage} captured`);
    }
    if (at.state !== "ok") uncompared = true;
    const anchors = (passage.anchor as JsonObject[]);
    provenance.push({
      passage: segment.passage,
      address: `${String(passage.text)}/${anchors.map((a) => `${String(a.index)}:${String(a.stream)}:${String(a.start)}-${String(a.end)}`).join("+")}`,
      labelBasis: at.state !== "ok" ? [] : anchors.flatMap((a) => {
        const part = at.view.part(Number(a.index));
        const basis = part?.part.front.label_basis;
        return basis === "author_statement" ? [`the label of page index ${String(a.index)} is the author's statement, not printed on the page`] : [];
      }),
    });
    if (n > 0) pieces.push(segment.join ?? " ");
    pieces.push(recorded);
    // Which of the words are preformatted text or a table: read from the source
    // text, or where it is not held, from what the passage record keeps.
    const manifest = corpus.texts.get(String(passage.text))?.manifest.data;
    let layout: LayoutPiece[];
    if (at.state === "ok") {
      layout = layoutAt(at.view, passage);
      if (indentLeftOut(at.view, passage, layout, recorded)) layoutLost.add(INDENT_NOT_KEPT);
    } else if (manifest && isObject(manifest.original) && isObject(manifest.original.repository_file)) {
      // A file of a repository is kept line for line throughout.
      layout = [{ role: "preformatted", start: 0, end: [...recorded].length }];
    } else {
      const kept = recordedLayout(passage);
      layout = kept ?? [];
      if (!kept && manifest && recorded.includes("\n") && keepsLayout(manifest)) layoutLost.add(LAYOUT_UNKNOWN);
    }
    segments.push({ exact: recorded, pieces: layout, ...(segment.join === undefined ? {} : { join: segment.join }) });
    versions.push(versionOfText(corpus, String(passage.text)));
    const link = placeLink(corpus, String(passage.text), passage.locator);
    if (link) links.add(link);
    locators.push(String((passage.locator as JsonObject).value));
    labels.add(String((passage.locator as JsonObject).label));
  });
  const keep = new Set(spec.keep_hyphens ?? []);
  const joined: string[] = [];
  /** Words as a quotation in running text gives them: line-end hyphens joined unless kept, and line breaks made spaces. */
  const asProse = (words: string): string => words.replace(new RegExp(`(${WORD}+)-\\n(${WORD}+)`, "gu"), (_, a: string, b: string) => {
    const word = `${a}-${b}`;
    if (keep.has(word)) {
      joined.push(`${a}-|${b} kept as ${word}`);
      return word;
    }
    joined.push(`${a}-|${b} joined as ${a}${b}`);
    return a + b;
  }).replaceAll("\n", " ");
  const made = segments.some((s) => s.pieces.length > 0) ? quoteBlocks(segments, asProse) : undefined;
  let blocks = made?.blocks;
  for (const lost of made?.lost ?? []) layoutLost.add(lost);
  let text = blocks ? "" : asProse(pieces.join(""));
  const everything = () => (blocks ? blocks.map(blockPlain).join("\n") : text);
  for (const c of spec.corrections ?? []) {
    if (everything().split(c.was).length !== 2) throw new ReportError(`${spec.id}: the correction ${JSON.stringify(c.was)} does not match exactly once`);
    // A function, so that `$` in a correction's words is written as it stands.
    const correct = (words: string) => words.replace(c.was, () => c.now);
    if (blocks) {
      // Counted, since words that run across cells or blocks stand in no one string to be replaced.
      let made = 0;
      blocks = blocks.map((block) => mapBlock(block, (words) => {
        if (words.includes(c.was)) made++;
        return correct(words);
      }));
      if (made !== 1) throw new ReportError(`${spec.id}: the correction ${JSON.stringify(c.was)} runs across table cells or blocks, which keep their own words, so it cannot be applied. Correct the words of one cell or block at a time`);
    } else text = correct(text);
  }
  for (const word of spec.italic ?? []) {
    if (!everything().includes(word)) throw new ReportError(`${spec.id}: the italic ${JSON.stringify(word)} is not in the quotation`);
    const italic = (words: string) => words.replaceAll(word, () => `*${word}*`);
    if (blocks) {
      if (blocks.some((block) => block.kind !== "prose" && blockPlain(block).includes(word))) layoutLost.add(ITALIC_NOT_SET);
      blocks = blocks.map((block) => (block.kind === "prose" ? mapBlock(block, italic) : block));
    } else text = italic(text);
  }
  if (blocks) text = blocks.map(blockPlain).join("\n");
  const seen = [...new Set(locators)];
  const [label = "page", ...others] = [...labels];
  if (others.length > 0) throw new ReportError(`${spec.id}: its passages are located by ${[label, ...others].join(" and ")}, which one citation cannot give`);
  if (spec.note && label !== "page") throw new ReportError(`${spec.id}: "note" marks a note on a page, and this passage is located by ${label}`);
  // Places named by section are listed, not run into a range as page numbers are.
  let locator = seen.length === 1 ? seen[0]! : label === "section" ? joinPlaces(seen) ?? seen.join("; ") : pageRange(seen[0]!, seen.at(-1)!);
  if (spec.note) locator += /\d$/.test(locator) ? "n" : " n";
  // A recorded version that looks like a path on someone's machine reaches no output.
  const pathVersion = versions.some((v) => isLocalPath(v.captured?.version ?? "") || isLocalPath(v.untraced ?? ""));
  const releasable = versions.map((v): TextVersion => ({
    ...(v.captured && !isLocalPath(v.captured.version ?? "") ? { captured: v.captured } : {}),
    ...(v.untraced === undefined || isLocalPath(v.untraced) ? {} : { untraced: v.untraced }),
  }));
  // One citation gives one version: passages that do not agree on it are given none.
  const traced = [...new Map(releasable.map((v) => [JSON.stringify(v.captured ?? null), v.captured])).values()];
  const untraced = [...new Set(releasable.flatMap((v) => (v.untraced === undefined ? [] : [v.untraced])))];
  return {
    ...(pathVersion ? { versionWithheld: true as const } : {}),
    id: spec.id, cites: spec.cites, text, locator, label, joined, spec, provenance, ...(links.size > 0 ? { links: [...links] } : {}),
    ...(blocks ? { blocks } : {}), ...(layoutLost.size > 0 ? { layoutLost: [...layoutLost] } : {}),
    ...(traced.length === 1 && traced[0] ? { captured: traced[0] } : {}),
    ...(traced.length > 1 ? { versionsDiffer: traced.map((c) => c?.version ?? c?.commit ?? "none recorded") } : {}),
    ...(untraced.length > 0 ? { untraced } : {}),
    ...(uncompared ? { uncompared: true as const } : {}),
  };
}

/** A quotation run into the report's own text: in double quotation marks, its inner ones single. */
export const quoted = (text: string): string => `“${runInQuotation(text)}”`;

/**
 * A quotation as a note gives it, before the citation that supports it
 * (quotation, then source): in quotation marks, with a full stop inside them
 * unless it already ends with one, a question mark or an exclamation mark,
 * which may be inside an inner quotation that ends it.
 */
export const quotedInNote = (text: string): string => quoted(`${text}${/[.?!][”’]?$/.test(text) ? "" : "."}`);

/** What a note's citation is made from: one quotation, with no locator and no text when it cannot be built. A locator with no label is a page. */
export interface Member { id: string; locator?: string; label?: string; text?: string; captured?: Captured; block?: boolean }

const sameVersion = (a: Captured | undefined, b: Captured | undefined) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * The citations of one note. Each run of consecutive quotations from the same
 * work and the same page is given, then one citation of that work at that
 * page; a quotation on another page starts another citation, so a locator is
 * never repeated and each quotation is followed by its own page. Each citation
 * keeps the IDs of the quotations it supports.
 */
function noteCitations(note: number, groups: { cites: string; members: Member[] }[]): { cluster: Cluster; quotations: string[] }[] {
  const citations: { cluster: Cluster; quotations: string[] }[] = [];
  // A block stands above a citation of its own, which no other quotation shares.
  let alone = false;
  for (const { cites, members } of groups) {
    for (const p of members) {
      const before = p.block ? undefined : p.text === undefined ? "" : `${quotedInNote(p.text)} `;
      const last = citations.at(-1);
      const item = last?.cluster.items[0];
      const label = p.label ?? "page";
      if (!p.block && !alone && last && item && p.locator !== undefined && item.key === cites && item.locator === p.locator && item.label === label && sameVersion(item.captured, p.captured) && last.cluster.items.length === 1) {
        item.before = `${item.before}${before}`;
        last.quotations.push(p.id);
      } else {
        citations.push({
          cluster: { note, items: [{ key: cites, ...(p.locator === undefined ? {} : { label, locator: p.locator }), ...(before === undefined ? {} : { before }), ...(p.captured ? { captured: p.captured } : {}) }] },
          quotations: [p.id],
        });
      }
      alone = p.block === true;
    }
  }
  return citations;
}

/** The citations of one note, without the IDs of their quotations. */
export const noteClusters = (note: number, groups: { cites: string; members: { locator: string; label?: string; text: string }[] }[]): Cluster[] =>
  noteCitations(note, groups.map((g) => ({ cites: g.cites, members: g.members.map((m) => ({ ...m, id: "" })) }))).map((c) => c.cluster);

/** A piece of the manuscript as the template gives it. */
export type Segment = { kind: "text"; text: string } | { kind: "quotation"; id: string } | { kind: "note"; number: number };
export type Paragraph = { kind: "bibliography" } | { kind: "text"; segments: Segment[] };
export interface AssembledNote {
  number: number;
  /** In order. A quotation with no known work has no cluster, so no citation is formatted for it. */
  citations: { quotations: string[]; cluster?: Cluster }[];
  /** The IDs the note cites. */
  passages: string[];
  /** The IDs quoted in the text or the comment since the note before, that this note does not cite. */
  inline: string[];
  comment?: Segment[];
}
export interface Assembly { paragraphs: Paragraph[]; notes: AssembledNote[] }

/** What the assembly needs of a quotation: the work it is cited to and, when it can be built, its page and words. */
export type Resolve = (id: string, where: string) => { cites?: string; locator?: string; label?: string; text?: string; captured?: Captured; blocks?: QuoteBlock[] };

/** The manuscript template as segments: the one reading of it, behind both `report.md` and the manuscript view. */
export function assemble(manuscript: string, resolve: Resolve): Assembly {
  const notes: AssembledNote[] = [];
  const paragraphs: Paragraph[] = [];
  for (const raw of manuscript.split("\n\n")) {
    const para = raw.replace(/^\n+|\n+$/g, "");
    if (para === "{{bibliography}}") {
      paragraphs.push({ kind: "bibliography" });
      continue;
    }
    let quotedSinceNote = new Set<string>();
    const tokens = [
      ...[...para.matchAll(QUOTE)].map((m) => ({ m, kind: "q" as const })),
      ...[...para.matchAll(NOTE)].map((m) => ({ m, kind: "n" as const })),
    ].sort((a, b) => a.m.index! - b.m.index!);
    const segments: Segment[] = [];
    const text = (value: string) => {
      if (value !== "") segments.push({ kind: "text", text: value });
    };
    const quotation = (id: string, where: string): Segment => {
      quotedSinceNote.add(id);
      resolve(id, where);
      return { kind: "quotation", id };
    };
    let pos = 0;
    for (const { m, kind } of tokens) {
      if (m.index! < pos) continue; // a quotation inside a note's comment, rendered with the note
      text(para.slice(pos, m.index));
      pos = m.index! + m[0].length;
      if (kind === "q") {
        segments.push(quotation(m[1]!, "the text"));
        continue;
      }
      const ids = m[1]!.split(",").filter(Boolean);
      let comment: Segment[] | undefined;
      if (m[2]) {
        comment = [];
        let at = 0;
        for (const q of m[2].matchAll(QUOTE)) {
          if (q.index > at) comment.push({ kind: "text", text: m[2].slice(at, q.index) });
          comment.push(quotation(q[1]!, "a note"));
          at = q.index + q[0].length;
        }
        if (at < m[2].length) comment.push({ kind: "text", text: m[2].slice(at) });
      }
      const number = notes.length + 1;
      const citations: AssembledNote["citations"] = [];
      let groups: { cites: string; members: Member[] }[] = [];
      const close = () => {
        citations.push(...noteCitations(number, groups));
        groups = [];
      };
      for (const id of ids) {
        const found = resolve(id, "a note");
        if (found.cites === undefined) {
          close();
          citations.push({ quotations: [id] });
          continue;
        }
        if (groups.at(-1)?.cites !== found.cites) groups.push({ cites: found.cites, members: [] });
        groups.at(-1)!.members.push({
          id, ...(found.locator === undefined ? {} : { locator: found.locator }), ...(found.label === undefined ? {} : { label: found.label }),
          ...(found.text === undefined ? {} : { text: found.text }), ...(found.captured ? { captured: found.captured } : {}),
          ...(found.blocks ? { block: true } : {}),
        });
      }
      close();
      notes.push({
        number, citations, passages: ids, inline: [...quotedSinceNote].filter((id) => !ids.includes(id)).sort(),
        ...(comment ? { comment } : {}),
      });
      segments.push({ kind: "note", number });
      quotedSinceNote = new Set();
    }
    text(para.slice(pos));
    paragraphs.push({ kind: "text", segments });
  }
  return { paragraphs, notes };
}

/** Every citation of the report, in note order. */
export const clustersOf = (notes: AssembledNote[]): Cluster[] => notes.flatMap((n) => n.citations.flatMap((c) => (c.cluster ? [c.cluster] : [])));

export interface Built {
  files: Record<string, string>; notes: Note[]; words: number; problems: string[];
  /** What the outputs could not keep, or could not tell, of the layout of block quotations. */
  layout: string[];
  /** How many works are cited in a technical form, all of which are unverified. */
  technical: number;
  /** What the outputs were assembled from, which the evidence ledger reads. */
  assembly: Assembly; quotations: Map<string, Rendered>;
}

export function buildReport(corpus: Corpus, spec: ReportSpec, manuscript: string, include: string[] = []): Built {
  if (spec.version !== undefined && (typeof spec.version !== "string" || spec.version.trim() === "")) {
    throw new ReportError('"version" in report.json is a string that is not blank, or is left out');
  }
  const texts = new SourceTexts(corpus);
  const passages = new Map<string, Rendered>();
  for (const q of spec.quotations) {
    if (passages.has(q.id)) throw new ReportError(`the quotation ${q.id} is listed twice`);
    passages.set(q.id, render(corpus, texts, q, { fromRecords: true }));
  }
  const get = (id: string, where: string) => {
    const p = passages.get(id);
    if (!p) throw new ReportError(`unknown quotation ${id} in ${where}`);
    return p;
  };
  const assembly = assemble(manuscript, get);
  const quotationAsWritten = (id: string) => (passages.get(id)!.blocks ? `\u0000${id}\u0000` : quoted(passages.get(id)!.text));
  const written = (segments: Segment[]) => segments.map((s) => (
    s.kind === "text" ? s.text : s.kind === "note" ? `[^${s.number}]` : quotationAsWritten(s.id))).join("");
  const notes: Note[] = assembly.notes.map((n) => {
    const comment = n.comment ? written(n.comment) : undefined;
    return {
      number: n.number, clusters: clustersOf([n]), passages: n.passages, inline: n.inline, ...(comment ? { comment } : {}), text: "",
    };
  });
  const paragraphs = assembly.paragraphs.map((p) => (p.kind === "bibliography" ? "{{bibliography}}" : written(p.segments)));
  const formatted = formatCitations(corpus, clustersOf(assembly.notes), include);
  /** Where each block quotation stands, for what `report.pdf` cannot keep of it there. */
  const places = new Map<string, Set<"body" | "note">>();
  const partsOf = (text: string, place: "body" | "note"): Part[] => text.split(BLOCK_MARK).flatMap((piece, i): Part[] => {
    if (i % 2 === 0) return piece === "" ? [] : [piece];
    places.set(piece, (places.get(piece) ?? new Set()).add(place));
    return [passages.get(piece)!];
  });
  const noteParts = new Map<number, Part[]>();
  const problems = [
    // One work cited twice has one difference to report.
    ...new Set(formatted.problems.map((p) => (p.problem === "version_differs" || p.problem === "number_differs"
      ? problemWords(p) : `note ${p.note}: ${problemWords(p)}`))),
    ...[...passages.values()].flatMap((q) => (q.versionsDiffer
      ? [`the quotation ${q.id} joins passages of texts that record different versions (${q.versionsDiffer.join("; ")}), so its note shows no version; quote each version separately`] : [])),
    ...[...passages.values()].flatMap((q) => (q.versionWithheld
      ? [`the quotation ${q.id} is of a text whose recorded version looks like a path on someone's machine, so no output gives that version, and a reader cannot tell from it which version was quoted. Correct the version in the record of the text or its original`] : [])),
  ];
  let at = 0;
  for (const [index, n] of notes.entries()) {
    // Citations run on after one another; a block quotation stands above its own.
    const parts: Part[] = [];
    let running = "";
    const close = () => {
      if (running !== "") parts.push(running);
      running = "";
    };
    for (const citation of assembly.notes[index]!.citations) {
      if (!citation.cluster) continue;
      const cited = formatted.citations[at++]!;
      const blocks = citation.quotations.filter((id) => passages.get(id)?.blocks);
      if (blocks.length > 0) {
        close();
        parts.push(...blocks.flatMap((id) => partsOf(`\u0000${id}\u0000`, "note")));
      }
      running = [running, cited].filter(Boolean).join(" ");
    }
    close();
    if (n.comment) parts.push(...partsOf(n.comment, "note"));
    noteParts.set(n.number, parts);
    const first = parts[0];
    n.text = `${typeof first === "object" ? "\n\n    " : ""}${parts.map((p) => (typeof p === "string" ? p.trim() : markdownOf(p).replaceAll("\n", "\n    "))).join("\n\n    ")}`;
    if (n.comment) n.comment = partsOf(n.comment, "note").map((p) => (typeof p === "string" ? p : markdownOf(p))).join("\n\n");
  }
  const body: Part[] = paragraphs.flatMap((p): Part[] => (
    p === "{{bibliography}}" ? ["## Bibliography", ...formatted.bibliography] : withBlocksApart(partsOf(p, "body"))));
  const layout: string[] = [];
  for (const [id, where] of places) {
    const quotation = passages.get(id)!;
    const limits = [...where].flatMap((place) => quotation.blocks!.flatMap((block) => typstLimits(block, place)));
    if (limits.length > 0) quotation.layoutLost = [...new Set([...quotation.layoutLost ?? [], ...limits])];
  }
  for (const quotation of passages.values()) layout.push(...(quotation.layoutLost ?? []).map((lost) => `the quotation ${quotation.id}: ${lost}`));
  const printed = body.map((p) => (typeof p === "string" ? p : markdownOf(p)));
  const md = `${printed.join("\n\n")}\n\n${notes.map((n) => `[^${n.number}]:${n.text.startsWith("\n") ? "" : " "}${n.text}`).join("\n")}\n`;
  const prose = body.filter((p) => typeof p === "string").join("\n\n").split("## Bibliography")[0]!.replace(/\[\^\d+\]/g, "");
  const words = (prose.match(/[A-Za-z’'-]+/g) ?? []).length;
  return {
    files: { "report.md": md, "report.typ": toTypst(body, noteParts), "verification.md": verification(corpus, spec, notes, passages, formatted) },
    notes, words, problems, layout, assembly, quotations: passages, technical: Object.keys(formatted.technical).length,
  };
}

/** A piece of the report as it is printed: words in Markdown, or a quotation that prints as a block. */
type Part = string | Rendered;

/** Stands where a block quotation goes, between null characters, which no record or template text holds. */
const BLOCK_MARK = /\u0000([A-Za-z0-9-]+)\u0000/;

const markdownOf = (quotation: Rendered): string => quotation.blocks!.map(markdownBlock).join("\n\n");

/** Punctuation and note markers and nothing else, which cannot make a paragraph of their own. */
const LEFTOVER = /^(?:[\s.,;:!?)\]”’"']|\[\^\d+\])*$/;

/**
 * A paragraph that quotes a block is split around it. Where only punctuation and
 * note markers follow the block, the markers move to the words that lead into
 * it and the punctuation is left out, since neither can stand alone.
 */
function withBlocksApart(parts: Part[]): Part[] {
  const out: Part[] = [];
  parts.forEach((part, i) => {
    if (typeof part !== "string") {
      out.push(part);
      return;
    }
    const text = parts.length === 1 ? part : part.trim();
    if (text === "") return;
    if (i > 0 && typeof parts[i - 1] !== "string" && LEFTOVER.test(text)) {
      const markers = (text.match(/\[\^\d+\]/g) ?? []).join("");
      if (markers === "") return;
      const lead = out.at(-2);
      if (typeof lead === "string") out[out.length - 2] = `${lead}${markers}`;
      else out.push(markers);
      return;
    }
    out.push(text);
  });
  return out;
}

// ---------- Typst ----------

const TYPST_SPECIAL = /([\\#$*_`<>@[\]~=/+-])/g;
const escapeTypst = (s: string): string => s.replace(TYPST_SPECIAL, "\\$1");

/** Escapes Markdown-subset text for Typst markup, keeping *italic* and links. Nothing from input becomes Typst code. */
export function typstText(s: string): string {
  const out: string[] = [];
  let pos = 0;
  for (const m of s.matchAll(/\*([^*]+)\*|https?:\/\/\S+?(?=[.,;)]?(?:\s|$))/g)) {
    out.push(escapeTypst(s.slice(pos, m.index)));
    out.push(m[1] !== undefined ? `_${escapeTypst(m[1])}_` : `#link("${m[0].replace(/["\\]/g, "\\$&")}")`);
    pos = m.index! + m[0].length;
  }
  out.push(escapeTypst(s.slice(pos)));
  return out.join("");
}

function toTypst(body: Part[], notes: Map<number, Part[]>): string {
  const title = body.find((p): p is string => typeof p === "string" && p.startsWith("# "))?.slice(2) ?? "";
  const lines = [
    `#set document(title: "${title.replace(/["\\]/g, "\\$&")}", date: none)`,
    '#set page(paper: "a4", margin: (x: 2.6cm, y: 2.8cm), numbering: "1")',
    '#set text(font: ("Libertinus Serif", "New Computer Modern"), size: 11pt, lang: "en")',
    "#set smartquote(enabled: false)",
    "#set par(justify: true, leading: 0.62em, first-line-indent: 1.2em, spacing: 0.62em)",
    "#show heading: set block(above: 1.4em, below: 0.8em)",
    "#show heading.where(level: 2): set text(size: 12.5pt)",
    '#show heading.where(level: 3): set text(size: 11pt, style: "italic", weight: "regular")',
    "#set footnote.entry(gap: 0.5em, indent: 0em)",
    "#show footnote.entry: set text(size: 8.6pt)",
    "",
  ];
  const blocks = (quotation: Rendered, place: "body" | "note") => quotation.blocks!.map((block) => typstBlock(block, place, typstText)).join("\n");
  const note = (parts: Part[]) => parts.map((p) => (typeof p === "string" ? p.trim().split("\n\n    ").map(typstText).join("\n\n") : blocks(p, "note"))).join("\n\n");
  let inBibliography = false;
  let previous = "";
  for (const para of body) {
    const after = previous;
    if (typeof para !== "string") {
      lines.push(blocks(para, "body"), "");
      previous = "";
      continue;
    }
    previous = para;
    if (para.startsWith("# ")) {
      lines.push(`#align(center, text(size: 20pt, weight: "bold")[${typstText(para.slice(2))}])`);
      continue;
    }
    if (para.startsWith("## ") && after.startsWith("# ")) {
      // A second-level heading straight after the title is its subtitle.
      lines.push(`#align(center, text(size: 13pt, style: "italic")[${typstText(para.slice(3))}])\n#v(1.2em)`);
      continue;
    }
    if (para.startsWith("### ")) {
      lines.push(`#align(center)[#text(weight: "bold")[${typstText(para.slice(4))}]]`);
      continue;
    }
    if (para.startsWith("## ")) {
      inBibliography = para.slice(3) === "Bibliography";
      if (inBibliography) lines.push("#pagebreak(weak: true)");
      lines.push(`== ${typstText(para.slice(3))}`);
      continue;
    }
    if (inBibliography) {
      lines.push(`#par(first-line-indent: 0em, hanging-indent: 1.5em)[${typstText(para)}]`);
      continue;
    }
    const pieces: string[] = [];
    let pos = 0;
    for (const m of para.matchAll(/\[\^(\d+)\]/g)) {
      pieces.push(typstText(para.slice(pos, m.index)));
      pieces.push(`#footnote[${note(notes.get(Number(m[1]))!)}]`);
      pos = m.index! + m[0].length;
    }
    pieces.push(typstText(para.slice(pos)));
    lines.push(pieces.join(""));
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

// ---------- verification table ----------

/** How a quotation as the report gives it differs from the source text, and what its locator rests on. */
export const changesOf = (p: Rendered): string[] => [
  ...(p.spec.corrections ?? []).map((c) => `correction “${c.was}” → “${c.now}”, read from the ${c.basis} by ${c.by}${c.by.startsWith("person:") ? "" : ", not reviewed by a person"}`),
  ...p.joined, ...(p.spec.italic ?? []).map((w) => `italic: ${w} (as on the page)`),
  ...p.spec.passages.flatMap((s) => (s.join_note ? [s.join_note] : [])),
  ...p.provenance.flatMap((pr) => pr.labelBasis.map((b) => `locator: ${b}`)),
  ...(p.blocks ? ["printed as a block, with the lines, indents, rows and cells of the passage", ...p.blocks.flatMap(markdownLimits)] : []),
  ...(p.blocks?.some((b) => b.kind === "table" && b.head.length === 0 && b.context) ? ["the table's column headings, which are not quoted, printed above its rows for context"] : []),
  ...p.layoutLost ?? [],
  ...(p.blocks || runInQuotation(p.text) === p.text ? [] : ["inner double quotation marks printed as single"]),
];

/** The works cited in a technical form: the form, the version its citations show, and that none of this is verified. */
function technicalRows(corpus: Corpus, passages: Map<string, Rendered>, formatted: Formatted): string[] {
  const works = Object.entries(formatted.technical).sort(([a], [b]) => keyOf(corpus, a).localeCompare(keyOf(corpus, b)));
  if (works.length === 0) return [];
  const cell = (text: string) => text.replace(/\|/g, "\\|");
  const rows = works.map(([id, technical]) => {
    const quoted = [...passages.values()].filter((p) => {
      const source = sourceByKey(corpus, p.cites);
      return source !== undefined && (source.id === id || containerOf(corpus, source)?.id === id);
    });
    const read = [...new Set(quoted.flatMap((p) => (p.captured ? [capturedWords(p.captured)] : [])))];
    const untraced = [...new Set(quoted.flatMap((p) => p.untraced ?? []))];
    const record = corpus.byId.get(id)?.data;
    const stated = (Array.isArray(record?.bib) ? record.bib.filter(isObject) : []).find((b) => b.name === "version");
    const version = [
      ...read,
      ...untraced.map((v) => `the quoted text records “${v}” with no record of how that was learned, so no citation shows it as the version read`),
      ...(read.length === 0 && isObject(stated?.value) ? [`the source record states ${String(stated.value.value)}`] : []),
    ];
    const added = technical.added.length > 0
      ? `The style has no place for ${technical.added.join(", ")} in this form: a note adds it in parentheses after the citation, and the bibliography does not show it.` : "";
    return `| ${keyOf(corpus, id)} | ${technical.form} | ${cell(version.join("; ") || "none recorded")} | ${cell(added)} |`;
  });
  return ["", "## Technical citation forms (unverified)", "",
    "citeproc-js formats the notes and bibliography entries of these works with the pinned style. These forms have not been compared with a style manual or approved by anyone, so treat them as unverified. A version the table shows as not recorded is a gap in the records, not a finding.", "",
    "| Work | Form | Version of the text quoted | Not placed by the style |",
    "|---|---|---|---|", ...rows];
}

const capturedWords = (c: Captured): string => [
  ...(c.commit !== undefined && c.commit !== c.version ? [`commit ${c.commit}`] : []),
  ...(c.version !== undefined ? [versionWords(c.version, c.basis)] : []),
].join(", ");

function verification(corpus: Corpus, spec: ReportSpec, notes: Note[], passages: Map<string, Rendered>, formatted: Formatted): string {
  const { items } = formatted;
  const allPages = [...passages.values()].every((p) => p.label === "page");
  const rows = [
    "# Verification of the report’s notes", "",
    "This table is generated by `stemma build report` from the project's passage and source records and the report's quotation list (`report.json`). It is separate from the report and is not part of the publication.", "",
    ...(spec.verification?.preamble ?? []).flatMap((p) => [p, ""]),
    `| Note | Passage | Source file, page index, characters | ${allPages ? "Printed page" : "Place"} | How verified | Changes from the text layer |`,
    "|---|---|---|---|---|---|",
  ];
  for (const n of notes) {
    if (n.passages.length === 0) rows.push(`| ${n.number} | (comment only) | | | | |`);
    for (const id of [...n.inline, ...n.passages]) {
      const p = passages.get(id)!;
      const address = p.provenance.map((pr) => `\`${pr.address}\` (record \`${pr.passage}\`)`).join("<br>");
      const changes = changesOf(p);
      rows.push(`| ${n.number} | ${id}${n.inline.includes(id) ? " (quoted in the text)" : ""} | ${address} | ${p.label === "page" ? p.locator : `${p.label} ${p.locator}`} | ${p.spec.checked ?? "not recorded"} | ${changes.join("; ") || "none"} |`);
    }
  }
  const linked = [...passages.values()].filter((p) => p.links);
  if (linked.length > 0) {
    rows.push("", "## Cited places in the originals", "",
      "Each address is the one the original was retrieved from, with the anchor the original gives the cited section. Whether the page there still holds the cited words was not checked.", "",
      "| Passage | Place | Opens at |", "|---|---|---|",
      ...linked.map((p) => `| ${p.id} | ${`${p.label} ${p.locator}`.replace(/\|/g, "\\|")} | ${p.links!.map((link) => `<${link}>`).join("<br>")} |`));
  }
  rows.push(...technicalRows(corpus, passages, formatted));
  rows.push("", "## Bibliographic details", "",
    "Where each detail of the cited works was read, as each source record's change log states it. Details recorded when a record was made are listed as recorded at intake.", "",
    "| Work | Recorded by | Where the details were read |", "|---|---|---|");
  for (const id of Object.keys(items).sort((a, b) => keyOf(corpus, a).localeCompare(keyOf(corpus, b)))) {
    const record = corpus.byId.get(id)?.data;
    if (!record) continue;
    const created = isObject(record.created) && isObject(record.created.by) ? `${String(record.created.by.kind)} ${String(record.created.by.name)}` : "unknown";
    const changes = (Array.isArray(record.changes) ? record.changes.filter(isObject) : []).filter((c) => c.field !== "tags");
    const by = [...new Set([created, ...changes.map((c) => (isObject(c.by) ? `${String(c.by.kind)} ${String(c.by.name)}` : ""))])].filter(Boolean).join(", ");
    const from = [...new Set(changes.map((c) => `${String(c.field)}: ${String(c.from)}`))];
    rows.push(`| ${keyOf(corpus, id)} | ${by} | ${["recorded at intake", ...from].join("<br>")} |`);
  }
  return `${rows.join("\n")}\n`;
}

const keyOf = (corpus: Corpus, id: string): string => {
  const record = corpus.byId.get(id)?.data;
  return typeof record?.citation_key === "string" ? record.citation_key : id;
};
