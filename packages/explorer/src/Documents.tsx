// The documents view (CONTRACT-005 O; FEAT-012 DOC-01 to DOC-04), where the
// explorer opens: every source as a document, read as text, with each passage
// captured from it marked where it stands, and for the passage chosen, every
// place that uses it, joined to it by a drawn thread. Above the text, a lineage
// draws where in the manuscript each passage is used. Everything shown from a
// record or a source is a text node. A passage is marked only where its own
// source view says `highlighted` (document-text.ts); the page finds nothing.
import { createContext, Fragment, type ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { DocumentPart, DocumentText, TextRun } from "../../core/src/document-text.ts";
import { excerptText, markable } from "../../core/src/document-text.ts";
import type { DocumentPassage, DocumentsPage, DocumentSummary, EvidenceDocument } from "../../core/src/evidence-documents.ts";
import type { SourceView } from "../../core/src/source-view.ts";
import { documentsHref, type DocumentsRoute, manuscriptHref, recordHref } from "./route.ts";
import { Compact, type GetSourceView, type Loaded, STATES, Text, useLoaded, ViewBody, ViewsFailed } from "./SourcePanel.tsx";

/** Where the documents come from: the export in the page, or the server. */
export interface DocumentsData {
  list(asked: { text: string; offset: number; limit: number }): Promise<DocumentsPage>;
  document(asked: { id: string } | { passage: string }): Promise<EvidenceDocument | undefined>;
  /** A source file's whole text; absent where the page has none, and `null` where it cannot be read. */
  text?(source: string, file: string): Promise<DocumentText | null>;
  /** Whether the manuscript view has a report, and chapters. */
  report: boolean;
  chapters: boolean;
}

/** What a row not yet drawn is reckoned at: a title on two lines and its counts. */
const ROW = 68;
const PAGE = 100;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const titleOf = (s: Pick<DocumentSummary, "title" | "key" | "id">) => s.title ?? s.key ?? s.id;

/** How a passage is used, which its mark shows by its line as well as its color. */
type Use = "manuscript" | "records" | "captured";
const useOf = (p: DocumentPassage): Use => (p.report.length + p.chapters.length > 0 ? "manuscript" : p.citations.length + p.notes.length > 0 ? "records" : "captured");
const USE_WORDS: Record<Use, string> = {
  manuscript: "Quoted or cited in the manuscript",
  records: "Used by a citation or a note only",
  captured: "Captured, not used yet",
};

// ---------------------------------------------------------------------------
// The list of documents: the manuscript first, then every source, a window of
// rows at a time, so that a project of any size lists as fast as a small one.

function useListPage(data: DocumentsData, text: string) {
  const [pages, setPages] = useState<{ text: string; total?: number; rows: Map<number, DocumentSummary>; failed?: string }>({ text, rows: new Map() });
  const asked = useRef(new Set<string>());
  useEffect(() => {
    asked.current = new Set();
    setPages({ text, rows: new Map() });
  }, [text]);
  const want = useCallback((offset: number) => {
    const start = Math.floor(offset / PAGE) * PAGE;
    const key = `${text}\0${start}`;
    if (asked.current.has(key)) return;
    asked.current.add(key);
    data.list({ text, offset: start, limit: PAGE }).then((page) => setPages((now) => {
      if (now.text !== text) return now;
      const rows = new Map(now.rows);
      page.sources.forEach((s, i) => rows.set(start + i, s));
      return { text, total: page.total, rows };
    }), (error: unknown) => setPages((now) => (now.text === text ? { ...now, failed: String(error) } : now)));
  }, [data, text]);
  return { ...pages, want };
}

/**
 * Which rows of a long list are in sight, and where each stands. A row is as
 * tall as its words need, so that a whole title is read: rows not yet drawn are
 * reckoned at `ROW`, and each drawn row's own height replaces that once it is
 * measured. A row above the window that changes height moves the scroll by as
 * much, so that what is in sight stays put.
 */
function useRowWindow(box: { current: HTMLDivElement | null }, total: number, reset: string) {
  const heights = useRef(new Map<number, number>());
  const [version, setVersion] = useState(0);
  const [view, setView] = useState({ top: 0, height: 600 });
  const pending = useRef(0);
  useEffect(() => {
    heights.current = new Map();
    setVersion((v) => v + 1);
  }, [reset]);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => setView({ top: element.scrollTop, height: element.clientHeight || 600 });
    measure();
    element.addEventListener("scroll", measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      element.removeEventListener("scroll", measure);
      observer.disconnect();
    };
  }, []);
  const offsets = useMemo(() => {
    const out = new Float64Array(total + 1);
    for (let i = 0; i < total; i++) out[i + 1] = out[i]! + (heights.current.get(i) ?? ROW);
    return out;
  }, [total, version]);
  const offsetsNow = useRef(offsets);
  offsetsNow.current = offsets;
  /** The row at a height of the list. */
  const at = (y: number, o = offsetsNow.current) => {
    let [lo, hi] = [0, Math.max(0, o.length - 2)];
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (o[mid]! <= y) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const rows = useRef<ResizeObserver | undefined>(undefined);
  rows.current ??= new ResizeObserver((entries) => {
    const element = box.current;
    let changed = false;
    for (const entry of entries) {
      const row = entry.target as HTMLElement;
      const index = Number(row.dataset.index);
      const height = Math.ceil(row.getBoundingClientRect().height);
      if (!Number.isInteger(index) || height === 0 || heights.current.get(index) === height) continue;
      const was = heights.current.get(index) ?? ROW;
      heights.current.set(index, height);
      changed = true;
      if (element && index < at(element.scrollTop)) element.scrollTop += height - was;
    }
    if (changed && !pending.current) {
      pending.current = requestAnimationFrame(() => {
        pending.current = 0;
        setVersion((v) => v + 1);
      });
    }
  });
  useEffect(() => () => {
    rows.current?.disconnect();
    cancelAnimationFrame(pending.current);
  }, []);
  const measure = useCallback((row: HTMLLIElement | null) => {
    if (!row) return;
    rows.current!.observe(row);
    return () => rows.current!.unobserve(row);
  }, []);
  return {
    first: Math.max(0, at(view.top, offsets) - 5),
    last: Math.min(total, at(view.top + view.height, offsets) + 6),
    height: offsets[total] ?? 0,
    offset: (i: number) => offsets[i] ?? 0,
    measure,
  };
}

function Rail({ data, route, count }: { data: DocumentsData; route: DocumentsRoute; count: (n: number | undefined) => void }) {
  const [typed, setTyped] = useState("");
  const [text, setText] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setText(typed.trim()), 150);
    return () => clearTimeout(timer);
  }, [typed]);
  const list = useListPage(data, text);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => count(list.total), [list.total]);
  const total = list.total ?? 0;
  const rowWindow = useRowWindow(box, total, text);
  const { first, last } = rowWindow;
  useEffect(() => {
    list.want(first);
    if (last > first) list.want(last - 1);
  }, [first, last, list.want]);
  const rows: ReactNode[] = [];
  for (let i = first; i < (list.total === undefined ? 0 : last); i++) {
    const s = list.rows.get(i);
    rows.push(
      <li key={i} ref={rowWindow.measure} data-index={i} style={{ top: rowWindow.offset(i) }} className="stemma-doc-row">
        {s ? <SourceRow summary={s} current={route.source === s.id} /> : <span className="stemma-doc-row-wait">Loading.</span>}
      </li>,
    );
  }
  return (
    <nav className="stemma-doc-rail" id="stemma-doc-rail" aria-label="Documents">
      {data.report || data.chapters ? (
        <ul className="stemma-doc-manuscripts" aria-label="Your manuscript">
          {data.report ? <li><a href={manuscriptHref({ kind: "text" })}><span className="stemma-doc-row-title">The report</span><span className="stemma-doc-row-meta">Read it, and open any quotation in its source</span></a></li> : null}
          {data.chapters ? <li><a href={manuscriptHref({ kind: "text", chapters: true })}><span className="stemma-doc-row-title">The chapters</span><span className="stemma-doc-row-meta">Read them, and open any citation in its source</span></a></li> : null}
        </ul>
      ) : null}
      <div className="stemma-doc-find">
        <label htmlFor="stemma-doc-find">Find a source</label>
        <input id="stemma-doc-find" type="search" value={typed} autoComplete="off" spellCheck={false} placeholder="Title, key or ID" onChange={(event) => setTyped(event.target.value)} />
        <p role="status" className="stemma-doc-count">
          {list.failed !== undefined ? <>The list could not be read: <Text value={list.failed} /></> : list.total === undefined ? "Loading." : text === "" ? plural(total, "source") : `${plural(total, "source")} match`}
        </p>
      </div>
      <div ref={box} className="stemma-doc-list" tabIndex={-1}>
        <ul style={{ height: rowWindow.height }} aria-label="Sources">{rows}</ul>
        {list.total === 0 ? <p className="stemma-doc-empty">{text === "" ? "No source is recorded yet. Capture one, and it is listed here." : "No source has those words in its title, key or ID."}</p> : null}
      </div>
    </nav>
  );
}

/** Ticks for the passages a source has: filled for those the manuscript uses, outlined for the rest. */
function Usage({ summary }: { summary: DocumentSummary }) {
  // The key tells apart two sources of one title.
  const key = summary.key !== undefined && summary.title !== undefined ? <span className="stemma-doc-row-key"><Text value={summary.key} /></span> : null;
  if (summary.passages === 0) return <span className="stemma-doc-row-meta">{key}No passage captured</span>;
  const shown = Math.min(summary.passages, 12);
  const used = Math.round((summary.used / summary.passages) * shown);
  return (
    <span className="stemma-doc-row-meta">
      {key}
      <span className="stemma-doc-ticks" aria-hidden="true">{Array.from({ length: shown }, (_, i) => <i key={i} data-used={i < used ? "" : undefined} />)}</span>
      {summary.places > 0 ? `${plural(summary.places, "use")} of ${plural(summary.passages, "passage")}`
        : summary.used > 0 ? `${plural(summary.passages, "passage")}, used by records only` : `${plural(summary.passages, "passage")}, none used`}
    </span>
  );
}

function SourceRow({ summary, current }: { summary: DocumentSummary; current: boolean }) {
  return (
    <a href={documentsHref({ source: summary.id })} aria-current={current ? "page" : undefined}>
      <span className="stemma-doc-row-title"><Text value={titleOf(summary)} /></span>
      <Usage summary={summary} />
    </a>
  );
}

// ---------------------------------------------------------------------------
// One document: its text with the passages marked.

/** Runs of a text cut where marks start and end, each with the passages over it, shortest first. */
function pieces(run: TextRun, lengths: Map<string, number>): { text: string; over: string[] }[] {
  const cuts = new Set([0, run.text.length]);
  for (const m of run.marks) {
    cuts.add(m.from);
    cuts.add(m.to);
  }
  const points = [...cuts].sort((a, b) => a - b);
  return points.slice(0, -1).map((from, i) => {
    const to = points[i + 1]!;
    const over = run.marks.filter((m) => m.from <= from && m.to >= to && m.to > m.from).map((m) => m.passage);
    return { text: run.text.slice(from, to), over: [...new Set(over)].sort((a, b) => (lengths.get(a) ?? 0) - (lengths.get(b) ?? 0)) };
  }).filter((p) => p.text !== "");
}

const GAP_WORDS = {
  before: "Text before this is not shown.",
  between: "Text between these is not shown.",
  after: "Text after this is not shown.",
};

function Part({ part, document, chosen, level }: { part: DocumentPart; document: EvidenceDocument; chosen: string | undefined; level: 2 | 3 }) {
  const Heading = level === 2 ? "h2" : "h3";
  const byId = useMemo(() => new Map(document.passages.map((p) => [p.id, p])), [document]);
  const lengths = useMemo(() => new Map(document.passages.map((p) => [p.id, (p.words ?? "").length])), [document]);
  return (
    <section className="stemma-doc-part" aria-label={part.place}>
      <Heading className="stemma-doc-place"><Text value={part.place.charAt(0).toUpperCase() + part.place.slice(1)} /></Heading>
      <div className="stemma-doc-text">
        {part.runs.map((run, i) => ("gap" in run
          ? <p key={i} className="stemma-doc-gap">{GAP_WORDS[run.gap]}</p>
          : (
            <Fragment key={i}>
              {pieces(run, lengths).map((piece, n) => {
                if (piece.over.length === 0) return <Text key={n} value={piece.text} />;
                const first = byId.get(piece.over[0]!);
                const use = first ? useOf(first) : "captured";
                return (
                  <a key={n} href={documentsHref({ source: document.source.id, passage: piece.over[0]! })} className="stemma-doc-mark" data-use={use}
                    data-passage={piece.over[0]} data-depth={Math.min(piece.over.length, 3)} aria-current={piece.over.includes(chosen ?? "\0") ? "true" : undefined}>
                    <Text value={piece.text} />
                  </a>
                );
              })}
            </Fragment>
          )))}
      </div>
    </section>
  );
}

/** At most this many views are asked for at once, so that a document of many passages leaves the server room for the page's other calls. */
const AT_ONCE = 6;

async function viewsOf(passages: DocumentPassage[], getView: GetSourceView): Promise<Map<string, SourceView | undefined>> {
  const found = new Map<string, SourceView | undefined>();
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, passages.length) }, async () => {
    while (next < passages.length) {
      const passage = passages[next++]!;
      found.set(passage.id, await getView(passage.id));
    }
  }));
  return found;
}

interface FileText { file: EvidenceDocument["files"][number]; text?: DocumentText; why?: string }
interface Reading { views: Map<string, SourceView | undefined>; files: FileText[]; failed?: string }

function useReading(data: DocumentsData, document: EvidenceDocument, getView: GetSourceView): Reading | undefined {
  return useLoaded<Reading>(document.source.id, async () => {
    const views = await viewsOf(document.passages, getView);
    const files = await Promise.all(document.files.map(async (file): Promise<FileText> => {
      if (data.text) {
        try {
          const whole = await data.text(document.source.id, file.id);
          if (whole) return { file, text: whole };
        } catch {
          // What the source views hold is shown instead, and says that it is not the whole text.
        }
      }
      const mine = document.passages.filter((p) => p.text === file.id);
      const excerpt = excerptText(file.id, mine, views);
      if (excerpt.parts.length > 0) return { file, text: excerpt };
      return {
        file, why: mine.length === 0
          ? `No passage was captured from this file${data.text ? ", and its text could not be read." : ", and this offline page holds only the text around passages. stemma browse shows all of it."}`
          : "None of its passages can be shown in their text now: the list beside the text says why for each.",
      };
    }));
    return { views, files };
  }, (failed) => ({ views: new Map(), files: [], failed }));
}

// ---------------------------------------------------------------------------
// The lineage: the manuscript above, the document below, a line for each use.

function Lineage({ document, chosen }: { document: EvidenceDocument; chosen: string | undefined }) {
  const uses = document.passages.flatMap((p, i) => [...p.report.map((r) => ({ p, i, at: r.at })), ...p.chapters.map((c) => ({ p, i, at: c.at }))]);
  // Drawn at the width it is shown at, so that a mark keeps its shape.
  const [W, setW] = useState(640);
  const box = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setW(Math.max(200, Math.round(element.clientWidth))));
    observer.observe(element);
    return () => observer.disconnect();
  }, [uses.length > 0]);
  if (uses.length === 0) return null;
  const n = document.passages.length;
  const top = 8;
  const bottom = 92;
  const x = (i: number) => 12 + ((i + 0.5) / n) * (W - 24);
  const atX = (at: number) => 12 + Math.min(1, Math.max(0, at)) * (W - 24);
  const ordered = [...uses].sort((a, b) => Number(a.p.id === chosen) - Number(b.p.id === chosen));
  return (
    <figure className="stemma-doc-lineage" ref={box}>
      <figcaption>Where the manuscript uses this source</figcaption>
      <span className="stemma-doc-axis-name">The manuscript, from start to end</span>
      <svg viewBox={`0 0 ${W} 100`} width={W} height={100} role="group" aria-label={`Where the manuscript uses this source: ${plural(uses.length, "use")} of ${plural(new Set(uses.map((u) => u.p.id)).size, "passage")}. The list of passages says the same.`}>
        <line x1={12} x2={W - 12} y1={top} y2={top} className="stemma-doc-axis" />
        <line x1={12} x2={W - 12} y1={bottom} y2={bottom} className="stemma-doc-axis" />
        {ordered.map((u, k) => {
          const [a, b] = [atX(u.at), x(u.i)];
          return (
            <a key={k} href={documentsHref({ source: document.source.id, passage: u.p.id })} aria-label={`Passage ${u.i + 1}`} data-chosen={u.p.id === chosen ? "" : undefined}>
              <path d={`M${a},${top} C${a},${(top + bottom) / 2} ${b},${(top + bottom) / 2} ${b},${bottom}`} className="stemma-doc-strand" />
            </a>
          );
        })}
        {uses.map((u, k) => <circle key={`t${k}`} cx={atX(u.at)} cy={top} r={3.5} className="stemma-doc-knot" data-chosen={u.p.id === chosen ? "" : undefined} />)}
        {document.passages.map((p, i) => <rect key={p.id} x={x(i) - 2} y={bottom - 7} width={4} height={14} className="stemma-doc-tick" data-use={useOf(p)} data-chosen={p.id === chosen ? "" : undefined} />)}
      </svg>
      <span className="stemma-doc-axis-name">This source, passage by passage</span>
    </figure>
  );
}

/** The documents of the page, for the views that show a passage outside the documents view: the manuscript's panes. */
export const DocumentsSource = createContext<DocumentsData | undefined>(undefined);

/**
 * Under a passage shown in the manuscript's pane: the source it is from, read as
 * a document, and every place that uses it, as the documents view lists them.
 */
export function PassageUses({ passage }: { passage: string }) {
  const data = useContext(DocumentsSource);
  const found = useLoaded<EvidenceDocument | undefined | null>(data ? passage : "", async () => (data ? (await data.document({ passage })) ?? null : undefined), () => null);
  const own = found?.passages.find((p) => p.id === passage);
  if (!found || !own) return null;
  return (
    <section className="stemma-doc-uses" aria-label="Where this passage is used">
      <h3>Where this passage is used</h3>
      <p className="stemma-doc-from">
        From <a href={documentsHref({ source: found.source.id, passage })}><Text value={titleOf(found.source)} /></a>
        {found.source.key === undefined ? null : <>, <Text value={found.source.key} /></>}
      </p>
      <p className="stemma-doc-kind" data-use={useOf(own)}>{USE_WORDS[useOf(own)]}</p>
      <Uses passage={own} document={found} />
    </section>
  );
}

// ---------------------------------------------------------------------------
// The margin: every passage, or the chosen one and everything that uses it.

function Uses({ passage, document }: { passage: DocumentPassage; document: EvidenceDocument }) {
  const none = passage.report.length + passage.chapters.length + passage.citations.length + passage.notes.length === 0;
  return (
    <>
      {passage.report.length === 0 ? null : (
        <section aria-label="In the report">
          <h3>In the report</h3>
          <ul>
            {passage.report.map((r) => (
              <li key={r.quotation}>
                <a href={manuscriptHref({ kind: "quotation", id: r.quotation })} className="stemma-doc-use">
                  <span className="stemma-doc-where">{[r.in_text ? "In the text" : "", ...r.notes.map((n) => `note ${n}`)].filter(Boolean).join(", ").replace(/^n/, "N")}</span>
                  {r.words === undefined ? <span>Quotation <Text value={r.quotation} />, which is broken: open it to see why</span> : <q><Text value={r.words} /></q>}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {passage.chapters.length === 0 ? null : (
        <section aria-label="In the chapters">
          <h3>In the chapters</h3>
          <ul>
            {passage.chapters.map((c) => (
              <li key={`${c.note}/${c.citation}`}>
                <a href={manuscriptHref({ kind: "citation", note: c.note, index: c.citation, chapters: true })} className="stemma-doc-use">
                  <span className="stemma-doc-where">Note <Text value={c.label} /></span>
                  {c.sentence === undefined ? null : <Text value={c.sentence} />}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {passage.citations.length === 0 ? null : (
        <section aria-label="Citation records">
          <h3>Citation records</h3>
          <ul>
            {passage.citations.map((c) => (
              <li key={c.id}>
                <a href={recordHref("Citation", c.id)} className="stemma-doc-use">
                  <span className="stemma-doc-where">{c.key === undefined ? "Citation" : <Text value={c.key} />}</span>
                  {c.sentence === undefined ? <span className="stemma-code"><Text value={c.id} /></span> : <Text value={c.sentence} />}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {passage.notes.length === 0 ? null : (
        <section aria-label="Notes, and the claims they are evidence for">
          <h3>Notes, and the claims they are evidence for</h3>
          <ul>
            {passage.notes.map((n) => (
              <li key={n.id}>
                <a href={recordHref("Note", n.id)} className="stemma-doc-use"><Text value={n.text ?? n.id} /></a>
                {n.claims.length === 0 ? null : (
                  <ul className="stemma-doc-claims">
                    {n.claims.map((c) => <li key={c.id}><a href={recordHref("Claim", c.id)}><span className="stemma-doc-where">Claim</span> <Text value={c.text ?? c.id} /></a></li>)}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {none ? <p>Nothing uses this passage yet. Quote it in the manuscript, or cite it, and it is listed here.</p> : null}
      <p className="stemma-doc-record"><a href={recordHref("Passage", passage.id)}>Passage record <span className="stemma-code"><Text value={passage.id} /></span></a>{document.source.key === undefined ? null : <> of <Text value={document.source.key} /></>}</p>
    </>
  );
}

function Chosen({ passage, document, views, index }: {
  passage: DocumentPassage; document: EvidenceDocument; views: Map<string, SourceView | undefined> | undefined; index: number;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [original, setOriginal] = useState(false);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [passage.id]);
  const view = views?.get(passage.id);
  const shown = markable(passage, view);
  const previous = document.passages[index - 1];
  const next = document.passages[index + 1];
  // A passage's view is its own only passage view, as `load` gives it.
  const found: Loaded | undefined = shown ? { view: view!, passages: [view!] } : undefined;
  const back = () => {
    const mark = window.document.querySelector<HTMLElement>(`.stemma-doc-text a[data-passage="${CSS.escape(passage.id)}"]`);
    mark?.scrollIntoView({ block: "center" });
    mark?.focus({ preventScroll: true });
  };
  // The margin widens for the page and its original, so the text reflows: the passage is brought back into sight, and the margin to the page.
  const inset = useRef<HTMLDivElement>(null);
  // Escape puts the page and its original away first, and only then lets the passage go.
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!original) return;
    const away = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopImmediatePropagation();
      setOriginal(false);
      toggle.current?.focus();
    };
    window.addEventListener("keydown", away, { capture: true });
    return () => window.removeEventListener("keydown", away, { capture: true });
  }, [original]);
  useEffect(() => {
    if (!original) return;
    const bring = () => {
      const margin = inset.current?.closest<HTMLElement>(".stemma-doc-margin");
      const to = inset.current?.querySelector(".stemma-original") ?? inset.current;
      if (margin && to) margin.scrollTop += to.getBoundingClientRect().top - margin.getBoundingClientRect().top - 16;
    };
    const frame = requestAnimationFrame(() => {
      window.document.querySelector<HTMLElement>(`.stemma-doc-text a[data-passage="${CSS.escape(passage.id)}"]`)?.scrollIntoView({ block: "center" });
      bring();
    });
    // Once more when the page's answer has laid the card out.
    const later = setTimeout(bring, 400);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(later);
    };
  }, [original]);
  return (
    <section className="stemma-doc-chosen" aria-labelledby="stemma-doc-chosen">
      <div className="stemma-doc-chosen-bar">
        <a href={documentsHref({ source: document.source.id })}>Close</a>
        <span>
          {previous ? <a href={documentsHref({ source: document.source.id, passage: previous.id })} aria-label="Previous passage">Previous</a> : <span aria-disabled="true">Previous</span>}
          {" "}{next ? <a href={documentsHref({ source: document.source.id, passage: next.id })} aria-label="Next passage">Next</a> : <span aria-disabled="true">Next</span>}
        </span>
      </div>
      <h2 id="stemma-doc-chosen" ref={heading} tabIndex={-1}>
        Passage {index + 1} of {document.passages.length}{passage.locator ? <>, <Text value={`${passage.locator.label} ${passage.locator.value}`} /></> : null}
      </h2>
      <p className="stemma-doc-kind" data-use={useOf(passage)}>{USE_WORDS[useOf(passage)]}</p>
      {views === undefined ? <p>Loading.</p> : shown ? (
        <p><button type="button" className="stemma-doc-button" onClick={back}>Show it in the text</button></p>
      ) : (
        <div role="note" className="stemma-doc-unshown">
          <p><strong>{view ? STATES[view.state] ?? view.state : "No source view"}. It is not marked in the text.</strong></p>
          {view ? <p><Text value={view.why.replaceAll("`", "")} /></p> : <p>This page holds no source view of this passage.</p>}
          {passage.words === undefined ? null : <blockquote><Text value={passage.words} /></blockquote>}
        </div>
      )}
      <Uses passage={passage} document={document} />
      {shown ? (
        <div className="stemma-doc-original">
          <button ref={toggle} type="button" className="stemma-doc-button" aria-expanded={original} onClick={() => setOriginal(!original)}>
            {original ? "Hide the original page" : "Show the original page, and how the text was made"}
          </button>
          {original && found?.view ? <div ref={inset} className="stemma-source stemma-doc-inset"><Compact value={true}><ViewBody found={{ ...found, view: found.view }} /></Compact></div> : null}
        </div>
      ) : null}
    </section>
  );
}

function PassageList({ document, views }: { document: EvidenceDocument; views: Map<string, SourceView | undefined> | undefined }) {
  if (document.passages.length === 0) return <p>No passage has been captured from this source, so nothing in it is marked.</p>;
  return (
    <section aria-labelledby="stemma-doc-passages" className="stemma-doc-passages">
      <h2 id="stemma-doc-passages">{plural(document.passages.length, "passage")}</h2>
      <ul className="stemma-doc-legend" aria-label="What the marks mean">
        {(["manuscript", "records", "captured"] as const).map((use) => <li key={use}><span className="stemma-doc-mark" data-use={use}>marked</span> {USE_WORDS[use]}</li>)}
      </ul>
      <ol>
        {document.passages.map((p) => {
          const view = views?.get(p.id);
          const uses = [
            p.report.length ? `the report ${p.report.length}×` : "", p.chapters.length ? `the chapters ${p.chapters.length}×` : "",
            p.citations.length ? plural(p.citations.length, "citation") : "", p.notes.length ? plural(p.notes.length, "note") : "",
          ].filter(Boolean);
          return (
            <li key={p.id}>
              <a href={documentsHref({ source: document.source.id, passage: p.id })} data-use={useOf(p)}>
                <span className="stemma-doc-where">{p.locator ? <Text value={`${p.locator.label} ${p.locator.value}`} /> : "No place recorded"}{uses.length ? `, used by ${uses.join(", ")}` : ", not used yet"}</span>
                {p.words === undefined ? null : <span className="stemma-doc-snippet"><Text value={p.words.length > 160 ? `${p.words.slice(0, 159)}…` : p.words} /></span>}
                {views !== undefined && !markable(p, view) ? <span className="stemma-doc-warn">{view ? STATES[view.state] ?? view.state : "No source view"}: not marked</span> : null}
              </a>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** A line from the chosen passage's mark to the margin that lists its uses, while both are in sight. */
function Thread({ chosen }: { chosen: string | undefined }) {
  const [path, setPath] = useState<{ d: string; x: number; y: number }>();
  useEffect(() => {
    if (chosen === undefined) {
      setPath(undefined);
      return;
    }
    let frame = 0;
    const draw = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // Every piece of the passage's mark, in the text that is shown.
        const marks = [...document.querySelectorAll<HTMLElement>(`.stemma-doc-text a[aria-current]`)];
        const to = document.querySelector<HTMLElement>(".stemma-doc-chosen h2");
        const margin = document.querySelector<HTMLElement>(".stemma-doc-margin");
        const column = marks[0]?.closest(".stemma-doc-text")?.getBoundingClientRect();
        if (marks.length === 0 || !column || !to || !margin || getComputedStyle(margin).position === "fixed") return setPath(undefined);
        const rects = marks.flatMap((m) => [...m.getClientRects()]);
        const [top, bottom] = [Math.min(...rects.map((r) => r.top)), Math.max(...rects.map((r) => r.bottom))];
        const at = to.getBoundingClientRect();
        const room = margin.getBoundingClientRect();
        if (bottom < 0 || top > window.innerHeight || room.left <= column.right) return setPath(undefined);
        // A bracket beside the lines the passage takes, and from its middle a thread to the margin's heading.
        const x0 = Math.min(column.right + 12, room.left - 24);
        // Where the margin's heading has scrolled away, the thread ends at the top of the margin.
        const [y1, x2, y2] = [(top + bottom) / 2, room.left + 2, Math.max(at.top + at.height / 2, Math.max(room.top, 0) + 16)];
        const bend = Math.max(16, (x2 - x0) / 2);
        setPath({
          d: `M${x0 - 6},${top} L${x0},${top} L${x0},${bottom} L${x0 - 6},${bottom} M${x0},${y1} C${x0 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}`, x: x2, y: y2,
        });
      });
    };
    draw();
    const later = setTimeout(draw, 300);
    window.addEventListener("scroll", draw, { passive: true, capture: true });
    window.addEventListener("resize", draw);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(later);
      window.removeEventListener("scroll", draw, { capture: true });
      window.removeEventListener("resize", draw);
    };
  }, [chosen]);
  if (path === undefined) return null;
  return <svg className="stemma-doc-thread" aria-hidden="true"><path d={path.d} /><circle r={4} cx={path.x} cy={path.y} /></svg>;
}

function Reader({ data, document, route, getView }: { data: DocumentsData; document: EvidenceDocument; route: DocumentsRoute; getView: GetSourceView }) {
  const reading = useReading(data, document, getView);
  const heading = useRef<HTMLHeadingElement>(null);
  const index = document.passages.findIndex((p) => p.id === route.passage);
  const chosen = index >= 0 ? document.passages[index] : undefined;
  useEffect(() => {
    if (route.passage === undefined) heading.current?.focus({ preventScroll: true });
  }, [document.source.id]);
  // The chosen passage is brought into the middle of the window once its text is there.
  useEffect(() => {
    if (!reading || !chosen) return;
    const mark = window.document.querySelector<HTMLElement>(`.stemma-doc-text a[data-passage="${CSS.escape(chosen.id)}"]`);
    if (mark) {
      const box = mark.getBoundingClientRect();
      const margin = window.document.querySelector<HTMLElement>(".stemma-doc-margin");
      // Over a narrow screen the margin covers the lower part of the window, so the passage goes above it.
      const covered = margin && getComputedStyle(margin).position === "fixed" ? margin.getBoundingClientRect().top : window.innerHeight;
      if (covered < window.innerHeight) {
        if (box.top < 48 || box.bottom > covered - 16) window.scrollBy(0, box.top - 64);
      } else if (box.top < 80 || box.bottom > window.innerHeight - 40) mark.scrollIntoView({ block: "center" });
    }
  }, [reading, chosen?.id]);
  useEffect(() => {
    if (!chosen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") window.location.hash = documentsHref({ source: document.source.id });
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [chosen?.id]);
  const s = document.source;
  const quoted = document.passages.filter((p) => useOf(p) === "manuscript").length;
  const whole = reading?.files.some((f) => f.text?.whole);
  return (
    <div className={chosen ? "stemma-doc-body stemma-doc-open" : "stemma-doc-body"}>
      <main className="stemma-doc-reader" aria-labelledby="stemma-doc-title">
        <header className="stemma-doc-head">
          <h1 id="stemma-doc-title" ref={heading} tabIndex={-1}><Text value={titleOf(s)} /></h1>
          <p className="stemma-doc-meta">
            {s.key === undefined ? null : <><Text value={s.key} />, </>}{s.kind === undefined ? "a source" : <Text value={s.kind.replaceAll("_", " ")} />}, {plural(s.texts, "source file")}.{" "}
            {plural(s.passages, "passage")} captured; {quoted} quoted or cited in the manuscript.{" "}
            <a href={recordHref("Source", s.id)}>Source record</a>
          </p>
        </header>
        <Lineage document={document} chosen={chosen?.id} />
        {!reading ? <p role="status">Loading the text.</p> : reading.failed !== undefined ? <ViewsFailed error={reading.failed} /> : (
          <>
            <p className="stemma-doc-about">
              {whole ? "The text as Stemma converted it from the original, from your project’s files. " : "Only the text around each passage is shown: it is what this page holds. "}
              It is converted or recognized text, not a reading of the original. A passage is marked only where its address still gives exactly the words it copied.
            </p>
            {reading.files.map(({ file, text, why }) => (
              <section key={file.id} className="stemma-doc-file" aria-label={file.title ?? file.id}>
                {reading.files.length > 1 ? <h2 className="stemma-doc-file-title"><Text value={file.title ?? file.id} /></h2> : null}
                {why !== undefined ? <p className="stemma-doc-gap">{why}</p> : text!.parts.map((part) => <Part key={`${part.stream}${part.index}`} part={part} document={document} chosen={chosen?.id} level={reading.files.length > 1 ? 3 : 2} />)}
                {text?.parts_left_out ? <p className="stemma-doc-gap">{plural(text.parts_left_out, "more part")} of this file {text.parts_left_out === 1 ? "is" : "are"} not shown, to keep the page within its size. <code>excerpt</code> shows any of them.</p> : null}
              </section>
            ))}
          </>
        )}
      </main>
      <aside className="stemma-doc-margin" aria-label={chosen ? "The passage chosen, and what uses it" : "Passages in this source"}>
        {chosen ? <Chosen key={chosen.id} passage={chosen} document={document} views={reading?.views} index={index} /> : <PassageList document={document} views={reading?.views} />}
      </aside>
      <Thread chosen={reading ? chosen?.id : undefined} />
    </div>
  );
}

/** Each source the manuscript uses, with a tick at each place it is used, start to end: the manuscript's sources at a glance. */
function Concordance({ data }: { data: DocumentsData }) {
  const [shown, setShown] = useState(40);
  const [rows, setRows] = useState<{ list: DocumentSummary[]; total: number; done: boolean }>();
  useEffect(() => {
    let current = true;
    // Those the manuscript uses come first in the list, so pages are read until one ends with a source it does not use.
    void (async () => {
      const list: DocumentSummary[] = [];
      for (let offset = 0; ; offset += PAGE) {
        const page = await data.list({ text: "", offset, limit: PAGE });
        list.push(...page.sources.filter((s) => s.places > 0));
        const done = page.sources.length < PAGE || page.sources.some((s) => s.places === 0) || list.length >= shown;
        if (!current) return;
        if (done) return setRows({ list, total: page.total, done: page.sources.length < PAGE || page.sources.some((s) => s.places === 0) });
      }
    })().catch(() => current && setRows({ list: [], total: 0, done: true }));
    return () => {
      current = false;
    };
  }, [data, shown]);
  if (!rows) return <p role="status">Loading the sources the manuscript uses.</p>;
  if (rows.list.length === 0) return null;
  return (
    <section className="stemma-doc-concordance" aria-labelledby="stemma-doc-concordance">
      <h2 id="stemma-doc-concordance">Where the manuscript uses each source</h2>
      <p className="stemma-doc-about">A tick for each quotation or citation, placed by where it stands in the manuscript, from its start on the left to its end on the right.</p>
      <ol>
        {rows.list.slice(0, shown).map((s) => (
          <li key={s.id}>
            <a href={documentsHref({ source: s.id })}>
              <span className="stemma-doc-row-title"><Text value={titleOf(s)} /></span>
              <span className="stemma-doc-strip" role="img" aria-label={`${plural(s.places, "use")}`}>
                {s.at.map((at, i) => <i key={i} style={{ left: `${(at * 100).toFixed(1)}%` }} />)}
              </span>
            </a>
          </li>
        ))}
      </ol>
      {rows.list.length > shown || !rows.done ? <button type="button" className="stemma-doc-button" onClick={() => setShown(shown + 40)}>Show more of them</button> : null}
    </section>
  );
}

function Opening({ data, count }: { data: DocumentsData; count: number | undefined }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return (
    <main className="stemma-doc-reader stemma-doc-opening" aria-labelledby="stemma-doc-title">
      <h1 id="stemma-doc-title" ref={heading} tabIndex={-1}>Your sources, read as documents</h1>
      <p>
        Choose a source to read its text. Each passage captured from it is marked where it stands, and choosing one shows every place that uses it:
        the report’s quotations, the chapters’ citations, citation records, and the notes and claims it is evidence for.
        {data.report || data.chapters ? " From the manuscript, choosing a quotation or a citation leads back here." : ""}
      </p>
      <ul className="stemma-doc-legend" aria-label="What the marks mean">
        {(["manuscript", "records", "captured"] as const).map((use) => <li key={use}><span className="stemma-doc-mark" data-use={use}>marked</span> {USE_WORDS[use]}</li>)}
      </ul>
      {count === 0 ? <p>No source is recorded yet.</p> : data.report || data.chapters ? <Concordance data={data} /> : null}
      <p className="stemma-doc-about">The record browser, under Records, lists every record of the project by type.</p>
    </main>
  );
}

export function Documents({ data, route, getView }: { data: DocumentsData; route: DocumentsRoute; getView: GetSourceView }) {
  const [count, setCount] = useState<number>();
  const asked = route.source === undefined && route.passage === undefined ? undefined : route.source !== undefined ? { id: route.source } : { passage: route.passage! };
  const key = asked === undefined ? "" : JSON.stringify(asked);
  const found = useLoaded<{ document?: EvidenceDocument | undefined; failed?: string }>(key, async () => (asked ? { document: await data.document(asked) } : {}), (failed) => ({ failed }));
  // A passage named alone is shown in its source, under the source's own address.
  useEffect(() => {
    if (route.source === undefined && route.passage !== undefined && found?.document) {
      window.history.replaceState(null, "", documentsHref({ source: found.document.source.id, passage: route.passage }));
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    }
  }, [found]);
  const passageAlone = route.source === undefined && route.passage !== undefined;
  // On a narrow screen the list folds away while a document is read.
  const [listed, setListed] = useState(asked === undefined);
  useEffect(() => setListed(asked === undefined), [route.source]);
  return (
    <div className="stemma-docs" data-listed={listed ? "" : undefined} data-reading={asked ? "" : undefined}>
      <button type="button" className="stemma-doc-drawer" aria-expanded={listed} aria-controls="stemma-doc-rail" onClick={() => setListed(!listed)}>
        {listed ? "Hide the list of sources" : `All sources${count === undefined ? "" : ` (${count.toLocaleString("en-US")})`}`}
      </button>
      <Rail data={data} route={route} count={setCount} />
      {asked === undefined ? <Opening data={data} count={count} />
        : !found ? <main className="stemma-doc-reader"><p role="status">Loading.</p></main>
        : found.failed !== undefined ? <main className="stemma-doc-reader"><ViewsFailed error={found.failed} /></main>
        : !found.document ? (
          <main className="stemma-doc-reader" aria-labelledby="stemma-doc-title">
            <h1 id="stemma-doc-title" tabIndex={-1}>{passageAlone ? "No source holds that passage" : "No such source"}</h1>
            <p>{passageAlone ? "No passage of a source in this data has that ID. It may be retired, or left out." : "No source in this data has that ID. It may be retired, or left out."} Choose one from the list.</p>
          </main>
        )
        : <Reader key={found.document.source.id} data={data} document={found.document} route={{ ...route, source: found.document.source.id }} getView={getView} />}
    </div>
  );
}
