import {
  type Actor,
  manuscriptFileResults,
  openTakeover,
  type OpenTakeover,
  stampTime,
  validateFiles,
} from "@stemma/core";
import {
  type Chapter,
  readManuscript,
  verifyChapter,
  writeChapter,
  type CitationItem as Marked,
} from "@stemma/manuscript";
import {
  canonical,
  citationKeys,
  type Corpus,
  idOf,
  isObject,
  isRetired,
  type JsonObject,
  KINDS,
  loadCorpus,
  normalizeSentence,
  type ProjectContent,
  RECORD_SCHEMA,
  recordPath,
  sha256,
} from "@stemma/records";
import type { Entry, ReferenceList } from "./lists.ts";
import { LIST_TITLES, nearTitles, readReferenceLists } from "./lists.ts";
import {
  type AuthorDateResult,
  type Bracket,
  type CitationItem,
  matchAuthorDate,
  type UnlinkedReason,
} from "./match.ts";
import { BINDING_PROFILE } from "./note-binding.ts";
import {
  newRuns,
  REPEATED_SHARE,
  RUN_WORDS,
  shareIn,
  takenRuns,
} from "./repeated.ts";
import { type AgainReport, planAgain } from "./takeover-again.ts";
import { type Carried, carried, layoutLosses } from "./takeover-fidelity.ts";
import {
  bindFieldData,
  dataSaid,
  type EntryBinding,
  fieldAccount,
  placeReferences,
  type Said,
} from "./takeover-bind.ts";
import {
  forMatching,
  type Layout,
  layout,
  type Marking,
  planChapter,
} from "./takeover-chapter.ts";
import {
  type LibraryFile,
  type LibraryOutcome,
  readLibraries,
} from "./takeover-libraries.ts";
import {
  asManuscript,
  keptHyphenWords,
  PDF_TAKEOVER_CODEC,
  PDF_TAKEOVER_COVERAGE,
  type PdfIntake,
  pdfItems,
  pdfNoteDoubts,
  pdfNotConverted,
  pdfPositions,
  pdfRemovedLosses,
  pdfSummary,
  pdfTitle,
  sentenceStretch,
  withoutHyphens,
} from "./takeover-pdf.ts";
import type { PdfReading } from "./pdf-reader.ts";
import { fold, holdsWords, yearForms } from "./text.ts";
import { WORD_LIMITS, readWord } from "./word.ts";
import type { WordItem, WordReading } from "./word-reading.ts";
import type { WordLimits } from "./word-zip.ts";
import {
  entryNames,
  firstFamilies,
  typedDois,
  type Work,
  wordKey,
} from "./works.ts";

export const TAKEOVER_CODEC = "stemma takeover, Word";

export const TAKEOVER_COVERAGE = [
  "One Word file becomes one chapter. Chapter divisions inside a file are not detected.",
  "The chapter keeps headings to level 4, italic, bold, right-to-left text, line breaks, block quotations, bulleted and numbered lists, footnotes, and endnotes. Captions are ordinary paragraphs, and fonts, sizes, colours, spacing, indentation, and language tags on left-to-right text are not carried. Other formatting that is not kept is listed with its places; formatting inside a reference list is not listed.",
  "A footnote or endnote becomes citations only where all of it is full references, short forms, or ibid. that rules bind, with every word accounted for by the source's record, a page, or a lead-in. A note with other words stays as typed, and a typed reference binds only to a source that has a title: from a reference library, an embedded field, or the project.",
  "Zotero, Mendeley, and EndNote citation fields are decoded; each form is untested on files those tools saved. Citavi, Word's own citation fields, and citations kept as bookmarks are not decoded. Embedded data is a claim to check, never verified.",
  "A reference-list entry binds to a source only on an equal DOI, or on its first author's family name, year, and whole title. Otherwise it becomes its own source holding its text, author family names, and year. Nothing is merged, and no title is read from an entry.",
  "Comments, tables, and reported content are not examined for citations.",
  "Quotations are read from double quotation marks and from block quotations. A block quotation is made only from paragraphs in a quotation style, and consecutive ones make one quotation. A quotation set off only by indentation, with no marks, is not read as one.",
];

export class NotTakenOver extends Error {}

export class RepeatedChapter extends Error {
  constructor(
    readonly earlier: string,
    readonly share: number,
  ) {
    super(
      `repeated_chapter: ${Math.round(share * 100)}% of its ${RUN_WORDS}-word runs occur in the chapters taken over from ${earlier}`,
    );
  }
}

export class TakeoverRefused extends Error {
  constructor(
    message: string,
    readonly paths: string[],
  ) {
    super(message);
  }
}

export class TakeoverDefect extends Error {}

export interface PlannedFile {
  path: string;
  text: string;
}

export interface TakeoverCounts {
  footnotes: number;
  endnotes: number;
  citations: number;
  bound: number;
  ambiguous: number;
  unclassified: number;
  sources: number;
  claims: number;
  intake_items: number;
  quotations: { attributed: number; unattributed: number };
}

export interface IntakeReport {
  schema: "stemma.intake-report/0";
  body: {
    batch: string;
    original: {
      name: string;
      sha256: string;
      size: number;
      support: "untested";
    };
    chapter: { id: string; path: string; title: string; division: string };
    counts: TakeoverCounts;
    author_date: AuthorDateResult["counts"] & {
      profile: string;
      unpaired_brackets: number;
    };
    reference_lists: {
      title: string;
      paragraph: number;
      entries: number;
      read: number;
      unread: number;
      ended_before?: { paragraph: number; as_found: string };
    }[];
    list_titles?: {
      taken: string[];
      near: { paragraph: number; as_found: string }[];
    };
    libraries: LibraryOutcome[];
    fields: ReturnType<typeof fieldAccount>;
    bindings: {
      profile: string;
      list_entries: { bound: number; several: number; beside_similar: number };
      field_sources: number;
      notes_written: number;
      notes_to_check: number;
      brackets_within: number;
      rows: {
        position: string;
        rule: string;
        source: string;
        as_found: string;
      }[];
    };
    look_at: {
      with_working_marker: number;
      to_entries_with_a_bracketed_note: number;
      to_entries_with_a_long_surname_form: number;
    };
    takeover: OpenTakeover;
    comments: number;
    tracked_changes: number;
    carried: Carried;
    not_converted: string[];
    revision_view: string;
    coverage: string[];
    pdf?: PdfIntake;
  };
}

export type TakeoverPlan =
  | { status: "imported"; files: PlannedFile[]; report: IntakeReport }
  | {
      status: "again";
      files: PlannedFile[];
      batch: string;
      name: string;
      report: AgainReport;
    }
  | { status: "already"; batch: string; name: string }
  | {
      status: "changed";
      files: PlannedFile[];
      batch: string;
      name: string;
      item: string;
    }
  | {
      status: "change_already_reported";
      batch: string;
      name: string;
      item: string;
    };

export interface TakeoverRequest {
  content: ProjectContent;
  file: { name: string; bytes: Uint8Array };
  pdf?: PdfReading;
  separate?: boolean;
  again?: boolean;
  libraries?: LibraryFile[];
  actor: Actor;
  now: Date;
  token: () => string;
  version: string;
  limits?: WordLimits;
}

const active = (corpus: Corpus, kind: string) =>
  corpus.records.filter(
    (f) => f.state === "ok" && f.data?.kind === kind && !isRetired(f.data),
  );

const toFile = (record: JsonObject): PlannedFile => ({
  path: recordPath(String(record.kind), String(record.id)),
  text: canonical(record),
});

function mustBeReadable(corpus: Corpus): void {
  const unread = corpus.records
    .filter(
      (f) =>
        f.state !== "ok" &&
        /^records\/(?:imports|intake-items|chapters|sources|citations|round-choices)\//.test(
          f.path,
        ),
    )
    .map((f) => f.path);
  const problems = readManuscript(corpus.manuscript).problems.map(
    (p) => p.path,
  );
  if (unread.length + problems.length > 0) {
    throw new TakeoverRefused(
      "Some records or chapter files cannot be read, so this file cannot be compared with what was taken over. Run `check`, correct them, and run takeover again.",
      [...unread, ...problems],
    );
  }
}

const manuscriptBatches = (corpus: Corpus) =>
  active(corpus, "import_batch")
    .filter((b) => b.data!.format === "docx" || b.data!.format === "pdf")
    .sort((a, b) =>
      String((a.data!.created as JsonObject).at).localeCompare(
        String((b.data!.created as JsonObject).at),
      ),
    );

const statedBytes = (sha: string, size: number) =>
  `sha256 ${sha}, ${size} bytes`;

const preservedData = (source: JsonObject): string[] =>
  (Array.isArray(source.legacy) ? source.legacy.filter(isObject) : []).flatMap(
    (e) =>
      e.entry_text === undefined &&
      Array.isArray(e.fields) &&
      e.fields.length > 0
        ? [JSON.stringify(e.fields)]
        : [],
  );

function assertSound(
  content: ProjectContent,
  corpus: Corpus,
  files: PlannedFile[],
  chapter?: string,
): Corpus {
  const staged = loadCorpus(content, files);
  const added = new Set(files.map((f) => f.path));
  const had = new Set(
    validateFiles(corpus, new Set(["stemma.json"])).map((r) => r.finding_key),
  );
  const broken = [
    ...validateFiles(staged, added),
    ...manuscriptFileResults(staged).filter((r) => r.subject === chapter),
  ].filter((r) => r.open && !had.has(r.finding_key));
  if (broken.length > 0) {
    throw new TakeoverDefect(
      `the records to be written break a rule: ${[...new Set(broken.map((r) => `${r.check} ${r.reason_code ?? ""} ${r.evidence.map((e) => `${e.name}=${e.name === "file" || e.name === "problem" || e.name === "field" ? e.value : "…"}`).join(" ")}`))].slice(0, 5).join("; ")}`,
    );
  }
  return staged;
}

function positions(
  reading: Pick<WordReading, "document">,
  found: Layout,
): (paragraph: number, start?: number, end?: number) => string {
  const note = new Map(
    found.notes.flatMap((n) =>
      n.paragraphs.map((i) => [i, `${n.kind} ${n.number}, `] as const),
    ),
  );
  return (paragraph, start, end) => {
    const where =
      reading.document.paragraphs[paragraph]?.location === "table"
        ? "table, "
        : "";
    return `${note.get(paragraph) ?? where}paragraph ${paragraph + 1}${start === undefined ? "" : `, characters ${start}-${end}`}`;
  };
}

const keyPart = (text: string) => fold(text).replace(/[^a-z0-9]/g, "");
const stemOf = (family: string, year: string) =>
  `${keyPart(family).slice(0, 40) || "ref"}${keyPart(year)}`;

function keys(corpus: Corpus, more: JsonObject[]): (stem: string) => string {
  const held = [
    ...corpus.records.flatMap((f) =>
      f.data?.kind === "source" ? [f.data] : [],
    ),
    ...more.filter((r) => r.kind === "source"),
  ];
  const taken = new Set(held.flatMap(citationKeys).map((k) => k.toLowerCase()));
  return (stem) => {
    let key = stem;
    for (let i = 2; taken.has(key.toLowerCase()); i++) key = `${stem}-${i}`;
    taken.add(key.toLowerCase());
    return key;
  };
}

function sourceFields(entry: Entry): JsonObject {
  if (entry.status !== "read") return {};
  return {
    contributions: entry.authors.map((author, i) => ({
      lid: `a${i + 1}`,
      role: "author",
      as_printed: entry.whole ? { literal: author } : { family: author },
    })),
    issued: /^\d{4}$/.test(entry.year)
      ? { edtf: entry.year, as_printed: `${entry.year}${entry.suffix}` }
      : { literal: `${entry.year}${entry.suffix}` },
  };
}

function asFound(
  text: string,
  bracket: Extract<Bracket, { items: CitationItem[] }>,
): string {
  const narrative = bracket.items.find((i) => i.narrative);
  if (!narrative) return bracket.text;
  const first = narrative.whole.split(/[\s,]+/)[0]!;
  const from = text.lastIndexOf(first, bracket.start - 1);
  return from < 0 || bracket.start - from > 400
    ? bracket.text
    : text.slice(from, bracket.end);
}

const COUNTED_ONLY = new Set<WordItem["kind"]>(["metadata", "custom_data"]);

export function planTakeover(request: TakeoverRequest): TakeoverPlan {
  const { content, file, actor, token } = request;
  const corpus = loadCorpus(content);
  const { pdf } = request;
  const format = pdf ? "pdf" : "docx";
  const reading = pdf
    ? asManuscript(pdf, file, sha256(file.bytes))
    : readWord(
        file.name,
        file.bytes,
        ...(request.limits ? ([request.limits] as const) : []),
      );
  mustBeReadable(corpus);

  const batches = manuscriptBatches(corpus);
  const name = (b: (typeof batches)[number]) => String(b.data!.original_name);
  const same = batches.find((b) => b.data!.original_sha256 === reading.sha256);
  if (same && !request.again)
    return { status: "already", batch: idOf(same)!, name: name(same) };

  const found = layout(
    reading.document,
    readReferenceLists(reading.document),
    pdf !== undefined,
  );
  const document = forMatching(reading.document, found);
  const result = matchAuthorDate([document]);
  const fresh = newRuns(reading.document, result.lists);
  const earlier = takenRuns(corpus, readManuscript(corpus.manuscript));

  const now = stampTime(request.now);
  const newId = (kind: string) => `${KINDS[kind]!.prefix}${token()}`;
  const batchId = same ? idOf(same)! : newId("import_batch");
  const stamp = (batch: string) => ({
    at: now,
    by: { ...actor },
    import: batch,
  });
  const record = (
    kind: string,
    fields: JsonObject,
    id = newId(kind),
    batch = batchId,
  ): JsonObject => ({
    schema: RECORD_SCHEMA,
    kind,
    id,
    created: stamp(batch),
    ...fields,
  });
  const item = (
    category: string,
    reason: string,
    fields: JsonObject,
    id?: string,
  ) =>
    record("intake_item", { import: batchId, category, reason, ...fields }, id);

  if (!same && !request.separate) {
    const named = batches.filter((b) => name(b) === file.name);
    if (named.length > 0) {
      const closest = named.reduce((best, b) =>
        shareIn(fresh, earlier.get(idOf(b)!) ?? new Set()) >=
        shareIn(fresh, earlier.get(idOf(best)!) ?? new Set())
          ? b
          : best,
      );
      const stated = statedBytes(reading.sha256, reading.size);
      const told = active(corpus, "intake_item").find(
        (f) =>
          f.data!.category === "original_changed" &&
          f.data!.as_found === stated,
      );
      const batch = idOf(closest)!;
      if (told)
        return {
          status: "change_already_reported",
          batch,
          name: file.name,
          item: idOf(told)!,
        };
      const changed = record(
        "intake_item",
        {
          import: batch,
          category: "original_changed",
          reason: "original_changed",
          as_found: stated,
        },
        newId("intake_item"),
        batch,
      );
      return {
        status: "changed",
        files: [toFile(changed)],
        batch,
        name: file.name,
        item: String(changed.id),
      };
    }
    for (const b of batches) {
      const share = shareIn(fresh, earlier.get(idOf(b)!) ?? new Set());
      if (share >= REPEATED_SHARE) throw new RepeatedChapter(name(b), share);
    }
  }
  if (!same && request.again) throw new NotTakenOver("not_taken_over");

  const records: JsonObject[] = [];
  const worded = pdf
    ? pdfPositions(reading.document, found)
    : positions(reading, found);
  const stretches = new Map<string, { paragraph: number; start?: number }>();
  const at = (paragraph: number, start?: number, end?: number): string => {
    const position = worded(paragraph, start, end);
    stretches.set(position, {
      paragraph,
      ...(start === undefined ? {} : { start }),
    });
    return position;
  };
  const paragraphs = reading.document.paragraphs;
  const placeOf = (place: {
    part: string;
    path: string;
    paragraph?: number;
    start?: number;
    end?: number;
    after?: number;
  }) =>
    place.paragraph !== undefined
      ? at(place.paragraph, place.start, place.end)
      : place.after !== undefined && place.part === "word/document.xml"
        ? `after paragraph ${place.after}`
        : `${place.part} ${place.path}`;

  const libraries = readLibraries(corpus, request.libraries ?? [], {
    actor,
    now,
    token,
  });
  const works: Work[] = libraries.works;
  const key = keys(corpus, libraries.records);
  const said: Said[] = [];

  let embedded = 0;
  const fieldSources: { id: string; position: string; as_found: string }[] = [];
  const fields = bindFieldData({
    reading,
    works,
    limits: request.limits ?? WORD_LIMITS,
    position: (field) => placeOf(field.from),
    say: (one) => said.push(one),
    sources: corpus.records.flatMap((f) =>
      f.state === "ok" && f.data?.kind === "source" && !isRetired(f.data)
        ? [{ ...f.data, id: idOf(f)! }]
        : [],
    ),
    makeSource: (cited, description, field) => {
      const id = newId("source");
      const made = record(
        "source",
        {
          citation_key: key(
            stemOf(
              description.authors[0]?.families[0] ?? "",
              description.year ?? "",
            ),
          ),
          ...cited.record,
          intake: cited.record.title === undefined ? "raw" : "parsed",
          admission: "candidate",
          legacy: [
            {
              import: batchId,
              ordinal: embedded++,
              ...(cited.preserved.type === undefined
                ? {}
                : { native_type: cited.preserved.type }),
              fields: cited.preserved.fields,
            },
          ],
        },
        id,
      );
      records.push(made);
      fieldSources.push({
        id,
        position: placeOf(field.from),
        as_found: dataSaid([{ item: cited, description, works: [id] }]),
      });
      return made;
    },
  });

  const earlierItems = same
    ? corpus.records
        .filter(
          (f) => f.data?.kind === "intake_item" && f.data.import === batchId,
        )
        .map((f) => f.data!)
    : [];
  const entryBindings = new Map<string, EntryBinding>();
  const entryRef = (list: ReferenceList, paragraph: number) =>
    `${list.start}:${paragraph}`;
  const byParagraph = new Map<number, string[]>();
  const listed: string[] = [];
  const listDecisions: {
    position: string;
    as_found: string;
    sources: string[];
  }[] = [];
  const listRows: IntakeReport["body"]["bindings"]["rows"] = [];
  const listLosses: string[][] = [];
  const listCounts = { bound: 0, several: 0, beside_similar: 0 };
  let entries = 0;
  let listSources = 0;
  for (const list of result.lists) {
    for (const entry of list.entries) {
      const n = ++entries;
      const position = at(entry.paragraph);
      const fitting = (typed: string) => {
        const printed = typedDois(typed);
        const byIdentifier = works.filter((w) =>
          w.descriptions.some((d) =>
            d.dois.some((doi) => printed.includes(doi)),
          ),
        );
        const matches =
          byIdentifier.length > 0
            ? byIdentifier
            : entry.status === "read"
              ? works.filter((w) =>
                  w.descriptions.some((d) =>
                    entryNames(typed, entry.authors[0]!, entry.year, d),
                  ),
                )
              : [];
        return { identified: byIdentifier.length > 0, matches };
      };
      const fit = fitting(entry.asFound);
      const other = pdf
        ? withoutHyphens(paragraphs[entry.paragraph]!)
        : undefined;
      const second = other === undefined ? undefined : fitting(other).matches;
      const idsOf = (some: Work[]) => some.map((w) => w.id).join(" ");
      const doubtful =
        (entry.status === "unread" &&
          (entry.why === "uncertain_boundary" ||
            entry.why === "uncertain_hyphen")) ||
        (second !== undefined && idsOf(second) !== idsOf(fit.matches));
      const withheld = doubtful
        ? [...new Set([...fit.matches, ...(second ?? [])].map((w) => w.id))]
        : [];
      const matches = doubtful ? [] : fit.matches;
      let binding: EntryBinding;
      if (matches.length === 1) {
        const [work] = matches;
        binding = {
          id: work!.id,
          ...(work!.key ? { key: work!.key } : {}),
          made: false,
        };
        const rule = fit.identified
          ? "list_entry_identifier"
          : "list_entry_title";
        listCounts.bound++;
        listed.push(work!.id);
        listDecisions.push({
          position,
          as_found: entry.asFound,
          sources: [work!.id],
        });
        listRows.push({
          position,
          rule,
          source: work!.id,
          as_found: entry.asFound,
        });
        listLosses.push([
          `${format}/reference-list/paragraph-${entry.paragraph + 1}/${work!.id}`,
          `A reference-list entry was bound to ${work!.id} (${rule.replaceAll("_", " ")}), so no source was made from it. As found: ${entry.asFound}`,
        ]);
      } else if (matches.length > 1) {
        const candidates = matches.map((w) => w.id);
        binding = { several: candidates };
        listCounts.several++;
        listDecisions.push({
          position,
          as_found: entry.asFound,
          sources: candidates,
        });
        records.push(
          item("ambiguous_reference", "list_entry_several", {
            as_found: entry.asFound,
            document_position: position,
            candidates,
          }),
        );
      } else {
        const kept = earlierItems.find(
          (i) =>
            (i.reason === "list_entry" || i.reason === "list_entry_unread") &&
            i.as_found === entry.asFound &&
            i.document_position === position,
        );
        const held = Array.isArray(kept?.candidates)
          ? String(kept.candidates[0])
          : undefined;
        const earlierSource =
          held === undefined ? undefined : works.find((w) => w.id === held);
        const similar =
          entry.status !== "read"
            ? []
            : works
                .filter(
                  (w) =>
                    w.id !== held &&
                    w.descriptions.some(
                      (d) =>
                        d.title !== undefined &&
                        d.year === entry.year &&
                        firstFamilies(d).includes(wordKey(entry.authors[0]!)),
                    ),
                )
                .map((w) => w.id);
        if (similar.length > 0) listCounts.beside_similar++;
        const id = held ?? newId("source");
        const citationKey =
          held !== undefined
            ? earlierSource?.key
            : key(
                entry.status === "read"
                  ? `${stemOf(entry.authors[0]!, entry.year)}${entry.suffix}`
                  : `entry${n}`,
              );
        binding = {
          id,
          ...(citationKey ? { key: citationKey } : {}),
          made: true,
        };
        listSources++;
        listed.push(id);
        records.push(
          record(
            "source",
            {
              citation_key: citationKey ?? `entry${n}`,
              ...sourceFields(entry),
              as_found: entry.asFound,
              intake: entry.status === "read" ? "parsed" : "raw",
              admission: "candidate",
            },
            id,
          ),
        );
        records.push(
          item(
            "ambiguous_reference",
            entry.status === "read" ? "list_entry" : "list_entry_unread",
            {
              as_found: entry.asFound,
              document_position: position,
              candidates: [...new Set([id, ...similar, ...withheld])],
            },
          ),
        );
      }
      entryBindings.set(entryRef(list, entry.paragraph), binding);
      byParagraph.set(
        entry.paragraph,
        "several" in binding ? binding.several : [binding.id],
      );
    }
  }
  const entryAt = (paragraph: number) => {
    const list = result.lists.find(
      (l) => paragraph >= l.start && paragraph < l.end,
    );
    return list ? entryBindings.get(entryRef(list, paragraph)) : undefined;
  };

  const placed = placeReferences({
    reading,
    found,
    result,
    works,
    fields,
    ...(pdf ? { doubts: pdfNoteDoubts(pdf, found) } : {}),
    entryOf: (cited) =>
      cited.state === "linked" ? entryAt(cited.entry.paragraph) : undefined,
    newCitation: () => newId("citation"),
    position: at,
    fieldPosition: (field) => placeOf(field.from),
    say: (one) => said.push(one),
  });

  if (same) {
    const retiredData = new Set(
      corpus.records
        .filter((f) => f.data?.kind === "source" && isRetired(f.data))
        .flatMap((f) => preservedData(f.data!)),
    );
    const dataOf = new Map(
      records
        .filter((r) => r.kind === "source")
        .map((r) => [String(r.id), preservedData(r)]),
    );
    return planAgain({
      corpus,
      batch: batchId,
      original: {
        name: file.name,
        sha256: reading.sha256,
        size: reading.size,
        support: reading.support,
      },
      libraries,
      listDecisions,
      citations: placed.citations,
      said,
      fieldSources: fieldSources.filter(
        (made) => !dataOf.get(made.id)!.some((data) => retiredData.has(data)),
      ),
      fields: fieldAccount(fields, placed),
      item: (reason, fields) =>
        toFile(item("ambiguous_reference", reason, fields)),
      toFile,
      staged: (files) => assertSound(content, corpus, files),
    });
  }

  const marked = new Map<number, Marking[]>(placed.marked);
  const citations: {
    id: string;
    position: string;
    as_found: string;
    source?: string;
    unresolved?: { reason: string; candidates: string[] };
  }[] = placed.citations.map(({ id, position, as_found, source }) => ({
    id,
    position,
    as_found,
    source,
  }));
  for (const attribution of result.namedAttributions) {
    const insideBracket = result.brackets.some(
      (bracket) =>
        bracket.paragraph === attribution.paragraph &&
        attribution.start < bracket.end &&
        attribution.end > bracket.start,
    );
    if (insideBracket) continue;
    const candidates = [
      ...new Set(
        attribution.entries.flatMap(
          (entry) => byParagraph.get(entry.paragraph) ?? [],
        ),
      ),
    ];
    if (candidates.length === 0) continue;
    const id = newId("citation");
    const position = at(
      attribution.paragraph,
      attribution.start,
      attribution.end,
    );
    citations.push({
      id,
      position,
      as_found: attribution.sentence,
      unresolved: { reason: "named_attribution", candidates },
    });
    marked.set(attribution.paragraph, [
      ...(marked.get(attribution.paragraph) ?? []),
      {
        bracket: { start: attribution.end, end: attribution.end },
        items: [{ id, key: "?" }],
      },
    ]);
  }
  const named = result.lists.flatMap((l) =>
    l.entries.flatMap((e) =>
      e.status === "read"
        ? byParagraph.get(e.paragraph)!.map((source) => ({ e, source }))
        : [],
    ),
  );
  const unread = result.lists.flatMap((l) =>
    l.entries.flatMap((e) =>
      e.status === "unread"
        ? byParagraph.get(e.paragraph)!.map((source) => ({ e, source }))
        : [],
    ),
  );
  const leftAsText = (
    reason: string,
    text: string,
    position: string,
    name?: string,
  ) => {
    const years = new Set(yearForms(text).map((y) => `${y.year}${y.suffix}`));
    const candidates = [
      ...named.filter(
        ({ e }) =>
          years.has(`${e.year}${e.suffix}`) &&
          (name === undefined
            ? holdsWords(text, e.authors[0]!)
            : holdsWords(e.authors[0]!, name) ||
              holdsWords(name, e.authors[0]!)),
      ),
      ...(name === undefined
        ? []
        : unread.filter(
            ({ e }) =>
              holdsWords(e.couldBe, name) &&
              yearForms(e.couldBe).some((y) =>
                years.has(`${y.year}${y.suffix}`),
              ),
          )),
    ].map((n) => n.source);
    records.push(
      item("year_parenthesis", reason, {
        as_found: text,
        document_position: position,
        ...(candidates.length > 0 ? { candidates } : {}),
      }),
    );
  };
  for (const bracket of result.brackets) {
    if (placed.within.has(bracket)) continue;
    const doubted = placed.doubted.get(bracket);
    const position = at(bracket.paragraph, bracket.start, bracket.end);
    if (bracket.state === "unlinked") {
      leftAsText(
        found.unreferenced.has(bracket.paragraph)
          ? "note_not_in_text"
          : (bracket.reason satisfies UnlinkedReason),
        bracket.text,
        position,
      );
      continue;
    }
    for (const part of (bracket.kept ?? []).filter((k) => k.year)) {
      leftAsText(
        part.yearsOf === undefined ? "kept_in_citation" : "kept_year",
        part.text,
        position,
        part.yearsOf,
      );
    }
    const typed = asFound(paragraphs[bracket.paragraph]!.text, bracket);
    const items: Marked[] = bracket.items.map((cited, n) => {
      const id = newId("citation");
      const entry =
        cited.state === "linked" ? entryAt(cited.entry.paragraph) : undefined;
      if (cited.state === "linked" && !entry)
        throw new TakeoverDefect("a linked entry has no source");
      const withheld =
        cited.state !== "linked"
          ? undefined
          : doubted
            ? { reason: "field_differs", candidates: doubted }
            : "several" in entry!
              ? { reason: "list_entry_several", candidates: entry.several }
              : entry!.key === undefined
                ? { reason: "no_citation_key", candidates: [entry!.id] }
                : undefined;
      const source =
        entry && !withheld && !("several" in entry)
          ? { id: entry.id, key: entry.key! }
          : undefined;
      citations.push({
        id,
        position,
        as_found: typed,
        ...(source ? { source: source.id } : {}),
        ...(cited.state === "unresolved"
          ? {
              unresolved: {
                reason: cited.reason,
                candidates: [
                  ...new Set([
                    ...cited.candidates.flatMap(
                      (c) => byParagraph.get(c.paragraph) ?? [],
                    ),
                    ...(doubted ?? []),
                  ]),
                ],
              },
            }
          : withheld
            ? { unresolved: withheld }
            : {}),
      });
      const prefixed =
        cited.prefix !== undefined && bracket.items[n - 1]?.part !== cited.part;
      const gap = (from: number, to: number) => {
        const between = (bracket.kept ?? []).filter(
          (k) => k.part > from && k.part < to,
        );
        const split =
          to === Infinity
            ? between.length
            : between.findLastIndex((k) => k.yearsOf !== undefined) + 1;
        return {
          earlier: between.slice(0, split),
          later: between.slice(split),
        };
      };
      const previous = bracket.items[n - 1]?.part;
      const next = bracket.items[n + 1]?.part;
      const before =
        previous === cited.part
          ? []
          : gap(previous ?? -1, cited.part).later.map((k) => `${k.text};`);
      const after =
        next === cited.part
          ? []
          : gap(cited.part, next ?? Infinity).earlier.map((k) => `; ${k.text}`);
      const prefix = [...before, ...(prefixed ? [cited.prefix!] : [])].join(
        " ",
      );
      const suffix = `${cited.marker ?? ""}${after.join("")}`;
      return {
        key: source?.key ?? "?",
        id,
        ...(cited.locator !== undefined
          ? { locator: { label: "page", value: cited.locator } }
          : {}),
        ...(prefix !== "" ? { prefix } : {}),
        ...(suffix !== "" ? { suffix } : {}),
        ...(cited.narrative ? { mode: "suppress-author" as const } : {}),
      };
    });
    marked.set(bracket.paragraph, [
      ...(marked.get(bracket.paragraph) ?? []),
      { bracket, items },
    ]);
  }

  const chapterId = newId("chapter");
  const path = `manuscript/${chapterId}.md`;
  const planned = planChapter(reading.document, found, marked, () =>
    newId("intake_item"),
  );
  const written = writeChapter(planned.chapter, () => newId("claim"));
  const parsed = readManuscript([
    { path, bytes: new TextEncoder().encode(written.text) },
  ]);
  const read: Chapter | undefined = parsed.chapters[0];
  if (!read)
    throw new TakeoverDefect(
      `the chapter written does not read: ${parsed.problems.map((p) => `${p.code} at line ${p.line}: ${p.detail}`).join("; ")}`,
    );
  const differences = verifyChapter(read, written);
  if (differences.length > 0)
    throw new TakeoverDefect(
      `the chapter written does not read back as meant: ${differences.join("; ")}`,
    );

  for (const kept of planned.unconverted) {
    const reason = found.unreferenced.has(kept.paragraph)
      ? "unreferenced_note"
      : kept.reason;
    records.push(
      item(
        "unread_content",
        reason,
        { as_found: kept.text, document_position: at(kept.paragraph) },
        kept.id,
      ),
    );
  }

  const spans = new Map(
    read.claims.flatMap((span) => span.ids.map((id) => [id, span] as const)),
  );
  const cited = new Map(citations.map((c) => [c.id, c]));
  const claimsOf = new Map<string, string[]>();
  const originPlace = (position: string, sentence: string): string => {
    const stretch = pdf ? stretches.get(position) : undefined;
    if (!stretch) return position;
    const cuts = (marked.get(stretch.paragraph) ?? []).map((m) => m.bracket);
    const lines = sentenceStretch(
      paragraphs[stretch.paragraph]!.text,
      cuts,
      sentence,
      stretch.start ?? 0,
    );
    return lines
      ? at(stretch.paragraph, lines.start, lines.end)
      : at(stretch.paragraph);
  };
  for (const claim of written.claims) {
    const text = normalizeSentence(spans.get(claim.id)!.text);
    const position = cited.get(claim.items[0] ?? "")?.position ?? "";
    for (const id of claim.items)
      claimsOf.set(id, [...(claimsOf.get(id) ?? []), claim.id]);
    records.push(
      record(
        "claim",
        {
          text,
          role: "claim",
          chapters: [chapterId],
          review: { state: "unreviewed" },
          origins: [
            {
              import: batchId,
              document_position: originPlace(position, text).replace(
                /, characters \d+-\d+$/,
                "",
              ),
              text,
            },
          ],
        },
        claim.id,
      ),
    );
  }

  const occurrences = new Map(read.citations.map((c) => [c.id!, c]));
  const quoted = new Map<string, string>();
  for (const quotation of read.quotations) {
    const id = quotation.citation?.id;
    if (id !== undefined && !quoted.has(id)) quoted.set(id, quotation.text);
  }
  for (const citation of citations) {
    const occurrence = occurrences.get(citation.id)!;
    const sentence = read.sentences[occurrence.sentence]!;
    records.push(
      record(
        "citation",
        {
          chapter: chapterId,
          key: occurrence.key,
          ...(citation.source ? { source: citation.source } : {}),
          ...(occurrence.locator ? { locator: { ...occurrence.locator } } : {}),
          ...(quoted.has(citation.id)
            ? { quotation: quoted.get(citation.id)! }
            : {}),
          sentence: { text: sentence.text, sha256: sentence.sha256 },
          ...(claimsOf.has(citation.id)
            ? { claims: claimsOf.get(citation.id)! }
            : {}),
          as_found: citation.as_found,
          document_position: citation.position,
          intake: "parsed",
        },
        citation.id,
      ),
    );
    if (citation.unresolved) {
      records.push(
        item("ambiguous_reference", `citation_${citation.unresolved.reason}`, {
          citation: citation.id,
          as_found: citation.as_found,
          document_position: citation.position,
          ...(citation.unresolved.candidates.length > 0
            ? { candidates: citation.unresolved.candidates }
            : {}),
        }),
      );
    }
  }

  const citing = new Set(
    result.brackets
      .filter((b) => b.state !== "unlinked" && !placed.within.has(b))
      .map((b) => b.paragraph),
  );
  const withField = new Set(
    fields.flatMap((f) =>
      f.data.state === "citation" && f.field.from.paragraph !== undefined
        ? [f.field.from.paragraph]
        : [],
    ),
  );
  let unclassified = 0;
  for (const note of found.notes.filter((n) => !found.detached.has(n))) {
    if (
      placed.boundNotes.has(note) ||
      placed.askedNotes.has(note) ||
      note.paragraphs.some((i) => citing.has(i) || withField.has(i))
    )
      continue;
    unclassified++;
    records.push(
      item("unclassified_note", "note_without_author_date", {
        as_found: note.paragraphs
          .map((i) => paragraphs[i]!.text.trim())
          .join("\n"),
        document_position: at(note.paragraphs[0]!),
      }),
    );
  }
  for (const one of said) {
    records.push(
      item(one.category, one.reason, {
        as_found: one.as_found,
        document_position: one.position,
        ...(one.candidates ? { candidates: one.candidates } : {}),
      }),
    );
  }

  for (const comment of reading.comments) {
    records.push(
      item("unread_content", "comment", {
        as_found: [
          comment.author ? `${comment.author}: ` : "",
          comment.text,
          comment.anchoredText ? `\n(on: ${comment.anchoredText})` : "",
        ].join(""),
        document_position: comment.from
          ? placeOf(comment.from)
          : "no place in the text",
      }),
    );
  }
  for (const field of reading.fields.filter((f) => f.kind !== "other")) {
    const data = fields.find((f) => f.field === field)?.data;
    if (data?.state === "citation" || data?.state === "part") continue;
    const why =
      data?.state === "undecoded"
        ? `: not decoded, because ${data.why}`
        : data?.state === "bibliography"
          ? ": the tool's own reference list, whose text is read like any other"
          : ": not decoded";
    records.push(
      item("unread_content", "reference_field", {
        as_found: `${field.kind.replaceAll("_", " ")} ${field.form.replaceAll("_", " ")}${why}`,
        document_position: placeOf(field.from),
      }),
    );
  }
  const counted = new Map<string, number>();
  for (const reported of reading.items) {
    if (
      reported.kind === "list_number" &&
      planned.listItems.has(reported.place.paragraph!)
    )
      continue;
    if (!/\S/.test(reported.text) || COUNTED_ONLY.has(reported.kind)) {
      counted.set(reported.kind, (counted.get(reported.kind) ?? 0) + 1);
      continue;
    }
    records.push(
      item("unread_content", reported.kind, {
        as_found: reported.text,
        document_position: placeOf(reported.place),
      }),
    );
  }
  for (const one of pdf ? pdfItems(pdf, (i) => at(i)) : []) {
    records.push(
      item("unread_content", one.reason, {
        as_found: one.as_found,
        document_position: one.position,
      }),
    );
  }

  const notConverted = pdf
    ? pdfNotConverted(pdf, found.empty)
    : [
        "fonts, sizes, colours, spacing, indentation, and alignment",
        ...layoutLosses({
          reading,
          found,
          planned,
          written,
          position: at,
          place: placeOf,
        }),
        ...[...counted]
          .sort()
          .map(([kind, n]) => `${kind.replaceAll("_", " ")}: ${n}, not copied`),
        ...reading.parts
          .filter((p) => p.disposition === "not_read")
          .map((p) => `part not read: ${p.name}`),
        ...(paragraphs.some((p) => (p.headingLevel ?? 0) > 4)
          ? ["heading levels below 4, written as level 4"]
          : []),
        ...(found.empty > 0
          ? [`notes with no text, whose markers are dropped: ${found.empty}`]
          : []),
      ];

  const title =
    (pdf
      ? pdfTitle(reading.document)
      : paragraphs
          .find(
            (p) =>
              p.note === undefined &&
              p.location === "body" &&
              p.headingLevel === 1,
          )
          ?.text.replace(/\s+/g, " ")
          .trim()) || file.name.replace(/\.(?:docx|pdf)$/i, "");
  const hyphenWords = pdf
    ? keptHyphenWords(paragraphs.filter((_, i) => !found.listed.has(i)))
    : [];
  const order =
    Math.max(
      0,
      ...active(corpus, "chapter").map((c) => Number(c.data!.order) || 0),
    ) + 1;
  records.push(
    record(
      "chapter",
      { title, order, matter: "body", manuscript_path: path },
      chapterId,
    ),
  );
  records.push(
    record(
      "import_batch",
      {
        format,
        codec: {
          name: pdf ? PDF_TAKEOVER_CODEC : TAKEOVER_CODEC,
          version: request.version,
        },
        original_name: file.name,
        original_sha256: reading.sha256,
        size: reading.size,
        entry_count: entries,
        losses: [
          ...notConverted.map((note, i) => ({
            path: `${format}/${i + 1}`,
            class: "unrepresented",
            note,
          })),
          ...(pdf
            ? pdfRemovedLosses(pdf).map((l) => ({
                ...l,
                class: "unrepresented",
              }))
            : []),
          ...listLosses.map(([lossPath, note]) => ({
            path: lossPath!,
            class: "representation_change",
            note: note!,
          })),
        ],
        ...(hyphenWords.length > 0 ? { kept_hyphen_words: hyphenWords } : {}),
        ...(request.separate ? { separate: true } : {}),
      },
      batchId,
    ),
  );

  const settings: JsonObject = { ...corpus.settings.data! };
  const included: unknown[] = Array.isArray(settings.bibliography_include)
    ? settings.bibliography_include
    : [];
  const newlyListed = [...new Set(listed)].filter(
    (id) => !included.includes(id),
  );
  if (newlyListed.length > 0)
    settings.bibliography_include = [...(included as string[]), ...newlyListed];
  const files: PlannedFile[] = [
    ...libraries.records.map(toFile),
    ...records.map(toFile),
    { path, text: written.text },
    ...(newlyListed.length > 0
      ? [{ path: "stemma.json", text: canonical(settings) }]
      : []),
  ];

  const staged = assertSound(content, corpus, files, path);

  const noteKinds = (kind: string) =>
    found.notes.filter((n) => n.kind === kind).length;
  const linkedTo = (flag: string) => {
    const flagged = new Set(
      result.lists.flatMap((l) =>
        l.entries
          .filter((e) => (e.flags as string[]).includes(flag))
          .map((e) => e.paragraph),
      ),
    );
    return result.brackets
      .flatMap((b) => (b.state === "unlinked" ? [] : b.items))
      .filter((i) => i.state === "linked" && flagged.has(i.entry.paragraph))
      .length;
  };
  return {
    status: "imported",
    files,
    report: {
      schema: "stemma.intake-report/0",
      body: {
        batch: batchId,
        original: {
          name: file.name,
          sha256: reading.sha256,
          size: reading.size,
          support: reading.support,
        },
        chapter: {
          id: chapterId,
          path,
          title,
          division: `one ${pdf ? "PDF" : "Word"} file is one chapter`,
        },
        counts: {
          footnotes: noteKinds("footnote"),
          endnotes: noteKinds("endnote"),
          citations: citations.length,
          bound: citations.filter((c) => c.source).length,
          ambiguous: citations.filter((c) => c.unresolved).length,
          unclassified,
          sources: listSources,
          claims: written.claims.length,
          intake_items: records.filter((r) => r.kind === "intake_item").length,
          quotations: {
            attributed: read.quotations.filter((q) => q.citation).length,
            unattributed: read.quotations.filter((q) => !q.citation).length,
          },
        },
        author_date: {
          ...result.counts,
          profile: result.profile,
          unpaired_brackets: result.unpaired.length,
        },
        reference_lists: result.lists.map((l) => ({
          title: l.title,
          paragraph: l.start + 1,
          entries: l.entries.length,
          read: l.entries.filter((e) => e.status === "read").length,
          unread: l.entries.filter((e) => e.status === "unread").length,
          ...(l.endedBefore
            ? {
                ended_before: {
                  paragraph: l.endedBefore.paragraph + 1,
                  as_found: l.endedBefore.asFound,
                },
              }
            : {}),
        })),
        ...(result.lists.length === 0
          ? {
              list_titles: {
                taken: LIST_TITLES,
                near: nearTitles(reading.document)
                  .slice(0, 5)
                  .map((n) => ({
                    paragraph: n.paragraph + 1,
                    as_found: n.asFound,
                  })),
              },
            }
          : {}),
        libraries: libraries.outcomes,
        fields: fieldAccount(fields, placed),
        bindings: {
          profile: BINDING_PROFILE,
          list_entries: listCounts,
          field_sources: fieldSources.length,
          notes_written: placed.boundNotes.size,
          notes_to_check: placed.askedNotes.size,
          brackets_within: placed.within.size,
          rows: [
            ...listRows,
            ...placed.citations.map((c) => ({
              position: c.position,
              rule: c.rule,
              source: c.source,
              as_found: c.as_found,
            })),
          ],
        },
        look_at: {
          with_working_marker: result.brackets
            .flatMap((b) => (b.state === "unlinked" ? [] : b.items))
            .filter((i) => i.state === "linked" && i.marker !== undefined)
            .length,
          to_entries_with_a_bracketed_note: linkedTo("bracketed_note"),
          to_entries_with_a_long_surname_form: linkedTo("long_surname_form"),
        },
        takeover: openTakeover(staged, [
          batchId,
          ...libraries.outcomes
            .filter((l) => l.status === "imported")
            .map((l) => l.batch),
        ]),
        comments: pdf ? pdf.comments.length : reading.comments.length,
        tracked_changes: reading.revisions.length,
        carried: carried(read),
        not_converted: notConverted,
        revision_view: reading.revisionView,
        coverage: [
          ...reading.coverage,
          ...(pdf ? PDF_TAKEOVER_COVERAGE : TAKEOVER_COVERAGE),
        ],
        ...(pdf ? { pdf: pdfSummary(pdf) } : {}),
      },
    },
  };
}
