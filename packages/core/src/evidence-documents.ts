// The documents view's data (CONTRACT-005 O; FEAT-012 DOC-01 to DOC-04): each
// source as a document, with its passages in text order and, for each passage,
// every place that uses it: the report's quotations, the chapters' citations,
// citation records, and notes with the claims they are evidence for. It is
// made from the export's graph records and manuscript view alone, so that the
// offline page and the served page make the same thing. It decides nothing
// about what is highlighted: that is each passage's own source view's to say.
// Nothing here reads a file; the page bundles it.
import type { ManuscriptPart, ManuscriptView } from "./manuscript-view.ts";

/** A record or a link of `stemma.graph.json`. */
export interface GraphRecord {
  type?: string; key?: string; properties?: Record<string, unknown>;
  relationship?: string; source?: string; target?: string;
}

/** Where a passage's words lie in one part of its source file, in code points, as its record gives it. */
export interface DocumentAnchor { index: number; stream: string; start: number; end: number }

/** One source in the list of documents. */
export interface DocumentSummary {
  id: string;
  key?: string;
  title?: string;
  /** The kind of work the record says it is, such as `webpage` or `book`. */
  kind?: string;
  /** Passage records captured from it. */
  passages: number;
  /** Of those, how many the manuscript, a citation record or a note uses. */
  used: number;
  /** Places in the report and the chapters that quote or cite one of its passages. */
  places: number;
  /** Where in the manuscript those places stand, from 0 at its start to 1 at its end, in order. */
  at: number[];
  /** Its source files. */
  texts: number;
}

/** A quotation of the report that rests on the passage. */
export interface ReportUse {
  quotation: string;
  /** The words as the report gives them, when the quotation is not broken. */
  words?: string;
  /** The notes that give it, and whether the running text does. */
  notes: number[];
  in_text: boolean;
  /** Where in the report it first stands, from 0 at the start to 1 at the end. */
  at: number;
}

/** A citation of a chapter that rests on the passage. */
export interface ChapterUse {
  note: number;
  /** Its index among its note's citations. */
  citation: number;
  label: string;
  sentence?: string;
  at: number;
}

export interface DocumentPassage {
  id: string;
  /** The source file it was captured from. */
  text?: string;
  anchor: DocumentAnchor[];
  locator?: { label: string; value: string };
  /** The words the passage copied, as its record holds them. */
  words?: string;
  report: ReportUse[];
  chapters: ChapterUse[];
  citations: { id: string; key?: string; sentence?: string }[];
  notes: { id: string; text?: string; claims: { id: string; text?: string }[] }[];
}

export interface EvidenceDocument {
  source: DocumentSummary;
  /** Its source files, in the order of their IDs. */
  files: { id: string; title?: string; paged?: boolean }[];
  /** In the order of their source file, part and place in the part. */
  passages: DocumentPassage[];
}

export interface DocumentsPage { total: number; offset: number; sources: DocumentSummary[] }

/** The most rows one page of the list holds. */
export const MOST_DOCUMENT_ROWS = 500;

const text = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);
/** A field only when a record holds words for it. */
const field = <K extends string>(name: K, value: unknown) => (text(value) === undefined ? {} : { [name]: value as string }) as { [k in K]?: string };

/** `index: 2; pageSha256: …; stream: main; start: 1077; end: 1244`, as the graph writes a passage's anchor. */
export function anchorOf(line: string): DocumentAnchor | undefined {
  const fields = new Map(line.split("; ").map((pair) => {
    const at = pair.indexOf(": ");
    return [pair.slice(0, at), pair.slice(at + 2)] as const;
  }));
  const whole = (name: string) => (/^\d+$/.test(fields.get(name) ?? "") ? Number(fields.get(name)) : undefined);
  const [index, start, end, stream] = [whole("index"), whole("start"), whole("end"), fields.get("stream")];
  return index === undefined || start === undefined || end === undefined || (stream !== "main" && stream !== "notes") ? undefined : { index, stream, start, end };
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const fold = (value: string): string => value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

/** Where each quotation of the report stands: the block that gives it, or that refers to the note that does. */
function reportPlaces(view: ManuscriptView | undefined): Map<string, Omit<ReportUse, "quotation">> {
  const found = new Map<string, Omit<ReportUse, "quotation">>();
  if (!view || view.state !== "read") return found;
  const blocks = view.blocks.length || 1;
  const noteAt = new Map<number, number>();
  const use = (id: string, at: number, note?: number) => {
    const quotation = Object.hasOwn(view.quotations, id) ? view.quotations[id] : undefined;
    const had = found.get(id) ?? { ...(quotation?.text === undefined ? {} : { words: quotation.text }), notes: [], in_text: false, at };
    if (note === undefined) had.in_text = true;
    else if (!had.notes.includes(note)) had.notes.push(note);
    had.at = Math.min(had.at, at);
    found.set(id, had);
  };
  const walk = (parts: ManuscriptPart[], at: number, note?: number) => {
    for (const part of parts) {
      if (part.kind === "quotation") use(part.id, at, note);
      if (part.kind === "note" && !noteAt.has(part.number)) noteAt.set(part.number, at);
    }
  };
  view.blocks.forEach((block, i) => block.kind === "text" && walk(block.parts, i / blocks));
  for (const note of view.notes) {
    const at = noteAt.get(note.number) ?? 1;
    for (const citation of note.citations) for (const id of citation.quotations) use(id, at, note.number);
    if (note.comment) walk(note.comment, at, note.number);
  }
  return found;
}

/** Everything the documents view shows, made once from one export's data. */
export class EvidenceDocuments {
  private readonly summaries: DocumentSummary[];
  private readonly bySource = new Map<string, { summary: DocumentSummary; files: EvidenceDocument["files"]; passages: DocumentPassage[] }>();
  /** The folded words each source is found by. */
  private readonly found = new Map<string, string>();
  private readonly passageSource = new Map<string, string>();

  constructor(records: GraphRecord[], manuscript?: ManuscriptView) {
    const entities = new Map<string, GraphRecord>();
    const links = new Map<string, [string, string][]>();
    for (const record of records) {
      if (record.relationship !== undefined) {
        const list = links.get(record.relationship) ?? [];
        list.push([String(record.source), String(record.target)]);
        links.set(record.relationship, list);
      } else if (record.key !== undefined && record.type !== undefined) entities.set(record.key, record);
    }
    const props = (key: string | undefined) => (key === undefined ? {} : entities.get(key)?.properties ?? {});
    const ofType = (type: string) => [...entities.values()].filter((e) => e.type === type).map((e) => e.key!);
    /** Targets of a link, by its source; or, inverted, sources by its target. */
    const along = (name: string, inverse = false) => {
      const map = new Map<string, string[]>();
      for (const [from, to] of links.get(name) ?? []) {
        const [a, b] = inverse ? [to, from] : [from, to];
        map.set(a, [...(map.get(a) ?? []), b]);
      }
      return map;
    };
    const passageSource = along("passageSourceSource");
    const passageText = along("passageTextSourceText");
    const citationsOf = along("citationPassagePassage", true);
    const notesOf = along("notePassagesPassage", true);
    const attestationsOf = along("attestationEvidenceNote", true);
    const claimOf = along("attestationClaimClaim");

    // The report's quotations and the chapters' citations, by the passages their views name.
    const report = reportPlaces(manuscript);
    const reportOf = new Map<string, ReportUse[]>();
    for (const [quotation, place] of report) {
      const view = manuscript!.quotations[quotation]!.view;
      for (const passage of new Set(view.passages.map((p) => p.passage))) reportOf.set(passage, [...(reportOf.get(passage) ?? []), { quotation, ...place }]);
    }
    const chaptersOf = new Map<string, ChapterUse[]>();
    const chapters = manuscript?.chapters?.state === "read" ? manuscript.chapters : undefined;
    const noteCount = chapters?.notes.length || 1;
    for (const note of chapters?.notes ?? []) {
      note.citations.forEach((citation, index) => {
        for (const passage of new Set(citation.view.passages.map((p) => p.passage))) {
          chaptersOf.set(passage, [...(chaptersOf.get(passage) ?? []), {
            note: note.number, citation: index, label: note.label, ...(citation.sentence === undefined ? {} : { sentence: citation.sentence }), at: (note.number - 1) / noteCount,
          }]);
        }
      });
    }

    const passagesBySource = new Map<string, DocumentPassage[]>();
    for (const id of ofType("Passage")) {
      const p = props(id);
      const anchor = (Array.isArray(p.anchor) ? p.anchor : []).flatMap((line) => (typeof line === "string" ? anchorOf(line) ?? [] : []));
      const label = text(p.locatorLabel);
      const value = text(p.locatorValue);
      const passage: DocumentPassage = {
        id, ...(passageText.get(id)?.[0] === undefined ? {} : { text: passageText.get(id)![0] }), anchor,
        ...(label && value ? { locator: { label, value } } : {}), ...field("words", p.quoteExact),
        report: reportOf.get(id) ?? [],
        chapters: chaptersOf.get(id) ?? [],
        citations: (citationsOf.get(id) ?? []).sort(compare).map((c) => {
          const cp = props(c);
          return { id: c, ...field("key", cp.recordKey), ...field("sentence", cp.sentenceText) };
        }),
        notes: (notesOf.get(id) ?? []).sort(compare).map((n) => ({
          id: n, ...field("text", props(n).body),
          claims: [...new Set((attestationsOf.get(n) ?? []).flatMap((a) => claimOf.get(a) ?? []))].sort(compare)
            .map((c) => ({ id: c, ...field("text", props(c).text) })),
        })),
      };
      const source = passageSource.get(id)?.[0];
      if (source !== undefined) passagesBySource.set(source, [...(passagesBySource.get(source) ?? []), passage]);
    }
    const filesOf = along("sourceTextSourceSource", true);
    for (const [source, list] of passagesBySource) for (const p of list) this.passageSource.set(p.id, source);

    for (const id of ofType("Source")) {
      const p = props(id);
      const files = (filesOf.get(id) ?? []).sort(compare).map((t) => {
        const tp = props(t);
        return { id: t, ...field("title", tp.heading), ...(typeof tp.paged === "boolean" ? { paged: tp.paged } : {}) };
      });
      const order = new Map(files.map((f, i) => [f.id, i]));
      const passages = (passagesBySource.get(id) ?? []).sort((a, b) => (order.get(a.text ?? "") ?? files.length) - (order.get(b.text ?? "") ?? files.length)
        || (a.anchor[0]?.stream === b.anchor[0]?.stream ? 0 : a.anchor[0]?.stream === "notes" ? 1 : -1)
        || (a.anchor[0]?.index ?? 0) - (b.anchor[0]?.index ?? 0) || (a.anchor[0]?.start ?? 0) - (b.anchor[0]?.start ?? 0) || compare(a.id, b.id));
      const usedBy = (q: DocumentPassage) => q.report.length + q.chapters.length;
      const summary: DocumentSummary = {
        id, ...field("key", p.citationKey), ...field("title", p.heading), ...field("kind", p.recordType),
        passages: passages.length,
        used: passages.filter((q) => usedBy(q) + q.citations.length + q.notes.length > 0).length,
        places: passages.reduce((n, q) => n + usedBy(q), 0),
        at: passages.flatMap((q) => [...q.report, ...q.chapters].map((u) => Math.round(u.at * 1000) / 1000)).sort((a, b) => a - b),
        texts: files.length,
      };
      this.bySource.set(id, { summary, files, passages });
      this.found.set(id, fold([summary.title, summary.key, id].filter(Boolean).join(" ")));
    }
    // What the manuscript uses first, then what any record uses, then the rest; each by title.
    const rank = (s: DocumentSummary) => (s.places > 0 ? 0 : s.used > 0 ? 1 : 2);
    this.summaries = [...this.bySource.values()].map((s) => s.summary)
      .sort((a, b) => rank(a) - rank(b) || compare(fold(a.title ?? a.key ?? a.id), fold(b.title ?? b.key ?? b.id)) || compare(a.id, b.id));
  }

  get count(): number {
    return this.summaries.length;
  }

  /** One page of the list, of those whose title, key or ID holds every word of `text`. */
  page({ text: words = "", offset = 0, limit = 100 }: { text?: string; offset?: number; limit?: number }): DocumentsPage {
    const asked = fold(words).split(/\s+/u).filter(Boolean);
    const matching = asked.length === 0 ? this.summaries : this.summaries.filter((s) => asked.every((w) => this.found.get(s.id)!.includes(w)));
    const most = Math.max(1, Math.min(limit, MOST_DOCUMENT_ROWS));
    return { total: matching.length, offset, sources: matching.slice(offset, offset + most) };
  }

  /** One source as a document, or nothing when no source has that ID. */
  document(id: string): EvidenceDocument | undefined {
    const found = this.bySource.get(id);
    return found && { source: found.summary, files: found.files, passages: found.passages };
  }

  /** The source a passage was captured from. */
  sourceOf(passage: string): string | undefined {
    return this.passageSource.get(passage);
  }
}
