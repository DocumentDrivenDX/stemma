import type { EstimateMethod, HighlightWords, NoHighlightReason } from "../../core/src/highlight.ts";

export interface LayerGlyph { text: string; left: number; top: number; right: number; bottom: number; level: boolean }

export interface LayerRect { left: number; top: number; right: number; bottom: number }

export const ESTIMATE_BOUNDS = { like: 0.85, lead: 0.06, least: 20, context: 80, around: 0.7, settles: 0.2, most: 4_000, work: 80_000_000, candidates: 8 };

const DENIALS = ["no", "never", "neither", "without", "nt"];

export const RIGHT_TO_LEFT = /[֐-ࣿ‏‫‮⁧יִ-﷿ﹰ-ﻼ\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;

type MatchRefusal = Extract<NoHighlightReason, "scan_weak_match" | "scan_ambiguous" | "scan_context" | "scan_differs" | "scan_short" | "too_much">;

export type Estimate =
  | { method: EstimateMethod; rects: LayerRect[] }
  | { refused: MatchRefusal | Extract<NoHighlightReason, "rotated_text" | "right_to_left"> };

export const foldLetters = (text: string): string[] => [...text.normalize("NFKD").replace(/ſ/g, "s").toLowerCase()].filter((c) => /[\p{L}\p{N}]/u.test(c));

export function lineRects(glyphs: LayerGlyph[]): LayerRect[] {
  const rects: LayerRect[] = [];
  let last: LayerGlyph | undefined;
  for (const glyph of glyphs) {
    if (glyph === last) continue;
    const rect = rects.at(-1);
    if (rect && last) {
      const height = Math.min(glyph.bottom - glyph.top, last.bottom - last.top);
      const shared = Math.min(glyph.bottom, last.bottom) - Math.max(glyph.top, last.top);
      const gap = glyph.left - last.right;
      if (shared > height * 0.5 && gap > -height && gap < height * 4) {
        Object.assign(rect, {
          left: Math.min(rect.left, glyph.left), top: Math.min(rect.top, glyph.top),
          right: Math.max(rect.right, glyph.right), bottom: Math.max(rect.bottom, glyph.bottom),
        });
        last = glyph;
        continue;
      }
    }
    rects.push({ left: glyph.left, top: glyph.top, right: glyph.right, bottom: glyph.bottom });
    last = glyph;
  }
  return rects;
}

interface Found { from: number; to: number; edits: number }

function stretches(wanted: string[], page: string[]): Found[] {
  let edits = Int32Array.from({ length: wanted.length + 1 }, (_, i) => i);
  let begins = new Int32Array(wanted.length + 1);
  let nextEdits = new Int32Array(wanted.length + 1);
  let nextBegins = new Int32Array(wanted.length + 1);
  const found: Found[] = [];
  for (let at = 0; at < page.length; at++) {
    nextEdits[0] = 0;
    nextBegins[0] = at + 1;
    for (let i = 1; i <= wanted.length; i++) {
      let least = edits[i - 1]! + (wanted[i - 1] === page[at] ? 0 : 1);
      let begin = begins[i - 1]!;
      for (const [cost, from] of [[nextEdits[i - 1]! + 1, nextBegins[i - 1]!], [edits[i]! + 1, begins[i]!]] as const) {
        if (cost < least || (cost === least && from > begin)) {
          least = cost;
          begin = from;
        }
      }
      nextEdits[i] = least;
      nextBegins[i] = begin;
    }
    [edits, nextEdits] = [nextEdits, edits];
    [begins, nextBegins] = [nextBegins, begins];
    found.push({ from: begins[wanted.length]!, to: at + 1, edits: edits[wanted.length]! });
  }
  return found;
}

function alikeAt(wanted: string[], page: string[], side: "before" | "after"): number {
  if (wanted.length === 0) return 0;
  const a = side === "before" ? [...wanted].reverse() : wanted;
  const b = (side === "before" ? [...page].reverse() : page).slice(0, Math.ceil(wanted.length * 1.2));
  let row = Int32Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = new Int32Array(b.length + 1);
    next[0] = i;
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1), row[j]! + 1, next[j - 1]! + 1);
    row = next;
  }
  return Math.max(0, 1 - Math.min(...row) / a.length);
}

function telling(letters: string[]): string {
  const text = letters.join("");
  return [letters.filter((c) => /\p{N}/u.test(c)).join(""), ...DENIALS.map((word) => text.split(word).length - 1)].join(" ");
}

export function findWords(words: HighlightWords, page: string[]): { from: number; to: number } | { refused: MatchRefusal } {
  const wanted = foldLetters(words.quoted);
  if (wanted.length < ESTIMATE_BOUNDS.least) return { refused: "scan_short" };
  if (wanted.length > ESTIMATE_BOUNDS.most || wanted.length * page.length > ESTIMATE_BOUNDS.work) return { refused: "too_much" };
  const most = Math.floor(wanted.length * (1 - ESTIMATE_BOUNDS.like));
  const lead = Math.max(2, Math.ceil(wanted.length * ESTIMATE_BOUNDS.lead));
  const places: Found[] = [];
  for (const one of stretches(wanted, page).filter((f) => f.edits <= most + lead).sort((a, b) => a.edits - b.edits || a.to - b.to)) {
    if (places.some((p) => Math.min(p.to, one.to) - Math.max(p.from, one.from) > wanted.length / 2)) continue;
    places.push(one);
    if (places.length > ESTIMATE_BOUNDS.candidates) break;
  }
  const best = places[0];
  if (!best || best.edits > most) return { refused: "scan_weak_match" };
  const rivals = places.filter((p) => p.edits <= most || p.edits < best.edits + lead);
  if (rivals.length > ESTIMATE_BOUNDS.candidates) return { refused: "scan_ambiguous" };
  const before = foldLetters(words.before).slice(-ESTIMATE_BOUNDS.context);
  const after = foldLetters(words.after).slice(0, ESTIMATE_BOUNDS.context);
  const sides = [before, after].map((side) => (side.length >= ESTIMATE_BOUNDS.least ? side.length : 0));
  const weight = sides[0]! + sides[1]!;
  let chosen = best;
  if (weight === 0) {
    if (rivals.length > 1) return { refused: "scan_ambiguous" };
  } else {
    const [first, second] = rivals.map((place) => ({
      place,
      like: ((sides[0] ? sides[0] * alikeAt(before, page.slice(0, place.from), "before") : 0)
        + (sides[1] ? sides[1] * alikeAt(after, page.slice(place.to), "after") : 0)) / weight,
    })).sort((a, b) => b.like - a.like);
    if (first!.like < ESTIMATE_BOUNDS.around) return { refused: rivals.length > 1 ? "scan_ambiguous" : "scan_context" };
    if (second && first!.like - second.like < ESTIMATE_BOUNDS.settles) return { refused: "scan_ambiguous" };
    chosen = first!.place;
    if (chosen.edits > most) return { refused: "scan_ambiguous" };
  }
  return telling(page.slice(chosen.from, chosen.to)) === telling(wanted) ? chosen : { refused: "scan_differs" };
}

export function estimatePlace(layer: LayerGlyph[], from: { exact?: LayerGlyph[]; words?: HighlightWords }): Estimate {
  let chosen = from.exact;
  let method: EstimateMethod = "ocr_layer_offsets";
  if (!chosen) {
    if (!from.words) return { refused: "scan_weak_match" };
    const letters = layer.flatMap((glyph) => foldLetters(glyph.text).map((letter) => ({ letter, glyph })));
    const found = findWords(from.words, letters.map((l) => l.letter));
    if ("refused" in found) return found;
    chosen = letters.slice(found.from, found.to).map((l) => l.glyph);
    method = "ocr_layer_match";
  }
  if (chosen.length === 0) return { refused: "scan_weak_match" };
  if (chosen.some((glyph) => !glyph.level)) return { refused: "rotated_text" };
  const rects = lineRects(chosen);
  const onQuotedLine = (glyph: LayerGlyph) => rects.some((r) => Math.min(r.bottom, glyph.bottom) - Math.max(r.top, glyph.top) > (glyph.bottom - glyph.top) * 0.5);
  if (layer.some((glyph) => RIGHT_TO_LEFT.test(glyph.text) && onQuotedLine(glyph))) return { refused: "right_to_left" };
  return { method, rects };
}
