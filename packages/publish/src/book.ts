// The chapter files typeset as Typst (CONTRACT-006 G, "Building chapter files";
// SD-008, Converter). It renders the model the checks read, so a build can show
// no text a check did not see. Everything that came from a chapter, a record or
// the citation processor reaches Typst as a string literal, which Typst shows as
// it stands: no input is ever read as Typst markup or code. The same inputs give
// the same bytes.
import { type Cluster, type CiteItem, cslItem, formatCitations, italicRuns, problemWords, sourceByKey } from "@stemma/cite";
import { type CiteFormatProblem, type LeftOutChapter, manuscriptOf, runInQuotation, SourceTexts, type UnconvertedBlock, type UnplacedFigure } from "@stemma/core";
import type { Block, Chapter, Citation, Format, InlineEvent, Node } from "@stemma/manuscript";
import { type Corpus, isObject, isRetired, type JsonObject, normalizeSentence } from "@stemma/records";
import { literal, typstBlock, typstLimits, type Widths } from "./blocks.ts";
import { citationStyle, type CitationStyle } from "./citation-style.ts";
import { quotedInNote, type Rendered, render, ReportError } from "./report.ts";

export type BuildMode = "draft" | "camera-ready";

/** Pages at the trim sizes of CONTRACT-006 G, with the width of their text and of a note's text, in points. */
export const TRIM_SIZES: Record<string, { page: string; widths: Widths }> = {
  "6x9in": { page: "width: 6in, height: 9in, margin: (x: 0.75in, y: 0.8in)", widths: { body: 322, note: 310 } },
  "5.5x8.5in": { page: "width: 5.5in, height: 8.5in, margin: (x: 0.7in, y: 0.75in)", widths: { body: 293, note: 281 } },
  a5: { page: 'paper: "a5", margin: (x: 18mm, y: 20mm)', widths: { body: 315, note: 303 } },
};
export const DEFAULT_TRIM = "6x9in";

export const WATERMARK = "UNVERIFIED DRAFT";

export interface Book {
  typ: string;
  trim: string;
  style: CitationStyle;
  /** What the citation processor, or a generated quotation, could not do: `cite.format`. */
  citationProblems: CiteFormatProblem[];
  figures: UnplacedFigure[];
  /** Blocks printed as written, because they are marked unconverted. */
  unconverted: UnconvertedBlock[];
  /** Chapter files not typeset, because their chapter records are retired. */
  leftOut: LeftOutChapter[];
  /** The chapter files that are typeset, in book order. */
  chapterPaths: string[];
  /** Whether anything is set in the fixed-width face on purpose. */
  fixedWidth: boolean;
  /** What the PDF does not keep, changes, or leaves out, in plain words, the citation style first. */
  notes: string[];
  counts: {
    chapters: number; footnotes: number; endnotes: number; converted_citations: number; generated_quotations: number;
    bibliography_entries: number;
  };
}

interface Ordered { chapter: Chapter; record?: JsonObject }

const MATTER: Record<string, number> = { front: 0, body: 1, back: 2 };

/** Chapter files in book order: front matter, body and back matter, each by the chapter record's order. */
export function bookOrder(corpus: Corpus): { chapters: Ordered[]; notes: string[]; leftOut: LeftOutChapter[] } {
  const manuscript = manuscriptOf(corpus);
  const notes: string[] = [];
  const leftOut: LeftOutChapter[] = [];
  const records = new Map(corpus.records.flatMap((f) => (f.state === "ok" && f.data?.kind === "chapter" ? [[String(f.data.id), f.data] as const] : [])));
  const placed: Ordered[] = [];
  const loose: Ordered[] = [];
  for (const chapter of manuscript.chapters) {
    const record = records.get(chapter.id);
    if (record && isRetired(record)) {
      notes.push(`Left out: ${chapter.path}, because its chapter record is retired. None of its text is in the PDF.`);
      leftOut.push({ path: chapter.path, chapter: chapter.id });
    } else if (record) placed.push({ chapter, record });
    else {
      notes.push(`${chapter.path} has no chapter record, so nothing says where it goes: it is set after the chapters that have one, in the order of the file names.`);
      loose.push({ chapter });
    }
  }
  const held = new Set(manuscript.chapters.map((c) => c.id));
  for (const [id, record] of records) {
    if (!isRetired(record) && !held.has(id)) notes.push(`The chapter record ${id} has no chapter file, so nothing of that chapter is in the PDF.`);
  }
  const place = (one: Ordered) => [MATTER[String(one.record!.matter)] ?? 1, Number(one.record!.order) || 0] as const;
  placed.sort((a, b) => {
    const [x, y] = [place(a), place(b)];
    return x[0] - y[0] || x[1] - y[1] || (a.chapter.id < b.chapter.id ? -1 : 1);
  });
  for (const path of manuscript.unread) notes.push(`Not typeset: ${path}, which is not a chapter file.`);
  return { chapters: [...placed, ...loose], notes, leftOut };
}

const lit = (text: string): string => `#${literal(text)};`;

const QUOTE_MARK = /["“”'‘’«»„]/;

const WEB_ADDRESS = /https?:\/\/\S+?(?=[.,;)”"]*(?:\s|$))/g;

/** Words of a citation or of the bibliography: a web address in them becomes a link that shows the same characters. */
function linked(text: string): string {
  let out = "";
  let from = 0;
  for (const found of text.matchAll(WEB_ADDRESS)) {
    // A longer address than Typst takes is left as words.
    if (found[0].length > 2000) continue;
    out += (found.index > from ? lit(text.slice(from, found.index)) : "") + `#link(${literal(found[0])})[${lit(found[0])}];`;
    from = found.index + found[0].length;
  }
  return out + (from < text.length ? lit(text.slice(from)) : "");
}

/** A citation without the full stop the style ends it with, which marks that end italics may follow. */
export const withoutStop = (formatted: string): string => formatted.replace(/\.(?=[]*$)/, "");

/** Formatted text from the processor, with its italics. */
const formattedTypst = (text: string): string => italicRuns(text).map((run) => (run.italic ? `#emph[${linked(run.text)}];` : linked(run.text))).join("");

/** Language and direction as Typst takes them. A tag it cannot take is left off, never given to it. */
function textSettings(lang: string | undefined, dir: string | undefined): { settings: string[]; refused?: string } {
  const settings: string[] = [];
  let refused: string | undefined;
  if (lang !== undefined) {
    const tag = /^([A-Za-z]{2,3})(?:-[A-Za-z]{4})?(?:-([A-Za-z]{2}))?$/.exec(lang);
    if (tag) {
      settings.push(`lang: ${literal(tag[1]!.toLowerCase())}`);
      if (tag[2] !== undefined) settings.push(`region: ${literal(tag[2].toUpperCase())}`);
    } else refused = lang;
  }
  if (dir === "ltr" || dir === "rtl") settings.push(`dir: ${dir}`);
  return { settings, ...(refused === undefined ? {} : { refused }) };
}

/** The words a note is given from the passage its citation's record names (FR-91), or why it is given none. */
export function noteQuotation(corpus: Corpus, texts: SourceTexts, citation: Citation): { quotation?: Rendered; problem?: string } {
  const record = citation.id === undefined ? undefined : corpus.byId.get(citation.id)?.data;
  if (record?.kind !== "citation" || isRetired(record) || typeof record.passage !== "string") return {};
  const passage = corpus.byId.get(record.passage)?.data;
  if (passage?.kind !== "passage" || isRetired(passage)) return { problem: `the citation record names the passage ${record.passage}, and no passage in effect has that ID` };
  // The chapter file says what is cited now; the record says which passage it was made from.
  const stored = isObject(passage.locator) ? passage.locator : {};
  const plain = (value: string) => value.replace(/-/g, "–").trim();
  if (!citation.locator || citation.locator.label !== stored.label || plain(citation.locator.value) !== plain(String(stored.value))) {
    return { problem: `the chapter does not cite the place the passage ${record.passage} was copied from, which is ${String(stored.label)} ${String(stored.value)}` };
  }
  try {
    return { quotation: render(corpus, texts, { id: citation.id!, cites: citation.key, passages: [{ passage: record.passage }] }, { fromRecords: true }) };
  } catch (error) {
    if (!(error instanceof ReportError)) throw error;
    return { problem: error.message };
  }
}

/** Whether the writer's note already gives the passage's words as what this citation quotes. */
export const quotedAlready = (chapter: Chapter, citation: Citation, note: string | undefined, words: string): boolean => note !== undefined
  && chapter.quotations.some((q) => q.citation === citation && same(q.text) === same(words));

/** The names a citation set to `author-only` prints in the sentence. */
export function authorNames(corpus: Corpus, key: string): string | undefined {
  const source = sourceByKey(corpus, key);
  if (!source) return undefined;
  const item = cslItem(corpus, source) as Record<string, unknown>;
  const list = (item.author ?? item.editor) as JsonObject[] | undefined;
  const names = (list ?? []).map((n) => String(n.literal ?? [n["non-dropping-particle"], n.family ?? n.given].filter(Boolean).join(" "))).filter(Boolean);
  if (names.length === 0) return typeof item.title === "string" ? item["title-short"] as string | undefined ?? item.title : undefined;
  return names.length > 2 ? `${names[0]} et al.` : names.join(" and ");
}

/**
 * The citation clusters that share one note where citations stand in running
 * text, starting with the one at `events[from]`: clusters with nothing but
 * spaces between them, as their note numbers could not be told apart.
 */
export function sharedNote(text: string, events: InlineEvent[], from: number): { clusters: number[]; end: number; last: number } {
  const first = events[from] as Extract<InlineEvent, { type: "citations" }>;
  const clusters = [...first.citations];
  let end = first.offset;
  let last = from;
  while (events[last + 1]?.type === "citations" && /^\s*$/.test(text.slice(end, events[last + 1]!.offset))) {
    const next = events[++last] as Extract<InlineEvent, { type: "citations" }>;
    clusters.push(...next.citations);
    end = next.offset;
  }
  return { clusters, end, last };
}

/** The words printed for a citation tied to no source, from what takeover found or else from the chapter's item. */
export function unboundWords(corpus: Corpus, citation: Citation): string {
  const record = citation.id === undefined ? undefined : corpus.byId.get(citation.id)?.data;
  const found = typeof record?.as_found === "string" ? record.as_found : undefined;
  const where = citation.locator ? `, ${citation.locator.label} ${citation.locator.value}` : "";
  return found === undefined ? `[unbound citation${citation.id ? `: ${citation.id}` : ""}${where}]` : `[unbound citation: ${found}]`;
}

/** The writer's words before and after a citation item, as the citation is given them. */
export function itemWords({ prefix, suffix }: Citation): { before: string; after: string } {
  return {
    before: prefix === undefined || prefix === "" ? "" : `${prefix}${/\s$/.test(prefix) ? "" : " "}`,
    after: suffix === undefined || suffix === "" ? "" : `${/^[\s,.;:)\]]/.test(suffix) ? "" : " "}${suffix}`,
  };
}

/** One citation item waiting to be formatted, and where it stands. */
interface Pending {
  path: string;
  index: number;
  key: string;
  item?: CiteItem;
  /** The words printed, marked, for an item that names no citation key. */
  unbound?: string;
}
/** One cluster as written, waiting for its formatted text: a placeholder stands for it. */
interface Slot {
  note: number;
  /** Whether the note is an endnote, printed at the end of its chapter, and which chapter file it is in. */
  endnote: boolean;
  chapter: string;
  items: Pending[];
  /** Blocks of a generated quotation that is preformatted text or a table, set above the citation. */
  above: string;
  /** Whether the writer's own words or punctuation follow in the note, so the style's closing full stop is left off. */
  runsOn: boolean;
}

/** Stands for a formatted citation until all are formatted. Input never holds it: `literal` escapes control characters. */
const SLOT = /\u0001(\d+)\u0001/g;
const slotMark = (n: number): string => `\u0001${n}\u0001`;

interface Anchored { label: string; type: string; number?: number }

interface Tallies {
  runningCitations: number; narrative: number; authorOnly: number; unconverted: UnconvertedBlock[]; index: number; unmarkedQuotations: number;
  refusedLanguages: Set<string>; references: string[]; rtl: number; uncompared: Set<string>; changes: string[];
  alreadyQuoted: number;
}

const leaves = (nodes: Node[], each: (node: Node) => void): void => {
  for (const node of nodes) {
    each(node);
    if (node.type === "quote" || node.type === "alternatives") leaves(node.children, each);
    if (node.type === "list") for (const item of node.items) leaves(item, each);
  }
};

/** Words as two quotations of one passage are compared: spacing, quotation marks' level and a closing stop aside. */
const same = (text: string): string => normalizeSentence(runInQuotation(text)).replace(/[.,;:]$/, "");

export function buildBook(corpus: Corpus, mode: BuildMode): Book {
  const settings = corpus.settings.data ?? {};
  const style = citationStyle(settings.citation_style);
  const trim = typeof settings.trim_size === "string" && Object.hasOwn(TRIM_SIZES, settings.trim_size) ? settings.trim_size : DEFAULT_TRIM;
  const size = TRIM_SIZES[trim]!;
  const { chapters, notes: orderNotes, leftOut } = bookOrder(corpus);
  const texts = new SourceTexts(corpus);

  const tallies: Tallies = {
    runningCitations: 0, narrative: 0, authorOnly: 0, unconverted: [], index: 0, unmarkedQuotations: 0, refusedLanguages: new Set(),
    references: [], rtl: 0, uncompared: new Set(), changes: [], alreadyQuoted: 0,
  };
  const citationProblems: CiteFormatProblem[] = [];
  const figures: UnplacedFigure[] = [];
  const slots: Slot[] = [];
  let footnotes = 0;
  let endnotes = 0;
  /** Every note in the order its marker stands, which is the order the processor reads the citations in. */
  let marked = 0;
  let generated = 0;
  let codeBlocks = 0;

  // Each anchor's first place, with the number a figure or a table is given, in the order they are set.
  const anchors = new Map<string, Anchored>();
  const labelOfNode = new Map<Node, string>();
  const labelOfHeading = new Map<Block, string>();
  const numberOfNode = new Map<Node, number>();
  let labels = 0;
  const totals = { figure: 0, table: 0 };
  const anchor = (id: string | undefined, type: string, number?: number): string | undefined => {
    if (id === undefined || anchors.has(id)) return undefined;
    const label = `anchor-${++labels}`;
    anchors.set(id, { label, type, ...(number === undefined ? {} : { number }) });
    return label;
  };
  const bodies = chapters.flatMap(({ chapter }) => {
    const trees = [chapter.body, ...chapter.notes.map((n) => n.children)];
    return trees.map((tree) => ({ chapter, tree }));
  });
  for (const { chapter, tree } of bodies) {
    leaves(tree, (node) => {
      if (node.type === "figure" || node.type === "table") {
        const number = ++totals[node.type];
        numberOfNode.set(node, number);
        const label = anchor(node.id, node.type, number);
        if (label) labelOfNode.set(node, label);
      } else if (node.type === "alternatives") {
        const label = anchor(node.id, node.type);
        if (label) labelOfNode.set(node, label);
      } else if (node.type === "block") {
        const block = chapter.blocks[node.block]!;
        const label = block.kind === "heading" ? anchor(block.id, "section") : undefined;
        if (label) labelOfHeading.set(block, label);
      }
    });
  }

  // Footnotes and endnotes are two series. Where a book has both, an endnote's number stands in brackets.
  const hasEndnotes = chapters.some(({ chapter }) => chapter.notes.some((n) => n.noteKind === "endnote"));
  const hasFootnotes = chapters.some(({ chapter }) => chapter.notes.some((n) => n.noteKind === "footnote")
    || chapter.blocks.some((b) => b.note === undefined && b.inline.some((e) => e.type === "citations")));
  const both = hasEndnotes && hasFootnotes;
  const endnoteShown = (n: number): string => (both ? `[${n}]` : String(n));

  const settingsFor = (lang: string | undefined, dir: string | undefined): string[] => {
    const made = textSettings(lang, dir);
    if (made.refused !== undefined) tallies.refusedLanguages.add(made.refused);
    if (dir === "rtl") tallies.rtl++;
    return made.settings;
  };

  function prepare(chapter: Chapter, index: number, note: string | undefined): { pending: Pending; above: string } {
    const citation = chapter.citations[index]!;
    const { key, locator, mode: how } = citation;
    const { before, after } = itemWords(citation);
    const where = locator ? `, ${locator.label} ${locator.value}` : "";
    const base: Pending = { path: chapter.path, index, key };
    // What takeover found is printed as found; with nothing found, what the chapter's item says is.
    if (key === "?") return { pending: { ...base, unbound: `${before}${unboundWords(corpus, citation)}${after}` }, above: "" };
    const source = sourceByKey(corpus, key);
    // With no source the formatter prints a mark, and the place and the writer's words stay with it.
    if (!source) return { pending: { ...base, item: { key, before, after: `${where}${after}` } }, above: "" };
    const { quotation, problem } = noteQuotation(corpus, texts, citation);
    if (problem !== undefined) citationProblems.push({ reason: "quotation_not_generated", at: { path: chapter.path, citation: index }, key, problem, source: String(source.id) });
    let words = "";
    let above = "";
    if (quotation) {
      if (quotation.uncompared) tallies.uncompared.add(citation.id!);
      if (quotedAlready(chapter, citation, note, quotation.text)) tallies.alreadyQuoted++;
      else {
        generated++;
        const lost = [...quotation.layoutLost ?? []];
        if (quotation.blocks) {
          codeBlocks += quotation.blocks.filter((b) => b.kind === "code").length;
          above = quotation.blocks.map((block) => typstBlock(block, "note", (markdown) => lit(markdown), size.widths)).join("\n");
          lost.push(...quotation.blocks.flatMap((block) => typstLimits(block, "note", size.widths, "the PDF")));
        } else {
          words = `${quotedInNote(quotation.text)} `;
          if (runInQuotation(quotation.text) !== quotation.text) tallies.changes.push(`${citation.id!}: inner double quotation marks printed as single`);
        }
        for (const changed of [...quotation.joined, ...quotation.provenance.flatMap((p) => p.labelBasis), ...new Set(lost)]) tallies.changes.push(`${citation.id!}: ${changed}`);
      }
    }
    return {
      pending: {
        ...base,
        item: {
          key, ...(locator ? { label: locator.label, locator: locator.value } : {}),
          before: `${words}${before}`, after, ...(quotation?.captured ? { captured: quotation.captured } : {}),
          // Only a note the writer made keeps the author's name out: a note made here from running text is the full citation.
          ...(how === "suppress-author" && note !== undefined ? { suppressAuthor: true } : {}),
        },
      },
      above,
    };
  }

  function slot(chapter: Chapter, indexes: number[], noteIndex: number, note: string | undefined, runsOn: boolean, endnote: boolean): string {
    const prepared = indexes.map((index) => prepare(chapter, index, note));
    slots.push({ note: noteIndex, endnote, chapter: chapter.path, items: prepared.map((p) => p.pending), above: prepared.map((p) => p.above).filter(Boolean).join("\n"), runsOn });
    return slotMark(slots.length - 1);
  }

  const footnote = (content: (n: number) => string): string => {
    const n = ++footnotes;
    return `#stemma-footnote(${n}, [${content(n)}]);`;
  };

  interface ChapterState { chapter: Chapter; ends: { n: number; content: string }[] }

  /** Where inside a note a block stands: the note's label and its place in the processor's order. */
  interface InNote { label: string; index: number; endnote: boolean }

  function inline(state: ChapterState, block: Block, inNote: InNote | undefined): string {
    const { chapter } = state;
    const { text, inline: events } = block;
    let out = "";
    let cursor = 0;
    /** Whether a note marker was the last thing set, so that a second one needs a comma between their numbers. */
    let afterMarker = false;
    const open: Format[] = [];
    const wrapper = (format: Format): string => {
      if (format.type === "emphasis") return "#emph[";
      if (format.type === "strong") return "#strong[";
      const made = settingsFor(format.lang, format.dir);
      return made.length > 0 ? `#text(${made.join(", ")})[` : "#[";
    };
    // A direction mark keeps what follows a right-to-left span, a note number above all, on the right side of it.
    const closed = (format: Format): string => (format.type === "span" && format.dir === "rtl" ? `];${lit("‎")}` : "];");
    const write = (words: string) => {
      if (words === "") return;
      out += lit(words.replace(/\n/g, " "));
      afterMarker = false;
    };
    const upTo = (to: number) => {
      if (to > cursor) write(text.slice(cursor, to));
      cursor = Math.max(cursor, to);
    };
    const marker = (made: string) => {
      if (afterMarker) out += '#super[#",";];';
      out += made;
      afterMarker = true;
    };
    for (let i = 0; i < events.length; i++) {
      const event: InlineEvent = events[i]!;
      if (event.type === "citations" && !inNote) {
        const { clusters, end, last } = sharedNote(text, events, i);
        i = last;
        const named = clusters.flatMap((index) => {
          const citation = chapter.citations[index]!;
          if (citation.mode !== "author-only") return [];
          tallies.authorOnly++;
          return [authorNames(corpus, citation.key) ?? `[no source for the key ${citation.key}]`];
        });
        // A note number stands against the word before it, unless names are printed here or a word follows with no space.
        const before = text.slice(cursor, event.offset);
        const keep = named.length > 0 || /^[\p{L}\p{N}]/u.test(text.slice(end));
        upTo(keep ? event.offset : cursor + before.replace(/\s+$/, "").length);
        cursor = Math.max(cursor, end);
        if (named.length > 0) write(named.join("; "));
        else {
          // A note number follows the punctuation after it.
          const stop = /^[.,;:!?]+/.exec(text.slice(cursor))?.[0] ?? "";
          const next = events[i + 1];
          if (stop !== "" && (!next || next.offset >= cursor + stop.length)) upTo(cursor + stop.length);
        }
        tallies.runningCitations += clusters.length;
        tallies.narrative += clusters.filter((index) => chapter.citations[index]!.mode === "suppress-author").length;
        const at = ++marked;
        marker(footnote(() => slot(chapter, clusters, at, undefined, false, false)));
        continue;
      }
      upTo(event.offset);
      switch (event.type) {
        case "citations": {
          const rest = text.slice(event.offset);
          out += slot(chapter, event.citations, inNote!.index, inNote!.label, /\S/.test(rest), inNote!.endnote);
          afterMarker = false;
          break;
        }
        case "break":
          out += "#linebreak();";
          if (text[cursor] === "\n") cursor++;
          break;
        case "open":
          // A marked quotation is printed as written: a build adds no quotation marks to the writer's words.
          if (event.format.type === "span" && event.format.mark === "quote" && !block.quoted
            && !QUOTE_MARK.test(text.charAt(event.offset)) && !QUOTE_MARK.test(text.charAt(event.offset - 1))) tallies.unmarkedQuotations++;
          open.push(event.format);
          out += wrapper(event.format);
          break;
        case "close": {
          const wanted = JSON.stringify(event.format);
          const at = open.findLastIndex((f) => JSON.stringify(f) === wanted);
          if (at < 0) break;
          // Emphasis and a span may cross: what was opened inside is closed first and opened again after.
          const inside = open.splice(at);
          for (const format of [...inside].reverse()) out += closed(format);
          for (const format of inside.slice(1)) {
            open.push(format);
            out += wrapper(format);
          }
          break;
        }
        case "note": {
          const note = chapter.notes.find((n) => n.note === event.note)!;
          const index = ++marked;
          const content = () => nodes(state, note.children, { label: note.note, index, endnote: event.noteKind === "endnote" });
          if (event.noteKind === "footnote") marker(footnote(content));
          else {
            const n = ++endnotes;
            state.ends.push({ n, content: content() });
            marker(`#super[${lit(endnoteShown(n))}];`);
          }
          break;
        }
        case "reference": {
          const target = anchors.get(event.id);
          const unresolved = (why: string, shown: string) => {
            tallies.references.push(`${chapter.path}, line ${block.line}: ${why}`);
            out += lit(shown);
          };
          if (!target) unresolved(`no place has the ID ${event.id}, so the PDF shows the ID, marked`, `[unresolved cross-reference: ${event.id}]`);
          else if (event.form === "page") out += `#context link(label(${literal(target.label)}), str(counter(page).at(label(${literal(target.label)})).first()));`;
          else if (target.number !== undefined) out += `#link(label(${literal(target.label)}))[${lit(String(target.number))}];`;
          else unresolved(`${event.id} has no number, since this PDF numbers only figures and tables: it shows the ID, marked`, `[no number for: ${event.id}]`);
          afterMarker = false;
          break;
        }
        case "index":
          tallies.index++;
          break;
      }
    }
    upTo(text.length);
    for (const format of [...open].reverse()) out += closed(format);
    return out;
  }

  function nodes(state: ChapterState, list: Node[], inNote: InNote | undefined): string {
    return list.map((node) => one(state, node, inNote)).filter((s) => s !== "").join("\n\n");
  }

  function one(state: ChapterState, node: Node, inNote: InNote | undefined): string {
    const { chapter } = state;
    const labelled = (made: string) => {
      const label = labelOfNode.get(node);
      return label ? `${made} #label(${literal(label)});` : made;
    };
    const caption = (index: number | undefined, kind: "Figure" | "Table") => {
      const words = index === undefined ? "" : inline(state, chapter.blocks[index]!, inNote);
      return `#par(first-line-indent: 0pt)[${lit(`${kind} ${numberOfNode.get(node)!}.${words === "" ? "" : " "}`)}${words}]`;
    };
    switch (node.type) {
      case "block": {
        const block = chapter.blocks[node.block]!;
        if (block.kind === "unconverted") {
          tallies.unconverted.push({ path: chapter.path, line: block.line, chapter: chapter.id, ...(block.id ? { id: block.id } : {}), text: block.text });
          return `#stemma-unconverted(${literal(block.text)});`;
        }
        const words = inline(state, block, inNote);
        if (block.kind !== "heading") return words;
        const label = labelOfHeading.get(block);
        return `#heading(level: ${block.level ?? 1})[${words}]${label ? ` #label(${literal(label)});` : ""}`;
      }
      case "quote": {
        const made = node.language ? settingsFor(node.language.lang, node.language.dir) : [];
        const language = made.length > 0 ? `#set text(${made.join(", ")})\n` : "";
        return `#stemma-quote[\n${language}${nodes(state, node.children, inNote)}\n]`;
      }
      case "list": {
        const items = node.items.map((item) => `[${nodes(state, item, inNote)}]`);
        const tight = `tight: ${String(node.tight)}`;
        return node.ordered
          ? `#enum(${tight}, start: ${node.start ?? 1}, numbering: ${literal(`1${node.delimiter}`)}, ${items.join(", ")});`
          : `#list(${tight}, ${items.join(", ")});`;
      }
      case "figure": {
        figures.push({ path: chapter.path, line: node.line, column: node.column, chapter: chapter.id, id: node.id });
        const alt = node.alt === undefined ? "" : `\n\n${lit(`Alternative text: ${node.alt}`)}`;
        const box = `#block(width: 100%, stroke: 0.6pt, inset: 1em)[\n#set par(first-line-indent: 0pt)\n${lit(`Figure ${numberOfNode.get(node)!} is not in this PDF: its image was not placed.`)}${alt}\n]`;
        return labelled(`#block(width: 100%, above: 1em, below: 1em)[\n${box}\n${caption(node.caption, "Figure")}\n]`);
      }
      case "table": {
        const align = node.columns.map((c) => (c === "default" ? "start" : c));
        const cells = (row: number[]) => row.map((index) => `[${inline(state, chapter.blocks[index]!, inNote)}]`).join(", ");
        // The cells are set in reading order, so that the notes in them are numbered in that order.
        const head = cells(node.head);
        const rows = node.rows.map((row) => `${cells(row)},`);
        const table = [`#table(columns: ${node.columns.length}, align: (${align.join(", ")},),`, `table.header(repeat: false, ${head}),`, ...rows, ")"].join("\n");
        return labelled(`#block(width: 100%, above: 1em, below: 1em)[\n#set par(justify: false, first-line-indent: 0pt)\n${table}\n${caption(node.caption, "Table")}\n]`);
      }
      case "alternatives": return labelled(`#block(width: 100%, stroke: (left: 0.6pt), inset: (left: 0.9em))[\n${nodes(state, node.children, inNote)}\n]`);
    }
  }

  const body: string[] = [];
  let title = "";
  chapters.forEach(({ chapter }, i) => {
    const state: ChapterState = { chapter, ends: [] };
    if (i > 0) body.push("#pagebreak(weak: true)");
    const heading = chapter.blocks.find((b) => b.kind === "heading" && b.level === 1 && b.note === undefined);
    if (title === "" && heading) title = heading.text.replace(/\n/g, " ");
    body.push(nodes(state, chapter.body, undefined));
    if (state.ends.length > 0) {
      body.push('#heading(level: 2)[#"Notes";]');
      for (const end of state.ends) body.push(`#stemma-endnote(${literal(`${endnoteShown(end.n)}${both ? "" : "."}`)})[\n${end.content}\n]`);
    }
  });

  // Every citation in the order its note's marker stands.
  const included = Array.isArray(settings.bibliography_include) ? settings.bibliography_include.map(String) : [];
  const order = slots.map((_, i) => i).sort((a, b) => slots[a]!.note - slots[b]!.note || a - b);
  const clusters: Cluster[] = [];
  const clusterOf = new Map<number, number>();
  for (const i of order) {
    const items = slots[i]!.items.flatMap((p) => (p.item ? [p.item] : []));
    if (items.length === 0) continue;
    clusterOf.set(i, clusters.length);
    clusters.push({ note: slots[i]!.note, items });
  }
  // The processor reads an endnote at its marker, but the PDF prints it after every footnote of its chapter. So a
  // footnote may use a short form, or "Ibid.", for a citation the reader has not come to.
  const firstCited = new Map<string, Slot>();
  const aheadOfReader = new Set<string>();
  let before: Slot | undefined;
  for (const i of order) {
    const s = slots[i]!;
    const keys = s.items.flatMap((p) => (p.item ? [p.item.key] : []));
    if (keys.length === 0) continue;
    for (const key of keys) {
      const first = firstCited.get(key);
      if (!first) firstCited.set(key, s);
      else if (!s.endnote && [first, before!].some((other) => other.endnote && other.chapter === s.chapter && other.items.some((p) => p.item?.key === key))) {
        aheadOfReader.add(`${s.chapter}: ${key}`);
      }
    }
    before = s;
  }
  const formatted = formatCitations(corpus, clusters, included, { runs: true });
  for (const p of formatted.problems) {
    const held = slots.filter((s) => s.note === p.note).flatMap((s) => s.items).find((item) => item.key === p.key);
    const source = sourceByKey(corpus, p.key);
    citationProblems.push({
      reason: p.problem === "private_use_text" ? "reserved_text" : p.problem,
      ...(held ? { at: { path: held.path, citation: held.index } } : {}), key: p.key, problem: problemWords(p),
      ...(source ? { source: String(source.id) } : {}),
    });
  }
  for (const s of slots) {
    for (const p of s.items.filter((item) => item.unbound !== undefined)) {
      citationProblems.push({ reason: "unbound", at: { path: p.path, citation: p.index }, key: p.key, problem: "the citation is tied to no source" });
    }
  }

  const filled = (n: number): string => {
    const s = slots[n]!;
    const at = clusterOf.get(n);
    let text = at === undefined ? "" : formatted.citations[at]!;
    const unbound = s.items.flatMap((p) => (p.unbound === undefined ? [] : [p.unbound])).join("; ");
    if (unbound !== "") text = [text, unbound].filter(Boolean).join(" ");
    // The style ends a note with a full stop; where the writer's words run on, the writer's punctuation stands.
    // The marks that end italics may follow the stop.
    if (s.runsOn) text = text.replace(/\.(?=[-]*$)/, "");
    return `${s.above ? `\n${s.above}\n` : ""}${formattedTypst(text)}`;
  };
  const bibliography = formatted.bibliography.length === 0 ? [] : [
    "#pagebreak(weak: true)", '#heading(level: 1)[#"Bibliography";]',
    ...formatted.bibliography.map((entry) => `#par(first-line-indent: 0pt, hanging-indent: 1.5em)[${formattedTypst(entry)}]`),
  ];

  const preamble = [
    "// Generated by Stemma from the chapter files and records. Do not edit it: a build writes it again.",
    `#set document(title: ${literal(title)}, date: none)`,
    `#set page(${size.page}, numbering: "1"${mode === "draft"
      ? `, foreground: rotate(-52deg, text(size: 34pt, weight: "bold", fill: rgb(150, 0, 0, 48))[${lit(WATERMARK)}])` : ""})`,
    '#set text(font: ("Libertinus Serif", "New Computer Modern"), size: 10.5pt, lang: "en")',
    "#set smartquote(enabled: false)",
    "#set par(justify: true, leading: 0.62em, first-line-indent: 1.2em, spacing: 0.62em)",
    "#show heading: set block(above: 1.4em, below: 0.9em)",
    "#show heading.where(level: 1): set text(size: 16pt)",
    "#show heading.where(level: 2): set text(size: 12.5pt)",
    '#show heading.where(level: 3): set text(size: 11pt, style: "italic", weight: "regular")',
    '#show heading.where(level: 4): set text(size: 10.5pt, weight: "regular")',
    "#set footnote.entry(gap: 0.5em, indent: 0em)",
    "#show footnote.entry: set text(size: 8.6pt)",
    "#show list: set par(first-line-indent: 0pt)",
    "#show enum: set par(first-line-indent: 0pt)",
    // The citation processor was told each note's number: a different one would make its citations wrong.
    "#let stemma-footnote(n, content) = [#footnote(content)#context assert(counter(footnote).get().first() == n, message: \"note_numbering_mismatch at note \" + str(n))]",
    "#let stemma-quote(content) = block(width: 100%, above: 0.9em, below: 0.9em, inset: (left: 1.8em, right: 1em))[#set par(first-line-indent: 0pt)\n#content]",
    "#let stemma-endnote(number, content) = block(width: 100%)[#set text(size: 9pt)\n#set par(first-line-indent: 0pt)\n#grid(columns: (2.4em, 1fr), number, content)]",
    "#let stemma-unconverted(words) = block(width: 100%, stroke: (left: 2pt + gray), inset: (left: 0.8em))[#text(size: 8pt)[#\"Unconverted content, as written:\";]\n#raw(block: true, words)]",
  ];
  const typ = `${[...preamble, "", [...body, ...bibliography].filter((s) => s !== "").join("\n\n")].join("\n")}\n`
    .replace(SLOT, (_, n: string) => filled(Number(n)));

  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const technical = Object.keys(formatted.technical).length;
  const notes = [
    style.words,
    ...(tallies.runningCitations === 0 ? [] : [
      `${count(tallies.runningCitations, "citation stands", "citations stand")} in the running text, where an author-date manuscript gives author and year. This PDF has no author-date form: it sets ${tallies.runningCitations === 1 ? "it as a footnote" : "each as a footnote"} in Chicago notes-and-bibliography style.`]),
    ...(tallies.narrative === 0 ? [] : [`${count(tallies.narrative, "such citation leaves", "such citations leave")} the author to the sentence (mode="suppress-author"). The footnote gives the full citation, the author's name included.`]),
    ...(tallies.authorOnly === 0 ? [] : [`${count(tallies.authorOnly, "citation set", "citations set")} to author-only: the names are printed in the sentence, and a footnote gives the full citation.`]),
    ...(both ? ["The book has footnotes and endnotes, each numbered through the book. An endnote's number stands in square brackets."] : []),
    ...(endnotes > 0 ? ["Endnotes are printed at the end of their chapter and numbered through the book."] : []),
    ...(aheadOfReader.size === 0 ? [] : [`A footnote may give a short form, or refer back, to a citation in an endnote, which is printed only at the end of the chapter, so a reader of the footnote has not yet seen the full citation. Citations are formatted in the order their note numbers stand, footnotes and endnotes together. Look at the footnotes for: ${[...aheadOfReader].join("; ")}.`]),
    ...(tallies.uncompared.size === 0 ? [] : [`Not compared with source text: ${count(tallies.uncompared.size, "note quotation", "note quotations")} copied from passage records, since the source's text is not held here (${[...tallies.uncompared].join(", ")}).`]),
    ...(tallies.alreadyQuoted === 0 ? [] : [`${count(tallies.alreadyQuoted, "passage is", "passages are")} not repeated: the writer's note already quotes the same words.`]),
    ...tallies.changes.map((change) => `Quotation in a note, ${change}.`),
    ...(technical === 0 ? [] : [`Unverified: the citation forms of ${technical} technical source(s) have not been compared with a style manual or approved.`]),
    ...orderNotes,
    ...(figures.length === 0 ? [] : [`${count(figures.length, "figure has", "figures have")} no image in this PDF: this version places no images. A labelled box stands for each, with its caption.`]),
    ...tallies.unconverted.map((u) => `Unconverted content is printed as written, marked: ${u.path}, line ${u.line}${u.id ? ` (${u.id})` : ""}.`),
    ...tallies.references.map((where) => `Cross-reference, ${where}.`),
    ...(tallies.index === 0 ? [] : [`${count(tallies.index, "index entry is", "index entries are")} marked in the chapters. This version makes no index.`]),
    ...(tallies.unmarkedQuotations === 0 ? [] : [`${count(tallies.unmarkedQuotations, "marked quotation has", "marked quotations have")} no quotation marks in the chapter's text. The text is printed as written, so a reader may not see that the words are quoted.`]),
    ...(tallies.rtl === 0 ? [] : ["Right-to-left text is set with the typesetter's built-in fonts. Look at those pages."]),
    ...[...tallies.refusedLanguages].map((lang) => `The language tag ${JSON.stringify(lang)} is not one the typesetter takes, so it is not applied. The words are printed.`),
    ...(settings.trim_size === trim ? [] : [settings.trim_size === undefined
      ? `stemma.json states no trim_size, so the pages are ${DEFAULT_TRIM}.`
      : `stemma.json states a trim_size this version does not have, so the pages are ${DEFAULT_TRIM}.`]),
    "This is a basic PDF, not a print-ready book: it has no contents, running heads, index, or print or archival form.",
  ];
  return {
    typ, trim, style, citationProblems, figures, notes, unconverted: tallies.unconverted, leftOut, chapterPaths: chapters.map((c) => c.chapter.path),
    fixedWidth: tallies.unconverted.length > 0 || codeBlocks > 0,
    counts: {
      chapters: chapters.length, footnotes, endnotes, converted_citations: tallies.runningCitations, generated_quotations: generated,
      bibliography_entries: formatted.bibliography.length,
    },
  };
}
