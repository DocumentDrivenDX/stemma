import type {
  CitationItem as Marked,
  OutBlock,
  OutChapter,
  OutList,
  OutNote,
  Styling,
} from "@stemma/manuscript";
import { leaves, tidy } from "@stemma/manuscript";
import type { Document, ListPlace, Location, Paragraph } from "./document.ts";
import type { ReferenceList } from "./lists.ts";

type NoteKind = "footnote" | "endnote";

export interface NoteIn {
  kind: NoteKind;
  /** The reader's label, counted from 1 for each kind. */
  number: string;
  /** Its paragraphs, by index in the document. */
  paragraphs: number[];
  /** The paragraph that refers to it. */
  referrer: number;
}

export interface Layout {
  /** Body-flow paragraphs, in order. */
  flow: number[];
  notes: NoteIn[];
  /** Paragraphs of a reference list: carried as sources, not written (CONTRACT-006 F). */
  listed: Set<number>;
  /** Notes referred to only from text that is not written as prose, so no marker can stand for them. */
  detached: Set<NoteIn>;
  /** Referred to, with no text of their own. */
  empty: number;
  /** The paragraphs of notes that nothing refers to, which only a PDF reading keeps (CONTRACT-003 I, "Endnotes"). */
  unreferenced: Set<number>;
}

export const labelOf = (note: Pick<NoteIn, "kind" | "number">): string =>
  note.kind === "endnote" ? `en-${note.number}` : note.number;

export function layout(
  document: Document,
  lists: ReferenceList[],
  unreferenced = false,
): Layout {
  const { paragraphs } = document;
  const out: Layout = {
    flow: [],
    notes: [],
    listed: new Set(),
    detached: new Set(),
    empty: 0,
    unreferenced: new Set(),
  };
  let waiting: { kind: NoteKind; number: string; referrer: number }[] = [];
  let open: NoteIn | undefined;
  for (const [index, paragraph] of paragraphs.entries()) {
    if (paragraph.note === undefined) {
      out.empty += waiting.length;
      open = undefined;
      waiting = (paragraph.noteRefs ?? []).map((r) => ({
        kind: r.location,
        number: r.note,
        referrer: index,
      }));
      out.flow.push(index);
      // A list's start and entries leave the copy; its subheadings, tables, and captions stay.
      // A list whose entries could not be separated carries none, so its title stays in the copy.
      if (
        paragraph.location === "body" &&
        lists.some(
          (l) =>
            l.unseparatedTo === undefined &&
            index >= l.start &&
            index < l.end &&
            (index === l.start || !l.subheadings.includes(index)),
        )
      ) {
        out.listed.add(index);
      }
      continue;
    }
    // A paragraph in a table inside a note is marked `table`, so only its label tells which note it is in.
    const fits = (n: { kind: NoteKind; number: string }) =>
      n.number === paragraph.note &&
      (paragraph.location === n.kind ||
        paragraph.location === "table" ||
        paragraph.location === "caption");
    if (!open || !fits(open)) {
      const next = waiting.findIndex(fits);
      if (next < 0) {
        if (
          !unreferenced ||
          (paragraph.location !== "footnote" &&
            paragraph.location !== "endnote")
        ) {
          throw new Error(
            `paragraph ${index} is in a note that nothing before it refers to`,
          );
        }
        open = {
          kind: paragraph.location,
          number: paragraph.note,
          referrer: -1,
          paragraphs: [],
        };
        out.detached.add(open);
      } else {
        out.empty += next;
        const [found] = waiting.splice(0, next + 1).slice(-1);
        open = { ...found!, paragraphs: [] };
      }
      out.notes.push(open);
    }
    open.paragraphs.push(index);
    if (open.referrer < 0) out.unreferenced.add(index);
  }
  out.empty += waiting.length;
  for (const note of out.notes) {
    if (
      note.referrer >= 0 &&
      (out.listed.has(note.referrer) ||
        paragraphs[note.referrer]!.location === "table")
    )
      out.detached.add(note);
  }
  return out;
}

export function forMatching(document: Document, found: Layout): Document {
  const detached = new Set([...found.detached].flatMap((n) => n.paragraphs));
  return {
    ...document,
    paragraphs: document.paragraphs.map((p, i) =>
      detached.has(i) ? { ...p, location: "table" as Location } : p,
    ),
  };
}

export interface Marking {
  bracket: { start: number; end: number };
  items: Marked[];
}

export function proseBlock(
  paragraph: Paragraph,
  marked: Marking[],
  known: (label: string) => boolean,
): Extract<OutBlock, { kind: "text" }> | undefined {
  const cuts = [...marked].sort((a, b) => a.bracket.start - b.bracket.start);
  let text = "";
  let from = 0;
  for (const cut of cuts) {
    text += paragraph.text.slice(from, cut.bracket.start);
    from = cut.bracket.end;
  }
  text += paragraph.text.slice(from);

  /** A place in the paragraph as typed, in the text that is left. A place inside a cut bracket moves to where it stood. */
  const moved = (at: number): number =>
    at -
    cuts.reduce(
      (gone, c) =>
        gone + Math.max(0, Math.min(at, c.bracket.end) - c.bracket.start),
      0,
    );
  const events = [
    ...cuts.map((c) => ({
      offset: moved(c.bracket.start),
      typed: c.bracket.start,
      rank: 1,
      cluster: c.items,
    })),
    ...(paragraph.noteRefs ?? []).flatMap((r) => {
      const label = labelOf({ kind: r.location, number: r.note });
      return known(label)
        ? [{ offset: moved(r.at), typed: r.at, rank: 0, marker: label }]
        : [];
    }),
  ].sort((a, b) => a.offset - b.offset || a.typed - b.typed || a.rank - b.rank);

  const held = paragraph.styles ?? [];
  const tidied = tidy(
    text,
    events.map((e) => e.offset),
    held.flatMap((s) => [moved(s.start), moved(s.end)]),
  );
  if (tidied.text === "" && events.length === 0) return undefined;
  const level =
    paragraph.location === "body" &&
    paragraph.headingLevel !== undefined &&
    tidied.text !== ""
      ? Math.min(4, paragraph.headingLevel)
      : undefined;
  const styles = held
    .map(
      (s, n): Styling => ({
        ...s,
        start: tidied.follow[2 * n]!,
        end: tidied.follow[2 * n + 1]!,
      }),
    )
    .filter((s) => s.start < s.end);
  return {
    kind: "text",
    text: tidied.text,
    ...(level !== undefined ? { level } : {}),
    events: events.map((e, n) =>
      "cluster" in e
        ? { at: tidied.offsets[n]!, cluster: e.cluster! }
        : { at: tidied.offsets[n]!, marker: e.marker! },
    ),
    ...(styles.length > 0 ? { styles } : {}),
  };
}

/** The stretches of formatted text that a citation marker takes the place of, as offsets into the paragraph as typed. */
function replacedFormatting(
  paragraph: Paragraph,
  marked: Marking[],
): { start: number; end: number }[] {
  return marked.flatMap(({ bracket }) =>
    (paragraph.styles ?? []).flatMap((s) => {
      const start = Math.max(s.start, bracket.start);
      const end = Math.min(s.end, bracket.end);
      return start < end && /\S/.test(paragraph.text.slice(start, end))
        ? [{ start, end }]
        : [];
    }),
  );
}

interface Standing {
  block: OutBlock;
  paragraph: number;
  quote?: boolean;
  list?: ListPlace;
}

const OTHER: Record<OutList["delimiter"], OutList["delimiter"]> = {
  "-": "*",
  "*": "-",
  "+": "-",
  ".": ")",
  ")": ".",
};

/**
 * Nests list items by their levels. Items stay in one list while they are of one
 * kind and an ordered one's number follows the last. `shallow` is told of each
 * item that could be written only at a lesser depth than the file gives it, and
 * `remarked` of each numbered item written with the other mark after its number.
 */
function listed(run: Standing[], told: Told): OutBlock[] {
  const { shallow } = told;
  /** A bullet's own sign says nothing; the mark after a number is printed as the author set it. */
  const marked = (
    place: ListPlace,
    paragraph: number,
    written: OutList["delimiter"],
  ) => {
    const asked = place.delimiter ?? ".";
    if (place.ordered && written !== asked)
      told.remarked({
        paragraph,
        number: place.number!,
        from: asked,
        to: written,
      });
  };
  const out: OutBlock[] = [];
  let open: { level: number; source: string; list: OutList }[] = [];
  for (const { block, paragraph, list: place } of run) {
    if (!place) {
      open = [];
      out.push(block);
      continue;
    }
    while (open.length > 0 && place.level < open.at(-1)!.level) open.pop();
    const top = open.at(-1);
    if (top && top.level === place.level) {
      const follows =
        top.list.ordered === place.ordered &&
        (!place.ordered ||
          (top.source === place.list &&
            place.number === top.list.start! + top.list.items.length));
      if (follows) {
        top.list.items.push([block]);
        marked(place, paragraph, top.list.delimiter);
        if (open.length - 1 < place.level) shallow(paragraph);
        continue;
      }
      open.pop();
    }
    const container = open.at(-1)?.list.items.at(-1) ?? out;
    const before = container.at(-1);
    const preferred = place.ordered ? (place.delimiter ?? ".") : "-";
    // Two lists of one kind side by side are told apart only by their delimiters.
    const delimiter =
      before?.kind === "list" &&
      before.ordered === place.ordered &&
      before.delimiter === preferred
        ? OTHER[preferred]
        : preferred;
    const list: OutList = {
      kind: "list",
      ordered: place.ordered,
      ...(place.ordered ? { start: place.number! } : {}),
      delimiter,
      items: [[block]],
    };
    container.push(list);
    marked(place, paragraph, delimiter);
    open.push({ level: place.level, source: place.list, list });
    if (open.length - 1 < place.level) shallow(paragraph);
  }
  return out;
}

interface Told {
  shallow: (paragraph: number) => void;
  remarked: (item: ChapterPlan["lost"]["listDelimiters"][number]) => void;
}

/** Consecutive quotation paragraphs make one block quote, which may hold lists. */
function arranged(blocks: Standing[], told: Told): OutBlock[] {
  const out: OutBlock[] = [];
  for (let from = 0; from < blocks.length; ) {
    const quote = blocks[from]!.quote === true;
    let to = from + 1;
    while (to < blocks.length && (blocks[to]!.quote === true) === quote) to++;
    const made = listed(blocks.slice(from, to), told);
    out.push(...(quote ? [{ kind: "quote" as const, blocks: made }] : made));
    from = to;
  }
  return out;
}

const standing = (
  paragraph: Paragraph,
  index: number,
  block: OutBlock,
): Standing => ({
  block,
  paragraph: index,
  ...(paragraph.quote ? { quote: true } : {}),
  ...(paragraph.list ? { list: paragraph.list } : {}),
});

/** A table's text, a row on each line. */
export function tableLines(paragraphs: Paragraph[]): string[] {
  const rows = new Map<string, Map<number, string[]>>();
  for (const paragraph of paragraphs) {
    const at = paragraph.table ?? { table: 0, row: 0, cell: 0 };
    const row = `${at.table}.${at.row}`;
    const cells = rows.get(row) ?? new Map<number, string[]>();
    rows.set(row, cells);
    cells.set(at.cell, [
      ...(cells.get(at.cell) ?? []),
      paragraph.text.replace(/\s+/g, " ").trim(),
    ]);
  }
  return [...rows.values()].map(
    (cells) => `| ${[...cells.values()].map((c) => c.join(" ")).join(" | ")} |`,
  );
}

export interface ChapterPlan {
  chapter: OutChapter;
  /** Unconverted blocks, each with the intake item it needs. */
  unconverted: {
    id: string;
    reason: "table" | "note_not_in_text";
    paragraph: number;
    text: string;
  }[];
  /** What the arrangement could not keep, by paragraph. */
  lost: {
    /** List items whose number the file writes in another form than a plain number. */
    listLabels: { paragraph: number; label: string }[];
    /** List items written at a lesser depth than the file gives them. */
    listDepths: number[];
    /** Numbered items written with the other mark after the number, `.` for `)` or `)` for `.`. */
    listDelimiters: {
      paragraph: number;
      number: number;
      from: string;
      to: string;
    }[];
    /** Formatting on text that a citation marker replaced: offsets into the paragraph as typed. */
    replaced: { paragraph: number; start: number; end: number }[];
  };
  /** The paragraphs written as list items. */
  listItems: Set<number>;
}

export function planChapter(
  document: Document,
  found: Layout,
  marked: Map<number, Marking[]>,
  newItemId: () => string,
): ChapterPlan {
  const { paragraphs } = document;
  const unconverted: ChapterPlan["unconverted"] = [];
  const keep = (
    reason: ChapterPlan["unconverted"][number]["reason"],
    paragraph: number,
    lines: string[],
  ): OutBlock => {
    const id = newItemId();
    unconverted.push({ id, reason, paragraph, text: lines.join("\n") });
    return { kind: "unconverted", id, lines };
  };

  const written = new Map(
    found.notes
      .filter((n) => !found.detached.has(n))
      .map((n) => [labelOf(n), n]),
  );
  const known = (label: string) => written.has(label);

  const lost: ChapterPlan["lost"] = {
    listLabels: [],
    listDepths: [],
    listDelimiters: [],
    replaced: [],
  };
  const listItems = new Set<number>();
  /** A paragraph as a block of the copy, with its place among the others. */
  const stand = (
    paragraph: Paragraph,
    index: number,
    marks: Marking[],
    marker: (label: string) => boolean,
  ): Standing | undefined => {
    const block = proseBlock(paragraph, marks, marker);
    if (!block) return undefined;
    lost.replaced.push(
      ...replacedFormatting(paragraph, marks).map((r) => ({
        paragraph: index,
        ...r,
      })),
    );
    if (paragraph.list) {
      listItems.add(index);
      if (paragraph.list.label !== undefined)
        lost.listLabels.push({ paragraph: index, label: paragraph.list.label });
    }
    return standing(paragraph, index, { ...block, from: index });
  };
  const told: Told = {
    shallow: (paragraph) => lost.listDepths.push(paragraph),
    remarked: (item) => lost.listDelimiters.push(item),
  };

  const body: Standing[] = [];
  const flow = found.flow.filter((i) => !found.listed.has(i));
  for (let n = 0; n < flow.length; n++) {
    const index = flow[n]!;
    if (paragraphs[index]!.location === "table") {
      const run = [index];
      while (
        n + 1 < flow.length &&
        paragraphs[flow[n + 1]!]!.location === "table"
      )
        run.push(flow[++n]!);
      const lines = tableLines(run.map((i) => paragraphs[i]!));
      body.push({ block: keep("table", index, lines), paragraph: index });
      continue;
    }
    const made = stand(
      paragraphs[index]!,
      index,
      marked.get(index) ?? [],
      known,
    );
    if (made) body.push(made);
  }
  const blocks = arranged(body, told);
  // A note that no marker can point at is not written as a definition: it is kept as unconverted text.
  for (const note of found.notes.filter((n) => found.detached.has(n))) {
    blocks.push(
      keep(
        "note_not_in_text",
        note.paragraphs[0]!,
        note.paragraphs.map(
          (i, n) =>
            `${n === 0 ? `${note.kind} ${note.number}: ` : ""}${paragraphs[i]!.text.trim()}`,
        ),
      ),
    );
  }

  const notes: OutNote[] = [...written].map(([label, note]) => ({
    label,
    blocks: arranged(
      note.paragraphs.flatMap((i) => {
        const { headingLevel: _, ...plain } = paragraphs[i]!;
        const made = stand(plain, i, marked.get(i) ?? [], () => false);
        return made ? [made] : [];
      }),
      told,
    ),
  }));
  // A note whose paragraphs held nothing to write loses its marker too.
  const hollow = new Set(
    notes.filter((n) => leaves(n.blocks).length === 0).map((n) => n.label),
  );
  const unmarked = (b: OutBlock): OutBlock => {
    if (b.kind === "text")
      return {
        ...b,
        events: b.events.filter(
          (e) => !("marker" in e) || !hollow.has(e.marker),
        ),
      };
    if (b.kind === "quote") return { ...b, blocks: b.blocks.map(unmarked) };
    return b.kind === "list"
      ? { ...b, items: b.items.map((item) => item.map(unmarked)) }
      : b;
  };
  return {
    chapter: {
      blocks: blocks.map(unmarked),
      notes: notes.filter((n) => !hollow.has(n.label)),
    },
    unconverted,
    lost,
    listItems,
  };
}
