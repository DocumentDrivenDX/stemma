// The first page's drawing: one footnote of the PostgreSQL worked example, with
// the line of descent from the page it quotes. Every name, number and quoted
// word is read from the example's records and report, so the drawing cannot say
// what they do not.
import { escape } from "./html.ts";
import { followed } from "./postgres.ts";

export function trace(): string {
  const f = followed();
  const [before, after] = f.citation.sentence.text.split(f.citation.quotation) as [string, string?];
  if (after === undefined) throw new Error("the sentence followed no longer holds its quotation; redraw the first page");
  const steps: [string, string][] = [
    ["The original", `<p><cite>${escape(f.source.title.value)}</cite>, ${escape(String(f.upstream.version))}, fetched ${escape(f.upstream.retrieved_at.slice(0, 10))}</p><p class="record">Fingerprint <code>${escape(f.upstream.sha256.slice(0, 12))}…</code></p>`],
    ["Its text in your project", `<p>${f.sections.length} files, one for each section of the page</p>`],
    ["The passage", `<p>Paragraph ${escape(f.passage.locator.value)}, under “${escape(f.anchored.heading)}”, copied by a script</p>`],
    ["The sentence in the report", `<p class="trace-sentence">${escape(before)}<span class="quoted">${escape(f.citation.quotation)}</span>${escape(after)}<sup>${f.footnote.number}</sup></p>`],
  ];
  return `<figure class="trace plate">
<ol aria-label="From an original page to a sentence in a report">${steps.map(([term, body]) => `<li><p class="trace-term">${term}</p>${body}</li>`).join("")}</ol>
<figcaption>This site’s drawing of one citation in the <a href="postgres.html#followed">PostgreSQL worked example</a>, read from its records. An AI model made them, and no person has reviewed them.</figcaption>
</figure>`;
}
