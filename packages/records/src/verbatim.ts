
export interface VerbatimSpan {
  start: number;
  end: number;
}

const SPACE = /\p{White_Space}/u;
const SPACES = /^\p{White_Space}+|\p{White_Space}+$/gu;
const MARK = /\p{M}/u;

interface Folded {
  text: string;
  from: number[];
  to: number[];
  first: boolean[];
}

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
