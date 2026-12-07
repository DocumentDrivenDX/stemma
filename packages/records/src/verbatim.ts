// Where words copied from a text stand in it. Two differences that a person or
// a model copying the words cannot see are allowed, and nothing else:
//   - a run of white space of any kind (a no-break, thin, figure or ideographic
//     space, a tab, a line break) against any other run of white space
//   - two Unicode spellings of the same characters (canonical equivalence)
// Punctuation, quotation marks, letters and case must be the same.

export interface VerbatimSpan {
  /** Offsets in the text (UTF-16 units). `text.slice(start, end)` is the words as the text writes them. */
  start: number;
  end: number;
}

const SPACE = /\p{White_Space}/u;
const SPACES = /^\p{White_Space}+|\p{White_Space}+$/gu;
const MARK = /\p{M}/u;

interface Folded {
  text: string;
  /** For each unit of `text`, the span of the original it came from. */
  from: number[];
  to: number[];
  /** Whether the unit begins that span: a match may start here, or end just before it. */
  first: boolean[];
}

/** Each run of white space as one space; each character with its marks in its composed (NFC) spelling. */
function fold(original: string): Folded {
  const out: string[] = [];
  const from: number[] = [];
  const to: number[] = [];
  const first: boolean[] = [];
  const push = (text: string, start: number, end: number) => {
    for (let k = 0; k < text.length; k++) {
      out.push(text[k]!);
      from.push(start);
      to.push(end);
      first.push(k === 0);
    }
  };
  for (let i = 0; i < original.length; ) {
    if (SPACE.test(original[i]!)) {
      let end = i + 1;
      while (end < original.length && SPACE.test(original[end]!)) end++;
      push(" ", i, end);
      i = end;
      continue;
    }
    // One character with the marks that follow it, so a mark never stands apart from its letter.
    let end = i + String.fromCodePoint(original.codePointAt(i)!).length;
    while (end < original.length) {
      const next = String.fromCodePoint(original.codePointAt(end)!);
      if (!MARK.test(next)) break;
      end += next.length;
    }
    push(original.slice(i, end).normalize("NFC"), i, end);
    i = end;
  }
  return { text: out.join(""), from, to, first };
}

/**
 * Where `words` stand in `text`, allowing only differences of white space and
 * of Unicode spelling; undefined when they do not. Words found exactly are
 * found where they first stand. White space at the ends of `words` is not
 * looked for, and a match never begins or ends inside a character.
 */
export function findVerbatim(text: string, words: string): VerbatimSpan | undefined {
  const exact = text.indexOf(words);
  if (exact !== -1 && words !== "") return { start: exact, end: exact + words.length };
  const sought = fold(words.replace(SPACES, "")).text;
  if (sought === "") return undefined;
  const hay = fold(text);
  for (let at = hay.text.indexOf(sought); at !== -1; at = hay.text.indexOf(sought, at + 1)) {
    const after = at + sought.length;
    if (hay.first[at] && (after === hay.text.length || hay.first[after])) return { start: hay.from[at]!, end: hay.to[after - 1]! };
  }
  return undefined;
}
