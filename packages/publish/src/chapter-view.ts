// The chapter files in the manuscript browser (CONTRACT-005 L, "The chapter
// files"): the text the checks read, with its notes numbered and its citations
// formatted as `build draft` does both, and each citation opening a source view
// of what the chapter cites now. It is made from the one parsed model, so the
// page finds no link: no citation, highlight or place comes from matching text.
//
// A link or a highlight that could be wrong is the worst failure, so every doubt
// takes the text, the highlight or the link away.
import { type CiteItem, type Cluster, formatCitations, italicRuns, problemWords, sourceByKey } from "@stemma/cite";
import {
  type ChapterCitation, type ChapterNode, type ChapterNote, type ChapterPart, type ChaptersView, type ChapterText, emptyChapters, type FormattedRun,
  keptHyphensOf, manuscriptOf, type OriginalPlace, SOURCE_VIEW_SCHEMA, type SourceView, SourceTexts, SourceViews,
} from "@stemma/core";
import type { Block, Chapter, Format, InlineEvent, Node } from "@stemma/manuscript";
import { type Corpus, isLocalPath, isObject, isRetired, type JsonObject } from "@stemma/records";
import { authorNames, bookOrder, itemWords, noteQuotation, quotedAlready, sharedNote, unboundWords, withoutStop } from "./book.ts";
import { type Exported, holdsPath, LEFT_OUT, releases, WITHHELD_PATH } from "./manuscript.ts";

const runsOf = (formatted: string): FormattedRun[] =>
  italicRuns(formatted).map((run) => (run.italic ? { text: run.text, italic: true as const } : { text: run.text }));

const releasable = (value: unknown): string | undefined => (typeof value === "string" && value !== "" && !isLocalPath(value) ? value : undefined);

/** A cluster as written in its note, waiting for the processor's words. */
interface Slot {
  note: ChapterNote;
  /** Indexes into the note's citations. */
  items: number[];
  /** For each of them, what the processor is given, or the words printed for one tied to no source. */
  given: ({ item: CiteItem } | { unbound: string })[];
  /** Whether the writer's own words follow in the note, so the style's closing full stop is left off. */
  runsOn: boolean;
}

/** The chapter files as read now, or nothing when the project has none. */
export function chaptersView(corpus: Corpus, include: string[], exported: Exported): ChaptersView | undefined {
  const manuscript = manuscriptOf(corpus);
  const unread = manuscript.problems.map((p) => `${p.path}, line ${p.line}, column ${p.column}, cannot be read, so none of that file is shown: ${p.detail}. \`check\` says more.`);
  if (manuscript.chapters.length === 0) {
    return unread.length === 0 ? undefined : emptyChapters("No chapter file can be read.", unread);
  }
  const { chapters, leftOut } = bookOrder(corpus);
  const views = new SourceViews(corpus);
  views.readStates(corpus.records.flatMap((f) => (f.data?.kind === "citation" && typeof f.data.passage === "string" ? [f.data.passage] : [])));
  const texts = new SourceTexts(corpus);
  const works: ChaptersView["works"] = {};
  const { sourceExported, link, withheld, listedUnder } = releases(corpus, views, works, exported);
  const notes: ChapterNote[] = [];
  const slots: Slot[] = [];
  let footnotes = 0;
  let endnotes = 0;
  // Where a book has both kinds, an endnote's number stands in brackets, as a build prints it.
  const hasEndnotes = chapters.some(({ chapter }) => chapter.notes.some((n) => n.noteKind === "endnote"));
  const hasFootnotes = chapters.some(({ chapter }) => chapter.notes.some((n) => n.noteKind === "footnote")
    || chapter.blocks.some((b) => b.note === undefined && b.inline.some((e) => e.type === "citations")));
  const numbers = new Map<string, number>();
  {
    const totals = { figure: 0, table: 0 };
    const walk = (list: Node[]): void => {
      for (const node of list) {
        if (node.type === "figure" || node.type === "table") numbers.set(node.id, numbers.get(node.id) ?? ++totals[node.type]);
        if (node.type === "quote" || node.type === "alternatives") walk(node.children);
        if (node.type === "list") node.items.forEach(walk);
      }
    };
    for (const { chapter } of chapters) walk(chapter.body);
  }

  /** The record a chapter's citation names, while it is in effect and breaks no rule, so that an export holds it. */
  const recordOf = (id: string | undefined): JsonObject | undefined => {
    const file = id === undefined ? undefined : corpus.byId.get(id);
    return file?.state === "ok" && file.data?.kind === "citation" && !isRetired(file.data) && !file.problems.some((p) => p.reason === "record_invalid")
      ? file.data : undefined;
  };

  /** Where takeover found a citation and its sentence, from what the citation and claim records say. */
  function placeIn(chapter: Chapter, index: number, record: JsonObject | undefined): OriginalPlace | undefined {
    const citation = chapter.citations[index]!;
    const batch = isObject(record?.created) ? record.created.import : undefined;
    if (!record || typeof batch !== "string") return undefined;
    const sentence = chapter.sentences[citation.sentence]!;
    const at = releasable(record.document_position);
    // A claim's origin says where its sentence stood; a PDF's names the sentence's own lines.
    const stated = chapter.claims.filter((span) => span.citations.includes(citation)).flatMap((span) => span.ids).flatMap((id) => {
      const claim = corpus.byId.get(id)?.data;
      if (claim?.kind !== "claim" || isRetired(claim) || !exported("Claim", id) || !Array.isArray(claim.origins)) return [];
      return claim.origins.filter(isObject).filter((o) => o.import === batch).flatMap((o) => releasable(o.document_position) ?? []);
    })[0];
    const batchRecord = corpus.byId.get(batch)?.data;
    const file = batchRecord?.kind === "import_batch" ? releasable(batchRecord.original_name) : undefined;
    if (at === undefined && stated === undefined) return undefined;
    const then = isObject(record.sentence) ? record.sentence.sha256 : undefined;
    return {
      ...(file === undefined ? {} : { file }), ...(at === undefined ? {} : { citation: at }), ...(stated === undefined ? {} : { sentence: stated }),
      ...(typeof then === "string" && then !== sentence.sha256 ? { sentence_changed: true as const } : {}),
    };
  }

  /** One citation item: what it cites now, its source view, and what the processor is given for it. */
  function item(chapter: Chapter, index: number, written: string | undefined): { citation: ChapterCitation; given: Slot["given"][number] } {
    const cited = chapter.citations[index]!;
    const { key, locator } = cited;
    const record = recordOf(cited.id);
    const sentence = chapter.sentences[cited.sentence]!.text;
    const quotations = chapter.quotations.filter((q) => q.citation === cited && q.text !== "").map((q) => q.text);
    const id = cited.id ?? `${chapter.id}#${index}`;
    const keptHyphens = keptHyphensOf(corpus, chapter.id);
    let view: SourceView = views.chapterCitation({
      id, key, quoted: quotations, ...(cited.id === undefined ? {} : { record: cited.id }),
      ...(locator && !isLocalPath(locator.value) ? { locator: { label: locator.label, value: locator.value } } : {}),
      ...(sentence === "" ? {} : { sentence }), ...(keptHyphens ? { keptHyphens } : {}),
    });
    const source = key === "?" ? undefined : sourceByKey(corpus, key);
    const sourceId = source === undefined ? undefined : String(source.id);
    const why = sourceId === undefined ? undefined : withheld([...new Set([sourceId, listedUnder(sourceId)])]);
    // Nothing may rest on a record the export leaves out, its reason and details included.
    const pointer = typeof record?.passage === "string" && corpus.byId.get(record.passage)?.data?.kind === "passage" ? record.passage : undefined;
    const passageOut = pointer !== undefined && !exported("Passage", pointer);
    if (passageOut || (sourceId !== undefined && !sourceExported(sourceId))) {
      view = { schema: SOURCE_VIEW_SCHEMA, kind: "citation", id, state: "not_exported", why: LEFT_OUT, passages: [], segments: [] };
    } else if (isLocalPath(view.why)) view = { ...view, why: WITHHELD_PATH };

    // The words the build puts in the note, shown only where this view highlights them.
    const made = key === "?" || !source || passageOut ? {} : noteQuotation(corpus, texts, chapter, cited);
    const quotation = made.quotation;
    const shown = quotation && view.state === "highlighted" && !quotedAlready(chapter, cited, written, quotation.text) && !holdsPath(quotation.text)
      ? { text: quotation.text, ...(quotation.blocks ? { block: true as const } : {}) } : undefined;
    const { before, after } = itemWords(cited);
    const place = placeIn(chapter, index, record);
    const as_found = key === "?" ? releasable(record?.as_found) : undefined;
    const citation: ChapterCitation = {
      key: releasable(key) ?? "a withheld value",
      ...(locator && releasable(locator.value) ? { locator: `${locator.label} ${locator.value}` } : {}),
      ...(sourceId !== undefined && why === undefined ? { source: link(sourceId), entry: link(listedUnder(sourceId)) } : {}),
      ...(why === undefined ? {} : { withheld: why }),
      ...(as_found === undefined ? {} : { as_found }),
      ...(releasable(sentence) ? { sentence } : {}),
      quoted: quotations.filter((words) => !isLocalPath(words)),
      ...(shown ? { note_quotation: shown } : {}),
      ...(place ? { original: place } : {}),
      view,
    };
    const where = locator ? `, ${locator.label} ${locator.value}` : "";
    // A citation record left out gives none of its words.
    const { id: _, ...anonymous } = cited;
    const unbound = unboundWords(corpus, as_found === undefined ? anonymous : cited);
    const given: Slot["given"][number] = key === "?" ? { unbound: `${before}${unbound}${after}` }
      : !source ? { item: { key, before, after: `${where}${after}` } }
      : {
        item: {
          key, ...(locator ? { label: locator.label, locator: locator.value } : {}), before, after,
          ...(quotation?.captured ? { captured: quotation.captured } : {}),
          ...(cited.mode === "suppress-author" && written !== undefined ? { suppressAuthor: true } : {}),
        },
      };
    return { citation, given };
  }

  /** Puts a cluster into a note and returns where it stands. */
  function cluster(chapter: Chapter, indexes: number[], note: ChapterNote, written: string | undefined, runsOn: boolean): ChapterPart {
    const made = indexes.map((index) => item(chapter, index, written));
    const items = made.map((one) => note.citations.push(one.citation) - 1);
    slots.push({ note, items, given: made.map((one) => one.given), runsOn });
    return { kind: "cluster", items };
  }

  const newNote = (endnote: boolean, written: boolean): ChapterNote => {
    const n = endnote ? ++endnotes : ++footnotes;
    const note: ChapterNote = {
      number: notes.length + 1, label: endnote && hasEndnotes && hasFootnotes ? `[${n}]` : String(n), endnote, written, body: [], citations: [],
    };
    notes.push(note);
    return note;
  };

  interface State { chapter: Chapter; ends: number[] }
  interface InNote { label: string; note: ChapterNote }

  function inline(state: State, block: Block, inNote: InNote | undefined): ChapterPart[] {
    const { chapter } = state;
    const { text, inline: events } = block;
    const out: ChapterPart[] = [];
    let cursor = 0;
    const open: Format[] = [];
    const format = () => {
      const span = [...open].reverse().find((f): f is Extract<Format, { type: "span" }> => f.type === "span" && (f.lang !== undefined || f.dir !== undefined));
      return {
        ...(open.some((f) => f.type === "emphasis") ? { emphasis: true as const } : {}),
        ...(open.some((f) => f.type === "strong") ? { strong: true as const } : {}),
        ...(span?.lang === undefined ? {} : { lang: span.lang }), ...(span?.dir === undefined ? {} : { dir: span.dir }),
      };
    };
    const write = (words: string) => {
      if (words === "") return;
      out.push(isLocalPath(words) ? { kind: "withheld" } : { kind: "text", text: words.replace(/\n/g, " "), ...format() });
    };
    // A block whose whole text begins as a path is withheld whole, however it is divided.
    const secret = isLocalPath(text);
    const upTo = (to: number) => {
      if (to > cursor && !secret) write(text.slice(cursor, to));
      cursor = Math.max(cursor, to);
    };
    if (secret) out.push({ kind: "withheld" });
    for (let i = 0; i < events.length; i++) {
      const event: InlineEvent = events[i]!;
      if (event.type === "citations" && !inNote) {
        const { clusters, end, last } = sharedNote(text, events, i);
        i = last;
        const authors = clusters.filter((index) => chapter.citations[index]!.mode === "author-only");
        const before = text.slice(cursor, event.offset);
        const keep = authors.length > 0 || /^[\p{L}\p{N}]/u.test(text.slice(end));
        upTo(keep ? event.offset : cursor + before.replace(/\s+$/, "").length);
        cursor = Math.max(cursor, end);
        if (authors.length > 0) {
          const names = authors.map((index) => {
            const { key } = chapter.citations[index]!;
            const source = sourceByKey(corpus, key);
            if (!source) return `[no source for the key ${key}]`;
            return withheld([String(source.id)]) === undefined ? authorNames(corpus, key) ?? `[no source for the key ${key}]` : "[name withheld]";
          });
          write(names.join("; "));
        } else {
          const stop = /^[.,;:!?]+/.exec(text.slice(cursor))?.[0] ?? "";
          const next = events[i + 1];
          if (stop !== "" && (!next || next.offset >= cursor + stop.length)) upTo(cursor + stop.length);
        }
        const note = newNote(false, false);
        note.body = [{ kind: "paragraph", parts: [cluster(chapter, clusters, note, undefined, false)] }];
        out.push({ kind: "note", note: note.number });
        continue;
      }
      upTo(event.offset);
      switch (event.type) {
        case "citations":
          out.push(cluster(chapter, event.citations, inNote!.note, inNote!.label, /\S/.test(text.slice(event.offset))));
          break;
        case "break":
          out.push({ kind: "break" });
          if (text[cursor] === "\n") cursor++;
          break;
        case "open":
          open.push(event.format);
          break;
        case "close": {
          const wanted = JSON.stringify(event.format);
          const at = open.findLastIndex((f) => JSON.stringify(f) === wanted);
          if (at >= 0) open.splice(at, 1);
          break;
        }
        case "note": {
          const definition = chapter.notes.find((n) => n.note === event.note)!;
          // An endnote takes its number after what it holds, as a build numbers it; it can hold no further note.
          const note = newNote(event.noteKind === "endnote", true);
          note.body = nodes(state, definition.children, { label: definition.note, note });
          if (note.endnote) state.ends.push(note.number);
          out.push({ kind: "note", note: note.number });
          break;
        }
        case "reference": {
          const number = event.form === "number" ? numbers.get(event.id) : undefined;
          write(number === undefined ? `[cross-reference to ${event.id}${event.form === "page" ? ": a page of the typeset book" : ""}]` : String(number));
          break;
        }
        case "index":
          break;
      }
    }
    upTo(text.length);
    return out;
  }

  const nodes = (state: State, list: Node[], inNote: InNote | undefined): ChapterNode[] => list.map((node) => one(state, node, inNote));

  function one(state: State, node: Node, inNote: InNote | undefined): ChapterNode {
    const { chapter } = state;
    const words = (index: number) => inline(state, chapter.blocks[index]!, inNote);
    switch (node.type) {
      case "block": {
        const block = chapter.blocks[node.block]!;
        if (block.kind === "unconverted") return { kind: "unconverted", ...(block.text.split("\n").some((line) => isLocalPath(line)) ? {} : { text: block.text }) };
        const parts = words(node.block);
        return block.kind === "heading" ? { kind: "heading", level: (block.level ?? 1) as 1 | 2 | 3 | 4, parts } : { kind: "paragraph", parts };
      }
      case "quote":
        return {
          kind: "quote", ...(releasable(node.language?.lang) ? { lang: node.language!.lang! } : {}), ...(node.language?.dir ? { dir: node.language.dir } : {}),
          children: nodes(state, node.children, inNote),
        };
      case "list":
        return { kind: "list", ordered: node.ordered, ...(node.ordered ? { start: node.start ?? 1 } : {}), items: node.items.map((one) => nodes(state, one, inNote)) };
      case "figure": {
        const alt = releasable(node.alt);
        const caption = node.caption === undefined ? undefined : words(node.caption);
        return { kind: "figure", ...(alt === undefined ? {} : { alt }), ...(caption ? { caption } : {}) };
      }
      case "table": {
        // Cells, then the caption: the order in which their notes are numbered.
        const head = node.head.map(words);
        const rows = node.rows.map((row) => row.map(words));
        const caption = node.caption === undefined ? undefined : words(node.caption);
        return { kind: "table", head, rows, ...(caption ? { caption } : {}) };
      }
      case "alternatives":
        return { kind: "alternatives", children: nodes(state, node.children, inNote) };
    }
  }

  const written: ChapterText[] = chapters.map(({ chapter }) => {
    const state: State = { chapter, ends: [] };
    const body = nodes(state, chapter.body, undefined);
    const heading = chapter.blocks.find((b) => b.kind === "heading" && b.level === 1 && b.note === undefined);
    const title = releasable(heading?.text.replace(/\n/g, " "));
    return { path: chapter.path, ...(title === undefined ? {} : { title }), body, endnotes: state.ends };
  });

  // Every cluster in the order its note's marker stands, as a build formats them.
  const ordered = [...slots].sort((a, b) => a.note.number - b.note.number || slots.indexOf(a) - slots.indexOf(b));
  const clusters: Cluster[] = [];
  const clusterOf = new Map<Slot, number>();
  for (const slot of ordered) {
    const items = slot.given.flatMap((g) => ("item" in g ? [g.item] : []));
    if (items.length === 0) continue;
    clusterOf.set(slot, clusters.length);
    clusters.push({ note: slot.note.number, items });
  }
  const formatted = formatCitations(corpus, clusters, include, { runs: true });

  const places = new Map<string, { note: number; citation: number }[]>();
  for (const slot of ordered) {
    const at = clusterOf.get(slot);
    let text = at === undefined ? "" : formatted.citations[at]!;
    const unbound = slot.given.flatMap((g) => ("unbound" in g ? [g.unbound] : [])).join("; ");
    if (unbound !== "") text = [text, unbound].filter(Boolean).join(" ");
    if (slot.runsOn) text = withoutStop(text);
    const items = slot.items.map((i) => slot.note.citations[i]!);
    // One item withheld withholds the cluster's words, which are formatted together.
    const why = items.find((c) => c.withheld !== undefined)?.withheld
      ?? (items.some((c) => c.view.state === "not_exported") ? LEFT_OUT : isLocalPath(text) ? WITHHELD_PATH : undefined);
    for (const citation of items) {
      if (why === undefined) citation.text = runsOf(text);
      else citation.withheld = why;
    }
    items.forEach((citation, n) => {
      if (citation.entry === undefined) return;
      const list = places.get(citation.entry);
      const place = { note: slot.note.number, citation: slot.items[n]! };
      if (list) list.push(place);
      else places.set(citation.entry, [place]);
    });
  }

  const bibliography = formatted.bibliography.map((text, index): ChaptersView["bibliography"][number] => {
    const ids = formatted.bibliographyIds[index] ?? [];
    const source = ids.length === 1 ? ids[0]! : undefined;
    const why = source === undefined ? "Withheld: the formatter did not name one source for this entry." : withheld([source]);
    if (why !== undefined) return { withheld: why, places: [] };
    return { source: link(source!), ...(isLocalPath(text) ? { withheld: WITHHELD_PATH } : { text: runsOf(text) }), places: places.get(source!) ?? [] };
  });
  for (const note of notes) for (const citation of note.citations) if (citation.view.work) works[citation.view.work.id] ??= citation.view.work;

  const problems = [
    ...unread,
    ...leftOut.map((one) => `${one.path} is left out, because its chapter record is retired.`),
    ...formatted.problems.map((p) => {
      const key = releasable(p.key) ?? "a withheld value";
      const said = problemWords({ ...p, key, ...("record" in p ? { record: releasable(p.record) ?? "a withheld value", read: releasable(p.read) ?? "a withheld value" } : {}) });
      return `${p.note === 0 ? "bibliography_include" : `note ${notes[p.note - 1]?.label ?? p.note}`}: ${said}`;
    }),
  ];
  return { state: "read", chapters: written, notes, bibliography, works, problems };
}
