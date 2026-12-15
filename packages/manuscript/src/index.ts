// The one reader of the Stemma copy of a manuscript (CONTRACT-006 A to D). It is
// pure: it reads bytes it is given, and checks no reference against records.
//
// Where the contract is silent, this reader assumes:
// - a block quote's attribute line may stand directly above the quote, as well
//   as under it;
// - `cite` on a block quote counts the citations in the quote, or in the
//   introducing sentence when the quote has none;
// - a citation after the space that follows a sentence belongs to that sentence;
// - CRLF line ends from a checkout are read as LF, as for record files;
// - character references such as `&amp;` are refused, like other unlisted syntax.
import { compareCodePoints, decodeUtf8, isRecordId, normalizeSentence, sha256, type SourceFile } from "@stemma/records";
import { spanAttributes } from "./attributes.ts";
import { type Line, type QuoteGroup, type RawBlock, type RawNode, readBlocks } from "./blocks.ts";
import { type Cluster, type Inline, type Piecewise, readInline, type Span } from "./inline.ts";
import {
  a, type Chapter, type Citation, type InlineEvent, type Language, malformed, type Manuscript, type ManuscriptProblem, type Node, noteKindOf,
  type Position, Refusal, type Sentence, unsupported,
} from "./model.ts";
import { doubleQuotes, type Range, splitSentences } from "./sentences.ts";

export * from "./model.ts";
export { LOCATOR_TERMS } from "@stemma/records";
export * from "./write.ts";
export * from "./edit.ts";
export { doubleQuotes, type Range, SENTENCE_PROFILE, splitSentences } from "./sentences.ts";

const CHAPTER_PATH = /^manuscript\/([^/]+)\.md$/;

const bare = (text: string): string => {
  const trimmed = normalizeSentence(text);
  return /^(?:".*"|“.*”)$/s.test(trimmed) ? trimmed.slice(1, -1) : trimmed;
};

/** One block with its sentences, before notes are attached. */
interface Parsed {
  raw: RawBlock;
  index: number;
  inline: Inline;
  ranges: Range[];
  sentences: Sentence[];
}

/** A citation and where it falls in its block's text, for deciding what a span holds. */
interface Placed { citation: Citation; places: { block: number; offset: number; line?: number; column?: number }[] }

/** The sentence holding an offset; a point between sentences belongs to the one before. */
const sentenceAt = (ranges: Range[], offset: number): number => Math.max(0, ranges.findLastIndex((r) => r.start < offset));

function readChapter(path: string, id: string, source: string): Chapter {
  const lines: Line[] = source.split("\n").map((text, i) => ({ text, line: i + 1, column: 1 }));
  const raw = readBlocks(lines);
  const chapter: Chapter = {
    path, id, blocks: [], body: [], notes: [], anchors: [], references: [], indexEntries: [],
    sentences: [], citations: [], quotations: [], claims: [], needsSource: [], notQuotes: [], unpairedQuoteMarks: [],
  };
  const indexes = new Map<RawBlock, number>();

  const parse = (block: RawBlock): Parsed => {
    const index = chapter.blocks.length;
    indexes.set(block, index);
    const inline: Inline = block.kind === "unconverted"
      ? {
        text: block.lines.map((l) => l.text).join("\n"), clusters: [], markers: [], spans: [], references: [], entries: [], events: [],
        positionAt: () => block,
      }
      : readInline(block.lines);
    chapter.blocks.push({
      kind: block.kind, line: block.line, column: block.column, quoted: block.quote !== undefined, list: block.list, text: inline.text, inline: [],
      ...(block.level ? { level: block.level } : {}), ...(block.id ? { id: block.id } : {}),
      ...(block.note ? { note: block.note, noteKind: noteKindOf(block.note) } : {}),
    });
    const marked = inline.spans.filter((s) => s.attributes.mark === "quote");
    // Unconverted text is carried, not read, so it has no sentences.
    const ranges = block.kind === "unconverted" ? []
      : splitSentences(inline.text, [...marked, ...doubleQuotes(inline.text).pairs], inline.references.map((r) => r.offset));
    // A block that holds only citations still needs a sentence to carry them.
    if (ranges.length === 0 && (inline.clusters.length > 0 || inline.markers.length > 0)) ranges.push({ start: 0, end: inline.text.length });
    return { raw: block, index, inline, ranges, sentences: [] };
  };

  const body = raw.blocks.map(parse);
  const notes = new Map([...raw.notes].map(([label, note]) => [label, { at: note.at, blocks: note.blocks.map(parse) }]));
  const all = [...body, ...[...notes.values()].flatMap((n) => n.blocks)];

  // A note that holds only citations belongs to the sentence that carries its marker.
  const citationOnly = (label: string): boolean => notes.get(label)!.blocks.every((b) => !/[\p{L}\p{N}]/u.test(b.inline.text));

  for (const parsed of all) {
    parsed.sentences = parsed.ranges.map((range) => {
      const text = normalizeSentence(parsed.inline.text.slice(range.start, range.end));
      return {
        text, sha256: sha256(text), block: parsed.index, start: range.start, end: range.end, citations: [], ...parsed.inline.positionAt(range.start),
        ...(parsed.raw.note ? { note: parsed.raw.note, noteKind: noteKindOf(parsed.raw.note) } : {}),
      };
    });
  }
  for (const parsed of all) {
    if (!parsed.raw.note || !citationOnly(parsed.raw.note)) chapter.sentences.push(...parsed.sentences);
  }

  const placed: Placed[] = [];
  const referenced = new Set<string>();
  /** The citations each cluster became, as indexes into the chapter's. */
  const clustered = new Map<Cluster, number[]>();
  /** Which bracket every citation came from, so a quotation's competing keys are read within one bracket only (SD-016 slice 3f). */
  const bracketOf = new Map<Citation, Cluster>();
  /** Citations written inside a note block, which a needs-source mark reads even when the note stands in its own sentences (SD-016 slice 8). */
  const fromNote = new Set<Citation>();
  const attach = (target: Sentence, item: Citation | Parsed["inline"]["clusters"][number]["items"][number], at: Position): Citation => {
    const citation: Citation = { ...item, line: at.line, column: at.column, sentence: chapter.sentences.indexOf(target), ordinal: 0 };
    citation.ordinal = target.citations.filter(
      (c) => c.key === citation.key && c.locator?.label === citation.locator?.label && c.locator?.value === citation.locator?.value).length;
    target.citations.push(citation);
    chapter.citations.push(citation);
    return citation;
  };

  /** Clusters and note markers of one block, in reading order. */
  const walk = (parsed: Parsed, carrier?: { sentence: Sentence; block: number; offset: number }) => {
    const events = [
      ...parsed.inline.clusters.map((c) => ({ offset: c.offset, line: c.line, column: c.column, cluster: c, found: c })),
      ...parsed.inline.markers.map((m) => ({ offset: m.offset, line: m.line, column: m.column, marker: m })),
    ].sort((a, b) => a.line - b.line || a.column - b.column);
    for (const event of events) {
      const here = carrier ?? {
        sentence: parsed.sentences[sentenceAt(parsed.ranges, event.offset)]!, block: parsed.index, offset: event.offset,
      };
      if ("cluster" in event) {
        const made: number[] = [];
        for (const item of event.cluster.items) {
          made.push(chapter.citations.length);
          const citation = attach(here.sentence, item, event);
          bracketOf.set(citation, event.found);
          if (parsed.raw.note) fromNote.add(citation);
          placed.push({ citation, places: [{ block: here.block, offset: here.offset, line: event.line, column: event.column }] });
        }
        clustered.set(event.found, made);
        continue;
      }
      const { label } = event.marker;
      const kind = noteKindOf(label);
      if (parsed.raw.note) throw unsupported(`${kind} inside ${a(noteKindOf(parsed.raw.note))}`, event);
      const note = notes.get(label);
      if (!note) throw malformed(`${a(kind)} marker has no definition`, event);
      if (referenced.has(label)) throw unsupported(`${a(kind)} referred to twice`, event);
      referenced.add(label);
      const only = citationOnly(label);
      for (const block of note.blocks) {
        if (only) walk(block, here);
        else {
          walk(block);
          // The note keeps its own sentences, but a claim span around its marker still holds its citations.
          for (const p of placed) {
            if (p.places[0]!.block === block.index) p.places.push({ block: here.block, offset: here.offset });
          }
        }
      }
    }
  };
  for (const parsed of body) walk(parsed);
  for (const [label, note] of notes) {
    if (!referenced.has(label)) throw malformed(`${a(noteKindOf(label))} is defined but never referred to`, note.at);
  }

  const within = (parsed: Parsed, span: Range & Partial<Position>): Citation[] => placed
    .filter((p) => p.places.some((at) => at.block === parsed.index
      && at.offset >= span.start && at.offset <= span.end
      // At the same visible-text offset, source order decides whether the citation
      // precedes the opening mark or follows its content.
      && !(at.offset === span.start && span.line !== undefined && span.column !== undefined && at.line !== undefined && at.column !== undefined
        && (at.line < span.line || (at.line === span.line && at.column < span.column)))))
    .map((p) => p.citation);
  const indexOf = (parsed: Parsed, offset: number): number | undefined => {
    if (parsed.sentences.length === 0) return undefined;
    const sentence = parsed.sentences[Math.max(0, parsed.ranges.findLastIndex((r) => r.start <= offset))]!;
    const found = chapter.sentences.indexOf(sentence);
    return found < 0 ? undefined : found;
  };

  /** The sentence something with no text of its own stands in, or right after. */
  const standsIn = (parsed: Parsed, offset: number): { sentence?: number } => {
    const n = parsed.ranges.findIndex((r) => offset <= r.end);
    const sentence = parsed.sentences[n < 0 ? parsed.sentences.length - 1 : n];
    const found = sentence === undefined ? -1 : chapter.sentences.indexOf(sentence);
    return found < 0 ? {} : { sentence: found };
  };
  const shown = (event: Piecewise): InlineEvent => {
    const { offset } = event;
    switch (event.type) {
      case "cluster": return { type: "citations", offset, citations: clustered.get(event.cluster)! };
      case "marker": return { type: "note", offset, note: event.marker.label, noteKind: noteKindOf(event.marker.label) };
      case "reference": return { type: "reference", offset, id: event.reference.id, form: event.reference.form };
      case "index": {
        const { line: _, column: __, offset: ___, ...term } = event.entry;
        return { type: "index", offset, ...term };
      }
      default: return event;
    }
  };
  for (const parsed of all) {
    chapter.blocks[parsed.index]!.inline = parsed.inline.events.map(shown);
    for (const { offset, ...reference } of parsed.inline.references) {
      chapter.references.push({ ...reference, block: parsed.index, ...standsIn(parsed, offset) });
    }
    for (const { offset, ...entry } of parsed.inline.entries) {
      chapter.indexEntries.push({ ...entry, block: parsed.index, ...standsIn(parsed, offset) });
    }
  }

  const languageOf = (group: QuoteGroup): Language | undefined => {
    if (!group.attributes) return undefined;
    const { lang, dir } = spanAttributes(group.attributes, group);
    return lang === undefined && dir === undefined ? undefined : { ...(lang !== undefined ? { lang } : {}), ...(dir !== undefined ? { dir } : {}) };
  };
  const indexOfBlock = (block: RawBlock): number => indexes.get(block)!;
  const node = (found: RawNode): Node => {
    const at = { line: found.line, column: found.column };
    switch (found.type) {
      case "block": {
        const { kind, id } = found.block;
        if (kind === "heading" && id !== undefined) chapter.anchors.push({ ...at, id, type: "section" });
        return { ...at, type: "block", block: indexOfBlock(found.block) };
      }
      case "quote": {
        const language = found.group ? languageOf(found.group) : undefined;
        return { ...at, type: "quote", ...(language ? { language } : {}), children: found.children.map(node) };
      }
      case "list": return { ...found, items: found.items.map((item) => item.map(node)) };
      case "figure": {
        chapter.anchors.push({ ...at, id: found.id, type: "figure" });
        const { caption, ...rest } = found;
        return { ...rest, ...(caption ? { caption: indexOfBlock(caption) } : {}) };
      }
      case "table": {
        chapter.anchors.push({ ...at, id: found.id, type: "table" });
        const { caption, head, rows, ...rest } = found;
        return {
          ...rest, head: head.map(indexOfBlock), rows: rows.map((row) => row.map(indexOfBlock)),
          ...(caption ? { caption: indexOfBlock(caption) } : {}),
        };
      }
      case "alternatives": {
        chapter.anchors.push({ ...at, id: found.id, type: "alternatives" });
        return { ...found, children: found.children.map(node) };
      }
    }
  };
  chapter.body = raw.nodes.map(node);
  chapter.notes = [...raw.notes].map(([label, note]) => ({ ...note.at, note: label, noteKind: noteKindOf(label), children: note.nodes.map(node) }));
  chapter.anchors.sort((a, b) => a.line - b.line || a.column - b.column);

  /** `cite`, or the only citation there is (CONTRACT-006 C). */
  const attributed = (citations: Citation[], cite: number | undefined, at: Position): Citation | undefined => {
    if (cite === undefined) return citations.length === 1 ? citations[0] : undefined;
    const named = citations[cite - 1];
    if (!named) throw malformed("cite names a citation the sentence does not have", at);
    return named;
  };

  /** The bracket nearest written after (or, asked for, before) a quotation, among the brackets the
   * quotation's own sentence citations came from (the review of b49db2bb: a sentence's brackets alone do not
   * say which one a quotation stands under, so a quote before a single-key bracket took an earlier two-key
   * bracket's competition). Undefined when no bracket lies that way. */
  const bracketNear = (items: Citation[], from: number, after: boolean): Cluster | undefined => {
    let best: Cluster | undefined;
    for (const item of items) {
      const cluster = bracketOf.get(item);
      if (cluster === undefined) continue;
      const side = after ? cluster.offset >= from : cluster.offset < from;
      if (!side) continue;
      if (best === undefined || (after ? cluster.offset < best.offset : cluster.offset > best.offset)) best = cluster;
    }
    return best;
  };

  /** The distinct keys competing for a quotation within ONE bracket of two or more keys (SD-016 slice 3f); absent
   * when no bracket holds more than one. Inline quotations hand it only the citations of their own bracket —
   * the one written after them when there is one — so two quotations of one sentence, each under its own
   * single-key bracket, compete with nothing, because each quote has its own bracket (the review of slice 3f).
   * Keys ride in reading order within the bracket they compete in. */
  const competingKeys = (candidates: Citation[]): string[] | undefined => {
    const groups = new Map<Cluster, string[]>();
    for (const item of candidates) {
      const bracket = bracketOf.get(item);
      if (bracket === undefined) continue;
      const keys = groups.get(bracket) ?? [];
      if (!keys.includes(item.key)) keys.push(item.key);
      groups.set(bracket, keys);
    }
    for (const keys of groups.values()) if (keys.length > 1) return keys;
    return undefined;
  };

  const quoteGroups = new Map<QuoteGroup, Parsed[]>();
  for (const parsed of all) {
    const { inline, raw: block } = parsed;
    if (block.quote) quoteGroups.set(block.quote, [...(quoteGroups.get(block.quote) ?? []), parsed]);
    for (const span of inline.spans) {
      const text = normalizeSentence(inline.text.slice(span.start, span.end));
      const at = { line: span.line, column: span.column };
      const sentence = indexOf(parsed, span.start);
      const { mark, cite, claims } = span.attributes;
      const begins = sentence === undefined ? {} : { sentence };
      if (mark === "claim") {
        const held = parsed.ranges.flatMap((range, n) => (range.start < span.end && span.start < range.end ? [chapter.sentences.indexOf(parsed.sentences[n]!)] : []));
        chapter.claims.push({ ...at, ids: claims!, text, ...begins, sentences: held.filter((n) => n >= 0), citations: within(parsed, span) });
      }
      if (mark === "not-quote") chapter.notQuotes.push({ ...at, text });
      if (mark === "needs-source") {
        // Only the span's own citations clear it, and those of any note whose marker lies in it or in a
        // sentence it overlaps, a note with sentences of its own included (SD-016 slice 8). A citation
        // written elsewhere in an overlapping sentence attributes those other words, not the marked span.
        const near = [...within(parsed, span),
          ...parsed.ranges.flatMap((range, n) => (range.start < span.end && span.start < range.end
            ? [...parsed.sentences[n]!.citations, ...within(parsed, range)].filter((c) => fromNote.has(c)) : []))];
        chapter.needsSource.push({ ...at, text, ...begins, sourced: near.some((c) => c.key !== "?" && c.locator !== undefined) });
      }
      if (mark === "quote") {
        const items = sentence === undefined ? [] : chapter.sentences[sentence]!.citations;
        // A quotation reads the bracket written after it within its own sentence, not every bracket of the
        // block (the review of b49db2bb): when no bracket follows, the sentence's sole citation attributes it
        // again, as before. Keys ride on a following two-or-more-key bracket or, failing that, on the nearest
        // preceding one; single-key brackets compete with nothing either way. An explicit cite still counts
        // the sentence's citations in writing order.
        const bracket = bracketNear(items, span.start, true);
        const owned = bracket === undefined ? [] : items.filter((item) => bracketOf.get(item) === bracket);
        const prior = bracket === undefined ? bracketNear(items, span.start, false) : undefined;
        const priorOwned = prior === undefined ? [] : items.filter((item) => bracketOf.get(item) === prior);
        const citation = cite === undefined ? attributed(bracket === undefined ? items : owned, undefined, at) : attributed(items, cite, at);
        const keys = competingKeys(bracket === undefined ? priorOwned : owned);
        chapter.quotations.push({
          ...at, form: "marked", text: bare(text), ...(sentence === undefined ? {} : { sentence }), ...(citation ? { citation } : {}), ...(keys ? { keys } : {}),
        });
      }
    }

    // Marks inside a block quote are part of the quoted words.
    if (block.quote || block.kind === "unconverted") continue;
    const { pairs, unpaired } = doubleQuotes(inline.text);
    chapter.unpairedQuoteMarks.push(...unpaired.map((offset) => inline.positionAt(offset)));
    const settled = inline.spans.filter((s) => s.attributes.mark === "quote" || s.attributes.mark === "not-quote");
    const covered = (pair: Range) => settled.some((s: Span) =>
      (s.start <= pair.start && pair.end <= s.end)
      // `"[words]{.quote}"`: the span is all that the marks enclose.
      || (inline.text.slice(pair.start + 1, s.start).trim() === "" && inline.text.slice(s.end, pair.end - 1).trim() === ""
        && s.start > pair.start && s.end < pair.end));
    let done = 0;
    for (const pair of pairs) {
      // Marks nested inside a quotation belong to it.
      if (pair.start < done || covered(pair)) continue;
      done = pair.end;
      const text = normalizeSentence(inline.text.slice(pair.start + 1, pair.end - 1));
      if (text === "") continue;
      const sentence = indexOf(parsed, pair.start);
      const items = sentence === undefined ? [] : chapter.sentences[sentence]!.citations;
      // The same rule as the marked form above: a bracket written after the quotation within its sentence owns
      // its keys and, when it holds one key, its citation; with no bracket after it, the sentence's sole
      // citation attributes it again, and the nearest preceding bracket may still hold a competition.
      const bracket = bracketNear(items, pair.start, true);
      const owned = bracket === undefined ? [] : items.filter((item) => bracketOf.get(item) === bracket);
      const prior = bracket === undefined ? bracketNear(items, pair.start, false) : undefined;
      const priorOwned = prior === undefined ? [] : items.filter((item) => bracketOf.get(item) === prior);
      const cited = bracket === undefined ? items : owned;
      const keys = competingKeys(bracket === undefined ? priorOwned : owned);
      chapter.quotations.push({
        ...inline.positionAt(pair.start), form: "double", text,
        ...(sentence === undefined ? {} : { sentence }), ...(cited.length === 1 ? { citation: cited[0]! } : {}), ...(keys ? { keys } : {}),
      });
    }
  }

  for (const [group, parts] of quoteGroups) {
    const attributes = group.attributes ? spanAttributes(group.attributes, group) : undefined;
    // An attribute line that only names a language does not change what is quoted.
    if (attributes?.mark === "not-quote") {
      chapter.notQuotes.push({ line: group.line, column: group.column, text: normalizeSentence(parts.map((p) => p.inline.text).join(" ")) });
      continue;
    }
    if (attributes?.mark && attributes.mark !== "quote") throw unsupported("this class on a block quote", group);
    const inside = parts.flatMap((p) => p.sentences.flatMap((s) => s.citations));
    const first = parts[0]!.index;
    // A paragraph does not introduce a quote across the edge of a fenced block.
    const before = body.findLast((p) => p.index < first && !p.raw.quote && p.raw.kind === "paragraph" && p.raw.fence === parts[0]!.raw.fence);
    // A figure with no caption holds no block, and still stands between the two.
    const between = before && chapter.anchors.some((at) => at.type !== "section" && at.line > before.raw.line && at.line < group.line);
    const introducing = before && !between && before.index === first - 1 ? before.sentences.at(-1) : undefined;
    const candidates = inside.length > 0 ? inside : introducing?.citations ?? [];
    const citation = attributed(candidates, attributes?.cite, group);
    const keys = competingKeys(candidates);
    const sentence = introducing ? chapter.sentences.indexOf(introducing) : -1;
    chapter.quotations.push({
      line: group.line, column: group.column, form: "block",
      text: bare(parts.map((p) => p.inline.text).join(" ")),
      ...(sentence < 0 ? {} : { sentence }), ...(citation ? { citation } : {}), ...(keys ? { keys } : {}),
    });
  }
  chapter.quotations.sort((a, b) => a.line - b.line || a.column - b.column);
  return chapter;
}

/** Reads every chapter file. One file's problem does not stop the others being read. */
export function readManuscript(files: SourceFile[]): Manuscript {
  const out: Manuscript = { chapters: [], problems: [], unread: [] };
  const seen = new Set<string>();
  for (const file of [...files].sort((a, b) => compareCodePoints(a.path, b.path))) {
    if (!file.path.endsWith(".md")) {
      out.unread.push(file.path);
      continue;
    }
    const refuse = (code: ManuscriptProblem["code"], detail: string, at: Position = { line: 1, column: 1 }) =>
      out.problems.push({ path: file.path, code, detail, line: at.line, column: at.column });
    const id = CHAPTER_PATH.exec(file.path)?.[1];
    if (!id || !isRecordId("chapter", id)) {
      refuse("manuscript_unsupported", "a chapter file is named manuscript/<chapter ID>.md");
      continue;
    }
    let text: string;
    try {
      if (!file.bytes) throw new Error("unreadable");
      text = decodeUtf8(file.bytes);
      if (text.startsWith("\ufeff")) throw new Error("byte-order mark");
    } catch {
      refuse("manuscript_syntax", "the file cannot be read as UTF-8 without a byte-order mark");
      continue;
    }
    try {
      const chapter = readChapter(file.path, id, text.replace(/\r\n/g, "\n"));
      const ids = chapter.citations.filter((c) => c.id !== undefined);
      const twice = ids.find((c, n) => seen.has(c.id!) || ids.findIndex((d) => d.id === c.id) !== n);
      if (twice) {
        refuse("manuscript_duplicate_id", "a citation id is used more than once", twice);
        continue;
      }
      for (const citation of ids) seen.add(citation.id!);
      out.chapters.push(chapter);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      refuse(error.code, error.detail, error.at);
    }
  }
  return out;
}
