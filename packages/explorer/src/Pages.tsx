// The typeset pages in the served explorer, and the trail from a sentence on a
// page to its claims and their evidence and back (CONTRACT-005 M, "Typeset
// pages"; UF-012-03, UF-012-04). The page finds nothing: where a sentence lies
// comes from the map of the PDF's links, and what it is linked to comes from the
// server's `record trace` of the files as they are now. A sentence with no
// linked claim is not a control on a page and is said to have none. Everything
// from a record or a chapter is a text node.
import { useEffect, useRef, useState } from "react";
import { recordedComparisonWords, type PageRegion, type PagesAnswer, type ReadyPages } from "../../core/src/typeset-pages.ts";
import type { ListedSentence, Trace, TraceSentence } from "../../graph/src/trace.ts";
import { CannotDraw, type PdfPages } from "./pdf-engine.ts";
import type { Read } from "./remote.ts";
import { PAGE_SOURCES, pagesHref, type PageSource, type PagesRoute, recordHref } from "./route.ts";
import { Prose, Text, useLoaded } from "./SourcePanel.tsx";

export interface PageData {
  read: Read;
  /** The PDF of one kind with this digest, opened once its bytes have proved themselves. */
  pdf(kind: PageSource, sha256: string): Promise<PdfPages>;
}

type Ready = ReadyPages;
/** How often a preview being typeset is asked for again. */
const ASK_AGAIN_MS = 700;
type Found<T> = { value: T; failed?: undefined } | { value?: undefined; failed: string };

const asked = <T,>(call: () => Promise<T>): Promise<Found<T>> => call().then((value) => ({ value }));
const failure = (failed: string) => ({ failed });

const TABS: Record<PageSource, string> = { preview: "Preview", draft: "Draft build", "camera-ready": "Camera-ready build" };

const words = (state: string) => state.replaceAll("_", " ");
const own = <T,>(held: Record<string, T>, name: string): T | undefined => (Object.hasOwn(held, name) ? held[name] : undefined);
const pageList = (regions: PageRegion[]) => [...new Set(regions.map((r) => r.page))];

/** A record's page in the record browser, with what the trace says of it. */
function RecordLink({ trace, id }: { trace: Trace; id: string }) {
  const record = own(trace.records, id);
  if (!record) return <><Text value={id} /> (not shown)</>;
  const locator = record.locator ? Object.values(record.locator).map(String).join(" ") : "";
  return (
    <>
      <a className="st:underline" href={recordHref(record.type, id)}>{record.label.startsWith(`${record.type}: `) ? null : `${record.type}: `}<Text value={record.label} /></a>
      {locator === "" ? null : <> (<Text value={locator} />)</>}
      {record.states.length === 0 ? null : <span className="st:text-muted"> [{record.states.map(words).join(", ")}]</span>}
    </>
  );
}

function Claim({ trace, id, kind }: { trace: Trace; id: string; kind: PageSource }) {
  const claim = trace.claims.find((c) => c.id === id);
  const record = own(trace.records, id);
  return (
    <section className="st:mt-3 st:border-t st:border-line st:pt-2" data-claim={id}>
      <h3 className="st:font-semibold">Claim</h3>
      <p><RecordLink trace={trace} id={id} /></p>
      {record?.text === undefined ? null : <blockquote className="st:my-1 st:border-l-4 st:border-line st:pl-2"><Text value={record.text} /></blockquote>}
      {!claim ? <p role="note">This claim cannot be followed. The broken links below say why.</p> : (
        <>
          {claim.evidence.length === 0 && claim.inferences.length === 0 ? <p>No evidence is recorded for this claim.</p> : null}
          <ul className="st:list-disc st:pl-5">
            {claim.evidence.map((link) => (
              <li key={link.attestation} className="st:my-1">
                <p>Recorded as “<Text value={link.stance} />”: <RecordLink trace={trace} id={link.attestation} /></p>
                {link.evidence === undefined || link.passages.includes(link.evidence) ? null : <p><RecordLink trace={trace} id={link.evidence} /></p>}
                {link.passages.map((passage) => {
                  const held = own(trace.records, passage);
                  return (
                    <div key={passage}>
                      <p><RecordLink trace={trace} id={passage} /></p>
                      {held?.text === undefined ? null : <blockquote className="st:my-1 st:border-l-4 st:border-line st:pl-2">“<Text value={held.text} />”</blockquote>}
                      {held?.source === undefined ? null : <p><RecordLink trace={trace} id={held.source} /></p>}
                    </div>
                  );
                })}
              </li>
            ))}
            {claim.inferences.map((one) => (
              <li key={one.id}>Concluded by a recorded inference, <RecordLink trace={trace} id={one.id} />{one.premises.length === 0 ? null : <>, from {one.premises.map((p) => <span key={p}> <RecordLink trace={trace} id={p} />;</span>)}</>}</li>
            ))}
          </ul>
        </>
      )}
      <p><a className="st:underline" href={pagesHref({ kind, at: "record", id })}>Every sentence that uses this claim</a></p>
    </section>
  );
}

function Gaps({ trace }: { trace: Trace }) {
  if (trace.gaps.length === 0 && trace.manuscript.unread.length === 0) return null;
  return (
    <section className="st:mt-3">
      <h3 className="st:font-semibold">Links that cannot be followed</h3>
      <ul className="st:list-disc st:pl-5">
        {trace.gaps.map((gap, i) => (
          <li key={i}>{gap.status}: from <Text value={gap.from} />{gap.to === undefined ? null : <> to <Text value={gap.to} /></>}: <Text value={gap.why} /></li>
        ))}
        {trace.manuscript.unread.map((path) => <li key={path}><Text value={path} /> could not be read, so links in it are not known.</li>)}
      </ul>
    </section>
  );
}

/** One sentence in the list of those a record leads to, with where it lies on the pages shown. */
function SentenceRow({ sentence, kind, made }: { sentence: TraceSentence; kind: PageSource; made: Ready | undefined }) {
  const at = made ? pageList(own(made.regions, sentence.locus) ?? []) : [];
  return (
    <li className="st:my-1">
      <a className="st:underline" href={pagesHref({ kind, at: "sentence", locus: sentence.locus })}><Text value={sentence.text} /></a>
      <span className="st:text-muted">
        {" "}<Text value={sentence.path} />{sentence.line === undefined ? "" : `, line ${sentence.line}`}.
        {!made ? "" : at.length === 0 ? " It has no place on these pages." : ` Page ${at.join(" and ")}.`}
        {sentence.claims.length === 0 ? " No linked claim." : ""}
      </span>
    </li>
  );
}

/** From a sentence to its claims and their evidence, or from a record back to its sentences. */
function Trail({ read, route, made }: { read: Read; route: PagesRoute & { at: "sentence" | "record" }; made: Ready | undefined }) {
  const from = route.at === "sentence" ? route.locus : route.id;
  const found = useLoaded<Found<{ trace: Trace | null }>>(from, () => asked(() => read<{ trace: Trace | null }>("/api/trace", { from })), failure);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [from]);
  const trace = found?.value?.trace;
  const back = pagesHref({ kind: route.kind, at: "page", page: (route.at === "sentence" && made ? pageList(own(made.regions, route.locus) ?? [])[0] : undefined) ?? 1 });
  const sentence = route.at === "sentence" ? trace?.sentences[0] : undefined;
  const elsewhere = route.at === "sentence" && made ? pageList(own(made.regions, route.locus) ?? []) : [];
  return (
    <aside className="stemma-trail" aria-labelledby="stemma-trail-heading" onKeyDown={(event) => { if (event.key === "Escape") window.location.hash = back; }}>
      <p><a className="st:underline" href={back}>Back to the page</a></p>
      <h2 id="stemma-trail-heading" ref={heading} tabIndex={-1} className="st:text-lg st:font-semibold">{route.at === "sentence" ? "Sentence" : "Sentences that lead from this record"}</h2>
      {!found ? <p role="status">Following the links.</p> : null}
      {found?.failed === undefined ? null : <p role="alert">The links could not be followed: <Text value={found.failed} /></p>}
      {found?.value && !trace ? <p role="note">The chapter files and records hold nothing by that name.</p> : null}
      {sentence ? (
        <>
          <blockquote className="st:my-1 st:border-l-4 st:border-line st:pl-2"><Text value={sentence.text} /></blockquote>
          <p className="st:text-muted"><Text value={sentence.path} />{sentence.line === undefined ? "" : `, line ${sentence.line}`}</p>
          {elsewhere.length > 1 ? <p>It runs over pages {elsewhere.map((page) => <a key={page} className="st:mr-1 st:underline" href={pagesHref({ kind: route.kind, at: "page", page })}>{page}</a>)}</p> : null}
          {made && elsewhere.length === 0 ? <p role="note">No place for this sentence was found on these pages.</p> : null}
          {sentence.claims.length === 0
            ? <p role="note"><strong>No linked claim.</strong> No claim mark holds this sentence, so nothing here shows what supports it.</p>
            : <p role="note">These are links that were recorded. They do not show that the evidence supports the sentence, and a support result on a record is a recorded model judgment, not verification.</p>}
          {sentence.claims.map((id) => <Claim key={id} trace={trace!} id={id} kind={route.kind} />)}
          {sentence.citations.length === 0 ? null : (
            <section className="st:mt-3 st:border-t st:border-line st:pt-2">
              <h3 className="st:font-semibold">Citations in the sentence</h3>
              <p className="st:text-muted">A citation is not a link to a claim.</p>
              <ul className="st:list-disc st:pl-5">
                {sentence.citations.map((c, i) => (
                  <li key={i}>
                    <Text value={c.key} />{c.locator === undefined ? "" : `, ${String((c.locator as { label: string }).label)} ${String((c.locator as { value: string }).value)}`}
                    {[...c.record === undefined ? [] : [c.record], ...c.passage === undefined ? [] : [c.passage], ...c.sources].map((id) => <p key={id}><RecordLink trace={trace!} id={id} /></p>)}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      ) : null}
      {trace && route.at === "record" ? (
        <>
          <p><RecordLink trace={trace} id={route.id} /></p>
          {trace.sentences.length === 0 ? <p role="note">No sentence of the chapter files leads from this record.</p> : <ul className="st:list-disc st:pl-5" data-sentences="">{trace.sentences.map((s) => <SentenceRow key={s.locus} sentence={s} kind={route.kind} made={made} />)}</ul>}
        </>
      ) : null}
      {trace ? <Gaps trace={trace} /> : null}
    </aside>
  );
}

/** The sentences as real text, which is how a page is read and picked from without sight of it or a pointer. */
function ReadingText({ sentences, kind, selected, label }: { sentences: ListedSentence[]; kind: PageSource; selected: string | undefined; label: string }) {
  return (
    <section aria-label={label} className="stemma-reading-text">
      <h2 className="st:font-semibold">{label}</h2>
      {sentences.length === 0 ? <p>No sentence of the chapter files.</p> : (
        <ol className="st:list-none st:pl-0">
          {sentences.map((s) => (
            <li key={s.locus} className="st:my-1" data-sentence={s.locus} data-linked={s.claims.length > 0 ? "yes" : "no"}>
              {s.claims.length > 0 ? (
                <><a className="st:underline" aria-current={selected === s.locus ? "true" : undefined} href={pagesHref({ kind, at: "sentence", locus: s.locus })}><Text value={s.text} /></a> <span className="st:text-muted">(has claim link)</span></>
              ) : <><Text value={s.text} /> <span className="st:text-muted">(no linked claim)</span></>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** One page of the PDF, drawn on a canvas, with a link laid over each piece of a sentence that has a claim link. */
function Drawn({ data, made, page, sentences, selected }: { data: PageData; made: Ready; page: number; sentences: ListedSentence[]; selected: string | undefined }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<"drawing" | "drawn" | { why: string }>("drawing");
  const [large, setLarge] = useState(false);
  useEffect(() => {
    const stop = new AbortController();
    setState("drawing");
    (async () => {
      const pdf = await data.pdf(made.kind, made.pdf_sha256);
      if (pdf.pageCount !== made.pages.length) throw new CannotDraw("The PDF does not have the number of pages its map states.");
      await pdf.draw(page, canvas.current!, 1800, stop.signal);
    })().then(
      () => !stop.signal.aborted && setState("drawn"),
      (error: unknown) => !stop.signal.aborted && setState({ why: error instanceof Error ? error.message : String(error) }),
    );
    return () => stop.abort();
  }, [data, made.kind, made.pdf_sha256, page]);
  const percent = (part: number) => `${part * 100}%`;
  const place = (r: PageRegion) => ({ left: percent(r.left), top: percent(r.top), width: percent(r.width), height: percent(r.height) });
  const marks = state !== "drawn" ? [] : sentences.flatMap((s) => (own(made.regions, s.locus) ?? []).filter((r) => r.page === page).map((r, i) => ({ s, r, i })));
  return (
    <figure className="st:m-0" data-page={page} data-drawn={typeof state === "string" ? state : "failed"}>
      <figcaption><button type="button" className="stemma-zoom" aria-pressed={large} onClick={() => setLarge(!large)}>Larger</button></figcaption>
      {typeof state === "object" ? <p role="alert">The page could not be drawn: <Text value={state.why} /> Its sentences are in the reading text.</p> : null}
      {state === "drawing" ? <p role="status">Drawing the page.</p> : null}
      <div className="stemma-sheet" tabIndex={0} role="region" aria-label={`Page ${page}, scrollable`} hidden={typeof state === "object"}>
        <div className="stemma-leaf" style={{ width: large ? "200%" : "100%" }}>
          <canvas ref={canvas} role="img" aria-label={`Page ${page} of ${made.pages.length}, drawn from the PDF. Its sentences are in the reading text.`} style={{ width: "100%" }} />
          {/* The reading text holds the same links for a keyboard and a screen reader, so these are not read twice. */}
          {marks.map(({ s, r, i }) => (
            s.claims.length > 0
              ? <a key={`${s.locus} ${i}`} className="stemma-on-page" data-locus={s.locus} data-selected={selected === s.locus ? "yes" : undefined} href={pagesHref({ kind: made.kind, at: "sentence", locus: s.locus })} title="This sentence has a claim link" tabIndex={-1} aria-hidden="true" style={place(r)} />
              : selected === s.locus ? <div key={`${s.locus} ${i}`} className="stemma-on-page" data-selected="yes" data-unlinked="yes" aria-hidden="true" style={place(r)} /> : null
          ))}
        </div>
      </div>
    </figure>
  );
}

const UNDERLINED = "A sentence with a claim link is underlined on the page. The link says what was recorded, not that the evidence supports the sentence.";

function Statement({ made }: { made: Ready }) {
  if (made.preview) {
    const { parity, problems } = made.preview;
    return (
      <>
        <p role="note" className="stemma-statement">
          <strong>PREVIEW, not a build output.</strong> Stemma’s command typeset these pages on this computer with Typst {made.typst}, from the records and chapter files as shown here. Your browser only draws them.{" "}
          It is typeset as a draft, so every page carries the mark UNVERIFIED DRAFT. Nothing was written in your project, and no check, build or release counts it.{" "}
          {UNDERLINED} To change the text, ask your assistant: this page then reads the files again, and the preview is typeset anew when you open it.
        </p>
        <div role="note" className="stemma-statement" data-parity={parity.state}>
          <p>
            <strong>Match with print: {parity.state === "differs" ? "differs" : "cannot tell"}.</strong>{" "}
            {parity.state === "differs" ? "" : "Stemma has no tested comparison that could show that a preview matches a print build, so it never says that one does."}
          </p>
          {parity.reasons.map((reason, i) => <p key={i}><Text value={reason} /></p>)}
        </div>
        {problems.length === 0 ? null : (
          <details data-problems="">
            <summary className="st:cursor-pointer st:underline">What typesetting found and says about these pages: {problems.length}</summary>
            <ul className="st:list-disc st:pl-5">{problems.map((problem, i) => <li key={i}><Prose value={problem} /></li>)}</ul>
          </details>
        )}
      </>
    );
  }
  return (
    <p role="note" className="stemma-statement" data-comparison={made.comparison.state}>
      <strong>Built pages, from <code>build/{made.kind}/</code>.</strong> The files there give these as <code>build {made.kind}</code>’s rendering with a link around each sentence, made apart from book.pdf, and record that it was made with Typst {made.typst}.{" "}
      {recordedComparisonWords(made.comparison)}{" "}
      {made.kind === "draft" ? "A draft build marks every page UNVERIFIED DRAFT. " : ""}
      Stemma shows them only while the data identity recorded there is that of the records and chapter files shown here. It cannot tell who wrote the files in that folder.{" "}
      {UNDERLINED}
    </p>
  );
}

/** What there is of one kind of pages. A preview being typeset is asked for again until there is something else. */
function usePages(read: Read, kind: PageSource): Found<PagesAnswer> | undefined {
  const [found, setFound] = useState<Found<PagesAnswer>>();
  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    const ask = () => read<PagesAnswer>("/api/pages", { kind }).then(
      (value) => {
        if (!current) return;
        setFound({ value });
        if (value.state === "compiling") timer = setTimeout(ask, ASK_AGAIN_MS);
      },
      (error: unknown) => current && setFound(failure(String(error))),
    );
    void ask();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [read, kind]);
  return found;
}

/** What is shown of one kind of pages: the page and its reading text, or why there are none. */
function Sheet({ data, route, made, sentences }: { data: PageData; route: PagesRoute; made: Ready; sentences: ListedSentence[] }) {
  const selected = route.at === "sentence" ? route.locus : undefined;
  const firstPage = (locus: string) => own(made.regions, locus)?.[0]?.page;
  const [kept, setKept] = useState(1);
  const wanted = route.at === "page" ? route.page : (selected === undefined ? undefined : firstPage(selected)) ?? kept;
  const page = Math.min(Math.max(1, wanted), made.pages.length);
  useEffect(() => setKept(page), [page]);
  const here = (locus: string) => (own(made.regions, locus) ?? []).filter((r) => r.page === page).sort((a, b) => a.top - b.top || a.left - b.left)[0];
  const onPage = sentences.flatMap((s) => {
    const first = here(s.locus);
    return first ? [{ s, first }] : [];
  }).sort((a, b) => a.first.top - b.first.top || a.first.left - b.first.left).map((one) => one.s);
  const nowhere = sentences.filter((s) => !own(made.regions, s.locus)?.length);
  const to = (n: number, words: string) => (n < 1 || n > made.pages.length
    ? <span aria-disabled="true">{words}</span>
    : <a href={pagesHref({ kind: route.kind, at: "page", page: n })}>{words}</a>);
  return (
    <>
      <Statement made={made} />
      <nav aria-label="Pages" className="stemma-pager">
        {to(page - 1, "Previous page")}
        <span>Page {page} of {made.pages.length}</span>
        {to(page + 1, "Next page")}
        <label>Go to page
          <input type="number" min={1} max={made.pages.length} key={page} defaultValue={page} onKeyDown={(event) => {
            const n = Number(event.currentTarget.value);
            if (event.key === "Enter" && Number.isInteger(n) && n >= 1 && n <= made.pages.length) window.location.hash = pagesHref({ kind: route.kind, at: "page", page: n });
          }} />
        </label>
      </nav>
      <Drawn data={data} made={made} page={page} sentences={onPage} selected={selected} />
      <ReadingText sentences={onPage} kind={route.kind} selected={selected} label={`Reading text of page ${page}`} />
      {nowhere.length === 0 ? null : (
        <details>
          <summary className="st:cursor-pointer st:underline">Sentences with no place found on these pages: {nowhere.length}</summary>
          <ReadingText sentences={nowhere} kind={route.kind} selected={selected} label="Not found on the pages" />
        </details>
      )}
    </>
  );
}

function Kind({ data, route, sentences }: { data: PageData; route: PagesRoute; sentences: ListedSentence[] }) {
  const found = usePages(data.read, route.kind);
  const made = found?.value?.state === "ready" ? found.value : undefined;
  return (
    <>
      <main className="stemma-reading" data-pages={found?.value?.state ?? (found?.failed === undefined ? "loading" : "failed")}>
        <h1 className="st:text-lg st:font-semibold">Typeset pages: {TABS[route.kind].toLowerCase()}</h1>
        {!found ? <p role="status">Asking for the pages.</p> : null}
        {found?.value?.state === "compiling" ? <p role="status">Typesetting the preview with Typst on this computer. {found.value.seconds >= 3 ? `${found.value.seconds} seconds so far. ` : ""}No earlier pages are shown meanwhile.</p> : null}
        {found?.failed === undefined ? null : <p role="alert">The pages could not be asked for: <Text value={found.failed} /></p>}
        {made ? <Sheet data={data} route={route} made={made} sentences={sentences} /> : null}
        {found?.value?.state === "unavailable" ? (
          <>
            <p role="note" data-reason={found.value.reason}><strong>No pages are shown.</strong> <Prose value={found.value.why} /></p>
            <ReadingText sentences={sentences} kind={route.kind} selected={route.at === "sentence" ? route.locus : undefined} label="The chapters’ sentences, not typeset" />
          </>
        ) : null}
      </main>
      {route.at === "page" ? null : <Trail read={data.read} route={route} made={made} />}
    </>
  );
}

export function Pages({ data, route }: { data: PageData; route: PagesRoute }) {
  const found = useLoaded<Found<{ sentences: ListedSentence[] } | null>>("sentences", () => asked(() => data.read<{ sentences: ListedSentence[] } | null>("/api/sentences", {})), failure);
  return (
    <div className={route.at === "page" ? "stemma-manuscript stemma-pages" : "stemma-manuscript stemma-pages stemma-open"}>
      <nav aria-label="Kind of pages" className="stemma-views stemma-kinds">
        {PAGE_SOURCES.map((kind) => (
          <a key={kind} aria-current={route.kind === kind ? "page" : undefined}
            href={pagesHref(route.at === "page" ? { kind, at: "page", page: 1 } : { ...route, kind })}>{TABS[kind]}</a>
        ))}
      </nav>
      {!found ? <main className="stemma-reading"><p role="status">Reading the chapters’ sentences.</p></main> : null}
      {found?.failed === undefined ? null : <main className="stemma-reading"><p role="alert">The sentences could not be read: <Text value={found.failed} /></p></main>}
      {found?.value === undefined ? null : <Kind key={route.kind} data={data} route={route} sentences={found.value?.sentences ?? []} />}
    </div>
  );
}
