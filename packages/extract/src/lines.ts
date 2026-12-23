import { type Converted, converterTool, textBlock, Unconvertible } from "./model.ts";

export function convertLines(bytes: Uint8Array): Converted {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Unconvertible("The file is not valid UTF-8 text.");
  }
  if (text.includes("\0")) throw new Unconvertible("The file holds a null character, so it is not a text file.");
  const changed: string[] = [];
  if (text.includes("\r\n")) changed.push("CRLF line endings are written as LF");
  text = text.replace(/\r\n/g, "\n");
  const lone = text.split("\r").length - 1;
  const plain = text.replace(/[\u0000-\u0008\u000b\u000d-\u001f\u007f﻿]/g, " ");
  if (plain !== text) changed.push("control characters other than tabs and form feeds are written as spaces");
  if (!/\S/u.test(plain)) throw new Unconvertible("There is no machine-readable text: it is empty or only white space.");
  const lines = plain.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const blank = (line: string) => /^[ \t]*$/.test(line);
  const first = lines.findIndex((l) => !blank(l));
  const last = lines.findLastIndex((l) => !blank(l));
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
