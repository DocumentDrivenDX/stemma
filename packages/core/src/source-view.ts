// One citation, passage or report quotation shown in its source text
// (CONTRACT-005 K; FEAT-012 SRC-01 to SRC-04). The command line, the export and
// a later server all give what this makes, from the corpus alone.
//
// A highlight that could be wrong is the worst failure here: text is returned
// only for the state `highlighted`, and every doubt gives another state, with
// why, and no text.
import {
  canonical, citationKeys, compareCodePoints, type Corpus, groupedByKey, idOf, isLocalPath, isObject, isRetired, type Json, type JsonObject,
  type LoadedFile,
} from "@stemma/records";
import { keptHyphensIn, readingsWithout } from "./matching/kept-hyphens.ts";
import { findQuotation, fold, foldQuotation } from "./matching/quote-fold.ts";
import { placeOf, slicePoints, SourceTexts, type StreamName, type TextView, codePoints, unitAt } from "./matching/texts.ts";
import { placeJudge } from "./checks/quotes.ts";
import { InvalidInput } from "./operations.ts";
import { grouped } from "./corpus-index.ts";
import { anchorsOf, passageQuotation, textAt } from "./passages.ts";
import { currentReview, partDigest } from "./verification.ts";

export const SOURCE_VIEW_SCHEMA = "stemma.sourceview/0";

/** Code points of one page's text kept on each side of the quoted piece (CONTRACT-005 K). */
export const SOURCE_VIEW_CONTEXT = { paged: 20_000, unpaged: 1_500 };

export type SourceViewState =
  | "highlighted" | "changed" | "no_source_file" | "damaged_file" | "invalid_anchor" | "no_passage" | "citation_differs"
  | "retired" | "not_exported";

export interface WorkName { id: string; key?: string; title?: string }
export interface ViewWork extends WorkName { part_of?: WorkName }

export interface ViewFlag { reading: string; suggested?: string; note?: string }

export type ViewReview =
  | { by: "person"; review: string; scope: string; outcome: string; against?: string; flags: ViewFlag[] }
  /** A model's or software's review is shown only as the flags it raised. */
  | { by: "model" | "software"; review: string; flags: ViewFlag[] };

export interface ViewComparison {
  run: string; method: string; against?: string; independent: boolean; agreement_permille: number; words: number; differing_words: number;
}

export interface PageSegment {
  index: number;
  place: string;
  stream: StreamName;
  printed_label?: string;
  label_status: string;
  label_basis?: string;
  before: string;
  quoted: string;
  after: string;
  trimmed_before?: true;
  trimmed_after?: true;
  quality: { method: string; level: string; note?: string };
  comparisons: ViewComparison[];
  reviews: ViewReview[];
}

/** Another place an upstream lists for its original (FR-98): an address, or the author's name for a private copy. */
export interface ViewLocation {
  kind: string; url?: string; label?: string;
  /** What this place gave the last time it was compared, as the record says: the original's bytes or others. */
  compared?: { at: string; same: boolean };
}

export interface ViewOriginalFile {
  sha256: string; size: number; media_type: string; index?: number;
  upstreams: { record: string; url?: string; retrieved_at: string; version?: string; locations?: ViewLocation[] }[];
}

export interface ViewOriginal {
  form: string;
  page_count?: number;
  description?: string;
  held_at?: string;
  obtained_from?: string;
  acquired_at?: string;
  version?: string;
  files: ViewOriginalFile[];
  /** Page images of pages the passage does not lie on. */
  other_page_files?: number;
}

export interface ViewSourceText {
  id: string; method: string; level: string; recognition?: string; note?: string; paged: boolean; coverage: string; coverage_note?: string;
}

export interface PassagePointer { passage: string; join?: string; join_note?: string }

export interface QuotationListing {
  cites: string;
  note?: boolean;
  corrections?: { was: string; now: string; by: string; basis: string }[];
  italic?: string[];
  keep_hyphens?: string[];
  checked?: string;
}

export interface SourceView {
  schema: typeof SOURCE_VIEW_SCHEMA;
  kind: "citation" | "passage" | "quotation";
  id: string;
  state: SourceViewState;
  why: string;
  work?: ViewWork;
  locator?: { label: string; value: string };
  citation?: { key?: string; source?: string; quotation?: string; sentence?: string };
  quotation?: QuotationListing;
  /** For a citation or a report quotation: the passages, each with a view of its own. */
  passages: PassagePointer[];
  source_text?: ViewSourceText;
  /** Empty unless the view is a passage's and its state is `highlighted`. */
  segments: PageSegment[];
  original?: ViewOriginal;
}

/** One quotation of an assembled report's `report.json` (CONTRACT-006 I). */
export interface ListedQuotation extends QuotationListing {
  id: string;
  passages: PassagePointer[];
}

export interface SourceViewOptions {
  /** The quotations of a report, for a request by quotation ID. */
  quotations?: unknown[];
  context?: { paged: number; unpaged: number };
}

export interface SourceViewRequest { kind: "citation" | "passage" | "quotation"; id: string }

/** One citation item of a chapter file, as it reads now. */
export interface ChapterCited {
  /** What the view is known by. */
  id: string;
  key: string;
  locator?: { label: string; value: string };
  /** The citation record the item names. */
  record?: string;
  sentence?: string;
  /** The words the chapter quotes and attributes to this item. */
  quoted: string[];
  /** The words a chapter taken over from a PDF kept with a line-end hyphen (CONTRACT-002 D). */
  keptHyphens?: string[];
}

const WHY: Record<Exclude<SourceViewState, "citation_differs" | "invalid_anchor" | "no_passage" | "retired" | "not_exported">, string> = {
  highlighted: "The passage's address still gives exactly the words the passage copied from this source file.",
  changed: "The source text at the passage's address is no longer what the passage copied: the page changed after it was captured, or the record does. Nothing is highlighted. Run `check`, look at the change, and capture the passage again if the words still stand.",
  no_source_file: "The passage names no source file that this project holds in readable form, so there is no text to show. Nothing is highlighted. Run `check`.",
  damaged_file: "The source file is damaged or breaks a record rule, so none of its text is used. Nothing is highlighted. Run `check` for what is wrong with it.",
};

const foldStored = (text: string) => fold(text, "stored");

/** The quotations that are not among a passage's words, as a chapter citation compares them. */
export function quotationsAway(exact: string, quoted: string[], keptHyphens?: string[]): string[] {
  const words = foldStored(exact);
  return quoted.filter((quotation) => {
    if (findQuotation(words, quotation)) return false;
    const hyphens = keptHyphens ? keptHyphensIn(quotation, keptHyphens) : [];
    return !(hyphens.length > 0 && readingsWithout(words, quotation, hyphens).some((reading) => findQuotation(words, reading.quotation)));
  });
}

/** Whether a quotation takes in the whole of a passage's words, as a chapter citation compares them. */
export function quotesWhole(exact: string, quotation: string, keptHyphens?: string[]): boolean {
  const words = foldStored(exact);
  const all = words.text.trim();
  const hyphens = keptHyphens ? keptHyphensIn(quotation, keptHyphens) : [];
  return [quotation, ...readingsWithout(words, quotation, hyphens).map((r) => r.quotation)].some((reading) => foldQuotation(reading).text === all);
}

type CitedPlace = { label: string; value: string };

/** A range's hyphen and its dash are one mark, as the build reads them (CONTRACT-006 G). */
export const samePlace = (cited: CitedPlace, stored: JsonObject): boolean => {
  const plain = (value: unknown) => String(value).replace(/-/g, "–").trim();
  return cited.label === stored.label && plain(cited.value) === plain(stored.value);
};
const list = (value: unknown): JsonObject[] => (Array.isArray(value) ? value.filter(isObject) : []);
const invalid = (file: LoadedFile): boolean => file.problems.some((p) => p.reason === "record_invalid");
const words = (value: unknown): value is string => typeof value === "string" && value !== "";

/** A string from a record that may leave the project: nothing that is a path on a machine. */
function releasable(value: unknown, location = false): string | undefined {
  return words(value) && !isLocalPath(value, location) ? value : undefined;
}
/** A record's string as `why` may repeat it. */
const said = (value: string): string => releasable(value) ?? "a withheld value";
const optional = <K extends string>(name: K, value: unknown): { [k in K]?: string } =>
  (value === undefined ? {} : { [name]: value }) as { [k in K]?: string };

/** Whether a passage whose address gives its words lies wholly within a cited place, as `quote.page` judges it. */
export function liesWithin(texts: SourceTexts, passage: JsonObject, cited: CitedPlace): boolean {
  const now = textAt(texts, passage);
  if (now.state !== "ok") return false;
  const anchor = anchorsOf(passage);
  const unit = (index: number, offset: number) => now.view.streams[now.stream].spans.find((s) => s.index === index)!.start
    + unitAt(now.view.part(index)!.streams[now.stream], offset);
  const last = anchor.at(-1)!;
  const judge = placeJudge([now.view], { label: cited.label, value: cited.value });
  return judge?.({ view: now.view, stream: now.stream, start: unit(anchor[0]!.index, anchor[0]!.start), end: unit(last.index, last.end) }) === "covered";
}

/**
 * Whether the place a chapter cites fits a passage's (CONTRACT-005 L): it is
 * the passage's own, or it is wider and the passage lies wholly `within` it, as
 * a range of pages may. The manuscript browser and a build's notes both go by
 * this.
 */
export function citedPlaceFits(texts: SourceTexts, passage: JsonObject, cited: CitedPlace | undefined): "same" | "within" | undefined {
  if (!cited) return undefined;
  if (samePlace(cited, isObject(passage.locator) ? passage.locator : {})) return "same";
  return liesWithin(texts, passage, cited) ? "within" : undefined;
}

type Failure = { state: Exclude<SourceViewState, "highlighted">; why: string };
const differs = (why: string): Failure => ({ state: "citation_differs", why });

/** Makes source views over one corpus, reading each record list once. A view holds source text, so none is kept. */
export class SourceViews {
  /** The source files as they are read, which whoever else reads this corpus may share. */
  readonly texts: SourceTexts;
  private readonly context: { paged: number; unpaged: number };
  private readonly quotations: unknown[];
  /** Each passage's state and why, once its view has been made. */
  private readonly states = new Map<string, { state: SourceViewState; why: string }>();
  private readonly runPages = new Map<JsonObject, Map<number, JsonObject[]>>();
  private readonly currency = new Map<JsonObject, boolean>();
  /** Records in effect that break no rule, by kind and by what they are looked up by. */
  private readonly runs = new Map<string, JsonObject[]>();
  private readonly reviews = new Map<string, JsonObject[]>();
  private readonly upstreams = new Map<string, JsonObject[]>();
  /** Sources in effect by citation key and alias, invalid ones included, so that a shared key is seen. */
  private readonly keys = new Map<string, Set<string>>();

  constructor(private readonly corpus: Corpus, options: SourceViewOptions = {}) {
    this.texts = new SourceTexts(corpus);
    this.context = options.context ?? SOURCE_VIEW_CONTEXT;
    this.quotations = options.quotations ?? [];
    const add = (map: Map<string, JsonObject[]>, key: string, data: JsonObject) => map.set(key, [...(map.get(key) ?? []), data]);
    for (const file of [...corpus.records].sort((a, b) => compareCodePoints(idOf(a) ?? "", idOf(b) ?? ""))) {
      const data = file.data;
      if (file.state !== "ok" || !data || isRetired(data)) continue;
      if (data.kind === "source") {
        for (const key of citationKeys(data)) this.keys.set(key, (this.keys.get(key) ?? new Set()).add(String(data.id)));
      }
      if (invalid(file)) continue;
      if (data.kind === "comparison_run") add(this.runs, String(data.text), data);
      if (data.kind === "text_review") add(this.reviews, String(data.text), data);
      if (data.kind === "upstream") add(this.upstreams, String(data.sha256), data);
    }
  }

  view(request: SourceViewRequest): SourceView {
    if (request.kind === "passage") return this.passage(request.id);
    return request.kind === "citation" ? this.citation(request.id) : this.quotation(request.id);
  }

  private record(id: string, kind: string): LoadedFile | undefined {
    const file = this.corpus.byId.get(id);
    return file?.state === "ok" && file.data?.kind === kind ? file : undefined;
  }

  private name(id: string): WorkName {
    const file = this.record(id, "source");
    if (!file || invalid(file)) return { id };
    const data = file.data!;
    return {
      id,
      ...optional("key", releasable(data.citation_key)),
      ...optional("title", releasable(isObject(data.title) ? data.title.value : undefined)),
    };
  }

  /** The source in effect that a source is `part_of`. */
  private containerOf(id: string): string | undefined {
    const relation = list(this.record(id, "source")?.data!.relations).find((r) => r.type === "part_of");
    const target = relation ? this.record(String(relation.target), "source") : undefined;
    return target && !isRetired(target.data!) ? String(relation!.target) : undefined;
  }

  /** How a view names a source and the work it is part of. */
  work(id: string): ViewWork {
    const container = this.containerOf(id);
    return { ...this.name(id), ...(container ? { part_of: this.name(container) } : {}) };
  }

  /** The one source in effect that a key or a source ID names. */
  private named(name: string): { id: string } | { problem: string } {
    const direct = this.record(name, "source");
    let id: string;
    if (direct && !isRetired(direct.data!)) id = name;
    else {
      const found = [...(this.keys.get(name) ?? [])];
      if (found.length !== 1) return { problem: found.length === 0 ? "names no source in effect" : "names more than one source" };
      id = found[0]!;
    }
    // A broken record's relations must not decide which works match.
    const container = this.containerOf(id);
    const broken = [id, ...(container ? [container] : [])].some((each) => invalid(this.record(each, "source")!));
    return broken ? { problem: "names a source that breaks a record rule, or is part of one" } : { id };
  }

  /** Whether a passage of `source` may be cited as `cited`: that source, or a part of it. */
  private supports(cited: string, source: string): boolean {
    return cited === source || this.containerOf(cited) === source;
  }

  passage(id: string): SourceView {
    const made = this.makePassage(id);
    this.states.set(id, { state: made.state, why: made.why });
    return made;
  }

  private stateOf(id: string): { state: SourceViewState; why: string } {
    if (!this.states.has(id)) this.passage(id);
    return this.states.get(id)!;
  }

  /**
   * Reads the states of many passages, those of one source together, before
   * their citations are asked for in the order a manuscript gives them.
   */
  readStates(ids: Iterable<string>): void {
    const readable = [...new Set(ids)].filter((id) => this.record(id, "passage"));
    groupedByKey(readable, (id) => String(this.record(id, "passage")!.data!.source), (id) => void this.stateOf(id));
  }

  private makePassage(id: string): SourceView {
    const file = this.record(id, "passage");
    if (!file) throw new InvalidInput(`No readable passage record has the ID ${id}.`);
    const data = file.data!;
    const locator = isObject(data.locator) && words(data.locator.value) ? { label: String(data.locator.label), value: data.locator.value } : undefined;
    const source = String(data.source);
    const held = this.record(source, "source") ? this.work(source) : undefined;
    const base = {
      schema: SOURCE_VIEW_SCHEMA as typeof SOURCE_VIEW_SCHEMA, kind: "passage" as const, id,
      ...(held ? { work: held } : {}), ...(locator ? { locator } : {}), passages: [],
    };
    const fail = ({ state, why }: Failure): SourceView => ({ ...base, state, why, segments: [] });
    const retired = (what: string): Failure => ({ state: "retired", why: `${what} is retired, so nothing is highlighted.` });
    const badAnchor = (why: string): Failure => ({ state: "invalid_anchor", why: `${why} Nothing is highlighted. Run \`check\`, and capture the passage again.` });

    if (isRetired(data)) return fail(retired(`The passage ${id}`));
    if (invalid(file)) return fail(badAnchor("The passage record breaks a record rule."));
    if (!held) return fail(badAnchor("The passage names no readable source record."));
    if (isRetired(this.record(source, "source")!.data!)) return fail(retired(`The passage's source, ${source},`));
    const loaded = this.corpus.texts.get(String(data.text));
    if (!loaded) return fail({ state: "no_source_file", why: WHY.no_source_file });
    if (isRetired(loaded.manifest.data!)) return fail(retired(`The source file the passage was captured from, ${String(data.text)},`));
    if (loaded.manifest.data!.source !== source) return fail(badAnchor("The passage's address names a source file of another source."));
    const view = !invalid(loaded.manifest) ? this.texts.view(String(data.text)) : undefined;
    if (!view) return fail({ state: "damaged_file", why: WHY.damaged_file });

    const anchor = anchorsOf(data);
    const exact = isObject(data.quote) ? data.quote.exact : undefined;
    const whole = (n: unknown): boolean => typeof n === "number" && Number.isInteger(n) && n >= 0;
    const formed = Array.isArray(data.anchor) && anchor.length > 0 && anchor.length === data.anchor.length && words(exact)
      && anchor.every((a, i) => whole(a.index) && whole(a.start) && whole(a.end) && a.start < a.end && words(a.page_sha256)
        && (a.stream === "main" || a.stream === "notes") && a.stream === anchor[0]!.stream && (i === 0 || a.index > anchor[i - 1]!.index));
    if (!formed) return fail(badAnchor("The passage's address or quoted words are not well formed."));
    for (const a of anchor) {
      const part = view.part(a.index);
      if (!part || part.digest !== a.page_sha256) return fail({ state: "changed", why: WHY.changed });
      if (a.end > codePoints(part.streams[a.stream])) return fail(badAnchor("The passage's address runs past the end of a page's text."));
    }
    // More than one piece must be one stretch of the stream: to the end of each page and from the start of the next.
    const order = view.streams[anchor[0]!.stream].spans.map((s) => s.index);
    const continuous = anchor.every((a, i) => (i === 0 || (a.start === 0 && order.indexOf(a.index) === order.indexOf(anchor[i - 1]!.index) + 1))
      && (i === anchor.length - 1 || a.end === codePoints(view.part(a.index)!.streams[a.stream])));
    if (!continuous) return fail(badAnchor("The passage's address is not one continuous stretch of the text."));
    const now = textAt(this.texts, data);
    if (now.state !== "ok" || now.text !== exact) return fail({ state: "changed", why: WHY.changed });

    const segments = anchor.map((a) => this.segment(view, id, a.index, a.stream, a.start, a.end));
    return {
      ...base, state: "highlighted", why: WHY.highlighted, source_text: this.sourceText(view), segments,
      original: this.original(view, anchor.map((a) => a.index)),
    };
  }

  private segment(view: TextView, passage: string, index: number, stream: StreamName, start: number, end: number): PageSegment {
    const part = view.part(index)!;
    const front = part.part.front;
    const text = part.streams[stream];
    const length = codePoints(text);
    const most = view.paged ? this.context.paged : this.context.unpaged;
    const from = Math.max(0, start - most);
    const to = Math.min(length, end + most);
    return {
      index, place: `${stream === "notes" ? "notes on " : ""}${placeOf(view, index)}`, stream,
      ...optional("printed_label", part.label), label_status: part.labelStatus, ...optional("label_basis", releasable(front.label_basis)),
      before: slicePoints(text, from, start), quoted: slicePoints(text, start, end), after: slicePoints(text, end, to),
      ...(from > 0 ? { trimmed_before: true as const } : {}), ...(to < length ? { trimmed_after: true as const } : {}),
      quality: { method: String(front.method), level: String(front.level), ...optional("note", releasable(front.note)) },
      comparisons: this.comparisons(view, index),
      reviews: this.pageReviews(view, passage, index),
    };
  }

  private comparisons(view: TextView, index: number): ViewComparison[] {
    const { part } = view.part(index)!;
    return (this.runs.get(view.id) ?? []).flatMap((run) => this.pagesOf(run, index)
      .filter((p) => p.sha256 === partDigest(String(run.method), part))
      .map((p) => ({
        run: String(run.id), method: String(run.method), ...optional("against", releasable(run.against)), independent: run.independent === true,
        agreement_permille: Number(p.agreement_permille), words: Number(p.words), differing_words: Number(p.differing_words),
      })));
  }

  /** A run's entries for one page. */
  private pagesOf(run: JsonObject, index: number): JsonObject[] {
    let pages = this.runPages.get(run);
    if (!pages) this.runPages.set(run, pages = grouped(list(run.pages), (p) => [Number(p.index)]));
    return pages.get(index) ?? [];
  }

  /** Whether a review still describes the text. */
  private stillCurrent(review: JsonObject, view: TextView): boolean {
    return this.currency.get(review) ?? this.currency.set(review, currentReview(review, view.loaded)).get(review)!;
  }

  private pageReviews(view: TextView, passage: string, index: number): ViewReview[] {
    return (this.reviews.get(view.id) ?? []).flatMap((review): ViewReview[] => {
      const scope = String(review.scope);
      if (!["whole_page", "page_number", "quotations", "passage"].includes(scope)) return [];
      if (scope === "passage" && review.passage !== passage) return [];
      if (!list(review.pages).some((p) => Number(p.index) === index) || !this.stillCurrent(review, view)) return [];
      const flags = list(review.flags).filter((f) => Number(f.index) === index).flatMap((f): ViewFlag[] => {
        const reading = releasable(f.reading);
        return reading === undefined ? [] : [{ reading, ...optional("suggested", releasable(f.suggested)), ...optional("note", releasable(f.note)) }];
      });
      const reviewed = isObject(review.reviewed) && isObject(review.reviewed.by) ? review.reviewed.by.kind : undefined;
      if (reviewed === "person") {
        return [{ by: "person", review: String(review.id), scope, outcome: String(review.outcome), ...optional("against", releasable(review.against)), flags }];
      }
      return flags.length > 0 ? [{ by: reviewed === "software" ? "software" : "model", review: String(review.id), flags }] : [];
    });
  }

  private sourceText(view: TextView): ViewSourceText {
    const data = view.loaded.manifest.data!;
    const conversion = isObject(data.conversion) ? data.conversion : {};
    return {
      id: view.id, method: view.method, level: view.level,
      ...optional("recognition", releasable(conversion.recognition)), ...optional("note", releasable(conversion.note)),
      paged: view.paged, coverage: String(data.coverage), ...optional("coverage_note", releasable(data.coverage_note)),
    };
  }

  /** The original as the source file records it (CONTRACT-007 C). Whether anyone holds it is not part of a view. */
  private original(view: TextView, pages: number[]): ViewOriginal {
    const data = view.loaded.manifest.data!;
    const original = isObject(data.original) ? data.original : {};
    const all = list(original.files);
    const kept = all.filter((f) => f.index === undefined || pages.includes(Number(f.index)));
    return {
      form: String(original.form),
      ...(typeof original.page_count === "number" ? { page_count: original.page_count } : {}),
      ...optional("description", releasable(original.description, true)),
      ...optional("held_at", releasable(original.held_at, true)),
      ...optional("obtained_from", releasable(original.obtained_from, true)),
      ...optional("acquired_at", releasable(original.acquired_at)),
      ...optional("version", releasable(original.version, true)),
      files: kept.map((f) => ({
        sha256: String(f.sha256), size: Number(f.size), media_type: String(f.media_type),
        ...(typeof f.index === "number" ? { index: f.index } : {}),
        // Only an upstream of these bytes names where they came from; its other addresses are not originals.
        upstreams: (this.upstreams.get(String(f.sha256)) ?? []).map((u) => {
          const locations = list(u.locations).map((l): ViewLocation => ({
            kind: String(l.kind), ...optional("url", releasable(l.url, true)), ...optional("label", releasable(l.label, true)),
            ...(isObject(l.compared) ? { compared: { at: String(l.compared.at), same: l.compared.sha256 === u.sha256 } } : {}),
          }));
          return {
            record: String(u.id), ...optional("url", releasable(u.url, true)), retrieved_at: String(u.retrieved_at), ...optional("version", releasable(u.version, true)),
            ...(locations.length > 0 ? { locations } : {}),
          };
        }),
      })),
      ...(all.length > kept.length ? { other_page_files: all.length - kept.length } : {}),
    };
  }

  /** The state of a view of passages: the first passage that cannot be highlighted decides. */
  private passagesState(pointers: PassagePointer[]): Failure | undefined {
    for (const { passage } of pointers) {
      if (!this.record(passage, "passage")) return { state: "no_passage", why: `No readable passage record has the ID ${said(passage)}, so nothing is highlighted.` };
      const made = this.stateOf(passage);
      if (made.state !== "highlighted") return { state: made.state as Failure["state"], why: pointers.length > 1 ? `Passage ${said(passage)}: ${made.why}` : made.why };
    }
    return undefined;
  }

  citation(id: string): SourceView {
    const file = this.record(id, "citation");
    if (!file) throw new InvalidInput(`No readable citation record has the ID ${id}.`);
    const data = file.data!;
    if (invalid(file)) throw new InvalidInput(`The citation record ${id} breaks a record rule, so it is not read. \`check\` explains why.`);
    const locator = isObject(data.locator) && words(data.locator.value) ? { label: String(data.locator.label), value: data.locator.value } : undefined;
    const cites = [data.key, data.source].filter(words).map((name) => ({ name, found: this.named(name) }));
    const cited = cites.length > 0 && cites.every((c) => "id" in c.found && c.found.id === (cites[0]!.found as { id: string }).id)
      ? (cites[0]!.found as { id: string }).id : undefined;
    const pointer = releasable(data.passage);
    const base = {
      schema: SOURCE_VIEW_SCHEMA as typeof SOURCE_VIEW_SCHEMA, kind: "citation" as const, id, segments: [],
      ...(cited ? { work: this.work(cited) } : {}), ...(locator ? { locator } : {}),
      citation: {
        ...optional("key", releasable(data.key)), ...optional("source", releasable(data.source)),
        ...optional("quotation", releasable(data.quotation)),
        ...optional("sentence", releasable(isObject(data.sentence) ? data.sentence.text : undefined)),
      },
      passages: pointer ? [{ passage: pointer }] : [],
    };
    const give = ({ state, why }: Failure | { state: "highlighted"; why: string }): SourceView => ({ ...base, state, why });
    if (isRetired(data)) return give({ state: "retired", why: `The citation ${id} is retired, so nothing is highlighted.` });
    if (!pointer) {
      return give({ state: "no_passage", why: "The citation records no passage, so no words of the source are tied to it and nothing is highlighted. Find the words and capture them as a passage." });
    }
    const failed = this.passagesState(base.passages);
    if (failed) return give(failed);
    const passage = this.record(pointer, "passage")!.data!;
    const found: string[] = [];
    if (data.quotation !== passageQuotation(this.texts, passage)) {
      found.push(data.quotation === undefined ? "the citation records no quotation" : "its recorded quotation is not the passage's words");
    }
    if (data.locator === undefined || canonical(data.locator as Json) !== canonical(passage.locator as Json)) found.push("its cited place is not the passage's");
    if (cites.length === 0) found.push("it names no source");
    for (const c of cites) {
      if ("problem" in c.found) found.push(`${said(c.name)} ${c.found.problem}`);
      else if (!this.supports(c.found.id, String(passage.source))) found.push(`${said(c.name)} names neither the passage's source nor a part of it`);
    }
    if (found.length === 0 && !cited) found.push("its key and its source name different works");
    if (found.length > 0) return give(differs(`The citation disagrees with its passage: ${found.join("; ")}. Nothing is highlighted. Make the citation agree, or point it at the right passage.`));
    return give({ state: "highlighted", why: "The citation's quotation, cited place and work agree with its passage, whose address still gives exactly those words." });
  }

  /**
   * A citation as a chapter file cites it now (CONTRACT-005 L, "The chapter
   * files"). The chapter says what is cited: its key, its place and the words it
   * quotes. The citation record it names says only which passage that is; its
   * own key, place and quotation are what was first written, and are not read.
   */
  chapterCitation(cited: ChapterCited): SourceView {
    const named = cited.key === "?" ? undefined : this.named(cited.key);
    const work = named && "id" in named ? named.id : undefined;
    const record = cited.record === undefined ? undefined : this.record(cited.record, "citation");
    const live = record && !invalid(record) && !isRetired(record.data!) ? record.data! : undefined;
    const pointer = releasable(live?.passage);
    const base = {
      schema: SOURCE_VIEW_SCHEMA as typeof SOURCE_VIEW_SCHEMA, kind: "citation" as const, id: cited.id, segments: [],
      ...(work === undefined ? {} : { work: this.work(work) }), ...(cited.locator ? { locator: { ...cited.locator } } : {}),
      citation: { ...optional("key", releasable(cited.key)), ...optional("sentence", releasable(cited.sentence)) },
      passages: pointer ? [{ passage: pointer }] : [],
    };
    const give = ({ state, why }: Failure | { state: "highlighted"; why: string }): SourceView => ({ ...base, state, why });
    const none = (why: string) => give({ state: "no_passage", why: `${why}, so no words of the source are tied to it and nothing is highlighted. Find the words and capture them as a passage.` });
    if (cited.key === "?") return give({ state: "no_passage", why: "The chapter ties this citation to no source, so there is no source to open and nothing is highlighted. `rounds status` lists it, with what may be done." });
    if (cited.record === undefined) return none("The chapter's citation names no citation record");
    if (!record) return none("No readable citation record has the ID the chapter's citation names");
    if (!live) return none("The citation record the chapter's citation names is retired or breaks a record rule");
    if (!pointer) {
      return give({ state: "no_passage", why: "The citation records no passage, so no words of the source are tied to it and nothing is highlighted. Once the cited source's text is held, `passage link` finds the quoted words in it and links them, or says why it cannot." });
    }
    const failed = this.passagesState(base.passages);
    if (failed) return give(failed);
    const passage = this.record(pointer, "passage")!.data!;
    const found: string[] = [];
    if (!named || "problem" in named) found.push(`the chapter's key ${said(cited.key)} ${named && "problem" in named ? named.problem : "names no source"}`);
    else if (!this.supports(named.id, String(passage.source))) found.push(`the chapter's key ${said(cited.key)} names neither the passage's source nor a part of it`);
    const stored = isObject(passage.locator) ? passage.locator : {};
    const fits = citedPlaceFits(this.texts, passage, cited.locator);
    const within = fits === "within";
    if (!cited.locator) found.push("the chapter cites no place");
    else if (!fits) found.push("the place the chapter cites is not the passage's");
    const away = quotationsAway(String((passage.quote as JsonObject).exact), cited.quoted, cited.keptHyphens);
    if (away.length > 0) found.push(`${away.length === 1 ? "words the chapter quotes from it are" : `${away.length} quotations the chapter takes from it are`} not in the passage's words (mark words that quote no source \`.not-quote\`)`);
    if (found.length > 0) return give(differs(`The chapter's citation disagrees with its passage: ${found.join("; ")}. Nothing is highlighted. \`check\` says more.`));
    return give({
      state: "highlighted",
      why: `The cited work and place the chapter gives agree with the citation's passage, whose address still gives exactly the words it copied${cited.quoted.length > 0 ? ", and what the chapter quotes from this citation is among them" : ""}.${within ? ` The chapter cites ${said(cited.locator!.label)} ${said(cited.locator!.value)}; the passage lies within it, at ${said(String(stored.label))} ${said(String(stored.value))}.` : ""} This does not show that the words support the sentence.`,
    });
  }

  /**
   * The works whose text a chapter citation with this key may be shown in: the
   * cited work, and the work it is part of. Or why the key names no one work.
   */
  citedWorks(key: string): { works: string[] } | { problem: string } {
    const named = this.named(key);
    if (!("id" in named)) return named;
    const container = this.containerOf(named.id);
    return { works: [named.id, ...(container ? [container] : [])] };
  }

  quotation(id: string): SourceView {
    const listed = this.quotations.filter((q) => isObject(q as Json) && (q as JsonObject).id === id) as JsonObject[];
    if (listed.length !== 1) {
      throw new InvalidInput(listed.length === 0 ? `report/report.json lists no quotation ${id}.` : `report/report.json lists the quotation ${id} more than once.`);
    }
    const spec = listed[0]!;
    const entries = Array.isArray(spec.passages) ? spec.passages : [];
    if (!words(spec.cites) || entries.length === 0 || !entries.every((p) => isObject(p) && words(p.passage))) {
      throw new InvalidInput(`The quotation ${id} in report/report.json needs "cites" (a key) and "passages" (each with a passage ID).`);
    }
    const pointers: PassagePointer[] = (entries as JsonObject[]).map((p) => ({
      passage: String(p.passage), ...(typeof p.join === "string" ? { join: p.join } : {}), ...optional("join_note", releasable(p.join_note)),
    }));
    const strings = (value: unknown) => (Array.isArray(value) ? value.filter(words) : []);
    const corrections = list(spec.corrections).map((c) => ({ was: String(c.was), now: String(c.now), by: String(c.by), basis: String(c.basis) }));
    const cited = this.named(spec.cites);
    const base = {
      schema: SOURCE_VIEW_SCHEMA as typeof SOURCE_VIEW_SCHEMA, kind: "quotation" as const, id, segments: [], passages: pointers,
      ...("id" in cited ? { work: this.work(cited.id) } : {}),
      quotation: {
        cites: spec.cites,
        ...(spec.note === true ? { note: true } : {}),
        ...(corrections.length > 0 ? { corrections } : {}),
        ...(strings(spec.italic).length > 0 ? { italic: strings(spec.italic) } : {}),
        ...(strings(spec.keep_hyphens).length > 0 ? { keep_hyphens: strings(spec.keep_hyphens) } : {}),
        ...optional("checked", releasable(spec.checked)),
      },
    };
    const failed = this.passagesState(pointers);
    if (failed) return { ...base, ...failed };
    if ("problem" in cited) return { ...base, ...differs(`${spec.cites} ${cited.problem}. Nothing is highlighted.`) };
    const other = pointers.find((p) => !this.supports(cited.id, String(this.record(p.passage, "passage")!.data!.source)));
    if (other) return { ...base, ...differs(`${other.passage} is not a passage of the work ${spec.cites} names, or of the work it is part of. Nothing is highlighted.`) };
    return { ...base, state: "highlighted", why: "Each passage's address still gives exactly the words it copied, and each belongs to the cited work or the work it is part of." };
  }
}

/** One view. For many over one corpus, use `SourceViews`. */
export const sourceView = (corpus: Corpus, request: SourceViewRequest, options: SourceViewOptions = {}): SourceView =>
  new SourceViews(corpus, options).view(request);
