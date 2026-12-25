import {
  type Corpus, idOf, isObject, isRetired, type LoadedPart, type LoadedText, MAIN_ROLES, PARAGRAPH_ROLES, blockText, Recent, SOURCE_TEXT_KEPT, streamsOf, type Streams,
} from "@stemma/records";
import { type Folded, fold } from "./quote-fold.ts";
import { grouped, once } from "../corpus-index.ts";
import { partDigest } from "../verification.ts";

export type StreamName = "main" | "notes";

export interface PartView {
  index: number;
  path: string;
  part: LoadedPart;
  label?: string;
  labelStatus: string;
  section?: string;
  chapter?: string;
  streams: Streams;
  digest: string;
  paragraphs: { start: number; end: number }[];
  firstParagraph: number;
}

export interface Joined {
  text: string;
  spans: { index: number; start: number; end: number }[];
}

export interface Anchor { index: number; page_sha256: string; stream: StreamName; start: number; end: number }

export interface TextView {
  id: string;
  source: string;
  loaded: LoadedText;
  paged: boolean;
  firstLine?: number;
  method: string;
  level: string;
  parts: PartView[];
  streams: Record<StreamName, Joined>;
  folded(stream: StreamName): Folded;
  part(index: number): PartView | undefined;
  partsOf(stream: StreamName, start: number, end: number): number[];
  address(stream: StreamName, start: number, end: number): Anchor[];
}

const SURROGATE = /[\ud800-\udfff]/;

export const codePoints = (text: string): number => {
  if (!SURROGATE.test(text)) return text.length;
  let n = 0;
  for (const _ of text) n++;
  return n;
};

export const slicePoints = (text: string, start: number, end?: number): string =>
  Number.isInteger(start) && start >= 0 && (end === undefined || (Number.isInteger(end) && end >= 0)) && !SURROGATE.test(text)
    ? text.slice(start, end) : [...text].slice(start, end).join("");

export const unitAt = (text: string, points: number): number => slicePoints(text, 0, points).length;

export function blockSpans(part: LoadedPart, main: string): { block: LoadedPart["blocks"][number]; start: number; end: number }[] {
  const spans: { block: LoadedPart["blocks"][number]; start: number; end: number }[] = [];
  let at = 0;
  for (const block of part.blocks) {
    const text = blockText(block);
    if (text === "" || !MAIN_ROLES.includes(block.role)) continue;
    const found = main.indexOf(text, at);
    if (found < 0) continue;
    at = found + text.length;
    spans.push({ block, start: found, end: at });
  }
  return spans;
}

export interface Region { start: number; end: number; block: LoadedPart["blocks"][number] }

const regions = new WeakMap<TextView, Region[]>();

export function layoutRegions(view: TextView): Region[] {
  let known = regions.get(view);
  if (!known) {
    regions.set(view, known = view.streams.main.spans.flatMap((span) => {
      const part = view.part(span.index)!;
      if (!part.part.blocks.some((b) => b.role === "preformatted" || b.role === "table")) return [];
      return blockSpans(part.part, part.streams.main).flatMap(({ block, start, end }) => (
        block.role === "preformatted" || block.role === "table" ? [{ block, start: span.start + start, end: span.start + end }] : []));
    }));
  }
  return known;
}

export const preformatted = (view: TextView): { start: number; end: number }[] => layoutRegions(view).filter((r) => r.block.role === "preformatted");

const paragraphsOf = (part: LoadedPart, main: string): { start: number; end: number }[] =>
  blockSpans(part, main).flatMap(({ block, start, end }) => (PARAGRAPH_ROLES.includes(block.role) ? [{ start, end }] : []));

export function viewOf(loaded: LoadedText): TextView {
  const data = loaded.manifest.data!;
  const conversion = isObject(data.conversion) ? data.conversion : {};
  const counted = new Map<string, number>();
  const parts: PartView[] = loaded.parts.map((part) => {
    const front = part.front;
    const streams = streamsOf(part.blocks);
    const paragraphs = paragraphsOf(part, streams.main);
    const chapter = typeof front.chapter === "string" ? front.chapter : undefined;
    const before = counted.get(chapter ?? "") ?? 0;
    counted.set(chapter ?? "", before + paragraphs.length);
    return {
      index: part.index, path: part.path, part, labelStatus: String(front.label_status),
      ...(typeof front.label === "string" ? { label: front.label } : {}),
      ...(typeof front.section === "string" ? { section: front.section } : {}),
      ...(chapter ? { chapter } : {}),
      streams, digest: partDigest("text", part), paragraphs, firstParagraph: before + 1,
    };
  });
  const join = (name: StreamName): Joined => {
    let text = "";
    const spans: Joined["spans"] = [];
    for (const part of parts) {
      const piece = part.streams[name];
      if (piece === "") continue;
      if (text !== "") text += "\n";
      spans.push({ index: part.index, start: text.length, end: text.length + piece.length });
      text += piece;
    }
    return { text, spans };
  };
  const streams = { main: join("main"), notes: join("notes") };
  const folded: Partial<Record<StreamName, Folded>> = {};
  const byIndex = new Map(parts.map((p) => [p.index, p]));
  const view: TextView = {
    id: idOf(loaded.manifest)!, source: String(data.source), loaded, paged: data.paged === true,
    ...(isObject(data.original) && isObject(data.original.repository_file) && data.paged !== true
      ? { firstLine: Number(loaded.parts[0]?.front.first_line ?? 1) } : {}),
    method: String(conversion.method), level: String(conversion.level), parts, streams,
    folded: (name) => (folded[name] ??= fold(streams[name].text, "stored", name === "main" ? preformatted(view) : [])),
    part: (index) => byIndex.get(index),
    partsOf: (name, start, end) => streams[name].spans.filter((s) => s.start < end && s.end > start).map((s) => s.index),
    address: (name, start, end) => streams[name].spans.filter((s) => s.start < end && s.end > start).map((s) => {
      const part = byIndex.get(s.index)!;
      const text = part.streams[name];
      return {
        index: s.index, page_sha256: part.digest, stream: name,
        start: codePoints(text.slice(0, Math.max(0, start - s.start))),
        end: codePoints(text.slice(0, Math.min(text.length, end - s.start))),
      };
    }),
  };
  return view;
}

const viewsOf = (corpus: Corpus) => once(corpus, "source views", () => new Recent<LoadedText, TextView>(() => SOURCE_TEXT_KEPT.viewCharacters));

const charactersOf = (view: TextView): number => view.streams.main.text.length + view.streams.notes.text.length + 1;

export class SourceTexts {
  private bySource?: Map<unknown, string[]>;
  constructor(readonly corpus: Corpus) {}

  view(id: string): TextView | undefined {
    const loaded = this.corpus.texts.get(id);
    return loaded?.usable ? viewsOf(this.corpus).get(loaded, () => viewOf(loaded), charactersOf) : undefined;
  }

  usable(id: string): boolean {
    return this.corpus.texts.get(id)?.usable === true;
  }

  idsOf(source: string): string[] {
    this.bySource ??= new Map([...grouped<unknown, [string, LoadedText]>([...this.corpus.texts].filter(([, t]) => !isRetired(t.manifest.data!)),
      ([, t]) => [t.manifest.data!.source])].map(([of, list]) => [of, list.sort(([, a], [, b]) => (a.directory < b.directory ? -1 : 1)).map(([id]) => id)]));
    return [...(this.bySource.get(source) ?? [])];
  }

  notHeld(ids: string[]): boolean {
    return ids.length > 0 && ids.every((id) => this.corpus.texts.get(id)?.notHeld === true);
  }

  of(source: string): { views: TextView[]; unusable: number } {
    const ids = this.idsOf(source);
    const views = ids.flatMap((id) => this.view(id) ?? []);
    return { views, unusable: ids.length - views.length };
  }
}

export function placeOf(view: TextView, index: number): string {
  const part = view.part(index);
  if (!part) return `index ${index}`;
  if (view.paged) return part.label !== undefined ? `printed page ${part.label} (index ${index})` : `page index ${index}, no printed label`;
  return [part.chapter ? `chapter ${part.chapter}` : "", `section ${index}${part.section ? ` "${part.section}"` : ""}`].filter(Boolean).join(", ");
}

export function paragraphNumbers(part: PartView, start: number, end: number): number[] {
  return part.paragraphs.flatMap((p, i) => (p.start < end && p.end > start ? [part.firstParagraph + i] : []));
}
