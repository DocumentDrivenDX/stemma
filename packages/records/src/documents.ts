// Documents outside the manuscript (CONTRACT-001 G, ADR-013): the form of a
// document root's pattern and of a document's path, and which paths a pattern
// names. Both are relative to the folder that holds stemma.json and may begin
// with `../`. Nothing here reads or writes a file.

/** What a project read of its document roots. Stemma never writes any of these files. */
export interface DocumentsRead {
  /** Each pattern in `documents`, with the paths it names, in code point order. */
  roots: { pattern: string; paths: string[] }[];
  /** Every file a pattern names, once. A file that could not be read has no bytes. */
  files: { path: string; bytes?: Uint8Array }[];
}

export const NO_DOCUMENTS: DocumentsRead = { roots: [], files: [] };

/** The segments of a relative path or pattern in the stated form, or undefined. */
function segmentsOf(value: string): string[] | undefined {
  if (value === "" || value.includes("\\") || value.includes("\0") || value.startsWith("/") || /^[A-Za-z]:/.test(value)) return undefined;
  const parts = value.split("/");
  let up = 0;
  while (parts[up] === "..") up++;
  const rest = parts.slice(up);
  if (rest.length === 0 || rest.some((p) => p === "" || p === "." || p === "..")) return undefined;
  return parts;
}

const GLOB = /[*?[\]{}]/;

/** A document's path: relative, `/` separators, leading `../` only, and no pattern characters. */
export const isDocumentPath = (value: string): boolean => segmentsOf(value) !== undefined && !GLOB.test(value);

/** A pattern in `Project.documents`. `*`, `**`, and `?` are the only pattern characters. */
export function isDocumentPattern(value: string): boolean {
  const parts = segmentsOf(value);
  return parts !== undefined && !/[[\]{}]/.test(value) && parts.every((p) => p === "**" || !p.includes("**"));
}

/** The leading segments with no pattern character: where a search for the pattern's files begins. */
export function patternBase(pattern: string): string[] {
  const parts = pattern.split("/");
  const base: string[] = [];
  // The last segment names files, so it is never part of the folder searched.
  for (const part of parts.slice(0, -1)) {
    if (GLOB.test(part)) break;
    base.push(part);
  }
  return base;
}

const escape = (text: string): string => text.replace(/[.+^$()|\\/]/g, "\\$&");

function segmentSource(segment: string): string {
  // A name that begins with `.` is matched only by a segment that begins with one.
  const lead = segment.startsWith(".") ? "" : "(?!\\.)";
  return lead + segment.split("").map((c) => (c === "*" ? "[^/]*" : c === "?" ? "[^/]" : escape(c))).join("");
}

const compiled = new Map<string, RegExp>();

/** Whether a pattern names a document's path. Both are in the stated form. */
export function patternMatches(pattern: string, path: string): boolean {
  let regex = compiled.get(pattern);
  if (!regex) {
    const parts = pattern.split("/");
    let source = "";
    parts.forEach((part, i) => {
      const last = i === parts.length - 1;
      if (part === "**") source += last ? "(?:(?!\\.)[^/]+(?:/(?!\\.)[^/]+)*)?" : "(?:(?!\\.)[^/]+/)*";
      else source += segmentSource(part) + (last ? "" : "/");
    });
    regex = new RegExp(`^${source}$`);
    compiled.set(pattern, regex);
  }
  return regex.test(path);
}

/** The patterns of a project's settings that are in the stated form. */
export const documentPatterns = (settings: unknown): string[] =>
  settings !== null && typeof settings === "object" && Array.isArray((settings as { documents?: unknown }).documents)
    ? ((settings as { documents: unknown[] }).documents).filter((p): p is string => typeof p === "string" && isDocumentPattern(p))
    : [];
