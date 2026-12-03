// The dates a web page states about itself in its metadata (FR-99; CONTRACT-001
// G, "Page dates"). Each is read by a stated rule from one named place, and says
// only what the page states: nothing here checks it against the page's text.
import { find, tree } from "./markup.ts";

export type PageDateFrom = "meta_ms_date" | "meta_article_published_time" | "meta_article_modified_time" | "json_ld_date_published" | "json_ld_date_modified";

export interface PageDate { says: "published" | "modified"; date: string; written: string; from: PageDateFrom }

/** Where each is read, in the order a record lists them. */
const PLACES: { from: PageDateFrom; says: PageDate["says"] }[] = [
  { from: "meta_ms_date", says: "modified" },
  { from: "meta_article_published_time", says: "published" },
  { from: "meta_article_modified_time", says: "modified" },
  { from: "json_ld_date_published", says: "published" },
  { from: "json_ld_date_modified", says: "modified" },
];

const squeeze = (text: string): string => text.replace(/\s+/g, " ").trim();

/** A day that exists, or undefined. */
function day(year: string, month: string, date: string): string | undefined {
  const [y, m, d] = [Number(year), Number(month), Number(date)];
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d ? `${year}-${month}-${date}` : undefined;
}

/** The day a written value begins with: YYYY-MM-DD, or for ms.date also MM/DD/YYYY. */
function dayOf(written: string, from: PageDateFrom): string | undefined {
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?![\d])/.exec(written);
  if (iso) return day(iso[1]!, iso[2]!, iso[3]!);
  const us = from === "meta_ms_date" ? /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(written) : null;
  return us ? day(us[3]!, us[1]!.padStart(2, "0"), us[2]!.padStart(2, "0")) : undefined;
}

/** The first value of a key anywhere in parsed JSON-LD, in document order. */
function firstKey(value: unknown, key: string, depth = 0): string | undefined {
  if (depth > 20 || value === null || typeof value !== "object") return undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = firstKey(item, key, depth + 1);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  const own = (value as Record<string, unknown>)[key];
  if (typeof own === "string") return own;
  for (const item of Object.values(value as Record<string, unknown>)) {
    const found = firstKey(item, key, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The parsed contents of the page's `application/ld+json` scripts; one that does not parse is passed over. */
function jsonLd(html: string): unknown[] {
  const out: unknown[] = [];
  for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (!/\btype\s*=\s*["']?application\/ld\+json["']?/i.test(attrs!)) continue;
    try {
      out.push(JSON.parse(body!.replace(/^\s*<!--|-->\s*$/g, "")));
    } catch {
      // Not JSON: it states nothing that can be read.
    }
  }
  return out;
}

/** The dates the page states in its metadata, at most one from each place. */
export function pageDates(html: string): PageDate[] {
  const meta = new Map<string, string>();
  for (const element of find(tree(html, true), "meta")) {
    const name = (element.attrs.name ?? element.attrs.property ?? "").toLowerCase();
    if (name && element.attrs.content !== undefined && !meta.has(name)) meta.set(name, element.attrs.content);
  }
  const scripts = jsonLd(html);
  const raw: Record<PageDateFrom, string | undefined> = {
    meta_ms_date: meta.get("ms.date"),
    meta_article_published_time: meta.get("article:published_time"),
    meta_article_modified_time: meta.get("article:modified_time"),
    json_ld_date_published: firstKey(scripts, "datePublished"),
    json_ld_date_modified: firstKey(scripts, "dateModified"),
  };
  return PLACES.flatMap(({ from, says }) => {
    const written = squeeze(raw[from] ?? "");
    const date = written.length <= 100 ? dayOf(written, from) : undefined;
    return date ? [{ says, date, written, from }] : [];
  });
}

/** The dates of an original that is a web page; none for any other kind of file. */
export function pageDatesIn(bytes: Uint8Array, mediaType: string): PageDate[] {
  if (mediaType !== "text/html" && mediaType !== "application/xhtml+xml") return [];
  return pageDates(new TextDecoder("utf-8").decode(bytes));
}

/** One line for each date, as a report shows it. */
export const pageDateWords = (date: { says?: unknown; date?: unknown; written?: unknown; from?: unknown }): string =>
  `${String(date.says)} ${String(date.date)} (read by script from ${PLACE_WORDS[date.from as PageDateFrom] ?? String(date.from)}${date.written !== date.date ? `, written "${String(date.written)}"` : ""})`;

const PLACE_WORDS: Record<PageDateFrom, string> = {
  meta_ms_date: "the page's ms.date meta element",
  meta_article_published_time: "the page's article:published_time meta element",
  meta_article_modified_time: "the page's article:modified_time meta element",
  json_ld_date_published: "the page's JSON-LD datePublished",
  json_ld_date_modified: "the page's JSON-LD dateModified",
};
