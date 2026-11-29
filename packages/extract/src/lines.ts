// A file from a code repository, kept line for line (FR-100; CONTRACT-007 I,
// "Repository files"). Nothing in it is read as markup, taken out or run, so a
// Markdown or HTML file is kept as its lines like any other. These lines are the
// same under every version of the other converters' rules.
import { type Converted, converterTool, textBlock, Unconvertible } from "./model.ts";

export function convertLines(bytes: Uint8Array): Converted {
  let text: string;
  try {
    // The decoder itself leaves out a byte-order mark at the start.
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Unconvertible("The file is not valid UTF-8 text.");
  }
  if (text.includes("\0")) throw new Unconvertible("The file holds a null character, so it is not a text file.");
  const changed: string[] = [];
  if (text.includes("\r\n")) changed.push("CRLF line endings are written as LF");
  text = text.replace(/\r\n/g, "\n");
  // A line ends at a line feed only, as git numbers lines. A file that ends its lines otherwise is said, not left to be found.
  const lone = text.split("\r").length - 1;
  const plain = text.replace(/[\u0000-\u0008\u000b\u000d-\u001f\u007f﻿]/g, " ");
  if (plain !== text) changed.push("control characters other than tabs and form feeds are written as spaces");
  if (!/\S/u.test(plain)) throw new Unconvertible("There is no machine-readable text: it is empty or only white space.");
  const lines = plain.split("\n");
  // The newline that ends the last line starts no line of its own.
  if (lines.at(-1) === "") lines.pop();
  const blank = (line: string) => /^[ \t]*$/.test(line);
  const first = lines.findIndex((l) => !blank(l));
  const last = lines.findLastIndex((l) => !blank(l));
  // Blank lines at a block's edges are no part of it (CONTRACT-007 E), so the number of the first line kept is recorded.
  return {
    paged: false, coverage: "all", identity: {}, method: "born_text", tools: [converterTool],
    notes: [
      `A file from a code repository, kept line for line. It has ${lines.length} line(s)${first > 0 || last < lines.length - 1 ? `, and the text holds lines ${first + 1} to ${last + 1}: the lines before and after them are blank` : ""}.`,
      ...(changed.length > 0 ? [`Not kept as the file holds it: ${changed.join("; ")}.`] : []),
      ...(lone > 0 ? [`The file has ${lone} carriage return(s) with no line feed after them. Each is written as a space and ends no line, so what an editor may show as separate lines${
        text.includes("\n") ? "" : ", here the whole file, as in a classic Mac file,"} is one line here. Check line numbers against this text before citing by line.`] : []),
    ],
    parts: [{
      index: 0, label: { status: "unpaged" }, columns: "1", undetermined: [], first_line: first + 1,
      blocks: [textBlock("preformatted", lines.slice(first, last + 1).join("\n"), { basis: "boundary-mark" })],
    }],
  };
}
