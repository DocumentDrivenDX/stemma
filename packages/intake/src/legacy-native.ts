import {
  CSL_DATES,
  CSL_IDENTIFIERS,
  CSL_NAMES,
  CSL_TYPES,
  CSL_VARIABLES,
  isObject,
  type Json,
  type JsonObject,
} from "@stemma/records";
import {
  BIBLATEX_BIB,
  mapEntry,
  mappedValue,
  type NameParts,
  RIS_BIB,
} from "./legacy-map.ts";
import type { LegacyFormat, ParsedField } from "./legacy.ts";

export type NativeField = Omit<ParsedField, "line">;

const items = (value: unknown): JsonObject[] =>
  Array.isArray(value) ? value.filter(isObject) : [];
const NAME_KEYS = ["family", "given", "particle", "suffix", "literal"] as const;

const split = (path: string): [string, string] => {
  const slash = path.indexOf("/");
  return slash < 0 ? [path, ""] : [path.slice(0, slash), path.slice(slash + 1)];
};

// ---- what a record path holds ----

/** The part of a record's value at a path that a library field can carry. */
export function core(record: JsonObject, path: string): Json | undefined {
  const value = mappedValue(record, path);
  if (value === undefined) return undefined;
  const [list] = split(path);
  if (list === "contributions") {
    const names = (value as Json[])
      .filter(isObject)
      .map(
        (printed) =>
          Object.fromEntries(
            NAME_KEYS.flatMap((key) =>
              typeof printed[key] === "string" ? [[key, printed[key]!]] : [],
            ),
          ) as JsonObject,
      );
    return names.length > 0 ? names : undefined;
  }
  if (list === "identifiers") return value;
  if (!isObject(value)) return undefined;
  if (list === "issued" || list === "dates") {
    if (typeof value.edtf === "string") return { edtf: value.edtf };
    const text = value.literal ?? value.as_printed;
    return typeof text === "string" ? { literal: text } : undefined;
  }
  return typeof value.value === "string" ? { value: value.value } : undefined;
}

// ---- the native names of a path ----

const BIBLATEX_NAMES: Record<string, string> = {
  author: "author",
  editor: "editor",
  translator: "translator",
  "container-author": "bookauthor",
};
const RIS_NAMES: Record<string, string[]> = {
  author: ["AU", "A1"],
  editor: ["ED", "A2"],
};
const RIS_DATES = ["PY", "Y1", "DA"];

/** Every native name the format reads for a record path. Empty when it has none. */
export function nativeHomes(format: LegacyFormat, path: string): string[] {
  const [list, name] = split(path);
  if (format === "csl_json") {
    if (list === "title" || list === "issued") return [list];
    if (list === "contributions") return CSL_NAMES.has(name) ? [name] : [];
    if (list === "dates") return CSL_DATES.has(name) ? [name] : [];
    if (list === "identifiers")
      return Object.keys(CSL_IDENTIFIERS).filter(
        (k) => CSL_IDENTIFIERS[k] === name,
      );
    return CSL_VARIABLES.has(name) ? [name] : [];
  }
  if (format === "biblatex") {
    if (list === "title") return ["title"];
    if (list === "issued") return ["date", "year", "month"];
    if (list === "contributions")
      return Object.hasOwn(BIBLATEX_NAMES, name) ? [BIBLATEX_NAMES[name]!] : [];
    if (list === "dates") return name === "accessed" ? ["urldate"] : [];
    if (list === "identifiers")
      return ["doi", "isbn", "issn"].includes(name) ? [name] : [];
    if (name === "issue") return ["issue", "number"];
    if (name === "number") return ["number"];
    if (name === "page") return ["pages"];
    return BIBLATEX_BIB.find(([variable]) => variable === name)?.[1] ?? [];
  }
  if (list === "title") return ["TI", "T1"];
  if (list === "issued") return RIS_DATES;
  if (list === "contributions")
    return Object.hasOwn(RIS_NAMES, name) ? RIS_NAMES[name]! : [];
  if (list === "dates") return [];
  if (list === "identifiers")
    return name === "doi"
      ? ["DO"]
      : name === "isbn" || name === "issn"
        ? ["SN"]
        : [];
  if (name === "note") return ["N1"];
  if (name === "URL") return ["UR"];
  if (name === "page") return ["SP", "EP"];
  return RIS_BIB.find(([variable]) => variable === name)?.[1] ?? [];
}

// ---- values ----

function balancedBraces(text: string): boolean {
  let depth = 0;
  for (const c of text) {
    if (c === "{") depth++;
    else if (c === "}" && --depth < 0) return false;
  }
  return depth === 0;
}

/** Plain text as TeX source. BibTeX counts every brace, so an unmatched one is written by name. */
function texEscape(text: string): string {
  const paired = balancedBraces(text);
  return text.replace(/[\\{}$&%#_~^]|-(?=-)|`(?=`)|'(?=')/g, (c) => {
    if (c === "\\") return "\\textbackslash{}";
    if (c === "~") return "\\textasciitilde{}";
    if (c === "^") return "\\textasciicircum{}";
    if (c === "{") return paired ? "\\{" : "\\textbraceleft{}";
    if (c === "}") return paired ? "\\}" : "\\textbraceright{}";
    // An empty group stops two characters being read as one ligature.
    if (c === "-" || c === "`" || c === "'") return `${c}{}`;
    return `\\${c}`;
  });
}

const sameName = (a: NameParts | undefined, b: NameParts): boolean =>
  a !== undefined && NAME_KEYS.every((key) => a[key] === b[key]);

function biblatexName(name: NameParts): string {
  if (name.literal !== undefined) return `{${texEscape(name.literal)}}`;
  if (name.family === undefined)
    return `{${texEscape(name.given ?? name.suffix ?? name.particle ?? "")}}`;
  const part = (text: string) =>
    /,|\sand\s/i.test(text) ? `{${texEscape(text)}}` : texEscape(text);
  const written = (family: string) => {
    const head = [
      ...(name.particle === undefined ? [] : [part(name.particle)]),
      family,
    ].join(" ");
    const given = name.given === undefined ? "" : part(name.given);
    return name.suffix === undefined
      ? `${head}, ${given}`
      : `${head}, ${part(name.suffix)}, ${given}`;
  };
  const plain = written(part(name.family));
  const back = mappedValue(
    mapEntry("biblatex", "book", [
      { name: "author", value: plain, encoding: "tex", line: 0 },
    ]).record,
    "contributions/author",
  );
  // Braces keep a family name whole, such as one that starts with a lowercase word.
  return Array.isArray(back) &&
    back.length === 1 &&
    sameName(back[0] as NameParts, name)
    ? plain
    : written(`{${texEscape(name.family)}}`);
}

function risName(name: NameParts): string {
  if (name.literal !== undefined) return name.literal;
  const family = [name.particle, name.family]
    .filter((p) => p !== undefined)
    .join(" ");
  if (name.suffix !== undefined)
    return `${family}, ${name.given ?? ""}, ${name.suffix}`;
  // With no comma a name is read as one literal name.
  return `${family}, ${name.given ?? ""}`.replace(/ $/, "");
}

function cslName(name: NameParts): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of NAME_KEYS)
    if (name[key] !== undefined)
      out[key === "particle" ? "non-dropping-particle" : key] = name[key]!;
  return out;
}

function cslDateValue(date: JsonObject): Json {
  if (typeof date.edtf !== "string") return { literal: String(date.literal) };
  const ends = date.edtf
    .split("/")
    .map((end) => /^(\d{4})(?:-(\d\d))?(?:-(\d\d))?(~?)$/.exec(end));
  if (ends.length > 2 || ends.some((e) => e === null))
    return { literal: date.edtf };
  const parts = ends.map((e) =>
    [e![1], e![2], e![3]].filter((p) => p !== undefined).map(Number),
  );
  return {
    "date-parts": parts,
    ...(ends.some((e) => e![4] === "~") ? { circa: true } : {}),
  };
}

/** A RIS value on lines the reader joins again; a line that would read as a tag is joined by a space. */
function risValue(text: string): string {
  const lines = text.split(/\r\n|\r|\n/);
  const unsafe =
    lines.slice(1).some((line) => /^\s*[A-Z][A-Z0-9]\s*-/.test(line)) ||
    (lines.length > 1 && lines.at(-1) === "");
  return lines.join(unsafe ? " " : "\n");
}

/**
 * The ways the format could write a record's value at a path, in order of
 * preference: each is the fields that would stand for the whole value. Empty when
 * the format has no home for it, or the record holds nothing a field can carry.
 */
export function nativeCandidates(
  format: LegacyFormat,
  record: JsonObject,
  path: string,
): NativeField[][] {
  const value = core(record, path);
  const homes = nativeHomes(format, path);
  if (value === undefined || homes.length === 0) return [];
  const [list, name] = split(path);
  const strings = list === "identifiers" ? (value as Json[]).map(String) : [];

  if (format === "csl_json") {
    const json =
      list === "contributions"
        ? (value as unknown as NameParts[]).map(cslName)
        : list === "issued" || list === "dates"
          ? cslDateValue(value as JsonObject)
          : list === "identifiers"
            ? strings[0]!
            : (value as JsonObject).value;
    return homes.map((home) => [
      { name: home, value: JSON.stringify(json), encoding: "json" as const },
    ]);
  }

  if (format === "biblatex") {
    const field = (native: string, written: string): NativeField => ({
      name: native,
      value:
        native === "url" || native === "doi"
          ? balancedBraces(written)
            ? written
            : written.replaceAll("{", "%7B").replaceAll("}", "%7D")
          : written,
      encoding: "tex",
    });
    if (list === "contributions")
      return [
        [
          field(
            homes[0]!,
            (value as unknown as NameParts[]).map(biblatexName).join(" and "),
          ),
        ],
      ];
    if (list === "issued" || list === "dates") {
      const date = value as JsonObject;
      const text = String(date.edtf ?? date.literal);
      const written = (native: string) => [field(native, texEscape(text))];
      // `year` is offered only for a plain year; `month` is never written beside it.
      return list === "dates" || !/^\d{4}$/.test(text)
        ? [written(homes[0]!)]
        : [written("date"), written("year")];
    }
    const text =
      list === "identifiers"
        ? strings[0]!
        : String((value as JsonObject).value);
    const preferred =
      list === "bib" && name === "publisher-place"
        ? ["location", "address"]
        : homes;
    return preferred.map((home) => [
      field(home, home === "url" || home === "doi" ? text : texEscape(text)),
    ]);
  }

  const field = (native: string, written: string): NativeField => ({
    name: native,
    value: risValue(written),
    encoding: "text",
  });
  if (list === "contributions") {
    // A2 is read as an editor only in some types, which reading back settles.
    return homes.map((home) =>
      (value as unknown as NameParts[]).map((one) => field(home, risName(one))),
    );
  }
  if (list === "issued") {
    const date = value as JsonObject;
    const found = /^(\d{4})(?:-(\d\d))?(?:-(\d\d))?$/.exec(
      String(date.edtf ?? ""),
    );
    const text = found
      ? `${found[1]}/${found[2] ?? ""}/${found[3] ?? ""}/`
      : String(date.edtf ?? date.literal);
    return homes.map((home) => [field(home, text)]);
  }
  const text =
    list === "identifiers" ? strings[0]! : String((value as JsonObject).value);
  if (list === "bib" && name === "page") {
    const range = /^([^-\s]+)-([^\s]+)$/.exec(text);
    return [
      ...(range ? [[field("SP", range[1]!), field("EP", range[2]!)]] : []),
      [field("SP", text)],
    ];
  }
  return homes.map((home) => [field(home, text)]);
}

// ---- entry types ----

const BIBLATEX_NATIVE: Record<string, string> = {
  "article-journal": "article",
  book: "book",
  chapter: "incollection",
  "paper-conference": "inproceedings",
  entry: "inreference",
  thesis: "thesis",
  report: "report",
  webpage: "online",
  dataset: "dataset",
  software: "software",
  patent: "patent",
  periodical: "periodical",
  manuscript: "unpublished",
  pamphlet: "booklet",
  document: "misc",
};
const RIS_NATIVE: Record<string, string> = {
  "article-journal": "JOUR",
  book: "BOOK",
  chapter: "CHAP",
  "paper-conference": "CONF",
  thesis: "THES",
  report: "RPRT",
  webpage: "ELEC",
  "post-weblog": "BLOG",
  dataset: "DATA",
  software: "COMP",
  "article-magazine": "MGZN",
  "article-newspaper": "NEWS",
  manuscript: "MANSCPT",
  map: "MAP",
  patent: "PAT",
  "entry-encyclopedia": "ENCYC",
  "entry-dictionary": "DICT",
  document: "GEN",
};
const ARTICLES = new Set(["article", "article-magazine", "article-newspaper"]);

/** The native type for a record's type; `exact` is false where the format has no type that reads back as it. */
export function nativeType(
  format: LegacyFormat,
  type: string | undefined,
): { type: string; exact: boolean } {
  const fallback =
    format === "biblatex" ? "misc" : format === "ris" ? "GEN" : "document";
  if (type === undefined) return { type: fallback, exact: true };
  if (format === "csl_json")
    return CSL_TYPES.has(type)
      ? { type, exact: true }
      : { type: fallback, exact: false };
  const table = format === "biblatex" ? BIBLATEX_NATIVE : RIS_NATIVE;
  if (Object.hasOwn(table, type)) return { type: table[type]!, exact: true };
  if (ARTICLES.has(type))
    return { type: format === "biblatex" ? "article" : "JOUR", exact: false };
  return { type: fallback, exact: false };
}

/** The record paths a record holds a value at, in the order a generated entry writes them. */
export function pathsOf(record: JsonObject): string[] {
  return [
    ...new Set([
      ...(record.title === undefined ? [] : ["title"]),
      ...items(record.contributions).map((c) => `contributions/${c.role}`),
      ...(record.issued === undefined ? [] : ["issued"]),
      ...items(record.dates).map((d) => `dates/${d.variable}`),
      ...items(record.bib).map((b) => `bib/${b.name}`),
      ...items(record.identifiers).map((i) => `identifiers/${i.scheme}`),
    ]),
  ];
}
