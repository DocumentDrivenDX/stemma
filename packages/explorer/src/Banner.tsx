// What a reader needs to know before trusting the page: whose records it shows,
// as of which data, what was left out, and what no state on it can tell them.
// Everything here is a text node.
import type { BannerData } from "../../graph/src/export.ts";
import { namedHref } from "./named.ts";
import { Prose } from "./SourcePanel.tsx";

const total = (list: { count: number }[]) => list.reduce((n, one) => n + one.count, 0);
const plain = (word: string) => word.replaceAll("_", " ");
/** What a state not computed would have said, in everyday words. */
const UNCOMPUTED: Record<string, string> = {
  support_missing: "that a claim lacks support", support_stale: "that support is out of date", support_unsupported: "that a claim is judged unsupported",
};
const listed = (words: string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`);
/** Codes and check IDs, small, after the plain words they stand for. */
const Codes = ({ of }: { of: string }) => <code className="stemma-code">{of}</code>;

export function Banner({ data, served = false }: { data: BannerData; served?: boolean }) {
  const left = total(data.omissions);
  const dropped = total(data.dropped_links);
  return (
    // One short notice, so that the view under it has the screen; the rest is a fold away. A warning is always whole.
    <section aria-label={served ? "About this data" : "About this export"} className="stemma-banner st:text-ink">
      <p className="stemma-banner-lead">
        <strong>{served ? "Stemma, served from your files on this computer." : data.audience === "reviewer" ? "Stemma reviewer export. It holds no source text, and the checks cannot be rerun from it." : "Stemma author export."}</strong>{" "}
        {data.counts.entities} entries, {data.counts.links} links; {left} items and {dropped} links left out.{" "}
        <strong>Support results are recorded model judgments, not verification.</strong>{" "}
        {data.states.not_computed.length === 0 ? null : <>Not computed, so never shown: {listed(data.states.not_computed.map((s) => UNCOMPUTED[s] ?? plain(s)))}. </>}
        A record with no state has not been shown to be clear.{data.states.not_computed.length === 0 ? null : <> <Codes of={data.states.not_computed.join(", ")} /></>}
      </p>
      {data.warnings.map((warning) => (
        // The whole message stays in view: some end in what the reader must not do.
        <div key={warning.code} role="note" className="stemma-banner-warning">
          <p><strong>Warning.</strong> <Prose value={warning.message} /> <Codes of={warning.code} /></p>
          {warning.records.length === 0 ? null : (
            <details>
              <summary className="st:cursor-pointer st:underline st:py-0.5">Records named by this warning: {warning.records.length}</summary>
              <ul className="st:list-disc st:pl-5 st:max-h-48 st:overflow-auto" tabIndex={0} aria-label={`Records named by the ${warning.code} warning`}>
                {warning.records.slice(0, 20).map((record) => {
                  const href = namedHref(warning.code, record);
                  return <li key={record}>{href === undefined ? record : <a className="st:inline-block st:py-0.5 st:underline" href={href}>{record}</a>}</li>;
                })}
                {warning.records.length > 20 ? <li>and {warning.records.length - 20} more{served ? "" : ", listed in the export manifest"}</li> : null}
              </ul>
            </details>
          )}
        </div>
      ))}
      <details className="stemma-banner-details">
        <summary className="st:cursor-pointer st:underline st:py-0.5">Details: omissions, states, and what this page is</summary>
        <div className="st:max-h-64 st:overflow-auto st:pt-1" tabIndex={0} role="group" aria-label={served ? "Data details" : "Export details"}>
          {served ? (
            <p>
              This page shows the records as Stemma last read them. When they change, it takes down what it shows, says so, and loads them
              again. A time that the browser below shows is when Stemma read them. It holds everything an author export holds, with no size
              limit on source text. Only this computer can reach it, and only through the page Stemma opened.
            </p>
          ) : data.audience === "reviewer" ? <p>
            This page shows part of the author’s records as they were when exported. It holds no source file and no source text: no
            passage quotation, note text, source page or manuscript. What is missing was withheld; it is not missing evidence. A
            restricted site is shown as a broad area its author chose, or not at all. A time that the browser below shows is when this
            page was opened, not when the data was exported. Anyone who has this file can read everything in it.
          </p> : <p>
            This page shows the records as they were when exported. It does not update: after an edit, export again and reload. A time
            that the browser below shows is when this page was opened, not when the data was exported. After a rebuild, compare the data
            identity with the one the export printed. Anyone who has this file can read everything in it, passage text and the text of
            the source pages that passages lie on included, and the report’s text when the manuscript is shown.
          </p>}
          <p>
            States shown where they apply: {data.states.computed.map(plain).join(", ")}. <Codes of={data.states.computed.join(", ")} /> “Open finding” and
            “annotated” come only from these checks: <Codes of={data.states.checks.join(", ")} />. Not from:{" "}
            {data.states.checks_left_out.map((c, i) => <span key={c.check}>{i === 0 ? "" : "; "}<Codes of={c.check} /> ({c.why})</span>)}.
            Run a check for the findings themselves.
          </p>
          {served ? (
            <p>
              Search covers every record shown here, of every type. The Search view lists every match, page by page, with the true total.
              The record browser’s own search box lists the best 200 matches and says when there are more; its type counts are true totals;
              it takes 2 to 200 characters and at most 6 words. A record’s links are all reached with “Show more”. Source page text beyond
              what passages quote, the manuscript and research notes are not searched.
            </p>
          ) : (
            <p>
              Search lists at most 50 results, and at most 50 of one type, from the first 20 types, and takes 2 to 200 characters and at
              most 6 words. It has no next page. Other records are reached by their type lists and links.
            </p>
          )}
          <p>Left out of {served ? "what is shown" : "this export"}:</p>
          <ul className="st:list-disc st:pl-5">
            {data.omissions.map((o) => <li key={`${o.type} ${o.reason}`}>{o.type}: {plain(o.reason)}, {o.count}</li>)}
          </ul>
          {data.dropped_links.length > 0 && <p>Links left out:</p>}
          <ul className="st:list-disc st:pl-5">
            {data.dropped_links.map((o) => <li key={`${o.relationship} ${o.reason}`}>{o.relationship}: {plain(o.reason)}, {o.count}</li>)}
          </ul>
          <p>
            Full data identity <code>{data.data_identity}</code>. Corpus digest <code>{data.corpus_digest}</code>. {served ? "Read" : "Exported"} by
            Stemma {data.exporter.version}, shown with arras {data.arras}. {served ? "Licenses of the code in this page ship with Stemma." : "Licenses of the code in this page are at the end of its source."}
          </p>
        </div>
      </details>
    </section>
  );
}
