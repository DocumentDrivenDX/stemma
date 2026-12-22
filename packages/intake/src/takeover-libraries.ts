// The reference libraries read with a takeover (`--library`; CONTRACT-003 B and
// F; SD-015 BR-1505). Each file goes through the same import as `import`, with
// one difference: an entry shown to be a work the project already holds makes no
// second source record. It is kept whole in an intake item that names that
// record, and its values still help to find the record. Nothing is merged and no
// earlier record is changed.
import {
  citationKeys,
  type Corpus,
  idOf,
  isObject,
  isRetired,
  type JsonObject,
  KINDS,
  RECORD_SCHEMA,
} from "@stemma/records";
import {
  type Actor,
  importLibrary,
  type ImportResult,
  parseLibrary,
} from "./legacy-import.ts";
import { mapEntry } from "./legacy-map.ts";
import { decodeText, type LegacyFormat } from "./legacy.ts";
import {
  describe,
  matchesFor,
  projectWorks,
  type Work,
  workOf,
} from "./works.ts";

export interface LibraryFile {
  name: string;
  bytes: Uint8Array;
  format: LegacyFormat;
}

/** A library that cannot be read. Nothing of the takeover is written. */
export class LibraryFailed extends Error {
  constructor(
    readonly library: string,
    readonly result: Extract<ImportResult, { status: "failed" }>,
  ) {
    super(`${result.code}: ${library}`);
  }
}

export interface LibraryOutcome {
  name: string;
  format: LegacyFormat;
  support: "untested";
  /** `already_imported`: these bytes were imported before, and that import's sources are used. */
  status: "imported" | "already_imported";
  batch: string;
  entries: number;
  /** New candidate sources made. */
  added: number;
  /** Entries that are works the project already holds, so that no second record was made. */
  held: number;
  /** New sources that look like another one, which was not merged with them. */
  similar: number;
  /** Citation keys the file's entries could not be given, and new sources with none. */
  key_collisions: string[];
  without_key: number;
}

export interface Libraries {
  /** The records to write: import batches, new sources, and intake items. */
  records: JsonObject[];
  /** The works a reference may be bound to, with what the libraries say of each. */
  works: Work[];
  outcomes: LibraryOutcome[];
}

export function readLibraries(
  corpus: Corpus,
  libraries: LibraryFile[],
  request: { actor: Actor; now: string; token: () => string },
): Libraries {
  const data = (kind: string) =>
    corpus.records.filter((f) => f.state === "ok" && f.data?.kind === kind);
  const batches = data("import_batch")
    .filter((f) => !isRetired(f.data!))
    .map((f) => ({ ...f.data!, id: idOf(f)! }) as JsonObject);
  const formats = new Map(batches.map((b) => [String(b.id), String(b.format)]));
  const sources = data("source");
  const works = projectWorks(sources, formats);
  // A rejected source is bound to nothing, and still stands for its work, so that a library does not make it again.
  const rejected = sources
    .filter((f) => !isRetired(f.data!) && f.data!.admission === "rejected")
    .map((f) => workOf({ ...f.data!, id: idOf(f)! }, formats));
  const keys = new Set(sources.flatMap((f) => citationKeys(f.data!)));
  const imported: JsonObject[] = sources
    .filter((f) => !isRetired(f.data!))
    .map((f) => ({ ...f.data!, id: idOf(f)! }));
  const records: JsonObject[] = [];
  const outcomes: LibraryOutcome[] = [];

  for (const library of libraries) {
    const result = importLibrary(library.bytes, {
      format: library.format,
      fileName: library.name,
      at: request.now,
      actor: request.actor,
      newId: (prefix) => `${prefix}${request.token()}`,
      keysInUse: keys,
      earlier: batches
        .filter(
          (b) =>
            b.format === library.format &&
            typeof b.original_sha256 === "string",
        )
        .map((b) => ({
          id: String(b.id),
          original_sha256: String(b.original_sha256),
        })),
    });
    if (result.status === "failed")
      throw new LibraryFailed(library.name, result);
    const outcome = {
      name: library.name,
      format: library.format,
      support: "untested" as const,
      added: 0,
      held: 0,
      similar: 0,
      key_collisions: [] as string[],
      without_key: 0,
    };

    if (result.status === "already_imported") {
      // The entries that made no source then are looked for again, so that what they say still finds their record.
      const decoded = decodeText(library.bytes);
      const parsed =
        "text" in decoded
          ? parseLibrary(library.format, decoded.text).entries
          : [];
      let entries = 0;
      const made = new Set(
        imported
          .flatMap((s) =>
            Array.isArray(s.legacy) ? s.legacy.filter(isObject) : [],
          )
          .filter((e) => result.batches.includes(String(e.import)))
          .map((e) => e.ordinal),
      );
      for (const entry of parsed) {
        entries++;
        if (made.has(entry.ordinal)) continue;
        const description = describe(
          mapEntry(library.format, entry.type, entry.fields).record,
        );
        for (const work of matchesFor(works, description, {
          format: library.format,
          text: entry.text,
        }).same)
          work.descriptions.push(description);
        outcome.held++;
      }
      outcomes.push({
        ...outcome,
        status: "already_imported",
        batch: result.batches[0]!,
        entries,
      });
      continue;
    }

    const batch = result.batch;
    const batchId = String(batch.id);
    formats.set(batchId, library.format);
    const losses = batch.losses as JsonObject[];
    const added: JsonObject[] = [];
    const found: JsonObject[] = [];
    const item = (
      reason: string,
      entry: JsonObject,
      candidates: string[],
    ): JsonObject => {
      const id = `${KINDS.intake_item!.prefix}${request.token()}`;
      found.push({
        schema: RECORD_SCHEMA,
        id,
        kind: "intake_item",
        created: { at: request.now, by: { ...request.actor }, import: batchId },
        import: batchId,
        category: "duplicate_candidate",
        reason,
        candidates,
        document_position: `${library.name}, entry ${Number(entry.ordinal) + 1}`,
        as_found: String(entry.entry_text),
      });
      return found.at(-1)!;
    };
    const heldNow: { work: Work; description: ReturnType<typeof describe> }[] =
      [];
    for (const source of result.sources) {
      const entry = (source.legacy as JsonObject[])[0]!;
      const description = describe(source);
      // Entries of one file are compared only with what was there before it: a codec merges nothing (CONTRACT-003 B4).
      const matches = matchesFor([...works, ...rejected], description, {
        format: library.format,
        text: String(entry.entry_text),
      });
      if (matches.same.length > 0) {
        const made = item(
          "library_entry_in_project",
          entry,
          matches.same.map((w) => w.id),
        );
        losses.push({
          path: `entries[${String(entry.ordinal)}]`,
          class: "unrepresented",
          note: `The entry is a work the project already holds, so it made no second source record. Its text is kept in ${String(made.id)}.`,
        });
        heldNow.push(...matches.same.map((work) => ({ work, description })));
        outcome.held++;
        continue;
      }
      if (matches.possible.length > 0) {
        item("similar_source", entry, [
          String(source.id),
          ...matches.possible.map((w) => w.id),
        ]);
        outcome.similar++;
      }
      added.push(source);
    }
    for (const { work, description } of heldNow)
      work.descriptions.push(description);
    for (const source of added) {
      works.push(workOf(source, formats));
      imported.push(source);
      for (const key of citationKeys(source)) keys.add(key);
    }
    batches.push(batch);
    records.push(batch, ...added, ...found);
    outcomes.push({
      ...outcome,
      status: "imported",
      batch: batchId,
      entries: result.report.entry_count,
      added: added.length,
      key_collisions: result.report.key_collisions.map((c) => c.key),
      without_key: added.filter((s) => s.citation_key === undefined).length,
    });
  }
  return { records, works, outcomes };
}
