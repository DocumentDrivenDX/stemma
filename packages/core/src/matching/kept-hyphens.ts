// The one exception to "a quotation's own hyphens are never joined" (CONTRACT-002
// D, "Quotations from a PDF chapter"; SD-015 BR-1535). A PDF does not say
// whether a hyphen at a line end belongs to the word, so takeover keeps it and
// lists the word. A quotation that holds such a word matches as printed or with
// any of those hyphens removed. Nothing else of the matching changes.
import { fold, type Folded } from "./quote-fold.ts";

const EDGES = /^[^\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu;
const HYPHEN = /[-‐‑]/gu;

const folded = (text: string): string => fold(text, "quotation").text;

export interface KeptHyphen {
  /** Where the hyphen stands in the quotation. */
  at: number;
  /** The word as listed, with `|` after this hyphen only. */
  word: string;
}

/** The hyphens of a quotation that a listed word says were kept at a line end. `words` mark each with `|` after it. */
export function keptHyphensIn(quotation: string, words: string[]): KeptHyphen[] {
  const listed = new Map<string, Set<number>>();
  for (const word of words) {
    const plain = word.replaceAll("|", "");
    const which = listed.get(plain) ?? new Set<number>();
    listed.set(plain, which);
    // Which of the word's hyphens each mark follows, counted from 0.
    word.split("|").slice(0, -1).reduce((before, piece) => {
      const count = before + (piece.match(HYPHEN)?.length ?? 0);
      which.add(count - 1);
      return count;
    }, 0);
  }
  return [...quotation.matchAll(/\S+/gu)].flatMap((token) => {
    const start = token.index + (/^[^\p{L}\p{M}\p{N}]*/u.exec(token[0])![0].length);
    const core = token[0].replace(EDGES, "");
    const which = listed.get(folded(core));
    if (!which) return [];
    return [...core.matchAll(HYPHEN)].flatMap((hyphen, n): KeptHyphen[] => {
      if (!which.has(n)) return [];
      const [head, tail] = [core.slice(0, hyphen.index + 1), core.slice(hyphen.index + 1)];
      return [{ at: start + hyphen.index, word: folded(`${head}|${tail}`) }];
    });
  });
}

/** A reading of the quotation with some of those hyphens removed, and which. */
export interface HyphenReading { quotation: string; removed: string[] }

/**
 * The readings of the quotation, with at least one kept hyphen removed, that the
 * stored text could hold. Each is found by following the text from each place
 * the quotation's first piece stands, so that many hyphens do not multiply the
 * readings tried. Whether a reading matches is for `findQuotation` to say.
 */
export function readingsWithout(stored: Folded, quotation: string, hyphens: KeptHyphen[]): HyphenReading[] {
  if (hyphens.length === 0) return [];
  const pieces = [0, ...hyphens.map((h) => h.at + 1)].map((from, i) => folded(quotation.slice(from, hyphens[i]?.at ?? quotation.length)));
  const first = pieces[0]!.trimStart();
  const found = new Map<string, HyphenReading>();
  for (let start = first === "" ? -1 : stored.text.indexOf(first); start !== -1; start = stored.text.indexOf(first, start + 1)) {
    let at = start + first.length;
    const removed: KeptHyphen[] = [];
    const follows = hyphens.every((hyphen, i) => {
      const next = i === hyphens.length - 1 ? pieces[i + 1]!.trimEnd() : pieces[i + 1]!;
      const printed = `${quotation[hyphen.at]!}${next}`;
      if (stored.text.startsWith(printed, at)) at += printed.length;
      else if (stored.text.startsWith(next, at)) {
        at += next.length;
        removed.push(hyphen);
      } else return false;
      return true;
    });
    if (!follows || removed.length === 0) continue;
    const gone = new Set(removed.map((h) => h.at));
    const reading = [...quotation].reduce((out, char) => ({ at: out.at + char.length, text: gone.has(out.at) ? out.text : out.text + char }), { at: 0, text: "" }).text;
    found.set(reading, { quotation: reading, removed: removed.map((h) => h.word) });
  }
  return [...found.values()];
}
