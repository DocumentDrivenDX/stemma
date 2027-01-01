
export interface DocumentsRead {
  roots: { pattern: string; paths: string[] }[];
  files: { path: string; bytes?: Uint8Array }[];
}

export const NO_DOCUMENTS: DocumentsRead = { roots: [], files: [] };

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

export const isDocumentPath = (value: string): boolean => segmentsOf(value) !== undefined && !GLOB.test(value);

export function isDocumentPattern(value: string): boolean {
  const parts = segmentsOf(value);
  return parts !== undefined && !/[[\]{}]/.test(value) && parts.every((p) => p === "**" || !p.includes("**"));
}

export function patternBase(pattern: string): string[] {
  const parts = pattern.split("/");
  const base: string[] = [];
  for (const part of parts.slice(0, -1)) {
    if (GLOB.test(part)) break;
    base.push(part);
  }
  return base;
}

const escape = (text: string): string => text.replace(/[.+^$()|\\/]/g, "\\$&");

function segmentSource(segment: string): string {
  const lead = segment.startsWith(".") ? "" : "(?!\\.)";
  return lead + segment.split("").map((c) => (c === "*" ? "[^/]*" : c === "?" ? "[^/]" : escape(c))).join("");
}

const compiled = new Map<string, RegExp>();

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

export const documentPatterns = (settings: unknown): string[] =>
  settings !== null && typeof settings === "object" && Array.isArray((settings as { documents?: unknown }).documents)
    ? ((settings as { documents: unknown[] }).documents).filter((p): p is string => typeof p === "string" && isDocumentPattern(p))
    : [];
