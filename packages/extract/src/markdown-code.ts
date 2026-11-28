// Code in Markdown, kept exactly under rules version 3 (CONTRACT-007 I; FR-102).
// It is set apart before anything else reads the text, so that no rule about
// comments, emphasis, links or notes touches it.

/** Starts the line that stands for a block of code. No source text holds the character. */
export const CODE_LINE = "\u0001";

export const MARKDOWN_LOST = {
  unclosed: "a code fence is never closed, so everything after it is read as code",
  listed: "indented text after a list item or a note is read as its text, not as code; code there needs fences",
  html: "preformatted text and tables written as HTML are read as ordinary text",
};

const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;
const NOTE_START = /^\[\^[^\]\s]+\]:/;
const QUOTED = /^ {0,3}>/;
const INDENT = /^(?: {4}| {0,3}\t)/;

export const CODE_SPAN = /(?<!`)(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g;

/** Where a comment opens on a line, outside its code spans. */
const commentAt = (line: string): number => line.replace(CODE_SPAN, (span) => " ".repeat(span.length)).indexOf("<!--");

/**
 * The lines of a Markdown text with its comments removed and each block of code,
 * fenced or indented, replaced by one line that names its place in `code`.
 */
export function setCodeApart(input: string[], lost: Set<string>): { lines: string[]; code: string[] } {
  const rest = [...input];
  const lines: string[] = [];
  const code: string[] = [];
  /** Whether an indented line here would belong to a list item or a note. */
  let listed = false;
  const afterBlank = () => lines.length === 0 || lines.at(-1)!.trim() === "";
  const set = (text: string) => {
    lines.push(`${CODE_LINE}${code.length}`);
    code.push(text);
  };
  for (let i = 0; i < rest.length; ) {
    const line = rest[i]!;
    const fence = /^( *)(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence && (fence[1]!.length <= 3 || listed) && !(fence[2]![0] === "`" && fence[3]!.includes("`"))) {
      const indent = fence[1]!.length;
      const close = new RegExp(`^ {0,${indent + 3}}${fence[2]![0]}{${fence[2]!.length},}[ \\t]*$`);
      const strip = new RegExp(`^ {0,${indent}}`);
      const body: string[] = [];
      for (i++; i < rest.length && !close.test(rest[i]!); i++) body.push(rest[i]!.replace(strip, ""));
      if (i === rest.length) {
        lost.add(MARKDOWN_LOST.unclosed);
        // The newline that ends the file is no line of the code.
        if (body.at(-1) === "") body.pop();
      }
      i++;
      if (indent === 0 && afterBlank()) listed = false;
      set(body.join("\n"));
      continue;
    }
    if (QUOTED.test(line)) {
      const quoted: string[] = [];
      while (i < rest.length && QUOTED.test(rest[i]!)) quoted.push(rest[i++]!.replace(/^ {0,3}> ?/, ""));
      if (afterBlank()) listed = false;
      const inner = setCodeApart(quoted, lost);
      for (const own of inner.lines) {
        if (own.startsWith(CODE_LINE)) set(inner.code[Number(own.slice(1))]!);
        else lines.push(`> ${own}`);
      }
      continue;
    }
    if (INDENT.test(line) && line.trim() !== "" && (afterBlank() || /^(?:#{1,6}\s|\u0001)/.test(lines.at(-1)!))) {
      if (!listed) {
        const body: string[] = [];
        while (i < rest.length && (rest[i]!.trim() === "" || INDENT.test(rest[i]!))) body.push(rest[i++]!.replace(INDENT, ""));
        let blank = false;
        for (; body.at(-1)?.trim() === ""; blank = true) body.pop();
        set(body.join("\n"));
        if (blank) lines.push("");
        continue;
      }
      if (!LIST_ITEM.test(line)) lost.add(MARKDOWN_LOST.listed);
    }
    const open = commentAt(line);
    if (open >= 0) {
      const closed = line.indexOf("-->", open + 4);
      if (closed >= 0) {
        rest[i] = line.slice(0, open) + line.slice(closed + 3);
        continue;
      }
      let end = i + 1;
      while (end < rest.length && !rest[end]!.includes("-->")) end++;
      if (end < rest.length) {
        rest[end] = line.slice(0, open) + rest[end]!.slice(rest[end]!.indexOf("-->") + 3);
        i = end;
        continue;
      }
    }
    if (LIST_ITEM.test(line) || NOTE_START.test(line)) listed = true;
    else if (/^\S/.test(line) && (afterBlank() || /^#{1,6}\s/.test(line))) listed = false;
    if (/^ {0,3}<(?:pre|table)[\s>]/i.test(line)) lost.add(MARKDOWN_LOST.html);
    lines.push(line);
    i++;
  }
  return { lines, code };
}
