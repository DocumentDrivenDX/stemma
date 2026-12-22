// and the limits on untrusted input (CONTRACT-003 B, C, G; SD-003).

export type LegacyFormat = "csl_json" | "biblatex" | "ris";

/** Raised when a codec's mapping or preserved form changes (CONTRACT-003, Versioning). */
export const CODEC_VERSION = "1";

export interface Limits {
  fileBytes: number;
  entries: number;
  depth: number;
  fieldBytes: number;
  expandedUnits: number;
  faults: number;
}

export const LEGACY_LIMITS: Readonly<Limits> = {
  fileBytes: 100 * 1024 * 1024,
  entries: 100_000,
  depth: 64,
  fieldBytes: 1024 * 1024,
  expandedUnits: 100 * 1024 * 1024,
  faults: 100,
};

export interface ParsedField {
  name: string;
  value: string;
  encoding: "text" | "json" | "tex" | "raw";
  line: number;
}

export interface ParsedEntry {
  ordinal: number;
  line: number;
  key?: string;
  type?: string;
  text: string;
  fields: ParsedField[];
}

export interface ParsedBlock {
  kind: "comment" | "preamble" | "string_definition" | "header" | "other";
  text: string;
  name?: string;
}

export interface Issue {
  code: string;
  line: number;
  entry?: string;
  name?: string;
  detail: string;
}

export interface Parsed {
  entries: ParsedEntry[];
  blocks: ParsedBlock[];
  faults: Issue[];
  notes: Issue[];
  seen: number;
  variant?: string;
}

export class LimitExceeded extends Error {
  constructor(readonly limit: keyof Limits, readonly line: number) {
    super(`input_limit: ${limit} at line ${line}`);
  }
}

export const emptyParsed = (): Parsed => ({ entries: [], blocks: [], faults: [], notes: [], seen: 0 });

export function lineFinder(text: string): (offset: number) => number {
  const starts = [0];
  const end = /\r\n|\r|\n/g;
  for (let m = end.exec(text); m; m = end.exec(text)) starts.push(m.index + m[0].length);
  return (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle]! <= offset) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  };
}

const POSIX_PATH = /(?:^|[:;{="])[ \t]*(?:file:\/\/|~\/|\/(?:Users|home|Volumes|private|var|tmp|mnt|media)\/)/;
const DRIVE_PATH = /(?:^|[:;{="])[ \t]*[A-Za-z]\\{0,2}:(?:\\{1,4}(?=[^\\])|\/(?!\/))/;
export const looksLocal = (value: string): boolean => POSIX_PATH.test(value) || DRIVE_PATH.test(value);

export const tooLong = (value: string, limits: Limits): boolean =>
  value.length > limits.fieldBytes || (value.length * 3 > limits.fieldBytes && Buffer.byteLength(value) > limits.fieldBytes);

export function checkField(value: string, line: number, limits: Limits): void {
  if (tooLong(value, limits)) throw new LimitExceeded("fieldBytes", line);
}

export function decodeText(bytes: Uint8Array): { text: string } | { badLine: number } {
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  try {
    const text = decoder.decode(bytes);
    return { text: text.charCodeAt(0) === 0xfeff ? text.slice(1) : text };
  } catch {
    let line = 1;
    let start = 0;
    for (let i = 0; i <= bytes.length; i++) {
      if (i < bytes.length && bytes[i] !== 10) continue;
      try {
        decoder.decode(bytes.subarray(start, i));
      } catch {
        return { badLine: line };
      }
      start = i + 1;
      line++;
    }
    return { badLine: line };
  }
}
