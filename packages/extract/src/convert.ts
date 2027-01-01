import { convertDocx } from "./docx.ts";
import { convertEpub } from "./epub.ts";
import { convertHtml } from "./html.ts";
import { type Converted, type ConvertedPart, Unconvertible } from "./model.ts";
import { removals, removeStamps, type StampRule } from "./stamps.ts";
import { convertMarkdown, convertText } from "./text.ts";

export { convertPdf, PDF_RULES } from "./pdf-structure.ts";
export { convertDocx, convertEpub, convertHtml, convertMarkdown, convertText };
export { convertLines } from "./lines.ts";

const decode = (bytes: Uint8Array): string => {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Unconvertible("The file is not valid UTF-8 text.");
  }
};

export function withoutStamps(converted: Converted): Converted {
  const parts = converted.parts.map((part): ConvertedPart => {
    const rules: StampRule[] = [];
    const blocks = part.blocks.flatMap((b) => {
      const cleaned = removeStamps(b.content);
      if (cleaned.rules.length === 0) return [b];
      rules.push(...cleaned.rules);
      const content = cleaned.text.replace(/^\s*\n|\n\s*$/g, "");
      return content.trim() === "" ? [] : [{ ...b, content }];
    });
    return rules.length === 0 ? part : { ...part, blocks, removed: removals(rules) };
  });
  return { ...converted, parts };
}

export function convertMarkupOrText(bytes: Uint8Array, mediaType: string, version?: string): Converted {
  return withoutStamps(converted(bytes, mediaType, version));
}

function converted(bytes: Uint8Array, mediaType: string, version?: string): Converted {
  switch (mediaType) {
    case "text/plain": return convertText(decode(bytes));
    case "text/markdown": return convertMarkdown(decode(bytes), version);
    case "text/html":
    case "application/xhtml+xml": return convertHtml(decode(bytes), version);
    case "application/epub+zip": return convertEpub(bytes);
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document": return convertDocx(bytes, version);
    default: throw new Unconvertible(`No converter reads ${mediaType}. A page image's text must come as a transcription.`);
  }
}
