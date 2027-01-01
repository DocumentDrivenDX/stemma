import { type Block, type Corpus, decodeText, MAIN_ROLES, NOTE_ROLES, sha256 } from "@stemma/records";
import { SourceTexts, type StreamName, type TextView, unitAt } from "./matching/texts.ts";
import { anchorsOf } from "./passages.ts";
import type { SourceView } from "./source-view.ts";

const ANNOTATION = /<!--stemma:(fnref|uncertain|corrected)((?: [a-z]+="[^"<>\n]*")*)-->([^<]*)<!--\/stemma:\1-->/g;

export function partPageText(blocks: Block[], stream: StreamName): { text: string; stream: string; at: number[] } | undefined {
  const roles = stream === "main" ? MAIN_ROLES : NOTE_ROLES;
  let text = "";
  let words = "";
  const at: number[] = [];
  for (const block of blocks) {
    const streamed = roles.includes(block.role);
    if (streamed && block.role === "table") return undefined;
    const pieces: { text: string; streamed: boolean }[] = [];
    let from = 0;
    for (const match of block.content.matchAll(ANNOTATION)) {
      pieces.push({ text: block.content.slice(from, match.index), streamed: true }, { text: match[3]!, streamed: match[1] !== "fnref" });
      from = match.index + match[0].length;
    }
    pieces.push({ text: block.content.slice(from), streamed: true });
    const whole = pieces.map((p) => decodeText(p.text)).join("");
    if (whole === "") continue;
    if (text !== "") text += "\n";
    let begun = false;
    for (const piece of pieces) {
      const decoded = decodeText(piece.text);
      if (streamed && piece.streamed && decoded !== "") {
        if (!begun && words !== "") {
          words += "\n";
          at.push(-1);
        }
        begun = true;
        words += decoded;
        for (let i = 0; i < decoded.length; i++) at.push(text.length + i);
      }
      text += decoded;
    }
  }
  return { text, stream: words, at };
}

const LINE_END_HYPHEN = /[-­‐‑¬](?=[^\S\n]*(?:\n|$))/gu;
const SPLIT_AT_END = /[-­‐‑¬][^\S\n]*$/u;
const BEFORE_WORD = /^[\p{Ps}\p{Pi}"'.,;:!?]+/u;
const AFTER_WORD = /[\p{Pe}\p{Pf}"'.,;:!?]+$/u;

function splitInDoubt(words: string, from: number, to: number, exact: boolean): boolean {
  for (const { index: hyphen } of words.matchAll(LINE_END_HYPHEN)) {
    const lineStart = words.lastIndexOf("\n", hyphen) + 1;
    if (lineStart >= to) return false;
    const head = /\S*$/u.exec(words.slice(lineStart, hyphen))![0].replace(BEFORE_WORD, "");
    const broken = /[^\S\n]*(?:\n[^\S\n]*|$)/uy;
    broken.lastIndex = hyphen + 1;
    const next = hyphen + 1 + broken.exec(words)![0].length;
    const tail = /^\S*/u.exec(words.slice(next))![0].replace(AFTER_WORD, "");
    const first = hyphen - head.length;
    const end = tail === "" ? hyphen + 1 : next + tail.length;
    if (to <= first || from >= end) continue;
    if (!exact || tail === "" || from > first || to < end || /\p{N}/u.test(head + tail) || !/\p{L}\p{M}*$/u.test(head) || !/^\p{L}/u.test(tail)) return true;
  }
  return false;
}

export type TargetRanges =
  | { text_sha256: string; ranges: [number, number][]; unspaced?: true }
  | { refused: "hyphen_split"; text_sha256: string; ranges: [number, number][]; unspaced?: true }
  | { refused: "unsupported_text" | "no_segment" };

function unspace(made: { text: string; at: number[] }): { text: string; at: number[] } {
  let text = "";
  const moved: number[] = [];
  for (let i = 0; i < made.text.length; i++) {
    if (/\s/u.test(made.text[i]!)) moved.push(-1);
    else {
      moved.push(text.length);
      text += made.text[i];
    }
  }
  return { text, at: made.at.map((place) => (place < 0 ? -1 : moved[place]!)) };
}

export function targetRanges(view: TextView, index: number, stream: StreamName, start: number, end: number): TargetRanges {
  const part = view.part(index);
  if (!part) return { refused: "no_segment" };
  const made = partPageText(part.part.blocks, stream);
  const words = part.streams[stream];
  if (!made || made.stream !== words) return { refused: "unsupported_text" };
  const from = unitAt(words, start);
  const to = unitAt(words, end);
  const earlier = view.parts.slice(0, view.parts.indexOf(part)).map((p) => p.streams[stream]).filter((t) => t !== "").at(-1);
  const unspaced = part.part.blocks.some((b) => b.role === "preformatted" && b.basis === "fixed-pitch");
  const split = splitInDoubt(words, from, to, !unspaced)
    || (earlier !== undefined && SPLIT_AT_END.test(earlier) && from < /^\s*\S*/u.exec(words)![0].length);
  const held = unspaced ? unspace(made) : made;
  const ranges: [number, number][] = [];
  for (let unit = from; unit < to; unit++) {
    const place = held.at[unit]!;
    if (place < 0 || /\s/.test(words[unit]!)) continue;
    const last = ranges.at(-1);
    if (last && /^\s*$/u.test(held.text.slice(last[1], place))) last[1] = place + 1;
    else ranges.push([place, place + 1]);
  }
  if (ranges.length === 0) return { refused: "no_segment" };
  return { ...(split ? { refused: "hyphen_split" as const } : {}), text_sha256: sha256(held.text), ranges, ...(unspaced ? { unspaced: true as const } : {}) };
}

export type HighlightTargets = Record<string, Record<number, TargetRanges>>;

export function highlightTargets(corpus: Corpus, views: Record<string, SourceView>): HighlightTargets {
  const texts = new SourceTexts(corpus);
  const found: HighlightTargets = {};
  for (const [id, view] of Object.entries(views)) {
    if (view.kind !== "passage" || view.state !== "highlighted" || !view.source_text) continue;
    const record = corpus.byId.get(id)?.data;
    const text = texts.view(view.source_text.id);
    if (!record || !text) continue;
    found[id] = Object.fromEntries(anchorsOf(record).map((a) => [a.index, targetRanges(text, a.index, a.stream, a.start, a.end)]));
  }
  return found;
}
