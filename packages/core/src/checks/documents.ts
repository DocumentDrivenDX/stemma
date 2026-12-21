// `document.sentence` (CONTRACT-002 C, ADR-013): citation records that bind a
// sentence of a document outside the manuscript. The document is only read:
// whether it still holds the sentence, and whether words the sentence quotes
// are in a passage it cites. The citations themselves are checked as recorded
// by the other checks (cited.ts).
import { compareCodePoints, type Corpus, decodeUtf8, idOf, isObject, type LoadedFile, normalizeSentence, patternMatches } from "@stemma/records";
import { doubleQuotes } from "@stemma/manuscript";
import { result } from "../findings.ts";
import type { Evidence, Result } from "../report.ts";
import { active } from "./bibliography.ts";
import { itemOf } from "./records.ts";
import { once } from "../corpus-index.ts";
import { findQuotation, fold } from "../matching/quote-fold.ts";

const CHECK = "document.sentence";

/** One block of a document's text, with the line it begins on. */
export interface DocumentBlock { line: number; text: string }

/** Curly quotation marks read as straight ones, so that a sentence typed either way is found. */
const plainQuotes = (text: string): string => text.replace(/[‘’‚‛]/g, "'").replace(/[“”„‟]/g, '"');

/** One line of Markdown without its inline marks (CONTRACT-001 G, "Documents outside the manuscript"). */
function inlineText(line: string): string {
  return line
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\^[^\]]+\]/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/<(https?:\/\/[^>\s]+)>/g, "$1")
    .replace(/<\/?[A-Za-z][^>]*>/g, "")
    .replace(/`+([^`]*)`+/g, "$1")
    .replace(/\*+|~~/g, "")
    .replace(/(^|[^\p{L}\p{N}])_+|_+(?=[^\p{L}\p{N}]|$)/gu, "$1")
    .replace(/\\([\\`*_{}[\]()#+\-.!|"'<>~])/g, "$1");
}

/**
 * The blocks of a Markdown document's text, as a sentence is looked for in it:
 * front matter, HTML comments, code blocks, and reference definitions left out,
 * and the marks of headings, lists, block quotes, tables, and emphasis removed.
 * Each paragraph, heading, list item, and table row is one block.
 */
export function documentBlocks(source: string): DocumentBlock[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  let start = 0;
  if (lines[0] === "---") {
    const end = lines.findIndex((l, i) => i > 0 && (l === "---" || l === "..."));
    if (end > 0) start = end + 1;
  }
  const blocks: DocumentBlock[] = [];
  let current: DocumentBlock | undefined;
  const close = () => {
    if (current) {
      const text = normalizeSentence(current.text);
      if (text !== "") blocks.push({ line: current.line, text });
    }
    current = undefined;
  };
  let fence: string | undefined;
  let comment = false;
  for (let i = start; i < lines.length; i++) {
    let line = lines[i]!;
    if (fence !== undefined) {
      if (line.trim().startsWith(fence)) fence = undefined;
      continue;
    }
    if (comment) {
      const end = line.indexOf("-->");
      if (end === -1) continue;
      comment = false;
      line = line.slice(end + 3);
    }
    line = line.replace(/<!--.*?-->/g, "");
    const open = line.indexOf("<!--");
    if (open !== -1) {
      comment = true;
      line = line.slice(0, open);
    }
    const fenced = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenced) {
      close();
      fence = fenced[1]!;
      continue;
    }
    // Block quote marks, then what they hold.
    let body = line.replace(/^\s*(?:>\s?)+/, "");
    if (body.trim() === "" || /^\s*\[[^\]]+\]:\s/.test(body)) {
      close();
      continue;
    }
    // A table's delimiter row holds no text; each other row is a block.
    if (/^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(body)) {
      close();
      continue;
    }
    const row = /^\s*\|/.test(body);
    const heading = /^\s{0,3}#{1,6}(?:\s|$)/.test(body);
    const item = /^\s*(?:[-*+]|\d{1,9}[.)])\s+/.test(body);
    if (/^\s{0,3}(?:[-*_]\s*){3,}$/.test(body)) {
      close();
      continue;
    }
    if (row || heading || item) close();
    if (row) body = body.replace(/^\s*\|/, "").replace(/\|\s*$/, "").replace(/(?<!\\)\|/g, " ");
    if (heading) body = body.replace(/^\s{0,3}#{1,6}\s*/, "").replace(/\s+#+\s*$/, "");
    if (item) body = body.replace(/^\s*(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?/, "");
    const text = plainQuotes(inlineText(body));
    if (current) current.text += ` ${text}`;
    else current = { line: i + 1, text };
    if (row || heading) close();
  }
  close();
  return blocks;
}

/** The citation records in effect that name a document. */
export const documentCitations = (corpus: Corpus): LoadedFile[] =>
  active(corpus, "citation").filter((c) => typeof c.data!.document === "string");

const at = (name: string, value: string): Evidence => ({ name, class: "location", value });
const meta = (name: string, value: string): Evidence => ({ name, class: "metadata", value });

/** The double-quoted stretches of a sentence, without their marks; a stretch inside another is part of it. */
function quotedIn(sentence: string): string[] {
  const { pairs } = doubleQuotes(sentence);
  const outer = pairs.filter((p) => !pairs.some((q) => q !== p && q.start <= p.start && q.end >= p.end));
  return outer.map((p) => sentence.slice(p.start + 1, p.end - 1).trim()).filter((q) => q !== "");
}

/** Where a citation record's sentence is in its document, or why it is not found. */
export type Placement =
  | { state: "found"; path: string; line: number }
  | { state: "stale" | "document_unread" | "document_not_in_roots"; path: string };

/** Each citation record in effect that names a document, by ID, with where its sentence is. */
export const documentPlacements = (corpus: Corpus): Map<string, Placement> => once(corpus, "document placements", () => {
  const out = new Map<string, Placement>();
  const citations = documentCitations(corpus);
  if (citations.length === 0) return out;
  const { roots, files } = corpus.documents();
  const bytesOf = new Map(files.map((f) => [f.path, f.bytes]));
  const blocksOf = new Map<string, DocumentBlock[] | undefined>();
  const read = (path: string): DocumentBlock[] | undefined => {
    if (!blocksOf.has(path)) {
      const bytes = bytesOf.get(path);
      let blocks: DocumentBlock[] | undefined;
      try {
        blocks = bytes ? documentBlocks(decodeUtf8(bytes)) : undefined;
      } catch {
        blocks = undefined;
      }
      blocksOf.set(path, blocks);
    }
    return blocksOf.get(path);
  };
  for (const citation of citations) {
    const data = citation.data!;
    const path = String(data.document);
    const sentence = sentenceOf(citation);
    let placed: Placement;
    if (!roots.some((r) => patternMatches(r.pattern, path))) placed = { state: "document_not_in_roots", path };
    else {
      const blocks = read(path);
      const wanted = plainQuotes(sentence);
      const block = blocks && sentence !== "" ? blocks.find((b) => b.text.includes(wanted)) : undefined;
      placed = !blocks ? { state: "document_unread", path } : block ? { state: "found", path, line: block.line } : { state: "stale", path };
    }
    out.set(idOf(citation)!, placed);
  }
  return out;
});

const sentenceOf = (citation: LoadedFile): string => {
  const { sentence } = citation.data!;
  return isObject(sentence) && typeof sentence.text === "string" ? sentence.text : "";
};

export function documentResults(corpus: Corpus): Result[] {
  // Before any citation names a document, an empty pattern has kept nothing from being checked yet: it says so.
  const reason = documentCitations(corpus).length === 0 ? "root_matches_nothing_yet" : "root_matches_nothing";
  const out: Result[] = corpus.documents().roots.filter((r) => r.paths.length === 0).map((r) => result({
    check: CHECK, outcome: "unverifiable", reason, subject: "stemma.json", locus: `documents#${r.pattern}`,
    evidence: [at("pattern", r.pattern), meta("relative_to", "the folder that holds stemma.json")],
  }));
  const placements = documentPlacements(corpus);
  // The citations of one sentence of one document are checked together for what it quotes.
  const together = new Map<string, { path: string; sentence: string; line: number; citations: LoadedFile[] }>();
  for (const citation of documentCitations(corpus)) {
    const id = idOf(citation)!;
    const placed = placements.get(id)!;
    const sentence = sentenceOf(citation);
    const { sentence: bound } = citation.data!;
    const base = {
      check: CHECK, subject: id, locus: `${id}#document`, item: itemOf(citation),
      ...(isObject(bound) && typeof bound.sha256 === "string" ? { sentence: { text: sentence, sha256: bound.sha256 } } : {}),
    };
    const where = [at("document", placed.path), at("citation_file", citation.path)];
    const shown: Evidence = { name: "sentence", class: "manuscript", value: sentence };
    if (placed.state === "stale") {
      out.push(result({ ...base, outcome: "fail", reason: "sentence_stale", keyedFrom: [sentence], evidence: [...where, shown] }));
      continue;
    }
    if (placed.state !== "found") {
      out.push(result({ ...base, outcome: "unverifiable", reason: placed.state, evidence: where }));
      continue;
    }
    out.push(result({ ...base, outcome: "pass", evidence: [at("document_position", `${placed.path}, line ${placed.line}`), where[1]!, shown] }));
    const key = JSON.stringify([placed.path, sentence]);
    const group = together.get(key) ?? { path: placed.path, sentence, line: placed.line, citations: [] };
    group.citations.push(citation);
    together.set(key, group);
  }

  for (const { path, sentence, line, citations: group } of together.values()) {
    const sorted = [...group].sort((a, b) => compareCodePoints(idOf(a)!, idOf(b)!));
    const first = sorted[0]!;
    const quotations = sorted.flatMap((c) => (typeof c.data!.quotation === "string" ? [c.data!.quotation] : []));
    quotedIn(sentence).forEach((words, n) => {
      const found = quotations.some((q) => findQuotation(fold(q, "stored"), words) !== undefined);
      out.push(result({
        check: CHECK, outcome: found ? "pass" : "fail", ...(found ? {} : { reason: "quotation_not_cited" }),
        subject: idOf(first)!, locus: `${idOf(first)!}#document#quotation#${n}`, item: itemOf(first), keyedFrom: [words],
        evidence: [at("document_position", `${path}, line ${line}`), { name: "cited_text", class: "manuscript", value: words },
          meta("citations", sorted.map((c) => idOf(c)!).join(" ")),
          ...(quotations.length === 0 ? [meta("problem", "none of the sentence's citations carries a quotation")] : [])],
      }));
    });
  }
  return out;
}
