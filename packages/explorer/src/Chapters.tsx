// The chapter files in the manuscript browser (CONTRACT-005 L, "The chapter
// files"; US-118): the text as the checks read it, with each citation and
// bibliography entry opening its source. The page finds no link: it follows what
// the view holds. Everything from a chapter, a record or the citation processor
// is a text node: nothing in it is read as markup, run, or loaded. The source is
// shown with the record panel's own parts and rules.
import { Fragment, type ReactNode, useContext, useRef } from "react";
import type {
  ChapterCitation, ChapterNode, ChapterNote, ChapterPart, ChaptersView, FormattedRun,
} from "../../core/src/manuscript-view.ts";
import { CitedWork, goTo, Pane, useFirstMark, UsesOf } from "./Manuscript.tsx";
import { type GetSourceView, load, type Loaded, Prose, Served, STATES, Text, useLoaded, ViewBody, ViewsFailed } from "./SourcePanel.tsx";
import { manuscriptHref, type ManuscriptRoute } from "./route.ts";

const href = (to: { kind: "citation"; note: number; index: number } | { kind: "source"; id: string } | { kind: "text" }) =>
  manuscriptHref({ ...to, chapters: true });

const Formatted = ({ runs }: { runs: FormattedRun[] }) => (
  <>{runs.map((run, i) => (run.italic ? <em key={i}><Text value={run.text} /></em> : <Text key={i} value={run.text} />))}</>
);

const Words = ({ citation }: { citation: ChapterCitation }) => (
  citation.text === undefined ? <>[Citation not shown. <Text value={citation.withheld ?? ""} />]</> : <Formatted runs={citation.text} />
);

/** An item of a cluster that holds several, which the processor formats together. */
const itemName = (citation: ChapterCitation) => `${citation.key}${citation.locator === undefined ? "" : `, ${citation.locator}`}`;

interface Reading {
  notes: ChapterNote[];
  open: string;
}

/** One cluster in its note: the passage's words where the build gives them, then the citation. Each opens its source. */
function ClusterLinks({ note, items, open }: { note: ChapterNote; items: number[]; open: string }) {
  const link = (index: number, className: string, children: ReactNode, more: Record<string, string> = {}) => {
    const to = href({ kind: "citation", note: note.number, index });
    return <a href={to} className={className} aria-current={open === to ? "true" : undefined} {...more}>{children}</a>;
  };
  const quoted = items.flatMap((index) => {
    const quotation = note.citations[index]!.note_quotation;
    return quotation ? [{ index, quotation }] : [];
  });
  const first = note.citations[items[0]!]!;
  const state = (citation: ChapterCitation) => ({ "data-citation": "", "data-state": citation.view.state });
  return (
    <>
      {quoted.map(({ index, quotation }) => (
        <Fragment key={index}>
          {link(index, "stemma-quotation", quotation.block
            ? <span className="st:block st:whitespace-pre-wrap st:font-mono"><Text value={quotation.text} /></span>
            : <>“<Text value={quotation.text} />”</>, { "data-chapter-quotation": "" })}{" "}
        </Fragment>
      ))}
      {items.length === 1
        ? link(items[0]!, "stemma-citation", <Words citation={first} />, state(first))
        : (
          <>
            <Words citation={first} />{" "}
            <span className="st:text-sm">[Open each: {items.map((index, n) => (
              <Fragment key={index}>{n > 0 ? "; " : null}{link(index, "stemma-citation", <Text value={itemName(note.citations[index]!)} />, state(note.citations[index]!))}</Fragment>
            ))}]</span>
          </>
        )}
    </>
  );
}

const noteName = (note: ChapterNote) => `${note.endnote ? "Endnote" : "Footnote"} ${note.label}`;

function Parts({ reading, parts, inNote }: { reading: Reading; parts: ChapterPart[]; inNote: ChapterNote | undefined }) {
  return (
    <>
      {parts.map((part, i) => {
        switch (part.kind) {
          case "break": return <br key={i} />;
          case "withheld": return <span key={i} className="stemma-broken">[Text withheld: it begins as a path on someone’s machine.]</span>;
          case "note": {
            const note = reading.notes[part.note - 1]!;
            return <sup key={i}><button type="button" id={`stemma-ref-${note.number}`} className="stemma-note-ref" aria-label={`Go to ${noteName(note).toLowerCase()}`} onClick={() => goTo(`stemma-note-${note.number}`)}>{note.label}</button></sup>;
          }
          case "cluster": return inNote ? <ClusterLinks key={i} note={inNote} items={part.items} open={reading.open} /> : null;
          case "text": {
            let made: ReactNode = <Text value={part.text} />;
            if (part.emphasis) made = <em>{made}</em>;
            if (part.strong) made = <strong>{made}</strong>;
            return part.lang === undefined && part.dir === undefined ? <Fragment key={i}>{made}</Fragment> : <span key={i} lang={part.lang} dir={part.dir}>{made}</span>;
          }
        }
      })}
    </>
  );
}

function Nodes({ reading, nodes, inNote }: { reading: Reading; nodes: ChapterNode[]; inNote?: ChapterNote | undefined }) {
  const parts = (of: ChapterPart[]) => <Parts reading={reading} parts={of} inNote={inNote} />;
  const within = (of: ChapterNode[]) => <Nodes reading={reading} nodes={of} inNote={inNote} />;
  return (
    <>
      {nodes.map((node, i) => {
        switch (node.kind) {
          case "heading": {
            const Tag = `h${node.level}` as "h1" | "h2" | "h3" | "h4";
            return <Tag key={i}>{parts(node.parts)}</Tag>;
          }
          case "paragraph": return <p key={i}>{parts(node.parts)}</p>;
          case "quote": return <blockquote key={i} lang={node.lang} dir={node.dir} className="st:border-l-4 st:border-line st:pl-3">{within(node.children)}</blockquote>;
          case "list": {
            const items = node.items.map((item, n) => <li key={n}>{within(item)}</li>);
            return node.ordered ? <ol key={i} start={node.start}>{items}</ol> : <ul key={i}>{items}</ul>;
          }
          case "table": return (
            <figure key={i}>
              <table className="stemma-table">
                <thead><tr>{node.head.map((cell, n) => <th key={n}>{parts(cell)}</th>)}</tr></thead>
                <tbody>{node.rows.map((row, r) => <tr key={r}>{row.map((cell, n) => <td key={n}>{parts(cell)}</td>)}</tr>)}</tbody>
              </table>
              {node.caption ? <figcaption>{parts(node.caption)}</figcaption> : null}
            </figure>
          );
          case "figure": return (
            <figure key={i}>
              <p className="st:text-muted">[A figure. Its image is not shown.{node.alt === undefined ? null : <> Alternative text: <Text value={node.alt} /></>}]</p>
              {node.caption ? <figcaption>{parts(node.caption)}</figcaption> : null}
            </figure>
          );
          case "alternatives": return <section key={i} aria-label="Alternative interpretations">{within(node.children)}</section>;
          case "unconverted": return (
            <div key={i} role="note" className="stemma-unconverted">
              <p className="st:text-sm st:text-muted">Unconverted content, as written:</p>
              {node.text === undefined ? <p className="stemma-broken">[Withheld: it holds what looks like a path on someone’s machine.]</p> : <pre className="st:whitespace-pre-wrap"><Text value={node.text} /></pre>}
            </div>
          );
        }
      })}
    </>
  );
}

function NoteList({ reading, notes, label }: { reading: Reading; notes: ChapterNote[]; label: string }) {
  if (notes.length === 0) return null;
  return (
    <section aria-label={label}>
      <h2>{label}</h2>
      <ol className="stemma-notes stemma-chapter-notes">
        {notes.map((note) => (
          <li key={note.number} id={`stemma-note-${note.number}`} tabIndex={-1}>
            <span className="stemma-note-label">{note.label}</span>
            <Nodes reading={reading} nodes={note.body} inNote={note} />
            <p><button type="button" className="stemma-back" aria-label={`Back to the text from ${noteName(note).toLowerCase()}`} onClick={() => goTo(`stemma-ref-${note.number}`)}>Back to the text</button></p>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** What the reader is reading: the chapter files as read, never the printed PDF. */
function Statement() {
  const served = useContext(Served);
  return (
    <p role="note" className="stemma-statement">
      <strong>These are the chapter files as {served ? "Stemma read them from your project" : "the export read them"}, not the typeset PDF.</strong>{" "}
      Citations are formatted as <code>build draft</code> formats them: one that stands in the running text is a footnote. Footnotes are listed after the text.{" "}
      {served ? "Where the original of a source can be shown, its page is beside the converted text, and the quoted words are marked on it only where Stemma can tell where they lie; elsewhere it says why not." : "This offline file cannot show originals."}{" "}
      Choose a note’s citation or a bibliography entry to see its source. Words are highlighted only where the citation names a captured passage that agrees with what the chapter cites now; a highlight does not show that the words support the sentence.
    </p>
  );
}

function ChapterTexts({ view, open }: { view: ChaptersView; open: string }) {
  const reading = { notes: view.notes, open };
  return (
    <>
      {view.chapters.map((chapter) => (
        <article key={chapter.path} aria-label={chapter.title ?? chapter.path} data-chapter={chapter.path}>
          <Nodes reading={reading} nodes={chapter.body} />
          <NoteList reading={reading} notes={chapter.endnotes.map((n) => view.notes[n - 1]!)} label="Endnotes" />
        </article>
      ))}
      <NoteList reading={reading} notes={view.notes.filter((n) => !n.endnote)} label="Footnotes" />
      {view.bibliography.length === 0 ? null : (
        <section aria-label="Bibliography">
          <h2>Bibliography</h2>
          <ul className="stemma-bibliography">
            {view.bibliography.map((entry, n) => {
              const words = entry.text === undefined ? <>[Entry not shown. <Text value={entry.withheld ?? ""} />]</> : <Formatted runs={entry.text} />;
              if (entry.source === undefined) return <li key={n}><span className="stemma-broken">{words}</span></li>;
              const to = href({ kind: "source", id: entry.source });
              return <li key={n}><a href={to} className="stemma-entry" data-entry={entry.source} aria-current={open === to ? "true" : undefined}>{words}</a></li>;
            })}
          </ul>
        </section>
      )}
    </>
  );
}

/** Where takeover found the citing sentence, as the records say. */
function InOriginal({ citation }: { citation: ChapterCitation }) {
  const place = citation.original;
  return (
    <section className="stemma-in-original">
      <p><strong>Place in the file that was taken over</strong></p>
      {!place ? <p>No place is recorded. <code>takeover</code> records one for each citation it reads; text written since has none.</p> : (
        <>
          {place.file === undefined ? null : <p>File: <Text value={place.file} /></p>}
          {place.sentence === undefined ? null : <p>The sentence: <Text value={place.sentence} /></p>}
          {place.citation === undefined ? null : <p>The citation: <Text value={place.citation} /></p>}
          {place.sentence_changed ? <p role="note">The sentence has changed since takeover read it. The place is where it stood then.</p> : null}
        </>
      )}
    </section>
  );
}

/** One citation in its source, as the chapter cites it now. */
function CitationSource({ citation, getView }: { citation: ChapterCitation; getView: GetSourceView }) {
  const found = useLoaded<Loaded>(
    citation.view.id,
    () => load({ id: citation.view.id, kind: "citation" }, async () => citation.view, getView),
    (failed) => ({ view: undefined, passages: [], failed }),
  );
  const box = useFirstMark(found);
  return (
    <div ref={box} className="stemma-quoted" data-state={found?.view?.state}>
      {!found ? <p>Loading.</p> : found.failed !== undefined ? <ViewsFailed error={found.failed} /> : found.view
        ? <ViewBody found={{ ...found, view: found.view }} />
        : <p role="note"><Prose value="There is no source view of this citation, so nothing is highlighted." /></p>}
      <UsesOf found={found} />
    </div>
  );
}

const PaneLink = ({ note, index, children }: { note: number; index: number; children: ReactNode }) => (
  <a className="st:underline" href={href({ kind: "citation", note, index })}>{children}</a>
);

function CitationPane({ view, note, index, getView }: { view: ChaptersView; note: ChapterNote; index: number; getView: GetSourceView }) {
  const citation = note.citations[index]!;
  const listed = view.bibliography.some((e) => e.source !== undefined && e.source === citation.entry);
  return (
    <>
      <p><strong>{noteName(note)}:</strong> <Words citation={citation} /></p>
      {citation.as_found === undefined ? null : <p>As takeover found it: <Text value={citation.as_found} /></p>}
      {citation.source === undefined ? <p role="note">No source is linked to this citation.</p> : <p><strong>Cited source:</strong> <CitedWork view={view} id={citation.source} /></p>}
      <InOriginal citation={citation} />
      {citation.quoted.length === 0 ? null : (
        <>
          <p><strong>Words the chapter quotes from it</strong></p>
          {citation.quoted.map((words, i) => <blockquote key={i} className="st:my-1 st:border-l-4 st:border-line st:pl-2">“<Text value={words} />”</blockquote>)}
        </>
      )}
      <CitationSource citation={citation} getView={getView} />
      {listed ? <p><a className="st:underline" href={href({ kind: "source", id: citation.entry! })}>This work in the bibliography, and every place the chapters cite it</a></p> : null}
    </>
  );
}

/** One bibliography entry's work: a first citation of it in its source, and every place the chapters cite it. */
function EntryPane({ view, source, getView }: { view: ChaptersView; source: string; getView: GetSourceView }) {
  const entry = view.bibliography.find((e) => e.source === source)!;
  const at = (place: { note: number; citation: number }) => ({ note: view.notes[place.note - 1]!, citation: view.notes[place.note - 1]!.citations[place.citation]! });
  // The first place that opens highlighted, else the first of all. No text is matched to choose it.
  const first = entry.places.find((place) => at(place).citation.view.state === "highlighted") ?? entry.places[0];
  return (
    <>
      <p><strong>Source:</strong> <CitedWork view={view} id={source} /></p>
      <p className="st:my-1">{entry.text === undefined ? <Text value={entry.withheld ?? ""} /> : <Formatted runs={entry.text} />}</p>
      {first === undefined ? <p role="note">No note cites it, so nothing is highlighted and no page of an original is shown. The bibliography lists it all the same.</p> : (
        <>
          <p role="note">
            Shown first is {at(first).citation.view.state === "highlighted" ? "the first citation of this work that opens highlighted" : "the first citation of this work; none of its citations opens highlighted"}, at {noteName(at(first).note).toLowerCase()}.{" "}
            <button type="button" className="stemma-back" onClick={() => goTo("stemma-places")}>Every place the chapters cite it</button> is listed after it.
          </p>
          <CitationSource key={`${first.note}/${first.citation}`} citation={at(first).citation} getView={getView} />
        </>
      )}
      <h3 id="stemma-places" tabIndex={-1} className="st:mt-3 st:font-semibold">Where the chapters cite it: {entry.places.length} citation(s)</h3>
      <ul className="stemma-places st:list-disc st:pl-5">
        {entry.places.map((place) => {
          const { note, citation } = at(place);
          return (
            <li key={`${place.note}/${place.citation}`} className="st:my-1">
              <PaneLink note={place.note} index={place.citation}>{noteName(note)}: <Words citation={citation} /></PaneLink>
              {citation.source === undefined || citation.source === source ? null : <> Cites <CitedWork view={view} id={citation.source} />, printed in this work.</>}
              {" "}<span className="st:text-muted">{STATES[citation.view.state]}.</span>
              {citation.sentence === undefined ? null : <p className="st:text-muted"><Text value={citation.sentence} /></p>}
            </li>
          );
        })}
      </ul>
    </>
  );
}

function PaneBody({ view, route, getView }: { view: ChaptersView; route: ManuscriptRoute; getView: GetSourceView }) {
  if (route.kind === "source" && view.bibliography.some((e) => e.source === route.id)) return <EntryPane view={view} source={route.id} getView={getView} />;
  if (route.kind === "citation") {
    const note = view.notes[route.note - 1];
    if (note?.citations[route.index]) return <CitationPane view={view} note={note} index={route.index} getView={getView} />;
  }
  return <p role="note">The chapters hold nothing by that name, so nothing is highlighted.</p>;
}

export function Chapters({ view, route, getView }: { view: ChaptersView; route: ManuscriptRoute; getView: GetSourceView }) {
  const open = manuscriptHref(route);
  const from = useRef<Element | null>(null);
  return (
    <div className={route.kind === "text" ? "stemma-manuscript" : "stemma-manuscript stemma-open"}>
      <main className="stemma-reading" onClickCapture={(event) => { from.current = (event.target as Element).closest("a"); }}>
        <Statement />
        {view.state === "unavailable" ? <p role="alert">The chapters are not shown. <Prose value={view.why ?? ""} /></p> : null}
        {view.problems.length === 0 ? null : <ul role="note" className="stemma-broken">{view.problems.map((p, i) => <li key={i}><Prose value={p} /></li>)}</ul>}
        <ChapterTexts view={view} open={open} />
      </main>
      {route.kind === "text" ? null : <Pane key={open} route={route} from={from}><PaneBody view={view} route={route} getView={getView} /></Pane>}
    </div>
  );
}
