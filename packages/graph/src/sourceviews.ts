import { findCoordinates, SOURCE_VIEW_SCHEMA, type SourceView, SourceViews } from "@stemma/core";
import { compareCodePoints, type Corpus, groupedByKey } from "@stemma/records";
import { jsonText } from "./module.ts";
import type { Count, Projection, Warning } from "./project.ts";

export const SOURCE_VIEWS_SCHEMA = "stemma.sourceviews/0";
export const SOURCE_VIEWS_CAP = 8_000_000;

export interface SourceViewsFile {
  views: Record<string, SourceView>;
  omissions: Count[];
  warnings: Warning[];
}

function proseOf(view: SourceView): string[] {
  return [
    view.citation?.sentence, view.citation?.quotation,
    ...view.segments.flatMap((s) => [
      s.before + s.quoted + s.after, s.place, s.quality.note,
      ...s.reviews.flatMap((r) => r.flags.flatMap((f) => [f.reading, f.suggested, f.note])),
    ]),
    view.source_text?.note,
  ].filter((text): text is string => text !== undefined);
}

const bytesOf = (view: SourceView): number => Buffer.byteLength(jsonText({ views: { [view.id]: view } }));

export function sourceViewsFile(corpus: Corpus, projection: Projection, cap = SOURCE_VIEWS_CAP, quoted: ReadonlySet<string> = new Set()): SourceViewsFile {
  const make = new SourceViews(corpus);
  const idsOf = (type: string) => projection.entities.filter((e) => e.type === type).map((e) => e.key).sort(compareCodePoints);
  const sourceOf = (id: string): string => {
    const data = corpus.byId.get(id)?.data;
    const passage = data?.kind === "citation" ? corpus.byId.get(String(data.passage))?.data : data;
    return String(passage?.source);
  };
  let retired = 0;
  const kept = (view: { state: SourceView["state"] }): boolean => {
    if (view.state !== "retired") return true;
    retired++;
    return false;
  };
  const citations = groupedByKey(idsOf("Citation"), sourceOf, (id) => make.view({ kind: "citation", id })).filter(kept);
  const passages = groupedByKey(idsOf("Passage"), sourceOf, (id) => {
    const view = make.view({ kind: "passage", id });
    const size = view.segments.length > 0 && cap !== Number.POSITIVE_INFINITY ? bytesOf(view) : 0;
    const without: SourceView = size === 0 ? view : {
      schema: SOURCE_VIEW_SCHEMA, kind: "passage", id: view.id, state: "not_exported",
      why: "This export left the text out to stay within its size limit. Use `excerpt` to see it.",
      ...(view.work ? { work: view.work } : {}), ...(view.locator ? { locator: view.locator } : {}), passages: [], segments: [],
    };
    return { id, state: view.state, size, without };
  }).filter(kept);

  const cited = new Set([...quoted, ...citations.filter((v) => v.state === "highlighted").flatMap((v) => v.passages.map((p) => p.passage))]);
  const ordered = [...passages.filter((v) => cited.has(v.id)), ...passages.filter((v) => !cited.has(v.id))];
  let used = 0;
  let cut = 0;
  const taken = new Set<string>();
  for (const { id, size } of ordered) {
    if (used + size > cap) cut++;
    else {
      used += size;
      if (size > 0) taken.add(id);
    }
  }
  const again = new Map(groupedByKey([...taken], sourceOf, (id) => make.view({ kind: "passage", id })).map((v) => [v.id, v]));

  const views: Record<string, SourceView> = Object.fromEntries(citations.map((v) => [v.id, v]));
  const parts = new Set<string>();
  const trimmed = new Set<string>();
  for (const { id, without } of ordered) {
    const view = again.get(id) ?? without;
    views[id] = view;
    for (const s of view.segments) {
      const part = `${view.source_text!.id}/${s.index}`;
      parts.add(part);
      if (s.trimmed_before || s.trimmed_after) trimmed.add(part);
    }
  }

  const omissions: Count[] = ([
    ["SourceText", "page_text", corpus.partFiles.length - parts.size],
    ["SourceText", "page_text_trimmed", trimmed.size],
    ["SourceView", "retired", retired],
    ["SourceView", "size_cap", cut],
  ] as const).flatMap(([type, reason, count]) => (count > 0 ? [{ type, reason, count }] : []));
  const warnings: Warning[] = [];
  if (cut > 0) {
    warnings.push({
      code: "source_views_cut",
      message: `${cut} passage(s) are in this export without their source text, to keep the source views within ${cap} bytes. \`excerpt\` shows each one.`,
      records: Object.values(views).filter((v) => v.state === "not_exported").map((v) => v.id).sort(compareCodePoints),
    });
  }
  const located = Object.values(views).filter((v) => proseOf(v).some((text) => text.split("\n").some((line) => findCoordinates(line).length > 0)));
  if (located.length > 0) {
    warnings.push({
      code: "coordinates_in_views",
      message: "Source text or other prose in these source views holds what looks like a coordinate. The export was written with it, so anyone given the export can read it. If it locates a restricted site, do not pass the export on.",
      records: located.map((v) => v.id).sort(compareCodePoints),
    });
  }
  return { views, omissions, warnings };
}
