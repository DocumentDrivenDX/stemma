// `takeover --again` on bytes taken over before (CONTRACT-003 I, "Which file
// this is", rule 1; SD-015 BR-1519). The file is read again, with any libraries
// given now. Nothing the project holds is changed: no record, no chapter file,
// and no setting. What is added is each library as `import` would add it, and an
// intake item for each binding the rules reach now that the project does not
// hold. So every choice and edit of the author stands, and applying a binding
// is theirs to do.
import {
  compareCodePoints,
  type Corpus,
  idOf,
  isRetired,
  type JsonObject,
} from "@stemma/records";
import type { BoundCitation, fieldAccount, Said } from "./takeover-bind.ts";
import type { Libraries, LibraryOutcome } from "./takeover-libraries.ts";
import type { PlannedFile, TakeoverPlan } from "./takeover.ts";

export interface AgainItem {
  reason: string;
  position: string;
  as_found: string;
  candidates?: string[];
}

export interface AgainReport {
  schema: "stemma.intake-report/0";
  body: {
    batch: string;
    original: {
      name: string;
      sha256: string;
      size: number;
      support: "untested";
    };
    again: true;
    libraries: LibraryOutcome[];
    fields: ReturnType<typeof fieldAccount>;
    /** The intake items added now. */
    added: AgainItem[];
  };
}

export function planAgain(request: {
  corpus: Corpus;
  batch: string;
  original: AgainReport["body"]["original"];
  libraries: Libraries;
  /** What each reference-list entry is bound to on this reading, where no source was made from it. */
  listDecisions: { position: string; as_found: string; sources: string[] }[];
  citations: BoundCitation[];
  said: Said[];
  /** Sources this reading would make from field data the project has no source for. They are not made. */
  fieldSources: { id: string; position: string; as_found: string }[];
  fields: ReturnType<typeof fieldAccount>;
  item: (reason: string, fields: JsonObject) => PlannedFile;
  toFile: (record: JsonObject) => PlannedFile;
  staged: (files: PlannedFile[]) => unknown;
}): Extract<TakeoverPlan, { status: "again" }> {
  const { corpus, batch } = request;
  const held = (kind: string) =>
    corpus.records.flatMap((f) =>
      f.data?.kind === kind ? [{ ...f.data, id: idOf(f)! } as JsonObject] : [],
    );
  /** The sources that are there, or are added now. */
  const real = new Set([
    ...held("source")
      .filter((s) => !isRetired(s))
      .map((s) => String(s.id)),
    ...request.libraries.records
      .filter((r) => r.kind === "source")
      .map((r) => String(r.id)),
  ]);
  const candidatesOf = (value: unknown): string[] =>
    Array.isArray(value) ? value.map(String) : [];
  const keyOf = (
    reason: string,
    position: string,
    found: string,
    candidates: string[],
  ) =>
    JSON.stringify([
      reason,
      position,
      found,
      [...candidates].sort(compareCodePoints),
    ]);
  // Retired and settled items count too: what the author has dealt with is not raised again.
  const earlier = held("intake_item").filter((i) => i.import === batch);
  const known = new Set(
    earlier.map((i) =>
      keyOf(
        String(i.reason),
        String(i.document_position),
        String(i.as_found),
        candidatesOf(i.candidates),
      ),
    ),
  );
  const added: AgainItem[] = [];
  const add = (
    reason: string,
    position: string,
    found: string,
    candidates: string[],
  ) => {
    const key = keyOf(reason, position, found, candidates);
    if (known.has(key)) return;
    known.add(key);
    added.push({
      reason,
      position,
      as_found: found,
      ...(candidates.length > 0 ? { candidates } : {}),
    });
  };

  // A list entry that is bound now to a source the first reading did not bind it to.
  const losses = held("import_batch")
    .filter((b) => b.id === batch)
    .flatMap((b) =>
      Array.isArray(b.losses) ? (b.losses as JsonObject[]) : [],
    );
  for (const decision of request.listDecisions) {
    const paragraph = /paragraph (\d+)/.exec(decision.position)?.[1];
    const boundBefore = losses.flatMap(
      (l) =>
        new RegExp(
          `^(?:docx|pdf)/reference-list/paragraph-${paragraph}/(.+)$`,
        ).exec(String(l.path))?.[1] ?? [],
    );
    const items = earlier.filter(
      (i) =>
        String(i.reason).startsWith("list_entry") &&
        i.document_position === decision.position &&
        i.as_found === decision.as_found,
    );
    const before = [
      ...boundBefore,
      ...items.flatMap((i) =>
        candidatesOf(i.candidates).slice(
          0,
          i.reason === "list_entry_several" ? undefined : 1,
        ),
      ),
    ];
    const now = decision.sources.filter((id) => real.has(id));
    if (now.some((id) => !before.includes(id)))
      add("again_list_entry", decision.position, decision.as_found, [
        ...new Set([...now, ...before]),
      ]);
  }

  // A note or field that a rule binds now, where no citation of this file at that place names that source. A retired one counts.
  const cited = held("citation").filter(
    (c) => (c.created as JsonObject | undefined)?.import === batch,
  );
  for (const citation of request.citations) {
    if (!real.has(citation.source)) continue;
    if (
      cited.some(
        (c) =>
          c.document_position === citation.position &&
          c.source === citation.source,
      )
    )
      continue;
    add("again_citation", citation.position, citation.as_found, [
      citation.source,
    ]);
  }
  for (const made of request.fieldSources)
    add("again_field_data", made.position, made.as_found, []);
  for (const one of request.said) {
    // A likeness between two sources is said when a source is made, and none is made here.
    if (one.reason === "similar_source") continue;
    const candidates = (one.candidates ?? []).filter((id) => real.has(id));
    if (one.candidates !== undefined && candidates.length === 0) continue;
    add(one.reason, one.position, one.as_found, candidates);
  }

  const files = [
    ...request.libraries.records.map(request.toFile),
    ...added.map((a) =>
      request.item(a.reason, {
        as_found: a.as_found,
        document_position: a.position,
        ...(a.candidates ? { candidates: a.candidates } : {}),
      }),
    ),
  ];
  request.staged(files);
  return {
    status: "again",
    files,
    batch,
    name: request.original.name,
    report: {
      schema: "stemma.intake-report/0",
      body: {
        batch,
        original: request.original,
        again: true,
        libraries: request.libraries.outcomes,
        fields: request.fields,
        added,
      },
    },
  };
}
