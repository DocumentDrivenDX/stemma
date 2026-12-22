import type { CitationItem as Marked } from "@stemma/manuscript";
import { isObject, type JsonObject } from "@stemma/records";
import type { Paragraph } from "./document.ts";
import {
  bindNote,
  type BindingRule,
  fullReference,
  leadIn,
  type NoteBinding,
  type NoteContext,
  segments,
} from "./note-binding.ts";
import type { AuthorDateResult, Bracket, CitationItem } from "./match.ts";
import type { Layout, Marking, NoteIn } from "./takeover-chapter.ts";
import { type NoteDoubts, withoutHyphens } from "./takeover-pdf.ts";
import {
  decodeField,
  type FieldData,
  type FieldItem,
  type FieldTool,
} from "./word-field-data.ts";
import type { WordField, WordReading } from "./word-reading.ts";
import type { WordLimits } from "./word-zip.ts";
import {
  type Description,
  describe,
  firstFamilies,
  matchesFor,
  tokens,
  type Work,
  wordKey,
  workOf,
} from "./works.ts";

/** What takeover saves for the author about a field or a note. */
export interface Said {
  category: "ambiguous_reference" | "duplicate_candidate" | "unread_content";
  reason: string;
  as_found: string;
  position: string;
  candidates?: string[];
}

export interface BoundCitation {
  id: string;
  position: string;
  as_found: string;
  source: string;
  rule: "field" | BindingRule;
}

interface FieldWork {
  item: FieldItem;
  description: Description;
  /** The works the data is shown to be: one binds, several go to the author, none leaves it unbound. */
  works: string[];
}

export interface BoundField {
  field: WordField;
  data: FieldData;
  items: FieldWork[];
}

const FIELD_TOOLS = new Set(["zotero", "mendeley", "endnote"]);

/** What a field's data says, in a line. */
export function dataSaid(items: FieldWork[]): string {
  return items
    .map(({ item, description }) =>
      [
        description.authors.map((a) => a.said).join(", "),
        description.year ?? "",
        description.title ? `"${description.title}"` : "",
        ...description.dois.map((d) => `DOI ${d}`),
        item.locator ? `${item.locator.label} ${item.locator.value}` : "",
        item.prefix ? `prefix "${item.prefix}"` : "",
        item.suffix ? `suffix "${item.suffix}"` : "",
      ]
        .filter((v) => v !== "")
        .join(", "),
    )
    .join("; ");
}

const differs = (a: Description, b: Description): boolean =>
  (a.title !== undefined &&
    b.title !== undefined &&
    wordKey(a.title) !== wordKey(b.title)) ||
  (a.year !== undefined && b.year !== undefined && a.year !== b.year) ||
  (a.authors.length > 0 &&
    b.authors.length > 0 &&
    !firstFamilies(a).some((f) => firstFamilies(b).includes(f))) ||
  (a.dois.length > 0 &&
    b.dois.length > 0 &&
    !a.dois.some((d) => b.dois.includes(d)));

/**
 * Decodes each reference-manager field of the text and binds each work its data
 * names (BR-1507). A work no source is shown to be gets one provisional source
 * from the data, shared by every field that names it.
 */
export function bindFieldData(request: {
  reading: Pick<WordReading, "fields">;
  works: Work[];
  limits: WordLimits;
  /** Makes the record of a provisional source from a field's data, and returns it. */
  makeSource: (
    item: FieldItem,
    description: Description,
    field: WordField,
  ) => JsonObject;
  /** The project's sources in effect, for the data kept with those made from fields before. */
  sources: JsonObject[];
  say: (said: Said) => void;
  position: (field: WordField) => string;
}): BoundField[] {
  const { reading, works } = request;
  /** Data that is word for word the same names the same work, even where no value of it can be compared. */
  const identityOf = (type: unknown, fields: JsonObject[]) =>
    JSON.stringify([type ?? "", fields.map((f) => [f.native_path, f.value])]);
  const alike = new Map<string, string>();
  for (const source of request.sources) {
    for (const entry of Array.isArray(source.legacy)
      ? source.legacy.filter(isObject)
      : []) {
      const fields = Array.isArray(entry.fields)
        ? entry.fields.filter(isObject)
        : [];
      if (entry.entry_text === undefined && fields.length > 0)
        alike.set(identityOf(entry.native_type, fields), String(source.id));
    }
  }
  const noted = new Set<string>();
  const out: BoundField[] = [];
  for (const field of reading.fields) {
    if (!FIELD_TOOLS.has(field.kind) || field.from.comment !== undefined)
      continue;
    const data = decodeField(field, reading.fields, request.limits);
    const items: FieldWork[] = [];
    for (const item of data.state === "citation" ? data.items : []) {
      const description = describe(item.record);
      const matches = matchesFor(works, description);
      let found = matches.same.map((w) => w.id);
      const identity = identityOf(item.preserved.type, item.preserved.fields);
      const before = alike.get(identity);
      if (
        found.length === 0 &&
        before !== undefined &&
        works.some((w) => w.id === before)
      )
        found = [before];
      if (
        found.length === 0 &&
        (description.title !== undefined ||
          description.authors.length > 0 ||
          description.dois.length > 0)
      ) {
        const record = request.makeSource(item, description, field);
        const made = workOf(record, new Map());
        works.push(made);
        found = [made.id];
        alike.set(identity, made.id);
        if (matches.possible.length > 0) {
          request.say({
            category: "duplicate_candidate",
            reason: "similar_source",
            position: request.position(field),
            as_found: dataSaid([{ item, description, works: found }]),
            candidates: [made.id, ...matches.possible.map((w) => w.id)],
          });
        }
      } else if (found.length === 1) {
        const held = works.find((w) => w.id === found[0])!;
        const said = dataSaid([
          {
            item: { record: item.record, preserved: item.preserved },
            description,
            works: found,
          },
        ]);
        if (
          differs(description, held.descriptions[0]!) &&
          !noted.has(`${held.id}\u0000${said}`)
        ) {
          noted.add(`${held.id}\u0000${said}`);
          request.say({
            category: "ambiguous_reference",
            reason: "field_data_differs",
            position: request.position(field),
            as_found: said,
            candidates: found,
          });
        }
      }
      items.push({ item, description, works: found });
    }
    out.push({ field, data, items });
  }
  return out;
}

/** Words that only mark what stands beside them. */
const GENERIC = new Set(["and", "et", "al", "p", "pp", "n", "d"]);

/**
 * Whether a short visible citation, such as `(Adair 2017, 12)`, holds each
 * work's author and year or title, every page the data has, and no word or
 * number that the data does not account for.
 */
function shortAgrees(
  visible: string,
  items: FieldWork[],
  before: string,
): boolean {
  let pool = tokens(visible);
  const takeOne = (wanted: string | RegExp): boolean => {
    const at = pool.findIndex((w) =>
      typeof wanted === "string" ? w === wanted : wanted.test(w),
    );
    if (at >= 0) pool.splice(at, 1);
    return at >= 0;
  };
  const seen = ` ${pool.join(" ")} `;
  const preceding = ` ${tokens(before.slice(-200)).join(" ")} `;
  const names = new Set<string>();
  for (const { item, description } of items) {
    const families = firstFamilies(description);
    const where = item.mode === "suppress-author" ? preceding : seen;
    if (families.length > 0 && !families.some((f) => where.includes(` ${f} `)))
      return false;
    for (const extra of [item.locator?.value, item.prefix, item.suffix]) {
      if (extra !== undefined && !tokens(extra).every(takeOne)) return false;
    }
    const dated =
      description.year !== undefined &&
      takeOne(new RegExp(`^${description.year}[a-z]?$`));
    let titled = false;
    for (const title of [description.title, description.shortTitle]) {
      const wanted = title === undefined ? [] : tokens(title);
      const at = pool.findIndex(
        (_, i) =>
          wanted.length > 0 && wanted.every((w, n) => pool[i + n] === w),
      );
      if (at >= 0) {
        pool.splice(at, wanted.length);
        titled = true;
        break;
      }
    }
    if (!dated && !titled && item.mode !== "author-only") return false;
    for (const author of description.authors)
      for (const word of author.words) names.add(word);
    if (families.length === 0 && !titled) return false;
  }
  pool = pool.filter((w) => !names.has(w) && !GENERIC.has(w));
  return pool.length === 0;
}

/** Whether visible text that is one full reference for each work says what the data says. */
function noteAgrees(visible: string, items: FieldWork[]): boolean {
  const parts = segments(visible);
  return (
    parts.length === items.length &&
    items.every(({ item, description }, i) => {
      const { prefix, body } = leadIn(parts[i]!);
      const read = fullReference(body, description);
      return (
        read !== undefined &&
        item.suffix === undefined &&
        wordKey(read.locator ?? "") === wordKey(item.locator?.value ?? "") &&
        wordKey(prefix ?? "") === wordKey(item.prefix ?? "")
      );
    })
  );
}

/**
 * Whether a field's visible text may be replaced from its data. In body text it
 * has to be wholly in brackets: words outside them, such as an author's name in
 * a narrative citation, are part of the sentence.
 */
function agrees(
  visible: string,
  items: FieldWork[],
  paragraph: Paragraph,
  from: number,
): boolean {
  const note =
    paragraph.location === "footnote" || paragraph.location === "endnote";
  const bracketed = /^\s*(?:\([\s\S]*\)|\[[\s\S]*\])[.,;]?\s*$/.test(visible);
  return (
    (note || bracketed) &&
    (shortAgrees(visible, items, paragraph.text.slice(0, from)) ||
      (note && noteAgrees(visible, items)))
  );
}

/** The source a reference-list entry is bound to, or the several it may be. */
export type EntryBinding =
  | {
      id: string;
      key?: string;
      made: boolean;
    }
  | { several: string[] };

export interface Placing {
  reading: Pick<WordReading, "document" | "fields">;
  /** For a reading whose layout may be in doubt, as a PDF's: what typed notes have to respect. */
  doubts?: NoteDoubts;
  found: Layout;
  result: AuthorDateResult;
  works: Work[];
  fields: BoundField[];
  entryOf: (item: CitationItem) => EntryBinding | undefined;
  newCitation: () => string;
  position: (paragraph: number, start?: number, end?: number) => string;
  /** Where a reference field stands, wherever that is. */
  fieldPosition: (field: WordField) => string;
  say: (said: Said) => void;
}

export interface Placed {
  /** Markers to write, by paragraph. */
  marked: Map<number, Marking[]>;
  citations: BoundCitation[];
  /** Brackets that stand inside text written from a field or a typed reference. The matcher's reading of them is not used. */
  within: Set<Bracket>;
  /** Linked brackets that a field's data does not bear out, with every source either of them names. */
  doubted: Map<Bracket, string[]>;
  /** Notes written as citations, and notes left to the author with candidates. */
  boundNotes: Set<NoteIn>;
  askedNotes: Set<NoteIn>;
  fields: Map<BoundField, "written" | "left">;
}

const hasWords = (text: string): boolean => /[\p{L}\p{N}]/u.test(text);

/**
 * What stands of a typed note's binding where the reading may be in doubt
 * (CONTRACT-003 I; BR-1529 and BR-1530): a note is rewritten only where nothing
 * divides it and, with a hyphen kept at a line end, both readings of the text
 * bind it alike. Doubt only withholds.
 */
function underDoubt(
  binding: NoteBinding,
  doubts: NoteDoubts | undefined,
  note: NoteIn,
  paragraph: Paragraph,
  context: NoteContext,
): NoteBinding {
  if (!doubts) return binding;
  const other = withoutHyphens(paragraph);
  const second =
    other === undefined ? undefined : bindNote(other.trim(), context);
  const said = (b: NoteBinding) =>
    JSON.stringify(
      b.state === "bound"
        ? b.parts.map((x) => [x.work.id, x.locator ?? "", x.rule])
        : b.state,
    );
  const agrees = second === undefined || said(second) === said(binding);
  if (binding.state !== "bound" && agrees) return binding;
  if (binding.state === "bound" && agrees && !doubts.divided(note))
    return binding;
  const candidates = [
    ...new Set(
      [binding, ...(second ? [second] : [])].flatMap((b) =>
        b.state === "bound"
          ? b.parts.map((x) => x.work.id)
          : b.state === "ambiguous"
            ? b.candidates
            : [],
      ),
    ),
  ];
  return candidates.length > 0
    ? { state: "ambiguous", reason: "note_uncertain_layout", candidates }
    : { state: "unclassified" };
}

interface NoteState {
  single?: string;
  candidates: string[];
}

export function placeReferences(p: Placing): Placed {
  const paragraphs = p.reading.document.paragraphs;
  const out: Placed = {
    marked: new Map(),
    citations: [],
    within: new Set(),
    doubted: new Map(),
    boundNotes: new Set(),
    askedNotes: new Set(),
    fields: new Map(),
  };
  const worksById = new Map(p.works.map((w) => [w.id, w]));
  /** The sources cited so far, in document order. */
  const cited = new Set<string>();
  const notes = new Map<string, NoteState>();
  /** Whether a note read so far was left as typed, with nothing in it linked. */
  let earlierUnbound = p.doubts?.earlierUnbound ?? false;
  const detached = new Set([...p.found.detached].flatMap((n) => n.paragraphs));
  const brackets = new Map<number, Bracket[]>();
  for (const bracket of p.result.brackets)
    brackets.set(bracket.paragraph, [
      ...(brackets.get(bracket.paragraph) ?? []),
      bracket,
    ]);
  const fieldsAt = new Map<number, BoundField[]>();
  for (const bound of p.fields) {
    const at = bound.field.from.paragraph ?? bound.field.to.paragraph;
    if (at !== undefined)
      fieldsAt.set(at, [...(fieldsAt.get(at) ?? []), bound]);
  }
  const mark = (
    paragraph: number,
    start: number,
    end: number,
    items: Marked[],
  ) =>
    out.marked.set(paragraph, [
      ...(out.marked.get(paragraph) ?? []),
      { bracket: { start, end }, items },
    ]);

  /** A linked item of a bracket, as the source it takes. */
  const linked = (item: CitationItem): EntryBinding | undefined =>
    item.state === "linked" ? p.entryOf(item) : undefined;

  /** Decides one field: writes its marker, or leaves its text to the author. */
  const placeField = (bound: BoundField): { sources: string[] } => {
    const { field, data, items } = bound;
    if (data.state !== "citation") return { sources: [] };
    const sources = [...new Set(items.flatMap((i) => i.works))];
    const { from, to } = field;
    const index = from.paragraph;
    const visible =
      index !== undefined && index === to.paragraph
        ? paragraphs[index]!.text.slice(from.start, to.end)
        : "";
    const inside = (
      index === undefined ? [] : (brackets.get(index) ?? [])
    ).filter(
      (b) =>
        b.start < (to.paragraph === index ? to.end! : Infinity) &&
        b.end > from.start!,
    );
    const single = items.every((i) => i.works.length === 1);

    const contrary = inside.flatMap((bracket) =>
      bracket.state === "unlinked"
        ? []
        : bracket.items.flatMap((item) => {
            const entry = linked(item);
            if (!entry) return [];
            const ids = "several" in entry ? entry.several : [entry.id];
            const agrees =
              single &&
              !("several" in entry) &&
              items.some(
                (i) =>
                  i.works[0] === entry.id ||
                  (entry.made &&
                    i.description.year === item.year &&
                    [item.names?.[0] ?? item.whole].some((n) =>
                      firstFamilies(i.description).includes(wordKey(n)),
                    )),
              );
            if (agrees) return [];
            out.doubted.set(bracket, [
              ...new Set([
                ...(out.doubted.get(bracket) ?? []),
                ...ids,
                ...sources,
              ]),
            ]);
            return ids;
          }),
    );
    const taken = index === undefined ? [] : (out.marked.get(index) ?? []);
    const keys = items.map((i) => worksById.get(i.works[0] ?? "")?.key);
    const reason = !single
      ? items.some((i) => i.works.length > 1)
        ? "field_several_sources"
        : "field_names_no_source"
      : contrary.length > 0
        ? "field_list_differs"
        : visible === "" ||
            !hasWords(visible) ||
            paragraphs[index!]!.location === "table" ||
            p.found.listed.has(index!) ||
            detached.has(index!) ||
            inside.some((b) => b.start < from.start! || b.end > to.end!) ||
            taken.some(
              (m) => m.bracket.start < to.end! && m.bracket.end > from.start!,
            )
          ? "field_no_place"
          : keys.some((k) => k === undefined)
            ? "field_no_citation_key"
            : !agrees(visible, items, paragraphs[index!]!, from.start!)
              ? "field_text_differs"
              : undefined;
    if (reason !== undefined) {
      out.fields.set(bound, "left");
      const candidates = [...new Set([...sources, ...contrary])];
      p.say({
        category: "ambiguous_reference",
        reason,
        position: p.fieldPosition(field),
        as_found: `${visible === "" ? "" : `In the text: ${visible}\n`}In the field's data: ${dataSaid(items)}`,
        ...(candidates.length > 0 ? { candidates } : {}),
      });
      return { sources };
    }
    out.fields.set(bound, "written");
    for (const bracket of inside) out.within.add(bracket);
    const position = p.position(index!, from.start, to.end);
    mark(
      index!,
      from.start!,
      to.end!,
      items.map(({ item, works }, n) => {
        const id = p.newCitation();
        out.citations.push({
          id,
          position,
          as_found: visible,
          source: works[0]!,
          rule: "field",
        });
        return {
          key: keys[n]!,
          id,
          ...(item.locator ? { locator: { ...item.locator } } : {}),
          ...(item.prefix !== undefined ? { prefix: item.prefix } : {}),
          ...(item.suffix !== undefined ? { suffix: item.suffix } : {}),
          ...(item.mode ? { mode: item.mode } : {}),
        };
      }),
    );
    return { sources };
  };

  const noteAt = new Map(
    p.found.notes.flatMap((n) => n.paragraphs.map((i) => [i, n] as const)),
  );

  /** What the note holds, for an `ibid.` in the note after it. */
  const stateOf = (note: NoteIn): NoteState => {
    const own = note.paragraphs.flatMap((i) => brackets.get(i) ?? []);
    const written = note.paragraphs.flatMap((i) => out.marked.get(i) ?? []);
    const sources = [
      ...note.paragraphs.flatMap((i) =>
        out.citations
          .filter((c) =>
            (out.marked.get(i) ?? []).some((m) =>
              m.items.some((x) => x.id === c.id),
            ),
          )
          .map((c) => c.source),
      ),
      ...own
        .filter((b) => !out.within.has(b))
        .flatMap((b) =>
          b.state === "unlinked"
            ? []
            : b.items.flatMap((item) => {
                const entry = linked(item);
                return !entry
                  ? []
                  : "several" in entry
                    ? entry.several
                    : [entry.id];
              }),
        ),
    ];
    const candidates = [...new Set(sources)];
    if (
      note.paragraphs.length !== 1 ||
      p.found.detached.has(note) ||
      p.doubts?.divided(note)
    )
      return { candidates };
    const text = paragraphs[note.paragraphs[0]!]!.text;
    const alone = (start: number, end: number) =>
      !hasWords(text.slice(0, start) + text.slice(end));
    const [first] = written;
    if (
      written.length === 1 &&
      first!.items.length === 1 &&
      own.every((b) => out.within.has(b)) &&
      alone(first!.bracket.start, first!.bracket.end)
    ) {
      return { single: candidates[0]!, candidates };
    }
    const [bracket] = own;
    if (
      written.length > 0 ||
      own.length !== 1 ||
      bracket!.state !== "linked" ||
      out.doubted.has(bracket!) ||
      bracket!.kept !== undefined
    )
      return { candidates };
    const [item] = bracket!.items;
    const entry = linked(item!);
    return bracket!.items.length === 1 &&
      !item!.narrative &&
      item!.marker === undefined &&
      entry &&
      !("several" in entry) &&
      alone(bracket!.start, bracket!.end)
      ? { single: entry.id, candidates }
      : { candidates };
  };

  const citeBrackets = (own: Bracket[]) => {
    for (const bracket of own) {
      if (
        bracket.state === "unlinked" ||
        out.within.has(bracket) ||
        out.doubted.has(bracket)
      )
        continue;
      for (const item of bracket.items) {
        const entry = linked(item);
        if (entry && !("several" in entry)) cited.add(entry.id);
      }
    }
  };

  const placeNote = (note: NoteIn) => {
    for (const index of note.paragraphs) {
      for (const bound of fieldsAt.get(index) ?? [])
        for (const id of placeField(bound).sources) cited.add(id);
    }
    const [index] = note.paragraphs;
    const paragraph: Paragraph = paragraphs[index!]!;
    const own = note.paragraphs.flatMap((i) => brackets.get(i) ?? []);
    const text = paragraph.text.trim();

    const typed =
      note.paragraphs.length === 1 &&
      !p.found.detached.has(note) &&
      paragraph.location === note.kind &&
      paragraph.noteRefs === undefined &&
      !p.reading.fields.some(
        (f) =>
          f.kind !== "other" &&
          f.from.comment === undefined &&
          f.from.paragraph === index,
      ) &&
      !own.some(
        (b) =>
          b.state !== "unlinked" && b.items.some((i) => i.state === "linked"),
      );
    let asked: string[] = [];
    if (typed) {
      const before = p.doubts ? p.doubts.previous(note) : undefined;
      const previous = notes.get(
        p.doubts
          ? `${note.kind} ${before?.note.number}`
          : `${note.kind} ${Number(note.number) - 1}`,
      );
      const context = {
        works: p.works,
        cited,
        earlierUnbound,
        previousCandidates: previous?.candidates ?? [],
        ...(previous?.single !== undefined && (!p.doubts || before!.shown)
          ? { previous: previous.single }
          : {}),
      };
      const binding = underDoubt(
        bindNote(text, context),
        p.doubts,
        note,
        paragraph,
        context,
      );
      if (binding.state === "bound") {
        const position = p.position(index!, 0, paragraph.text.length);
        mark(
          index!,
          0,
          paragraph.text.length,
          binding.parts.map((part) => {
            const id = p.newCitation();
            out.citations.push({
              id,
              position,
              as_found: part.asFound,
              source: part.work.id,
              rule: part.rule,
            });
            cited.add(part.work.id);
            return {
              key: part.work.key!,
              id,
              ...(part.locator !== undefined
                ? { locator: { label: "page", value: part.locator } }
                : {}),
              ...(part.prefix !== undefined ? { prefix: part.prefix } : {}),
            };
          }),
        );
        for (const bracket of own) out.within.add(bracket);
        out.boundNotes.add(note);
      } else if (binding.state === "ambiguous") {
        out.askedNotes.add(note);
        asked = binding.candidates;
        p.say({
          category: "ambiguous_reference",
          reason: binding.reason,
          position: p.position(index!),
          as_found: text,
          candidates: binding.candidates,
        });
      }
    }
    citeBrackets(own);
    earlierUnbound ||=
      !note.paragraphs.some((i) => (out.marked.get(i) ?? []).length > 0) &&
      !own.some(
        (b) =>
          b.state !== "unlinked" && b.items.some((i) => i.state === "linked"),
      );
    const state = stateOf(note);

    const offered = [...new Set([...state.candidates, ...asked])];
    notes.set(`${note.kind} ${note.number}`, { ...state, candidates: offered });
  };

  for (const index of p.found.flow) {
    const paragraph = paragraphs[index]!;
    const events = [
      ...(fieldsAt.get(index) ?? []).map((bound) => ({
        at: bound.field.from.start ?? 0,
        rank: 1,
        run: () => {
          for (const id of placeField(bound).sources) cited.add(id);
        },
      })),
      ...(brackets.get(index) ?? []).map((bracket) => ({
        at: bracket.start,
        rank: 2,
        run: () => citeBrackets([bracket]),
      })),
      ...(paragraph.noteRefs ?? []).map((ref) => ({
        at: ref.at,
        rank: 0,
        run: () => {
          const note = p.found.notes.find(
            (n) =>
              n.kind === ref.location &&
              n.number === ref.note &&
              n.referrer === index,
          );
          if (note) placeNote(note);
        },
      })),
    ];
    for (const event of events.sort((a, b) => a.at - b.at || a.rank - b.rank))
      event.run();
  }

  for (const bound of p.fields) {
    const at = bound.field.from.paragraph ?? bound.field.to.paragraph;
    if (
      bound.data.state === "citation" &&
      !out.fields.has(bound) &&
      (at === undefined || (!noteAt.has(at) && !p.found.flow.includes(at)))
    )
      placeField(bound);
  }
  return out;
}

/** The tools whose fields were decoded, each variant with what became of its fields. All are untested. */
export function fieldAccount(
  fields: BoundField[],
  placed: Placed,
): {
  tool: FieldTool;
  variant: string;
  support: "untested";
  fields: number;
  written: number;
  left: number;
}[] {
  const out = new Map<string, ReturnType<typeof fieldAccount>[number]>();
  for (const bound of fields) {
    if (bound.data.state !== "citation") continue;
    const row = out.get(bound.data.variant) ?? {
      tool: bound.data.tool,
      variant: bound.data.variant,
      support: "untested" as const,
      fields: 0,
      written: 0,
      left: 0,
    };
    out.set(bound.data.variant, row);
    row.fields++;
    row[placed.fields.get(bound) === "written" ? "written" : "left"]++;
  }
  return [...out.values()];
}
