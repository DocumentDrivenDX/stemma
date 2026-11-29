// Layout rules of CONTRACT-007 I that read a PDF page's lines, shared by the
// source converter (packages/extract) and the PDF manuscript reader
// (packages/intake, CONTRACT-003 I). They are pure, and a change to one changes
// both readings: a converter rules version and a layout profile version.
// tests/pdf-rules-pinned.test.ts pins what the converter's current version gives.

/** One piece of text with its place: x and y of its baseline start, its width, and its size. */
export interface PdfItem { text: string; x: number; y: number; width: number; size: number }

export interface PdfLine { items: PdfItem[]; text: string }

export const PDF_RULES = {
  edge_lines: 2, recurring_pages: 3, head_letters: 4, column_lines: 5, heading_ratio: 1.2, heading_characters: 120,
  note_ratio: 0.92, marker_ratio: 0.8,
};

export const edgeLettersOf = (text: string): string => text.normalize("NFKD").replace(/[^\p{L}]/gu, "").toLowerCase();

/** The positions of the first two and last two lines of a page. */
export const edgesOf = (lines: PdfLine[]): number[] => {
  const n = PDF_RULES.edge_lines;
  return lines.map((_, i) => i).filter((i) => i < n || i >= lines.length - n);
};

/** Letters-only forms of edge lines that recur on at least three pages: running heads and feet. */
export function recurringHeads(pages: PdfLine[][]): Set<string> {
  const seen = new Map<string, number>();
  for (const lines of pages) {
    for (const key of new Set(edgesOf(lines).map((i) => edgeLettersOf(lines[i]!.text)))) {
      if (key.length >= PDF_RULES.head_letters) seen.set(key, (seen.get(key) ?? 0) + 1);
    }
  }
  return new Set([...seen].filter(([, n]) => n >= PDF_RULES.recurring_pages).map(([key]) => key));
}

/** The size that most characters are set in. */
export function bodySize(pages: PdfLine[][]): number {
  const weight = new Map<number, number>();
  for (const lines of pages) {
    for (const item of lines.flatMap((l) => l.items)) {
      const size = Math.round(item.size * 10) / 10;
      weight.set(size, (weight.get(size) ?? 0) + item.text.length);
    }
  }
  return [...weight].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 0;
}

/** A line's size: that of its longest piece. */
export const lineSize = (line: PdfLine): number => {
  const longest = [...line.items].sort((a, b) => b.text.length - a.text.length)[0];
  return longest?.size ?? 0;
};

/** What a footnote marker may be. */
export const NOTE_MARKER = /^(\d{1,3}|[*†‡§])$/;

/** Whether the piece at `at` is small and raised in its line, whatever it says and wherever it stands. */
export function isRaised(line: PdfLine, at: number): boolean {
  const size = lineSize(line);
  const main = line.items.find((i) => i.size === size);
  const item = line.items[at];
  return main !== undefined && item !== undefined && item.size <= size * PDF_RULES.marker_ratio && item.y > main.y + size * 0.15;
}

/** A small, raised marker inside a line of larger text. */
export function raisedMarkers(line: PdfLine, form: RegExp = NOTE_MARKER): { at: number; label: string }[] {
  return line.items.flatMap((item, at) =>
    at > 0 && isRaised(line, at) && form.test(item.text.trim()) ? [{ at, label: item.text.trim() }] : []);
}

export interface RaisedMarker { line: number; at: number; label: string }

export interface FootnotePairs {
  /** For each line that belongs to a paired footnote, by its position, the note's marker. */
  notes: Map<number, string>;
  /** The lines that start a paired footnote. */
  starts: Set<number>;
  /** The paired markers in the text, in order. */
  markers: RaisedMarker[];
  /** The position of the first line of the smaller lines at the foot of the page. */
  foot: number;
}

/**
 * Footnotes of one page: assigned only where a raised marker and a small line at
 * the foot begin with the same marker. `size` is the body size. `begins` says
 * whether a foot line begins with a marker.
 */
export function pairFootnotes(
  lines: PdfLine[], size: number,
  begins: (line: PdfLine, label: string) => boolean = (line, label) => line.text.trimStart().startsWith(label),
): FootnotePairs {
  let foot = lines.length;
  while (foot > 0 && lineSize(lines[foot - 1]!) <= size * PDF_RULES.note_ratio) foot--;
  const found: FootnotePairs = { notes: new Map(), starts: new Set(), markers: [], foot };
  const raised = lines.flatMap((line, i) => raisedMarkers(line).map((m) => ({ ...m, line: i })));
  // A label raised more than once on the page may be an exponent or a repeated reference: it is not paired.
  const candidates = raised.filter((c) => raised.filter((o) => o.label === c.label).length === 1);
  if (candidates.length === 0) return found;
  const paired = new Set<string>();
  let current: string | undefined;
  for (let i = foot; i < lines.length; i++) {
    const start = candidates.find((c) => !paired.has(c.label) && c.line < foot && begins(lines[i]!, c.label));
    if (start) {
      current = start.label;
      paired.add(current);
      found.starts.add(i);
    }
    if (current !== undefined) found.notes.set(i, current);
  }
  found.markers = candidates.filter((c) => paired.has(c.label) && !found.notes.has(c.line));
  return found;
}

const inked = (line: PdfLine) => line.items.filter((i) => i.text.trim() !== "");

/** Two columns only when no line crosses the gutter and each side holds enough lines. */
export function columnsOf(lines: PdfLine[], width: number): "1" | "2" | "undetermined" {
  const span = (line: PdfLine) => ({
    left: Math.min(...inked(line).map((i) => i.x)), right: Math.max(...inked(line).map((i) => i.x + i.width)),
  });
  let left = 0;
  let right = 0;
  let crossing = 0;
  for (const line of lines) {
    const { left: from, right: to } = span(line);
    if (to <= width * 0.52) left++;
    else if (from >= width * 0.48) right++;
    else crossing++;
  }
  if (crossing === 0 && left >= PDF_RULES.column_lines && right >= PDF_RULES.column_lines) return "2";
  // Lines with a wide gap at the middle may be two columns the file wrote side by side: no claim is made.
  // The reader fills a gap with a wide space of its own, so only pieces with ink are measured.
  const gapped = lines.filter((line) => inked(line).sort((a, b) => a.x - b.x).some((item, i, all) => {
    const next = all[i + 1];
    return next !== undefined && next.x - (item.x + item.width) > width * 0.04 && item.x + item.width < width * 0.52 && next.x > width * 0.48;
  })).length;
  if (gapped >= PDF_RULES.column_lines) return "undetermined";
  return lines.length >= PDF_RULES.column_lines && crossing >= lines.length * 0.8 ? "1" : "undetermined";
}

/** Which of two columns a line is in. */
export const columnSide = (line: PdfLine, width: number): "1" | "2" =>
  (Math.min(...line.items.map((i) => i.x)) < width * 0.48 ? "1" : "2");
