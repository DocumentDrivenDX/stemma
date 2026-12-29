import { type Captured, type Cluster, containerOf, formatCitations, type Formatted, problemWords, sourceByKey, type TextVersion, versionOfText } from "@stemma/cite";
import { keepsLayout, layoutAt, type LayoutPiece, placeLink, preformatted, quotationRuns, recordedLayout, runInQuotation, SourceTexts, textAt, type TextView, unitAt } from "@stemma/core";
import { type Corpus, isLocalPath, isObject, isRetired, joinPlaces, type JsonObject, versionWords } from "@stemma/records";
import { blockPlain, literal, mapBlock, markdownBlock, markdownLimits, type QuoteBlock, quoteBlocks, type Segment as QuotedSegment, typstBlock, typstLimits, typstTable } from "./blocks.ts";

export class ReportError extends Error {}

export interface QuotationSpec {
  id: string;
  cites: string;
  passages: { passage: string; join?: string; join_note?: string }[];
  note?: boolean;
  corrections?: { was: string; now: string; by: string; basis: string }[];
  italic?: string[];
  keep_hyphens?: string[];
  checked?: string;
}
export interface ReportSpec {
  manuscript: string;
  version?: string;
  quotations: QuotationSpec[];
  verification?: { preamble?: string[] };
}

export interface Rendered {
  id: string; cites: string; text: string; locator: string;
  label: string; joined: string[]; spec: QuotationSpec;
  provenance: { passage: string; address: string; labelBasis: string[] }[];
  links?: string[];
  uncompared?: true;
  captured?: Captured;
  untraced?: string[];
  versionsDiffer?: string[];
  versionWithheld?: true;
  blocks?: QuoteBlock[];
  layoutLost?: string[];
}

const INDENT_NOT_KEPT = "the passage starts after the indent of its first line, so that indent is missing from the block: capture the lines again";
const LAYOUT_UNKNOWN = "its source text is not held here and its passage record does not say whether the words are preformatted text or a table, so they are printed as running text, which may not be their layout";
const ITALIC_NOT_SET = "italics are not set within preformatted text or a table";

function indentLeftOut(view: TextView, passage: JsonObject, layout: LayoutPiece[], exact: string): boolean {
  const first = (passage.anchor as JsonObject[])[0]!;
  if (layout[0]?.role !== "preformatted" || layout[0].start !== 0 || first.stream !== "main" || !exact.trim().includes("\n")) return false;
  const span = view.streams.main.spans.find((s) => s.index === Number(first.index))!;
  const at = span.start + unitAt(view.part(Number(first.index))!.streams.main, Number(first.start));
  const holder = preformatted(view).find((r) => r.start <= at && at < r.end);
  if (!holder) return false;
  const before = view.streams.main.text.slice(Math.max(holder.start, view.streams.main.text.lastIndexOf("\n", at - 1) + 1), at);
  return /^[ \t]+$/.test(before);
}
export interface Note { number: number; clusters: Cluster[]; passages: string[]; inline: string[]; comment?: string; text: string }

const codeSpan = (ticks: string): string => {
  const close = `(?<!\`)\\k<${ticks}>(?!\`)`;
  return `(?<!\`)(?<${ticks}>\`+)(?!\`)(?:(?!${close})[^\\u0002])+${close}`;
};
const ESCAPED = /\\(?<escaped>[!-/:-@[-`{-~])/.source;
const CODE_OR_ESCAPED = new RegExp(`${ESCAPED}|${codeSpan("ticks")}`, "g");
const FENCE = /(?:^|(?<=\[\^[A-Za-z0-9,-]*\|)) {0,3}(?<fence>`{3,}|~{3,})(?![`~])[^`\n]*\n(?:[^\n]*\n)*? {0,3}\k<fence>[`~]*[ \t]*(?:$|(?=\]))/gm;
const MARKERS = /\{\{q:(?<quotation>[A-Za-z0-9-]+)\}\}|\[\^(?<ids>[A-Za-z0-9,-]*)(?:\|(?<comment>(?:[^\]{]|\{\{q:[A-Za-z0-9-]+\}\})*))?\]/g;

const HEADING = /^#{1,3} /;
const BULLET = /^(\s*)[-*+]\s+(?=\S)/;
const BREAK = /^\s*([-*+])(?:\s*\1)+\s*$/;
const NUMBERED = /^\s*(\d+)[.)]\s/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

const isBullet = (line: string): boolean => BULLET.test(line) && !BREAK.test(line);
const rowCells = (line: string): string[] => line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll("\\|", "|"));

interface MarkdownBlock { kind: "heading" | "table" | "bullet" | "numbered" | "text"; lines: string[] }

function markdownBlocks(text: string): MarkdownBlock[] {
  const lines = text.split("\n");
  const blocks: MarkdownBlock[] = [];
  const opensTable = (i: number) => lines[i]!.includes("|") && lines[i + 1]?.includes("|") === true
    && TABLE_RULE.test(lines[i + 1]!) && rowCells(lines[i]!).length === rowCells(lines[i + 1]!).length;
  const opens = (i: number, last?: MarkdownBlock): MarkdownBlock["kind"] | undefined => {
    const line = lines[i]!;
    if (last?.kind === "table" && last.lines.length === 1) return undefined;
    if (HEADING.test(line)) return "heading";
    if (last?.kind === "table" && line.includes("|") && !isBullet(line)) return undefined;
    if (opensTable(i)) return "table";
    if (isBullet(line)) return "bullet";
    const number = NUMBERED.exec(line)?.[1];
    if (number !== undefined && (last?.kind !== "text" || number === "1")) return "numbered";
    return !last || last.kind === "heading" || last.kind === "table" || (last.kind === "bullet" && BREAK.test(line)) ? "text" : undefined;
  };
  lines.forEach((line, i) => {
    const kind = opens(i, blocks.at(-1));
    if (kind) blocks.push({ kind, lines: [line] });
    else blocks.at(-1)!.lines.push(line);
  });
  return blocks;
}

const hide = (text: string): string => text.replace(/[^\n]/g, "\u0002");
const hideFences = (text: string): string => text.replace(FENCE, hide);
const hideCode = (text: string): string => markdownBlocks(hideFences(text))
  .flatMap(({ kind, lines }) => (kind === "table" ? lines : [lines.join("\n")]))
  .map((run) => run.replace(CODE_OR_ESCAPED, hide)).join("\n");
const WORD = "[\\p{L}\\p{N}\\p{M}_]";

export function pageRange(a: string, b: string): string {
  if (!/^\d+$/.test(a) || !/^\d+$/.test(b)) return `${a}–${b}`;
  if (Number(a) < 100 || Number(a) % 100 === 0 || a.length !== b.length) return `${a}–${b}`;
  let keep = b.length;
  while (keep > 2 && a.slice(0, a.length - keep + 1) === b.slice(0, b.length - keep + 1)) keep--;
  return `${a}–${b.slice(-keep)}`;
}

export function span(locs: string[]): string {
  const bases = new Set(locs.map((l) => (l.endsWith(" n") ? l.slice(0, -2) : l)));
  if (bases.size === 1 && locs.length === 2) return `${[...bases][0]} and n`;
  const nums: number[] = [];
  for (const loc of locs) {
    const bare = loc.replace(/n+$/, "");
    if (bare.split("–").some((p) => !/^\d+$/.test(p))) return locs.join(", ");
    const first = bare.split("–")[0]!;
    let last = bare.split("–").at(-1)!;
    if (last.length < first.length) last = first.slice(0, first.length - last.length) + last;
    nums.push(Number(first), Number(last));
  }
  const [lo, hi] = [Math.min(...nums), Math.max(...nums)];
  return lo === hi ? String(lo) : pageRange(String(lo), String(hi));
}

export function render(corpus: Corpus, texts: SourceTexts, spec: QuotationSpec, options: { fromRecords?: boolean } = {}): Rendered {
  let uncompared = false;
  const cited = sourceByKey(corpus, spec.cites);
  if (!cited) throw new ReportError(`${spec.id}: no source record has the key ${spec.cites}`);
  const container = containerOf(corpus, cited);
  const pieces: string[] = [];
  const locators: string[] = [];
  const labels = new Set<string>();
  const links = new Set<string>();
  const versions: TextVersion[] = [];
  const segments: QuotedSegment[] = [];
  const layoutLost = new Set<string>();
  const provenance: Rendered["provenance"] = [];
  spec.passages.forEach((segment, n) => {
    const passage = corpus.byId.get(segment.passage)?.data;
    if (passage?.kind !== "passage" || isRetired(passage)) throw new ReportError(`${spec.id}: no passage record in effect has the ID ${segment.passage}`);
    if (passage.source !== cited.id && passage.source !== container?.id) {
      throw new ReportError(`${spec.id}: ${segment.passage} is a passage of ${String(passage.source)}, not of ${spec.cites} or the work it is part of`);
    }
    const at = textAt(texts, passage);
    if (at.state === "changed") throw new ReportError(`${spec.id}: page ${at.index} of ${String(passage.text)} has changed since ${segment.passage} was captured`);
    const absent = at.state === "unavailable" && texts.notHeld([String(passage.text)]);
    if (at.state === "unavailable" && !(absent && options.fromRecords)) {
      const why = absent ? "it is not held here" : "a part of it is missing or damaged";
      throw new ReportError(`${spec.id}: the text of ${String(passage.text)} cannot be read, so ${segment.passage} cannot be copied from it; ${why}, as \`check\` explains`);
    }
    const recorded = isObject(passage.quote) && typeof passage.quote.exact === "string" ? passage.quote.exact : undefined;
    if (recorded === undefined || (at.state === "ok" && at.text !== recorded)) {
      throw new ReportError(`${spec.id}: the source file no longer gives the text ${segment.passage} captured`);
    }
    if (at.state !== "ok") uncompared = true;
    const anchors = (passage.anchor as JsonObject[]);
    provenance.push({
      passage: segment.passage,
      address: `${String(passage.text)}/${anchors.map((a) => `${String(a.index)}:${String(a.stream)}:${String(a.start)}-${String(a.end)}`).join("+")}`,
      labelBasis: at.state !== "ok" ? [] : anchors.flatMap((a) => {
        const part = at.view.part(Number(a.index));
        const basis = part?.part.front.label_basis;
        return basis === "author_statement" ? [`the label of page index ${String(a.index)} is the author's statement, not printed on the page`] : [];
      }),
    });
    if (n > 0) pieces.push(segment.join ?? " ");
    pieces.push(recorded);
    const manifest = corpus.texts.get(String(passage.text))?.manifest.data;
    let layout: LayoutPiece[];
    if (at.state === "ok") {
      layout = layoutAt(at.view, passage);
      if (indentLeftOut(at.view, passage, layout, recorded)) layoutLost.add(INDENT_NOT_KEPT);
    } else if (manifest && isObject(manifest.original) && isObject(manifest.original.repository_file)) {
      layout = [{ role: "preformatted", start: 0, end: [...recorded].length }];
    } else {
      const kept = recordedLayout(passage);
      layout = kept ?? [];
      if (!kept && manifest && recorded.includes("\n") && keepsLayout(manifest)) layoutLost.add(LAYOUT_UNKNOWN);
    }
    segments.push({ exact: recorded, pieces: layout, ...(segment.join === undefined ? {} : { join: segment.join }) });
    versions.push(versionOfText(corpus, String(passage.text)));
    const link = placeLink(corpus, String(passage.text), passage.locator);
    if (link) links.add(link);
    locators.push(String((passage.locator as JsonObject).value));
    labels.add(String((passage.locator as JsonObject).label));
  });
  const keep = new Set(spec.keep_hyphens ?? []);
  const joined: string[] = [];
  const asProse = (words: string): string => words.replace(new RegExp(`(${WORD}+)-\\n(${WORD}+)`, "gu"), (_, a: string, b: string) => {
    const word = `${a}-${b}`;
    if (keep.has(word)) {
      joined.push(`${a}-|${b} kept as ${word}`);
      return word;
    }
    joined.push(`${a}-|${b} joined as ${a}${b}`);
    return a + b;
  }).replaceAll("\n", " ");
  const made = segments.some((s) => s.pieces.length > 0) ? quoteBlocks(segments, asProse) : undefined;
  let blocks = made?.blocks;
  for (const lost of made?.lost ?? []) layoutLost.add(lost);
  let text = blocks ? "" : asProse(pieces.join(""));
  const everything = () => (blocks ? blocks.map(blockPlain).join("\n") : text);
  for (const c of spec.corrections ?? []) {
    if (everything().split(c.was).length !== 2) throw new ReportError(`${spec.id}: the correction ${JSON.stringify(c.was)} does not match exactly once`);
    const correct = (words: string) => words.replace(c.was, () => c.now);
    if (blocks) {
      let made = 0;
      blocks = blocks.map((block) => mapBlock(block, (words) => {
        if (words.includes(c.was)) made++;
        return correct(words);
      }));
      if (made !== 1) throw new ReportError(`${spec.id}: the correction ${JSON.stringify(c.was)} runs across table cells or blocks, which keep their own words, so it cannot be applied. Correct the words of one cell or block at a time`);
    } else text = correct(text);
  }
  for (const word of spec.italic ?? []) {
    if (!everything().includes(word)) throw new ReportError(`${spec.id}: the italic ${JSON.stringify(word)} is not in the quotation`);
    const italic = (words: string) => words.replaceAll(word, () => `*${word}*`);
    if (blocks) {
      if (blocks.some((block) => block.kind !== "prose" && blockPlain(block).includes(word))) layoutLost.add(ITALIC_NOT_SET);
      blocks = blocks.map((block) => (block.kind === "prose" ? mapBlock(block, italic) : block));
    } else text = italic(text);
  }
  if (blocks) text = blocks.map(blockPlain).join("\n");
  const seen = [...new Set(locators)];
  const [label = "page", ...others] = [...labels];
  if (others.length > 0) throw new ReportError(`${spec.id}: its passages are located by ${[label, ...others].join(" and ")}, which one citation cannot give`);
  if (spec.note && label !== "page") throw new ReportError(`${spec.id}: "note" marks a note on a page, and this passage is located by ${label}`);
  let locator = seen.length === 1 ? seen[0]! : label === "section" ? joinPlaces(seen) ?? seen.join("; ") : pageRange(seen[0]!, seen.at(-1)!);
  if (spec.note) locator += /\d$/.test(locator) ? "n" : " n";
  const pathVersion = versions.some((v) => isLocalPath(v.captured?.version ?? "") || isLocalPath(v.untraced ?? ""));
  const releasable = versions.map((v): TextVersion => ({
    ...(v.captured && !isLocalPath(v.captured.version ?? "") ? { captured: v.captured } : {}),
    ...(v.untraced === undefined || isLocalPath(v.untraced) ? {} : { untraced: v.untraced }),
  }));
  const traced = [...new Map(releasable.map((v) => [JSON.stringify(v.captured ?? null), v.captured])).values()];
  const untraced = [...new Set(releasable.flatMap((v) => (v.untraced === undefined ? [] : [v.untraced])))];
  return {
    ...(pathVersion ? { versionWithheld: true as const } : {}),
    id: spec.id, cites: spec.cites, text, locator, label, joined, spec, provenance, ...(links.size > 0 ? { links: [...links] } : {}),
    ...(blocks ? { blocks } : {}), ...(layoutLost.size > 0 ? { layoutLost: [...layoutLost] } : {}),
    ...(traced.length === 1 && traced[0] ? { captured: traced[0] } : {}),
    ...(traced.length > 1 ? { versionsDiffer: traced.map((c) => c?.version ?? c?.commit ?? "none recorded") } : {}),
    ...(untraced.length > 0 ? { untraced } : {}),
    ...(uncompared ? { uncompared: true as const } : {}),
  };
}

export const quoted = (text: string): string => `“${runInQuotation(text)}”`;

export const quotedInNote = (text: string): string => quoted(`${text}${/[.?!][”’]?$/.test(text) ? "" : "."}`);

export interface Member { id: string; locator?: string; label?: string; text?: string; captured?: Captured; block?: boolean }

const sameVersion = (a: Captured | undefined, b: Captured | undefined) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function noteCitations(note: number, groups: { cites: string; members: Member[] }[]): { cluster: Cluster; quotations: string[] }[] {
  const citations: { cluster: Cluster; quotations: string[] }[] = [];
  let alone = false;
  for (const { cites, members } of groups) {
    for (const p of members) {
      const before = p.block ? undefined : p.text === undefined ? "" : `${quotedInNote(p.text)} `;
      const last = citations.at(-1);
      const item = last?.cluster.items[0];
      const label = p.label ?? "page";
      if (!p.block && !alone && last && item && p.locator !== undefined && item.key === cites && item.locator === p.locator && item.label === label && sameVersion(item.captured, p.captured) && last.cluster.items.length === 1) {
        item.before = `${item.before}${before}`;
        last.quotations.push(p.id);
      } else {
        citations.push({
          cluster: { note, items: [{ key: cites, ...(p.locator === undefined ? {} : { label, locator: p.locator }), ...(before === undefined ? {} : { before }), ...(p.captured ? { captured: p.captured } : {}) }] },
          quotations: [p.id],
        });
      }
      alone = p.block === true;
    }
  }
  return citations;
}

export const noteClusters = (note: number, groups: { cites: string; members: { locator: string; label?: string; text: string }[] }[]): Cluster[] =>
  noteCitations(note, groups.map((g) => ({ cites: g.cites, members: g.members.map((m) => ({ ...m, id: "" })) }))).map((c) => c.cluster);

export type Segment = { kind: "text"; text: string } | { kind: "quotation"; id: string } | { kind: "note"; number: number };
export type Paragraph = { kind: "bibliography" } | { kind: "text"; segments: Segment[] };
export interface AssembledNote {
  number: number;
  citations: { quotations: string[]; cluster?: Cluster }[];
  passages: string[];
  inline: string[];
  comment?: Segment[];
}
export interface Assembly { paragraphs: Paragraph[]; notes: AssembledNote[] }

export type Resolve = (id: string, where: string) => { cites?: string; locator?: string; label?: string; text?: string; captured?: Captured; blocks?: QuoteBlock[] };

export function assemble(manuscript: string, resolve: Resolve): Assembly {
  const notes: AssembledNote[] = [];
  const paragraphs: Paragraph[] = [];
  for (const raw of manuscript.split("\n\n")) {
    const para = raw.replace(/^\n+|\n+$/g, "");
    if (para === "{{bibliography}}") {
      paragraphs.push({ kind: "bibliography" });
      continue;
    }
    let quotedSinceNote = new Set<string>();
    const segments: Segment[] = [];
    const text = (value: string) => {
      if (value !== "") segments.push({ kind: "text", text: value });
    };
    const quotation = (id: string, where: string): Segment => {
      quotedSinceNote.add(id);
      resolve(id, where);
      return { kind: "quotation", id };
    };
    let pos = 0;
    for (const m of hideCode(para).matchAll(MARKERS)) {
      const { quotation: quotedId, ids: listed, comment: remark } = m.groups!;
      if (quotedId === undefined && listed === undefined) continue;
      text(para.slice(pos, m.index));
      pos = m.index + m[0].length;
      if (quotedId !== undefined) {
        segments.push(quotation(quotedId, "the text"));
        continue;
      }
      const ids = listed!.split(",").filter(Boolean);
      let comment: Segment[] | undefined;
      if (remark) {
        comment = [];
        const written = para.slice(pos - 1 - remark.length, pos - 1);
        let at = 0;
        for (const q of remark.matchAll(MARKERS)) {
          const id = q.groups!.quotation;
          if (id === undefined) continue;
          if (q.index > at) comment.push({ kind: "text", text: written.slice(at, q.index) });
          comment.push(quotation(id, "a note"));
          at = q.index + q[0].length;
        }
        if (at < remark.length) comment.push({ kind: "text", text: written.slice(at) });
      }
      const number = notes.length + 1;
      const citations: AssembledNote["citations"] = [];
      let groups: { cites: string; members: Member[] }[] = [];
      const close = () => {
        citations.push(...noteCitations(number, groups));
        groups = [];
      };
      for (const id of ids) {
        const found = resolve(id, "a note");
        if (found.cites === undefined) {
          close();
          citations.push({ quotations: [id] });
          continue;
        }
        if (groups.at(-1)?.cites !== found.cites) groups.push({ cites: found.cites, members: [] });
        groups.at(-1)!.members.push({
          id, ...(found.locator === undefined ? {} : { locator: found.locator }), ...(found.label === undefined ? {} : { label: found.label }),
          ...(found.text === undefined ? {} : { text: found.text }), ...(found.captured ? { captured: found.captured } : {}),
          ...(found.blocks ? { block: true } : {}),
        });
      }
      close();
      notes.push({
        number, citations, passages: ids, inline: [...quotedSinceNote].filter((id) => !ids.includes(id)).sort(),
        ...(comment ? { comment } : {}),
      });
      segments.push({ kind: "note", number });
      quotedSinceNote = new Set();
    }
    text(para.slice(pos));
    paragraphs.push({ kind: "text", segments });
  }
  return { paragraphs, notes };
}

export const clustersOf = (notes: AssembledNote[]): Cluster[] => notes.flatMap((n) => n.citations.flatMap((c) => (c.cluster ? [c.cluster] : [])));

export interface Built {
  files: Record<string, string>; notes: Note[]; words: number; problems: string[];
  layout: string[];
  technical: number;
  assembly: Assembly; quotations: Map<string, Rendered>;
}

export function buildReport(corpus: Corpus, spec: ReportSpec, manuscript: string, include: string[] = []): Built {
  if (spec.version !== undefined && (typeof spec.version !== "string" || spec.version.trim() === "")) {
    throw new ReportError('"version" in report.json is a string that is not blank, or is left out');
  }
  const texts = new SourceTexts(corpus);
  const passages = new Map<string, Rendered>();
  for (const q of spec.quotations) {
    if (passages.has(q.id)) throw new ReportError(`the quotation ${q.id} is listed twice`);
    passages.set(q.id, render(corpus, texts, q, { fromRecords: true }));
  }
  const get = (id: string, where: string) => {
    const p = passages.get(id);
    if (!p) throw new ReportError(`unknown quotation ${id} in ${where}`);
    return p;
  };
  const assembly = assemble(manuscript, get);
  const quotationAsWritten = (id: string) => (passages.get(id)!.blocks ? `\u0000${id}\u0000` : `\u0001${id}\u0001`);
  const quotation = (id: string) => quoted(passages.get(id)!.text);
  const asMarkdown = (part: Part) => (typeof part === "string" ? part.replace(QUOTED, (_, id: string) => quotation(id)) : markdownOf(part));
  const written = (segments: Segment[]) => segments.map((s) => (
    s.kind === "text" ? s.text : s.kind === "note" ? `[^${s.number}]` : quotationAsWritten(s.id))).join("");
  const notes: Note[] = assembly.notes.map((n) => {
    const comment = n.comment ? written(n.comment) : undefined;
    return {
      number: n.number, clusters: clustersOf([n]), passages: n.passages, inline: n.inline, ...(comment ? { comment } : {}), text: "",
    };
  });
  const paragraphs = assembly.paragraphs.map((p) => (p.kind === "bibliography" ? "{{bibliography}}" : written(p.segments)));
  const formatted = formatCitations(corpus, clustersOf(assembly.notes), include);
  const places = new Map<string, Set<"body" | "note">>();
  const partsOf = (text: string, place: "body" | "note"): Part[] => text.split(BLOCK_MARK).flatMap((piece, i): Part[] => {
    if (i % 2 === 0) return piece === "" ? [] : [piece];
    places.set(piece, (places.get(piece) ?? new Set()).add(place));
    return [passages.get(piece)!];
  });
  const noteParts = new Map<number, NoteParts>();
  const problems = [
    ...new Set(formatted.problems.map((p) => (p.problem === "version_differs" || p.problem === "number_differs"
      ? problemWords(p) : `note ${p.note}: ${problemWords(p)}`))),
    ...[...passages.values()].flatMap((q) => (q.versionsDiffer
      ? [`the quotation ${q.id} joins passages of texts that record different versions (${q.versionsDiffer.join("; ")}), so its note shows no version; quote each version separately`] : [])),
    ...[...passages.values()].flatMap((q) => (q.versionWithheld
      ? [`the quotation ${q.id} is of a text whose recorded version looks like a path on someone's machine, so no output gives that version, and a reader cannot tell from it which version was quoted. Correct the version in the record of the text or its original`] : [])),
  ];
  let at = 0;
  for (const [index, n] of notes.entries()) {
    const parts: Part[] = [];
    let running = "";
    const close = () => {
      if (running !== "") parts.push(running);
      running = "";
    };
    for (const citation of assembly.notes[index]!.citations) {
      if (!citation.cluster) continue;
      const cited = formatted.bare[at++]!;
      const inline = citation.quotations.filter((id) => !passages.get(id)!.blocks).map((id) => `\u0001${id}\u0001`);
      const blocks = citation.quotations.filter((id) => passages.get(id)!.blocks);
      if (blocks.length > 0) {
        close();
        parts.push(...blocks.flatMap((id) => partsOf(`\u0000${id}\u0000`, "note")));
      }
      running = [running, ...inline, cited].filter(Boolean).join(" ");
    }
    close();
    const comment = n.comment ? partsOf(n.comment, "note") : [];
    noteParts.set(n.number, { cited: parts, comment });
    const all = [...parts.map((p) => (typeof p === "string" ? p.replace(QUOTED, (_, id: string) => quotedInNote(passages.get(id)!.text)) : p)), ...comment];
    n.text = `${typeof all[0] === "object" ? "\n\n    " : ""}${all.map((p) => (typeof p === "string" ? asMarkdown(p).trim() : markdownOf(p)).replaceAll("\n", "\n    ")).join("\n\n    ")}`;
    if (n.comment) n.comment = comment.map(asMarkdown).join("\n\n");
  }
  const body: Part[] = paragraphs.flatMap((p): Part[] => (
    p === "{{bibliography}}" ? ["## Bibliography", ...formatted.bibliography] : withBlocksApart(partsOf(p, "body"))));
  const layout: string[] = [];
  for (const [id, where] of places) {
    const quotation = passages.get(id)!;
    const limits = [...where].flatMap((place) => quotation.blocks!.flatMap((block) => typstLimits(block, place)));
    if (limits.length > 0) quotation.layoutLost = [...new Set([...quotation.layoutLost ?? [], ...limits])];
  }
  for (const quotation of passages.values()) layout.push(...(quotation.layoutLost ?? []).map((lost) => `the quotation ${quotation.id}: ${lost}`));
  const md = `${body.map(asMarkdown).join("\n\n")}\n\n${notes.map((n) => `[^${n.number}]:${n.text.startsWith("\n") ? "" : " "}${n.text}`).join("\n")}\n`;
  const prose = body.filter((p) => typeof p === "string").map(asMarkdown).join("\n\n").split("## Bibliography")[0]!.replace(/\[\^\d+\]/g, "");
  const words = (prose.match(/[A-Za-z’'-]+/g) ?? []).length;
  return {
    files: { "report.md": md, "report.typ": toTypst(body, noteParts, passages, new Set(formatted.bibliography)), "verification.md": verification(corpus, spec, notes, passages, formatted) },
    notes, words, problems, layout, assembly, quotations: passages, technical: Object.keys(formatted.technical).length,
  };
}

type Part = string | Rendered;

interface NoteParts { cited: Part[]; comment: Part[] }

const BLOCK_MARK = /\u0000([A-Za-z0-9-]+)\u0000/;
const QUOTED = /\u0001([A-Za-z0-9-]+)\u0001/g;

const markdownOf = (quotation: Rendered): string => quotation.blocks!.map(markdownBlock).join("\n\n");

const LEFTOVER = /^(?:[\s.,;:!?)\]”’"']|\[\^\d+\])*$/;

function withBlocksApart(parts: Part[]): Part[] {
  const out: Part[] = [];
  parts.forEach((part, i) => {
    if (typeof part !== "string") {
      out.push(part);
      return;
    }
    const text = parts.length === 1 ? part : part.trim();
    if (text === "") return;
    if (i > 0 && typeof parts[i - 1] !== "string" && LEFTOVER.test(text)) {
      const markers = (text.match(/\[\^\d+\]/g) ?? []).join("");
      if (markers === "") return;
      const lead = out.at(-2);
      if (typeof lead === "string") out[out.length - 2] = `${lead}${markers}`;
      else out.push(markers);
      return;
    }
    out.push(text);
  });
  return out;
}


const TYPST_SPECIAL = /([\\#$*_`<>@[\]~=/+-])/g;
const escapeTypst = (s: string): string => s.replace(TYPST_SPECIAL, "\\$1");

const typstLink = (url: string): string => `#link("${url.replace(/["\\]/g, "\\$&")}")`;

export function typstText(s: string): string {
  const out: string[] = [];
  let pos = 0;
  for (const m of s.matchAll(/(?<!\*)\*(?![\s*])([^*]+)(?<!\s)\*(?!\*)|https?:\/\/\S+?(?=[.,;)]?(?:\s|$))/g)) {
    out.push(escapeTypst(s.slice(pos, m.index)));
    out.push(m[1] !== undefined ? `_${escapeTypst(m[1])}_` : typstLink(m[0]));
    pos = m.index! + m[0].length;
  }
  out.push(escapeTypst(s.slice(pos)));
  return out.join("");
}

const typstQuoted = (text: string, italic: string[] = []): string => quotationRuns(text, italic).map((run) => (
  run.kind === "italic" ? `_${escapeTypst(run.text)}_`
    : run.text.split(/(https?:\/\/\S+?(?=[.,;)]?(?:\s|$)))/).map((piece, i) => (i % 2 === 1 ? typstLink(piece) : escapeTypst(piece))).join(""))).join("");

const unit = (name: string, other: string): string => `${codeSpan(`${name}Span`)}|\\\\.|(?!${codeSpan(`${name}Opens`)})${other}`;
const CLOSES = String.raw`(?<!\s|[!-/:-@[-\`{-~](?=\*+\w))`;
const INLINE = new RegExp([
  ESCAPED,
  codeSpan("ticks"),
  String.raw`\*\*(?!\s)(?<bold>(?:${unit("bold", String.raw`[^\\]`)})+?)${CLOSES}\*\*(?!\*)`,
  String.raw`(?<!\*)\*(?![\s*])(?<italic>(?:${unit("italic", String.raw`[^*\\]`)}|\*\*(?:${unit("within", String.raw`[^*\\]`)})+\*\*)+)${CLOSES}\*(?!\*)`,
  /(?<url>https?:\/\/[^\s`]+?)(?=[.,;)]?(?:\s|$|`|\[\^\d+\]|\u0001))/,
  /\[\^(?<note>\d+)\]/,
  /\u0001(?<quotation>[A-Za-z0-9-]+)\u0001/,
].map((r) => (typeof r === "string" ? r : r.source)).join("|"), "gs");

interface Placed { note: (number: number) => string; quotation: (id: string) => string }

function typstInline(text: string, placed: Placed): string {
  const out: string[] = [];
  let pos = 0;
  for (const m of text.matchAll(INLINE)) {
    const { escaped, ticks, bold, italic, url, note, quotation } = m.groups!;
    out.push(escapeTypst(text.slice(pos, m.index)));
    if (escaped !== undefined) out.push(escapeTypst(escaped));
    else if (ticks !== undefined) out.push(`#raw(${literal(m[0].slice(ticks.length, -ticks.length).replaceAll("\n", " "))});`);
    else if (bold !== undefined) out.push(`#strong[${typstInline(bold, placed)}];`);
    else if (italic !== undefined) out.push(`#emph[${typstInline(italic, placed)}];`);
    else if (url !== undefined) out.push(typstLink(url));
    else if (note !== undefined) out.push(placed.note(Number(note)));
    else out.push(placed.quotation(quotation!));
    pos = m.index + m[0].length;
  }
  out.push(escapeTypst(text.slice(pos)));
  return out.join("");
}

function typstMarkdown(text: string, place: "body" | "note", placed: Placed): string {
  const out: string[] = [];
  const set = (part: string) => {
    const words = part.replace(/^\n|\n$/g, "");
    if (words !== "") out.push(...markdownBlocks(words).map((block) => typstOf(block, placed)));
  };
  let pos = 0;
  for (const fence of text.matchAll(FENCE)) {
    set(text.slice(pos, fence.index));
    out.push(typstBlock({ kind: "code", text: fence[0] }, place, escapeTypst));
    pos = fence.index + fence[0].length;
  }
  set(text.slice(pos));
  return out.join("\n");
}

function typstOf({ kind, lines }: MarkdownBlock, placed: Placed): string {
  if (kind === "heading") return `\n#strong[${typstInline(lines[0]!.replace(HEADING, ""), placed)}]\n`;
  if (kind === "table") {
    const cells = lines.filter((_, i) => i !== 1).map(rowCells);
    const width = Math.max(...cells.map((row) => row.length));
    const [head, ...body] = cells.map((row) => Array.from({ length: width }, (_, n) => `[${typstInline(row[n] ?? "", placed)}]`));
    const align = rowCells(lines[1]!).map((rule) => (rule.startsWith(":") && rule.endsWith(":") ? "center" : rule.endsWith(":") ? "right" : "left"));
    return typstTable([head!], body, [], align);
  }
  if (kind === "bullet") return `${BULLET.exec(lines[0]!)![1]}- ${typstInline(lines.map((line) => line.trim()).join(" ").replace(BULLET, ""), placed)}`;
  return typstInline(lines.join("\n"), placed);
}

function headingsApart(text: string): string[] {
  const out: string[] = [];
  let pos = 0;
  for (const m of hideFences(text).matchAll(/^#{1,3} [^\n]*/gm)) {
    out.push(text.slice(pos, m.index), m[0]);
    pos = m.index + m[0].length;
  }
  return [...out, text.slice(pos)].map((part) => part.replace(/^\n|\n$/g, "")).filter((part) => part !== "");
}

function toTypst(body: Part[], notes: Map<number, NoteParts>, quotations: Map<string, Rendered>, bibliography: Set<string>): string {
  const paragraphs = body.flatMap((p): Part[] => (typeof p === "string" ? headingsApart(p) : [p]));
  const title = (paragraphs.find((p): p is string => typeof p === "string" && p.startsWith("# "))?.slice(2) ?? "")
    .replace(QUOTED, (_, id: string) => quoted(quotations.get(id)!.text));
  const lines = [
    `#set document(title: "${title.replace(/["\\]/g, "\\$&")}", date: none)`,
    '#set page(paper: "a4", margin: (x: 2.6cm, y: 2.8cm), numbering: "1")',
    '#set text(font: ("Libertinus Serif", "New Computer Modern"), size: 11pt, lang: "en")',
    "#set smartquote(enabled: false)",
    "#set par(justify: true, leading: 0.62em, first-line-indent: 1.2em, spacing: 0.62em)",
    "#show heading: set block(above: 1.4em, below: 0.8em)",
    "#show heading.where(level: 2): set text(size: 12.5pt)",
    '#show heading.where(level: 3): set text(size: 11pt, style: "italic", weight: "regular")',
    "#set footnote.entry(gap: 0.5em, indent: 0em)",
    "#show footnote.entry: set text(size: 8.6pt)",
    "",
  ];
  const blocks = (quotation: Rendered, place: "body" | "note") => quotation.blocks!.map((block) => typstBlock(block, place, (words) => typstQuoted(words, quotation.spec.italic))).join("\n");
  const inline = (id: string, marks: (text: string) => string) => {
    const { text, spec } = quotations.get(id)!;
    return typstQuoted(marks(text), spec.italic?.map(runInQuotation));
  };
  const citation = (words: string) => words.split(QUOTED).map((piece, i) => (i % 2 === 1 ? inline(piece, quotedInNote) : typstText(piece))).join("");
  const placed: Placed = {
    quotation: (id) => inline(id, quoted),
    note: (number) => {
      const { cited, comment } = notes.get(number)!;
      const set = (parts: Part[], text: (words: string) => string) => parts.map((p) => (typeof p === "string" ? text(p.trim()) : blocks(p, "note")));
      return `#footnote[${[...set(cited, citation), ...set(comment, (words) => typstMarkdown(words, "note", placed))].join("\n\n")}]`;
    },
  };
  let previous = "";
  for (const para of paragraphs) {
    const after = previous;
    if (typeof para !== "string") {
      lines.push(blocks(para, "body"), "");
      previous = "";
      continue;
    }
    previous = para;
    if (bibliography.has(para)) {
      lines.push(`#par(first-line-indent: 0em, hanging-indent: 1.5em)[${typstText(para)}]`);
      continue;
    }
    if (para.startsWith("# ")) {
      lines.push(`#align(center, text(size: 20pt, weight: "bold")[${typstInline(para.slice(2), placed)}])`);
      continue;
    }
    if (para.startsWith("## ") && after.startsWith("# ")) {
      lines.push(`#align(center, text(size: 13pt, style: "italic")[${typstInline(para.slice(3), placed)}])\n#v(1.2em)`);
      continue;
    }
    if (para.startsWith("### ")) {
      lines.push(`#align(center)[#text(weight: "bold")[${typstInline(para.slice(4), placed)}]]`);
      continue;
    }
    if (para.startsWith("## ")) {
      if (para === "## Bibliography") lines.push("#pagebreak(weak: true)");
      lines.push(`== ${typstInline(para.slice(3), placed)}`);
      continue;
    }
    lines.push(typstMarkdown(para, "body", placed));
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}


export const changesOf = (p: Rendered): string[] => [
  ...(p.spec.corrections ?? []).map((c) => `correction “${c.was}” → “${c.now}”, read from the ${c.basis} by ${c.by}${c.by.startsWith("person:") ? "" : ", not reviewed by a person"}`),
  ...p.joined, ...(p.spec.italic ?? []).map((w) => `italic: ${w} (as on the page)`),
  ...p.spec.passages.flatMap((s) => (s.join_note ? [s.join_note] : [])),
  ...p.provenance.flatMap((pr) => pr.labelBasis.map((b) => `locator: ${b}`)),
  ...(p.blocks ? ["printed as a block, with the lines, indents, rows and cells of the passage", ...p.blocks.flatMap(markdownLimits)] : []),
  ...(p.blocks?.some((b) => b.kind === "table" && b.head.length === 0 && b.context) ? ["the table's column headings, which are not quoted, printed above its rows for context"] : []),
  ...p.layoutLost ?? [],
  ...(p.blocks || runInQuotation(p.text) === p.text ? [] : ["inner double quotation marks printed as single"]),
];

function technicalRows(corpus: Corpus, passages: Map<string, Rendered>, formatted: Formatted): string[] {
  const works = Object.entries(formatted.technical).sort(([a], [b]) => keyOf(corpus, a).localeCompare(keyOf(corpus, b)));
  if (works.length === 0) return [];
  const cell = (text: string) => text.replace(/\|/g, "\\|");
  const rows = works.map(([id, technical]) => {
    const quoted = [...passages.values()].filter((p) => {
      const source = sourceByKey(corpus, p.cites);
      return source !== undefined && (source.id === id || containerOf(corpus, source)?.id === id);
    });
    const read = [...new Set(quoted.flatMap((p) => (p.captured ? [capturedWords(p.captured)] : [])))];
    const untraced = [...new Set(quoted.flatMap((p) => p.untraced ?? []))];
    const record = corpus.byId.get(id)?.data;
    const stated = (Array.isArray(record?.bib) ? record.bib.filter(isObject) : []).find((b) => b.name === "version");
    const version = [
      ...read,
      ...untraced.map((v) => `the quoted text records “${v}” with no record of how that was learned, so no citation shows it as the version read`),
      ...(read.length === 0 && isObject(stated?.value) ? [`the source record states ${String(stated.value.value)}`] : []),
    ];
    const added = technical.added.length > 0
      ? `The style has no place for ${technical.added.join(", ")} in this form: a note adds it in parentheses after the citation, and the bibliography does not show it.` : "";
    return `| ${keyOf(corpus, id)} | ${technical.form} | ${cell(version.join("; ") || "none recorded")} | ${cell(added)} |`;
  });
  return ["", "## Technical citation forms (unverified)", "",
    "citeproc-js formats the notes and bibliography entries of these works with the pinned style. These forms have not been compared with a style manual or approved by anyone, so treat them as unverified. A version the table shows as not recorded is a gap in the records, not a finding.", "",
    "| Work | Form | Version of the text quoted | Not placed by the style |",
    "|---|---|---|---|", ...rows];
}

const capturedWords = (c: Captured): string => [
  ...(c.commit !== undefined && c.commit !== c.version ? [`commit ${c.commit}`] : []),
  ...(c.version !== undefined ? [versionWords(c.version, c.basis)] : []),
].join(", ");

function verification(corpus: Corpus, spec: ReportSpec, notes: Note[], passages: Map<string, Rendered>, formatted: Formatted): string {
  const { items } = formatted;
  const allPages = [...passages.values()].every((p) => p.label === "page");
  const rows = [
    "# Verification of the report’s notes", "",
    "This table is generated by `stemma build report` from the project's passage and source records and the report's quotation list (`report.json`). It is separate from the report and is not part of the publication.", "",
    ...(spec.verification?.preamble ?? []).flatMap((p) => [p, ""]),
    `| Note | Passage | Source file, page index, characters | ${allPages ? "Printed page" : "Place"} | How verified | Changes from the text layer |`,
    "|---|---|---|---|---|---|",
  ];
  for (const n of notes) {
    if (n.passages.length === 0) rows.push(`| ${n.number} | (comment only) | | | | |`);
    for (const id of [...n.inline, ...n.passages]) {
      const p = passages.get(id)!;
      const address = p.provenance.map((pr) => `\`${pr.address}\` (record \`${pr.passage}\`)`).join("<br>");
      const changes = changesOf(p);
      rows.push(`| ${n.number} | ${id}${n.inline.includes(id) ? " (quoted in the text)" : ""} | ${address} | ${p.label === "page" ? p.locator : `${p.label} ${p.locator}`} | ${p.spec.checked ?? "not recorded"} | ${changes.join("; ") || "none"} |`);
    }
  }
  const linked = [...passages.values()].filter((p) => p.links);
  if (linked.length > 0) {
    rows.push("", "## Cited places in the originals", "",
      "Each address is the one the original was retrieved from, with the anchor the original gives the cited section. Whether the page there still holds the cited words was not checked.", "",
      "| Passage | Place | Opens at |", "|---|---|---|",
      ...linked.map((p) => `| ${p.id} | ${`${p.label} ${p.locator}`.replace(/\|/g, "\\|")} | ${p.links!.map((link) => `<${link}>`).join("<br>")} |`));
  }
  rows.push(...technicalRows(corpus, passages, formatted));
  rows.push("", "## Bibliographic details", "",
    "Where each detail of the cited works was read, as each source record's change log states it. Details recorded when a record was made are listed as recorded at intake.", "",
    "| Work | Recorded by | Where the details were read |", "|---|---|---|");
  for (const id of Object.keys(items).sort((a, b) => keyOf(corpus, a).localeCompare(keyOf(corpus, b)))) {
    const record = corpus.byId.get(id)?.data;
    if (!record) continue;
    const created = isObject(record.created) && isObject(record.created.by) ? `${String(record.created.by.kind)} ${String(record.created.by.name)}` : "unknown";
    const changes = (Array.isArray(record.changes) ? record.changes.filter(isObject) : []).filter((c) => c.field !== "tags");
    const by = [...new Set([created, ...changes.map((c) => (isObject(c.by) ? `${String(c.by.kind)} ${String(c.by.name)}` : ""))])].filter(Boolean).join(", ");
    const from = [...new Set(changes.map((c) => `${String(c.field)}: ${String(c.from)}`))];
    rows.push(`| ${keyOf(corpus, id)} | ${by} | ${["recorded at intake", ...from].join("<br>")} |`);
  }
  return `${rows.join("\n")}\n`;
}

const keyOf = (corpus: Corpus, id: string): string => {
  const record = corpus.byId.get(id)?.data;
  return typeof record?.citation_key === "string" ? record.citation_key : id;
};
