import {
  canonical,
  digest,
  isObject,
  isRetired,
  type JsonObject,
  parseJson,
} from "@stemma/records";
import { parseLibrary } from "./legacy-import.ts";
import { type Mapped, mapEntry, mappedValue } from "./legacy-map.ts";
import {
  core,
  type NativeField,
  nativeCandidates,
  nativeHomes,
  nativeType,
  pathsOf,
} from "./legacy-native.ts";
import {
  CODEC_VERSION,
  type LegacyFormat,
  type ParsedBlock,
  type ParsedEntry,
  type ParsedField,
} from "./legacy.ts";

export type LossClass =
  | "unrepresented"
  | "approximated"
  | "representation_change";
export interface LossItem {
  path: string;
  class: LossClass;
  note?: string;
}
export interface LossReport {
  schema: "stemma.loss-report/0";
  target: LegacyFormat;
  /** By source record; also by import batch, for file content, and by path, for a file that could not be read. */
  records: { record: string; items: LossItem[] }[];
}

export interface ExportRequest {
  format: LegacyFormat;
  /** One import batch's sources; without it, every source of the project. */
  batch?: string;
  /** Every readable record of the project, with the records each one names. */
  records: Iterable<{
    data?: JsonObject;
    references: { field: string; id: string }[];
  }>;
  /** Record files that could not be read, so that a source among them is not silently left out. */
  unreadable?: string[];
}

export type ExportResult =
  | { status: "written"; text: string; entries: number; loss: LossReport }
  | { status: "unknown_batch"; batch: string }
  | { status: "codec_incompatible"; batch: string; version: string }
  /** The written text did not read back as what was to be written, so it is withheld. */
  | { status: "export_mismatch" };

const LIBRARY_FORMATS = new Set<string>(["csl_json", "biblatex", "ris"]);

const items = (value: unknown): JsonObject[] =>
  Array.isArray(value) ? value.filter(isObject) : [];

/** What the codec reads from fields, as a record would hold it after being saved. */
function readFields(
  format: LegacyFormat,
  type: string | undefined,
  fields: NativeField[],
): Mapped {
  const mapped = mapEntry(
    format,
    type,
    fields.map((f) => ({ ...f, line: 0 })),
  );
  return {
    ...mapped,
    record: parseJson(canonical(mapped.record)).value as JsonObject,
  };
}

/** A preserved field as the export works on it. */
interface Slot extends NativeField {
  /** The record path the codec mapped it to. */
  path?: string;
}

interface Preserved {
  batch: string;
  type?: string;
  key?: string;
  slots: Slot[];
}

const preservedOf = (entry: JsonObject): Preserved => ({
  batch: String(entry.import),
  ...(typeof entry.native_type === "string" ? { type: entry.native_type } : {}),
  ...(typeof entry.native_key === "string" ? { key: entry.native_key } : {}),
  slots: items(entry.fields).map(
    (f): Slot => ({
      name: String(f.native_path),
      value: String(f.value ?? ""),
      encoding: f.encoding as ParsedField["encoding"],
      ...(typeof f.mapped_to === "string" ? { path: f.mapped_to } : {}),
    }),
  ),
});

/** One entry to be written. */
interface Draft {
  record: string;
  type: string;
  fields: NativeField[];
  /** The preserved entry of this format it was made from. */
  from?: Preserved;
  /** The key the import read, in whatever format. */
  nativeKey?: string;
  citationKey?: string;
  key?: string;
  losses: LossItem[];
}

/** The fields of one source in the target format, from its preserved entry where it has one. */
function draft(
  format: LegacyFormat,
  record: JsonObject,
  from: Preserved | undefined,
): Draft {
  const losses: LossItem[] = [];
  const lose = (path: string, kind: LossClass, note: string) => {
    if (!losses.some((l) => l.path === path && l.note === note))
      losses.push({ path, class: kind, note });
  };
  const fold = (name: string) =>
    format === "biblatex" ? name.toLowerCase() : name;
  const type = typeof record.type === "string" ? record.type : undefined;

  const then = from ? readFields(format, from.type, from.slots) : undefined;
  const slots = (from?.slots ?? []).map((slot, i) => {
    const path = slot.path ?? then!.paths.get(i);
    return { ...slot, ...(path === undefined ? {} : { path }) };
  });

  // The type is kept as written while the record still holds what it was read as.
  const typeKept =
    from !== undefined &&
    type ===
      (typeof then!.record.type === "string" ? then!.record.type : undefined);
  let written: string;
  if (typeKept)
    written =
      from.type ?? (format === "csl_json" ? "" : nativeType(format, type).type);
  else {
    const made = nativeType(format, type);
    written = made.type;
    if (!made.exact)
      lose(
        "type",
        "approximated",
        "The format has no type that reads back as the record's, so a near or general type is written.",
      );
    else if (from && type === undefined)
      lose(
        "type",
        "unrepresented",
        "The record holds no type, so a general one is written.",
      );
  }

  /** Whether the record still holds at a path what the preserved fields were read as. */
  const unchanged = (path: string): boolean => {
    const now = mappedValue(record, path);
    const before = mappedValue(then!.record, path);
    const mine = from!.slots.filter((s) => s.path === path);
    if (now === undefined) return before === undefined && mine.length === 0;
    const mark = digest(now);
    const entry = items(record.legacy).find((e) => e.import === from!.batch);
    return (
      items(entry?.fields).some(
        (f) => f.mapped_to === path && f.mapped_sha256 === mark,
      ) ||
      (before !== undefined && digest(before) === mark)
    );
  };

  const held = pathsOf(record);
  const changed = from
    ? [
        ...new Set([
          ...slots.flatMap((s) => (s.path === undefined ? [] : [s.path])),
          ...pathsOf(then!.record),
          ...held,
        ]),
      ].filter((p) => !unchanged(p))
    : held;

  const approximatedAtImport = new Set(
    then?.losses.filter((l) => l.class === "approximated").map((l) => l.index),
  );
  const removed = new Set<number>();
  /** Generated fields, by the index of the preserved field whose place they take. */
  const placed = new Map<number, NativeField[]>();
  const added: NativeField[] = [];
  for (const path of changed) {
    slots.forEach((slot, i) => {
      if (slot.path === path) removed.add(i);
    });
  }
  /** Native names that some other record value already stands in. */
  const taken = new Set(
    slots.flatMap((s, i) =>
      s.path !== undefined && !removed.has(i) ? [fold(s.name)] : [],
    ),
  );
  if (format === "csl_json") for (const name of ["id", "type"]) taken.add(name);

  for (const path of changed) {
    const old = slots.flatMap((s, i) => (s.path === path ? [i] : []));
    const candidates = nativeCandidates(format, record, path);
    const oldNames = new Set(old.map((i) => fold(slots[i]!.name)));
    const usable = candidates.filter((c) =>
      c.every((f) => !taken.has(fold(f.name))),
    );
    // The name the replaced field had comes first, where the format reads the value there.
    usable.sort(
      (a, b) =>
        Number(b.every((f) => oldNames.has(fold(f.name)))) -
        Number(a.every((f) => oldNames.has(fold(f.name)))),
    );
    const wanted = core(record, path);
    const chosen =
      usable.find((c) => {
        const back = core(readFields(format, written, c).record, path);
        return back !== undefined && digest(back) === digest(wanted);
      }) ?? usable[0];
    const names = new Set((chosen ?? []).map((f) => fold(f.name)));

    if (mappedValue(record, path) === undefined) {
      if (old.length > 0)
        lose(
          path,
          "unrepresented",
          "The record no longer holds this value, so its preserved field is not written.",
        );
    } else if (!chosen) {
      lose(
        path,
        "unrepresented",
        candidates.length === 0
          ? "The format has no field for this value, so it is not written."
          : "The field the format keeps this in already holds another record value, so this one is not written.",
      );
    } else {
      if (old.length > 0) {
        placed.set(old[0]!, chosen);
        if (![...names].every((n) => oldNames.has(n)))
          lose(
            path,
            "representation_change",
            `Written as ${[...names].join(" and ")}, where the preserved entry had ${[...oldNames].join(" and ")}.`,
          );
        if (old.some((i) => approximatedAtImport.has(i))) {
          lose(
            path,
            "approximated",
            "The replaced value held detail the record never kept, such as TeX formatting or parts of a name.",
          );
        }
      } else added.push(...chosen);
      for (const name of names) taken.add(name);
    }

    // Preserved fields with no mapping: the record wins a field it now claims,
    // and one that merely names the same thing stays and is reported.
    const homes = new Set(nativeHomes(format, path).map(fold));
    slots.forEach((slot, i) => {
      if (slot.path !== undefined || removed.has(i)) return;
      if (names.has(fold(slot.name))) {
        removed.add(i);
        if (slot.value.trim() !== "")
          lose(
            `legacy/${slot.name}`,
            "unrepresented",
            "A preserved value in a field the record now fills is replaced by the record's value.",
          );
      } else if (
        from &&
        homes.has(fold(slot.name)) &&
        slot.value.trim() !== ""
      ) {
        lose(
          `legacy/${slot.name}`,
          "approximated",
          `This preserved field is written unchanged, and the format also reads it as ${path}, which has changed.`,
        );
      }
    });
  }

  const fields: NativeField[] = slots
    .flatMap((slot, i) => {
      const here = placed.get(i) ?? [];
      return removed.has(i)
        ? here
        : [{ name: slot.name, value: slot.value, encoding: slot.encoding }];
    })
    .concat(added);

  if (format === "csl_json" && !typeKept) {
    const member: NativeField = {
      name: "type",
      value: JSON.stringify(written),
      encoding: "json",
    };
    const at = fields.findIndex((f) => f.name === "type");
    if (at < 0) fields.unshift(member);
    else fields[at] = member;
  }

  // Read the entry back: what does not come out as the record holds it is said.
  const back = readFields(format, written, fields).record;
  for (const path of held) {
    if (from && typeKept && !changed.includes(path)) continue;
    if (losses.some((l) => l.path === path && l.class === "unrepresented"))
      continue;
    const wanted = core(record, path);
    const got = core(back, path);
    if (
      wanted === undefined ||
      (got !== undefined && digest(got) === digest(wanted))
    )
      continue;
    const count = Array.isArray(wanted) ? wanted.length : 1;
    lose(
      path,
      "approximated",
      path.startsWith("identifiers/") && count > 1
        ? "Only the first of the record's values is written."
        : "What is written does not read back as the record holds it.",
    );
  }
  return {
    record: String(record.id),
    type: written,
    fields,
    losses,
    ...(from ? { from } : {}),
  };
}

/** Record fields that no library format holds. */
const OWN_FIELDS = [
  "subtype",
  "key_aliases",
  "tags",
  "changes",
  "relations",
  "extents",
  "rights",
  "locator_label",
  "sort_key",
  "bibliography_group",
  "as_found",
  "x",
  "changed",
];

/** What a source holds that no entry can, apart from the values `draft` writes. */
function ownLosses(record: JsonObject): LossItem[] {
  const out: LossItem[] = OWN_FIELDS.filter((f) => record[f] !== undefined).map(
    (path) => ({ path, class: "unrepresented" }),
  );
  if (record.admission !== undefined && record.admission !== "candidate")
    out.push({ path: "admission", class: "unrepresented" });
  const parts = (value: unknown, path: string, names: string[]) => {
    if (isObject(value))
      for (const name of names)
        if (value[name] !== undefined)
          out.push({ path: `${path}/${name}`, class: "unrepresented" });
  };
  const date = (value: unknown, path: string) =>
    parts(
      value,
      path,
      isObject(value) &&
        (value.edtf !== undefined || value.literal !== undefined)
        ? ["calendar", "as_printed"]
        : ["calendar"],
    );
  parts(record.title, "title", ["lang", "variants"]);
  date(record.issued, "issued");
  for (const d of items(record.dates)) date(d.date, `dates/${d.variable}`);
  for (const b of items(record.bib))
    parts(b.value, `bib/${b.name}`, ["lang", "variants"]);
  for (const i of items(record.identifiers))
    parts(i, `identifiers/${i.scheme}`, ["asserted_by"]);
  for (const c of items(record.contributions)) {
    parts(c, `contributions/${c.role}/${c.lid}`, ["agent"]);
    if (!isObject(c.as_printed))
      out.push({
        path: `contributions/${c.role}/${c.lid}`,
        class: "unrepresented",
        note: "It holds no printed name to write.",
      });
  }
  return out;
}

/** Preserved data of an entry that this export does not write from. */
function otherLosses(
  format: LegacyFormat,
  entry: JsonObject,
  origin: string | undefined,
): LossItem[] {
  if (
    origin === undefined ||
    !LIBRARY_FORMATS.has(origin) ||
    origin === format
  ) {
    return [
      {
        path: `legacy/${String(entry.import)}`,
        class: "unrepresented",
        note: "Data preserved from another import.",
      },
    ];
  }
  const other = preservedOf(entry);
  const read = readFields(origin as LegacyFormat, other.type, other.slots);
  const out = new Map<string, LossItem>();
  const partly = new Set(
    read.losses.filter((l) => l.class === "approximated").map((l) => l.index),
  );
  other.slots.forEach((slot, i) => {
    // The key and the type are carried as the entry's own.
    if (
      (origin === "csl_json" && (slot.name === "id" || slot.name === "type")) ||
      (origin === "ris" && (slot.name === "ID" || slot.name === "ER"))
    )
      return;
    const approximated = partly.has(i);
    if (slot.path !== undefined && !approximated) return;
    const path = `legacy/${origin}/${slot.name}`;
    out.set(
      path,
      slot.path === undefined
        ? {
            path,
            class: "unrepresented",
            note: "A preserved field of another format that no record value carries.",
          }
        : {
            path,
            class: "approximated",
            note: "Only what the record kept of this preserved value is written.",
          },
    );
  });
  return [...out.values()];
}

const KEY_FIELD: Record<LegacyFormat, string> = {
  csl_json: "id",
  ris: "ID",
  biblatex: "",
};
const BIBLATEX_KEY = /^[^,\s{}()"#=%]+$/;
const writableKey = (format: LegacyFormat, key: string): boolean =>
  format === "biblatex"
    ? BIBLATEX_KEY.test(key)
    : format === "ris"
      ? key.trim() === key && !/[\r\n]/.test(key)
      : true;

/** Chooses each entry's key and puts it where the format keeps it (CONTRACT-003 D, Keys). */
function assignKeys(format: LegacyFormat, drafts: Draft[]): void {
  for (const one of drafts) {
    const key = one.citationKey ?? one.nativeKey;
    // A preserved entry that had no key stays without one.
    if (key !== undefined)
      one.key =
        writableKey(format, key) ||
        (one.from !== undefined && key === one.nativeKey)
          ? key
          : one.record;
    else if (format === "biblatex" || (format === "csl_json" && !one.from))
      one.key = one.record;
  }
  const sharing = new Map<string, Draft[]>();
  for (const one of drafts) {
    if (one.key === undefined) continue;
    const folded = one.key.toLowerCase();
    const list = sharing.get(folded);
    if (list) list.push(one);
    else sharing.set(folded, [one]);
  }
  for (const [folded, list] of sharing) {
    if (list.length === 1) continue;
    if (
      list.every(
        (one) =>
          one.from !== undefined &&
          one.from.batch === list[0]!.from?.batch &&
          one.key === one.nativeKey,
      )
    )
      continue;
    const owner = list.find((one) => one.citationKey?.toLowerCase() === folded);
    for (const one of list) if (one !== owner) one.key = one.record;
  }

  const renamed = new Set<string>();
  for (const one of drafts) {
    if (one.nativeKey !== undefined && one.key !== one.nativeKey) {
      one.losses.push({
        path: "citation_key",
        class: "representation_change",
        note: "Written under another key than the one imported.",
      });
      if (one.from) renamed.add(one.nativeKey.toLowerCase());
    }
    const name = KEY_FIELD[format];
    if (
      name === "" ||
      one.key === undefined ||
      (one.from !== undefined && one.key === one.nativeKey)
    )
      continue;
    const member: NativeField =
      format === "csl_json"
        ? { name, value: JSON.stringify(one.key), encoding: "json" }
        : { name, value: one.key, encoding: "text" };
    const at = one.fields.findIndex(
      (f) =>
        f.name === name && (format === "csl_json" || f.value.trim() !== ""),
    );
    if (at < 0) one.fields.unshift(member);
    else one.fields[at] = member;
  }
  if (format !== "biblatex" || renamed.size === 0) return;
  for (const one of drafts) {
    for (const field of one.fields) {
      if (
        !/^(crossref|xdata|related)$/i.test(field.name) ||
        !field.value.split(",").some((k) => renamed.has(k.trim().toLowerCase()))
      )
        continue;
      one.losses.push({
        path: `legacy/${field.name}`,
        class: "approximated",
        note: "It names a key that this export writes under another one.",
      });
    }
  }
}

interface FileEntry {
  entry: ParsedEntry;
}

function biblatex(blocks: ParsedBlock[], kept: FileEntry[]): string {
  const of = (kind: ParsedBlock["kind"]) =>
    blocks.filter((b) => b.kind === kind).map((b) => b.text);
  const unknown = new Set(
    kept.flatMap(({ entry }) =>
      entry.fields
        .filter((f) => f.encoding === "raw")
        .flatMap((f) => f.value.split(" # "))
        .map((part) => part.toLowerCase()),
    ),
  );
  const strings = of("string_definition");
  // A definition of a name that some value must keep unexpanded goes after the entries.
  const late = strings.some((s) =>
    unknown.has(
      /^@\s*string\s*[{(]\s*([^\s=]+)/i.exec(s)?.[1]?.toLowerCase() ?? "",
    ),
  );
  const entries = kept.map(({ entry }) => {
    const fields = entry.fields.map(
      (f) =>
        `  ${f.name} = ${f.encoding === "raw" ? f.value : `{${f.value}}`},\n`,
    );
    return `@${entry.type}{${entry.key},\n${fields.join("")}}`;
  });
  return [
    ...of("comment"),
    ...of("preamble"),
    ...(late ? [] : strings),
    ...entries,
    ...(late ? strings : []),
  ]
    .map((part) => `${part}\n`)
    .join("\n");
}

function ris(blocks: ParsedBlock[], kept: FileEntry[]): string {
  const records = kept.map(({ entry }) => {
    const end = entry.fields.find((f) => f.name === "ER");
    return [
      `TY  - ${entry.type}`,
      ...entry.fields
        .filter((f) => f !== end)
        .map((f) => `${f.name}  - ${f.value}`),
      `ER  - ${end?.value ?? ""}`,
    ].join("\n");
  });
  const of = (kind: ParsedBlock["kind"]) =>
    blocks.filter((b) => b.kind === kind).map((b) => b.text);
  return [...of("header"), ...records, ...of("other")]
    .map((part) => `${part}\n`)
    .join("\n");
}

function cslJson(kept: FileEntry[]): string {
  const objects = kept.map(
    ({ entry }) =>
      `  {${entry.fields.map((f) => `\n    ${JSON.stringify(f.name)}: ${f.value}`).join(",")}\n  }`,
  );
  return objects.length === 0 ? "[]\n" : `[\n${objects.join(",\n")}\n]\n`;
}

/** Whether `text` reads back as exactly the entries and file content that were to be written. */
function readsBack(
  format: LegacyFormat,
  text: string,
  blocks: ParsedBlock[],
  kept: FileEntry[],
): boolean {
  let again;
  try {
    again = parseLibrary(format, text, {
      fileBytes: Infinity,
      entries: Infinity,
      depth: Infinity,
      fieldBytes: Infinity,
      expandedUnits: Infinity,
      faults: 1,
    });
  } catch {
    return false;
  }
  // A CSL-JSON key and type are read from its members. The saved copies of them have LF line endings.
  const entry = (e: ParsedEntry) =>
    JSON.stringify([
      format === "csl_json" ? null : [e.type, e.key],
      e.fields.map((f) => [f.name, f.value, f.encoding]),
    ]);
  // Comments and text between records may join when written together, so their lines are compared.
  const loose = new Set(["comment", "header", "other"]);
  const lines = (list: ParsedBlock[]) =>
    list
      .filter((b) => loose.has(b.kind))
      .flatMap((b) => b.text.split(/\r\n|\r|\n/))
      .map((l) => l.trim())
      .filter(Boolean)
      .sort();
  const exact = (list: ParsedBlock[]) =>
    list
      .filter((b) => !loose.has(b.kind))
      .map((b) => `${b.kind}\n${b.text}`)
      .sort();
  return (
    again.faults.length === 0 &&
    JSON.stringify(again.entries.map(entry)) ===
      JSON.stringify(kept.map((k) => entry(k.entry))) &&
    JSON.stringify(lines(again.blocks)) === JSON.stringify(lines(blocks)) &&
    JSON.stringify(exact(again.blocks)) === JSON.stringify(exact(blocks))
  );
}

const blocksOf = (batch: JsonObject): ParsedBlock[] =>
  items(batch.blocks)
    .sort((a, b) => Number(a.ordinal) - Number(b.ordinal))
    .map(
      (b): ParsedBlock => ({
        kind: b.kind as ParsedBlock["kind"],
        text: String(b.text ?? ""),
      }),
    );

const createdAt = (record: JsonObject): string =>
  String(isObject(record.created) ? record.created.at : "");
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function exportLibrary(request: ExportRequest): ExportResult {
  const { format } = request;
  const batches = new Map<string, JsonObject>();
  const sources: JsonObject[] = [];
  /** For each record, the records that name it. A preserved entry's own link to its batch is not one. */
  const namedBy = new Map<string, JsonObject[]>();
  for (const file of request.records) {
    const data = file.data;
    if (!data) continue;
    if (data.kind === "import_batch") batches.set(String(data.id), data);
    if (data.kind === "source") sources.push(data);
    if (isRetired(data)) continue;
    for (const reference of file.references) {
      if (reference.field.startsWith("/legacy/")) continue;
      const list = namedBy.get(reference.id);
      if (list) list.push(data);
      else namedBy.set(reference.id, [data]);
    }
  }
  const origin = (id: string): string | undefined => {
    const format = batches.get(id)?.format;
    return typeof format === "string" ? format : undefined;
  };

  const only =
    request.batch === undefined ? undefined : batches.get(request.batch);
  if (
    request.batch !== undefined &&
    (!only || !LIBRARY_FORMATS.has(String(only.format)))
  )
    return { status: "unknown_batch", batch: request.batch };
  const chosen = only
    ? [only]
    : [...batches.values()]
        .filter((b) => !isRetired(b) && LIBRARY_FORMATS.has(String(b.format)))
        .sort(
          (a, b) =>
            compare(createdAt(a), createdAt(b)) ||
            compare(String(a.id), String(b.id)),
        );

  const lost = new Map<string, LossItem[]>();
  const record = (id: string, found: LossItem[]) => {
    if (found.length === 0) return;
    const list = lost.get(id);
    if (list) list.push(...found);
    else lost.set(id, [...found]);
  };

  const incompatible = (batch: JsonObject): ExportResult | undefined => {
    const version = String(isObject(batch.codec) ? batch.codec.version : "");
    return version === CODEC_VERSION
      ? undefined
      : { status: "codec_incompatible", batch: String(batch.id), version };
  };

  // File content goes into its own format only.
  const blocks: ParsedBlock[] = [];
  for (const batch of chosen) {
    if (batch.format === format) {
      const refused = incompatible(batch);
      if (refused) return refused;
      blocks.push(...blocksOf(batch));
    } else if (blocksOf(batch).length > 0) {
      record(String(batch.id), [
        {
          path: "blocks",
          class: "unrepresented",
          note: `Comments and other file content of the imported ${String(batch.format)} file are written only into that format.`,
        },
      ]);
    }
  }

  const drafts: { order: [number, string, string, number]; draft: Draft }[] =
    [];
  for (const source of sources) {
    const legacy = items(source.legacy);
    const inBatch = only ? legacy.find((e) => e.import === only.id) : undefined;
    if (only && !inBatch) continue;
    const id = String(source.id);
    if (isRetired(source)) {
      record(id, [
        {
          path: "",
          class: "unrepresented",
          note: "A retired source is not exported.",
        },
      ]);
      continue;
    }
    // The preserved entry written from: the chosen batch's, or the last of this format.
    const mine = only
      ? origin(String(only.id)) === format
        ? inBatch
        : undefined
      : legacy.findLast((e) => origin(String(e.import)) === format);
    if (mine) {
      const refused = incompatible(batches.get(String(mine.import))!);
      if (refused) return refused;
    }
    const made = draft(format, source, mine ? preservedOf(mine) : undefined);
    const first = inBatch ?? mine ?? legacy[0];
    if (typeof first?.native_key === "string")
      made.nativeKey = first.native_key;
    if (typeof source.citation_key === "string")
      made.citationKey = source.citation_key;

    const found = [
      ...ownLosses(source),
      ...legacy
        .filter((e) => e !== mine)
        .flatMap((e) => otherLosses(format, e, origin(String(e.import)))),
    ];
    // Everything that depends on the source, directly or through another record.
    const seen = new Set<string>();
    const queue = [id];
    for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
      for (const dependant of namedBy.get(next) ?? []) {
        const name = String(dependant.id);
        if (
          dependant.kind === "source" ||
          dependant.kind === "import_batch" ||
          seen.has(name)
        )
          continue;
        seen.add(name);
        queue.push(name);
      }
    }
    for (const name of [...seen].sort()) {
      found.push({
        path: name,
        class: "unrepresented",
        note: "A linked record has no place in a library file.",
      });
    }
    made.losses.push(...found);

    const batch = first ? batches.get(String(first.import)) : undefined;
    drafts.push({
      order: first
        ? [
            0,
            batch ? createdAt(batch) : "",
            String(first.import),
            Number(first.ordinal),
          ]
        : [1, String(source.citation_key ?? id), id, 0],
      draft: made,
    });
  }
  drafts.sort(
    (a, b) =>
      a.order[0] - b.order[0] ||
      compare(a.order[1], b.order[1]) ||
      compare(a.order[2], b.order[2]) ||
      a.order[3] - b.order[3],
  );
  const ordered = drafts.map((d) => d.draft);
  assignKeys(format, ordered);
  for (const one of ordered) record(one.record, one.losses);
  for (const path of request.unreadable ?? []) {
    record(path, [
      {
        path: "",
        class: "unrepresented",
        note: "This record file could not be read, so no entry was written for a source in it.",
      },
    ]);
  }

  const kept = ordered.map((one, ordinal): FileEntry => {
    // A RIS key is read from the first ID field that holds something.
    const key =
      format === "ris"
        ? one.fields
            .find((f) => f.name === "ID" && f.value.trim() !== "")
            ?.value.trim()
        : one.key;
    return {
      entry: {
        ordinal,
        line: 0,
        text: "",
        type: one.type,
        fields: one.fields.map((f) => ({ ...f, line: 0 })),
        ...(key === undefined ? {} : { key }),
      },
    };
  });
  const text =
    format === "biblatex"
      ? biblatex(blocks, kept)
      : format === "ris"
        ? ris(blocks, kept)
        : cslJson(kept);
  if (!readsBack(format, text, blocks, kept))
    return { status: "export_mismatch" };
  return {
    status: "written",
    text,
    entries: kept.length,
    loss: {
      schema: "stemma.loss-report/0",
      target: format,
      records: [...lost].map(([id, found]) => ({ record: id, items: found })),
    },
  };
}
