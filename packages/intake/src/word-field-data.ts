import {
  isObject,
  type Json,
  type JsonObject,
  LOCATOR_TERMS,
} from "@stemma/records";
import { parseCslJson } from "./legacy-csl.ts";
import { mapEntry } from "./legacy-map.ts";
import { LimitExceeded, looksLocal } from "./legacy.ts";
import type { WordField } from "./word-reading.ts";
import {
  childElements,
  childNamed,
  isElement,
  parseXml,
  type XmlElement,
} from "./word-xml.ts";
import { overLimit, WordError, type WordLimits } from "./word-zip.ts";

export type FieldTool = "zotero" | "mendeley" | "endnote";

/** One work a field cites, with what the field says of this citation of it. */
export interface FieldItem {
  /** The values, read the way a source record holds them. */
  record: JsonObject;
  /** The native values kept with a source made from this item. Values that look like a local path are left out. */
  preserved: { type?: string; fields: JsonObject[] };
  locator?: { label: string; value: string };
  prefix?: string;
  suffix?: string;
  mode?: "suppress-author" | "author-only";
}

export type FieldData =
  | { state: "citation"; tool: FieldTool; variant: string; items: FieldItem[] }
  /** A reference manager's own reference list. Its text is read like any other. */
  | { state: "bibliography" }
  /** The second half of another field, which was read with it. */
  | { state: "part" }
  | { state: "undecoded"; why: string };

const JSON_DEPTH = 64;

const undecoded = (why: string): FieldData => ({ state: "undecoded", why });

const text = (value: Json | undefined): string | undefined => {
  const out =
    typeof value === "number"
      ? String(value)
      : typeof value === "string"
        ? value.trim()
        : "";
  return out === "" ? undefined : out;
};

/** Refuses JSON nested past the cap before it is parsed. */
function shallow(source: string): void {
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i]!;
    if (quoted) {
      if (c === "\\") i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "{" || c === "[") {
      if (++depth > JSON_DEPTH)
        overLimit("the nesting of one embedded reference field");
    } else if (c === "}" || c === "]") depth--;
  }
}

/** One CSL item as record fields, through the same reader and mapping as a CSL-JSON library. */
function fromCsl(
  item: JsonObject,
): Pick<FieldItem, "record" | "preserved"> | undefined {
  let parsed;
  try {
    parsed = parseCslJson(JSON.stringify([item]));
  } catch (error) {
    if (error instanceof LimitExceeded)
      overLimit("one value of an embedded reference field");
    throw error;
  }
  const entry = parsed.entries[0];
  if (!entry) return undefined;
  const mapped = mapEntry("csl_json", entry.type, entry.fields);
  return {
    record: mapped.record,
    preserved: {
      ...(entry.type === undefined ? {} : { type: entry.type }),
      fields: entry.fields
        .filter((f) => !looksLocal(f.value))
        .map((f) => ({
          native_path: f.name,
          value: f.value,
          encoding: "json",
        })),
    },
  };
}

/** The citation JSON that Zotero and Mendeley both use. */
function citationJson(
  source: string,
  tool: FieldTool,
  variant: string,
): FieldData {
  shallow(source);
  let data: Json;
  try {
    data = JSON.parse(source) as Json;
  } catch {
    return undecoded("its data is not JSON that can be read");
  }
  const listed =
    isObject(data) && Array.isArray(data.citationItems)
      ? data.citationItems
      : [];
  const items: FieldItem[] = [];
  for (const one of listed) {
    if (!isObject(one) || !isObject(one.itemData))
      return undecoded("its data does not describe each work it cites");
    const read = fromCsl(one.itemData);
    if (!read) return undecoded("a work in its data cannot be read");
    const locator = text(one.locator);
    const label = text(one.label) ?? "page";
    if (locator !== undefined && !LOCATOR_TERMS.has(label))
      return undecoded("its data has a kind of locator that is not read");
    const prefix = text(one.prefix);
    const suffix = text(one.suffix);
    items.push({
      ...read,
      ...(locator === undefined ? {} : { locator: { label, value: locator } }),
      ...(prefix === undefined ? {} : { prefix }),
      ...(suffix === undefined ? {} : { suffix }),
      ...(one["suppress-author"] === true
        ? { mode: "suppress-author" as const }
        : one["author-only"] === true
          ? { mode: "author-only" as const }
          : {}),
    });
  }
  return items.length === 0
    ? undecoded("its data names no work")
    : { state: "citation", tool, variant, items };
}

/** The JSON object that starts at the first brace of an instruction and ends at its last. */
function braced(instruction: string): string | undefined {
  const from = instruction.indexOf("{");
  const to = instruction.lastIndexOf("}");
  return from < 0 || to < from ? undefined : instruction.slice(from, to + 1);
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

function fromBase64(source: string): string | undefined {
  const bare = source.replace(/\s+/g, "");
  if (!BASE64.test(bare)) return undefined;
  try {
    return new TextDecoder("utf-8", { fatal: true })
      .decode(Buffer.from(bare, "base64"))
      .replace(/\0+$/, "");
  } catch {
    return undefined;
  }
}

// ---- EndNote ----

/** All the text under an element: EndNote wraps values in `style` elements. */
const inside = (element: XmlElement | undefined): string =>
  element
    ? element.children.map((c) => (isElement(c) ? inside(c) : c.text)).join("")
    : "";

const at = (
  element: XmlElement | undefined,
  ...path: string[]
): XmlElement | undefined =>
  path.reduce<XmlElement | undefined>(
    (found, name) => childNamed(found, name),
    element,
  );

const ENDNOTE_TYPES: Record<string, string> = {
  "Journal Article": "article-journal",
  Book: "book",
  "Edited Book": "book",
  "Book Section": "chapter",
  "Conference Paper": "paper-conference",
  "Conference Proceedings": "paper-conference",
  Thesis: "thesis",
  Report: "report",
  "Web Page": "webpage",
  "Magazine Article": "article-magazine",
  "Newspaper Article": "article-newspaper",
};

const person = (name: string): JsonObject => {
  const [family, given, ...rest] = name.split(",").map((p) => p.trim());
  // EndNote ends a corporate name with a comma.
  return given && family && rest.length === 0
    ? { family, given }
    : { literal: name.replace(/,\s*$/, "").trim() };
};

/** One `record` element as a CSL item. Only the values named here are read: others can hold paths on a computer. */
function endnoteItem(record: XmlElement): JsonObject {
  const value = (...path: string[]) => inside(at(record, ...path)).trim();
  const type = ENDNOTE_TYPES[at(record, "ref-type")?.attrs.name ?? ""];
  const people = (list: string) => {
    const found = at(record, "contributors", list);
    return found
      ? childElements(found)
          .map((e) => inside(e).trim())
          .filter((n) => n !== "")
          .map(person)
      : [];
  };
  const authors = people("authors");
  const editors = people("secondary-authors");
  const year = /^\d{4}/.exec(value("dates", "year"))?.[0];
  const book = type === "book" || type === "chapter";
  const container =
    value("titles", "secondary-title") || value("periodical", "full-title");
  const out: JsonObject = {};
  const put = (name: string, found: string) => {
    if (found !== "") out[name] = found;
  };
  if (type) out.type = type;
  put("title", value("titles", "title"));
  if (authors.length > 0) out.author = authors;
  if (type === "chapter" && editors.length > 0) out.editor = editors;
  if (year) out.issued = { "date-parts": [[Number(year)]] };
  put(type === "book" ? "collection-title" : "container-title", container);
  put("publisher", value("publisher"));
  put("publisher-place", value("pub-location"));
  put("volume", value("volume"));
  put(type === "article-journal" ? "issue" : "number", value("number"));
  put("page", value("pages"));
  put("edition", value("edition"));
  put("DOI", value("electronic-resource-num"));
  // For an article, EndNote keeps the ISSN here.
  if (book) put("ISBN", value("isbn"));
  return out;
}

function endnoteXml(
  source: string,
  variant: string,
  limits: WordLimits,
): FieldData {
  let root: XmlElement;
  try {
    root = parseXml(new TextEncoder().encode(source), limits, { elements: 0 });
  } catch (error) {
    if (error instanceof WordError && error.code === "docx_unreadable")
      return undecoded("its data is not XML that can be read");
    throw error;
  }
  if (root.name !== "EndNote")
    return undecoded("its data is not EndNote citation data");
  const items: FieldItem[] = [];
  for (const cite of childElements(root).filter((e) => e.name === "Cite")) {
    const record = childNamed(cite, "record");
    if (!record)
      return undecoded("its data does not describe each work it cites");
    const read = fromCsl(endnoteItem(record));
    if (!read) return undecoded("a work in its data cannot be read");
    const said = (name: string) =>
      inside(childNamed(cite, name)).trim() || undefined;
    const pages = said("Pages");
    const prefix = said("Prefix");
    const suffix = said("Suffix");
    items.push({
      ...read,
      ...(pages === undefined
        ? {}
        : { locator: { label: "page", value: pages } }),
      ...(prefix === undefined ? {} : { prefix }),
      ...(suffix === undefined ? {} : { suffix }),
      ...(cite.attrs.ExcludeAuth === "1"
        ? { mode: "suppress-author" as const }
        : cite.attrs.ExcludeYear === "1"
          ? { mode: "author-only" as const }
          : {}),
    });
  }
  return items.length === 0
    ? undecoded("its data names no work")
    : { state: "citation", tool: "endnote", variant, items };
}

function endnote(
  field: WordField,
  fields: WordField[],
  limits: WordLimits,
): FieldData {
  const instruction = field.instruction.trim();
  if (/^ADDIN\s+EN\.REFLIST/i.test(instruction))
    return { state: "bibliography" };
  if (/^ADDIN\s+EN\.CITE\.DATA/i.test(instruction)) return { state: "part" };
  if (!/^ADDIN\s+EN\.CITE(?![.\w])/i.test(instruction))
    return undecoded("this kind of EndNote field is not read");
  const from = instruction.indexOf("<EndNote>");
  const to = instruction.lastIndexOf("</EndNote>");
  if (from >= 0 && to > from)
    return endnoteXml(
      instruction.slice(from, to + "</EndNote>".length),
      "EndNote citation field, XML in its instruction",
      limits,
    );
  // A long citation keeps its XML as field data, its own or that of the field nested in it, which closes first.
  const nested = fields[fields.indexOf(field) - 1];
  const stored =
    field.data ??
    (nested && /^ADDIN\s+EN\.CITE\.DATA/i.test(nested.instruction.trim())
      ? nested.data
      : undefined);
  if (stored === undefined) return undecoded("its data is not in the field");
  const xml = fromBase64(stored);
  return xml === undefined
    ? undecoded("its stored data cannot be decoded")
    : endnoteXml(xml, "EndNote citation field, XML in its field data", limits);
}

/** What one field holds. `fields` is every field of the file, as the reader listed them. */
export function decodeField(
  field: WordField,
  fields: WordField[],
  limits: WordLimits,
): FieldData {
  const instruction = field.instruction.trim();
  if (field.form === "bookmark")
    return undecoded(
      "a citation kept as a bookmark stores its data elsewhere in the file, which is not read",
    );
  if (field.kind === "endnote") return endnote(field, fields, limits);
  if (field.kind === "zotero") {
    if (
      /^ADDIN\s+ZOTERO_BIBL/i.test(instruction) ||
      /^ZOTERO_BIBL/i.test(instruction)
    )
      return { state: "bibliography" };
    const data = /CSL_CITATION/.test(instruction)
      ? braced(instruction)
      : undefined;
    return data === undefined
      ? undecoded("this kind of Zotero field is not read")
      : citationJson(data, "zotero", "Zotero citation field, CSL JSON");
  }
  if (field.kind === "mendeley") {
    if (/CSL_BIBLIOGRAPHY|^MENDELEY_BIBLIOGRAPHY/i.test(instruction))
      return { state: "bibliography" };
    const tagged = /^MENDELEY_CITATION_v3_(.+)$/s.exec(instruction)?.[1];
    if (tagged !== undefined) {
      const data = fromBase64(tagged);
      return data === undefined
        ? undecoded("its tag cannot be decoded")
        : citationJson(
            data,
            "mendeley",
            "Mendeley Cite content control, base64 CSL JSON",
          );
    }
    const data = /CSL_CITATION/.test(instruction)
      ? braced(instruction)
      : undefined;
    return data === undefined
      ? undecoded("this form of Mendeley field is not read")
      : citationJson(data, "mendeley", "Mendeley citation field, CSL JSON");
  }
  return undecoded("its data is not decoded by this version");
}
