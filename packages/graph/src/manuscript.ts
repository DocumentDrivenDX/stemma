// `stemma.manuscript.json` (CONTRACT-005 L): the manuscript view `publish` makes,
// as the export writes it. `graph` does not read the report: it takes the view
// through a port, keeps it within its size limit and the export's source views,
// scans it, and says what in it is broken. It holds the report's text, so it is
// for the `author` audience only.
import {
  type ChapterNode, type ChapterPart, type ChaptersView, emptyChapters, emptyManuscript, findCoordinates, type ManuscriptPart, type ManuscriptView, type SourceView,
} from "@stemma/core";
import { compareCodePoints, type Corpus } from "@stemma/records";
import { jsonText } from "./module.ts";
import type { Projection, Warning } from "./project.ts";

/** The most the manuscript view may take, in bytes as written. A design assumption. */
export const MANUSCRIPT_CAP = 8_000_000;

/** Makes the view, told which records the export holds. */
export type ManuscriptPort = (exported: (type: "Source" | "Passage" | "Claim", id: string) => boolean) => ManuscriptView;

export function manuscriptOf(corpus: Corpus, projection: Projection, port: ManuscriptPort | undefined): ManuscriptView {
  if (!corpus.report && corpus.manuscript.length === 0) return emptyManuscript("none");
  if (!port) return corpus.report ? emptyManuscript("unavailable", "This export was made without the report builder.") : emptyManuscript("none");
  const keys = new Set(projection.entities.map((e) => `${e.type} ${e.key}`));
  return port((type, id) => keys.has(`${type} ${id}`));
}

const chapterCitations = (view: ManuscriptView) => view.chapters?.notes.flatMap((note) => note.citations) ?? [];

/** The passages the highlighted quotations of the report and citations of the chapters point to, which the source views' cap takes last. */
export const quotedPassages = (view: ManuscriptView): Set<string> => new Set([
  ...Object.values(view.quotations).map((q) => q.view), ...chapterCitations(view).map((c) => c.view),
].filter((v) => v.state === "highlighted").flatMap((v) => v.passages.map((p) => p.passage)));

/** Everything in the chapters that a reader sees, by the place it is in. */
function chapterProse(chapters: ChaptersView): [string, string[]][] {
  const run = (parts: ChapterPart[]) => parts.map((p) => (p.kind === "text" ? p.text : " ")).join("");
  const lines = (nodes: ChapterNode[]): string[] => nodes.flatMap((node): string[] => {
    switch (node.kind) {
      case "heading": case "paragraph": return [run(node.parts)];
      case "quote": case "alternatives": return lines(node.children);
      case "list": return node.items.flatMap(lines);
      case "table": return [...[node.head, ...node.rows].map((row) => row.map(run).join(" ")), run(node.caption ?? [])];
      case "figure": return [node.alt ?? "", run(node.caption ?? [])];
      case "unconverted": return [node.text ?? ""];
    }
  });
  return [
    ...chapters.chapters.map((c): [string, string[]] => [`chapter file ${c.path}`, lines(c.body)]),
    ...chapters.notes.map((n): [string, string[]] => [`chapter note ${n.label}`, [
      ...lines(n.body),
      ...n.citations.flatMap((c) => [
        (c.text ?? []).map((r) => r.text).join(""), c.sentence ?? "", c.as_found ?? "", ...c.quoted, c.note_quotation?.text ?? "", c.view.why,
        c.key, c.locator ?? "", c.original?.file ?? "", c.original?.citation ?? "", c.original?.sentence ?? "",
      ]),
    ]]),
    ...chapters.bibliography.map((e, i): [string, string[]] => [`chapter bibliography entry ${i + 1}`, [(e.text ?? []).map((r) => r.text).join("")]]),
  ];
}

/** The places of the chapters where something is withheld or cannot be read. A citation with no passage is not one: `check` and its own pane say so. */
function chapterIncomplete(chapters: ChaptersView): string[] {
  const held = (nodes: ChapterNode[]): boolean => nodes.some((node) => {
    const inParts = (parts: ChapterPart[]) => parts.some((p) => p.kind === "withheld");
    switch (node.kind) {
      case "heading": case "paragraph": return inParts(node.parts);
      case "quote": case "alternatives": return held(node.children);
      case "list": return node.items.some(held);
      case "table": return [...node.head, ...node.rows.flat(), node.caption ?? []].some(inParts);
      case "figure": return inParts(node.caption ?? []);
      case "unconverted": return node.text === undefined;
    }
  });
  return [
    ...chapters.chapters.filter((c) => held(c.body)).map((c) => `chapter file ${c.path}`),
    ...chapters.notes.filter((n) => held(n.body) || n.citations.some((c) => c.withheld !== undefined)).map((n) => `chapter note ${n.label}`),
    ...chapters.bibliography.flatMap((e, i) => (e.withheld === undefined ? [] : [`chapter bibliography entry ${i + 1}`])),
    ...chapters.problems,
  ];
}

/** Everything in the view that a reader sees, by the place it is in. A coordinate cut by a link is still found. */
function proseOf(view: ManuscriptView): [string, string[]][] {
  const run = (parts: ManuscriptPart[]) => parts.map((p) => (p.kind === "text" ? p.text : p.kind === "quotation" ? `“${view.quotations[p.id]?.text ?? ""}”` : " ")).join("");
  return [
    ...view.blocks.flatMap((b, i): [string, string[]][] => (b.kind === "text" ? [[`paragraph ${i + 1}`, [run(b.parts)]]] : [])),
    ...view.notes.map((n): [string, string[]] => [`note ${n.number}`, [...n.citations.map((c) => c.text ?? ""), run(n.comment ?? [])]]),
    ...Object.entries(view.quotations).map(([id, q]): [string, string[]] => [`quotation ${id}`, [q.text ?? "", ...q.changes, q.view.why]]),
    ...view.bibliography.map((e, i): [string, string[]] => [`bibliography entry ${i + 1}`, [e.text ?? ""]]),
  ];
}

/** The places where something is broken or withheld. */
function incomplete(view: ManuscriptView): string[] {
  const held = (parts: ManuscriptPart[]) => parts.some((p) => p.kind === "withheld");
  return [
    ...Object.entries(view.quotations).filter(([, q]) => q.text === undefined).map(([id]) => `quotation ${id}`),
    ...view.blocks.flatMap((b, i) => (b.kind === "text" && held(b.parts) ? [`paragraph ${i + 1}`] : [])),
    ...view.notes.filter((n) => held(n.comment ?? []) || n.citations.some((c) => c.withheld !== undefined)).map((n) => `note ${n.number}`),
    ...view.bibliography.flatMap((e, i) => (e.withheld === undefined ? [] : [`bibliography entry ${i + 1}`])),
    ...view.problems,
  ];
}

export interface ManuscriptFile { text: string; view: ManuscriptView; warnings: Warning[] }

/**
 * The file as written. A quotation whose passage view the cap left out is
 * `not_exported`: it keeps its words, and nothing is highlighted for it.
 */
export function manuscriptFile(made: ManuscriptView, sources: Record<string, SourceView>, cap = MANUSCRIPT_CAP): ManuscriptFile {
  /** A view the source views' cap cut cannot be highlighted: the export holds no text of its passage. */
  const cut = (view: SourceView): SourceView => (view.state !== "highlighted" || view.passages.every((p) => sources[p.passage]?.state === "highlighted") ? view : {
    ...view, state: "not_exported", why: "This export left a passage's source text out to stay within its size limit. Use `excerpt` to see it.",
  });
  const { chapters: given, ...report } = made;
  const view: ManuscriptView = {
    ...report,
    quotations: Object.fromEntries(Object.entries(made.quotations).map(([id, q]) => {
      const kept = cut(q.view);
      return [id, kept === q.view ? q : { ...q, view: kept }];
    })),
  };
  const warnings: Warning[] = [];
  const reportSize = Buffer.byteLength(jsonText(view));
  if (reportSize > cap) {
    const why = `The report's view is ${reportSize} bytes, more than the ${cap} an export holds, so it was left out.`;
    Object.assign(view, emptyManuscript("unavailable", why), { inputs: undefined });
    warnings.push({ code: "manuscript_unavailable", message: why, records: [] });
  }
  // The chapters have the limit to themselves, so that neither manuscript crowds the other out.
  let chapters: ChaptersView | undefined = given && {
    ...given, notes: given.notes.map((n) => ({ ...n, citations: n.citations.map((c) => ({ ...c, view: cut(c.view) })) })),
  };
  const chapterSize = chapters ? Buffer.byteLength(jsonText(chapters)) : 0;
  if (chapterSize > cap) {
    const why = `The chapters' view is ${chapterSize} bytes, more than the ${cap} an export holds, so it was left out. \`browse\` shows them with no size limit.`;
    chapters = emptyChapters(why);
    warnings.push({ code: "manuscript_unavailable", message: why, records: [] });
  }
  if (chapters) view.chapters = chapters;
  const text = jsonText(view);
  if (view.state === "unavailable" && reportSize <= cap) {
    warnings.push({
      code: "manuscript_unavailable",
      message: `The report is not in this export: ${view.why} Fix it, then export again.`,
      records: [],
    });
  }
  // A quotation only the cap affected is already warned about with the source views.
  const broken = reportSize > cap ? [] : incomplete(made);
  if (broken.length > 0) {
    warnings.push({
      code: "manuscript_incomplete",
      message: `${broken.length} part(s) of the report are shown as broken or withheld, with nothing highlighted for them; build report may refuse the report as it stands. Open the manuscript in the page to see why for each, or run \`build report report\`.`,
      records: broken,
    });
  }
  if (view.chapters?.state === "unavailable" && chapterSize <= cap) {
    warnings.push({ code: "manuscript_unavailable", message: `The chapters are not in this export: ${view.chapters.why} Fix the chapter files, then export again.`, records: view.chapters.problems });
  }
  const withheld = view.chapters?.state === "read" ? chapterIncomplete(view.chapters) : [];
  if (withheld.length > 0) {
    warnings.push({
      code: "manuscript_incomplete",
      message: `${withheld.length} part(s) of the chapters are left out, withheld, or could not be read or formatted. Open the chapters in the page to see which, and run \`check\`.`,
      records: withheld,
    });
  }
  const located = [...proseOf(view), ...(view.chapters ? chapterProse(view.chapters) : [])]
    .filter(([, texts]) => texts.some((t) => t.split("\n").some((line) => findCoordinates(line).length > 0))).map(([place]) => place);
  if (located.length > 0) {
    warnings.push({
      code: "coordinates_in_manuscript",
      message: `The ${view.chapters ? "manuscript's" : "report's"} text, notes, quotations or bibliography hold what looks like a coordinate. The export was written with it, so anyone given the export can read it. If it locates a restricted site, do not pass the export on.`,
      records: located.sort(compareCodePoints),
    });
  }
  return { text, view, warnings };
}
