// The plain-language takeover report, and what a check report adds for a
// taken-over project (FR-93; SD-015). One cause is shown once, with a count, the
// places it affects, and a next step. Text cut short here is whole in the JSON
// report: nothing is dropped from the findings or the items.
import { compareCodePoints } from "@stemma/records";
import { type OpenTakeover, type TakeoverGroup, takeoverSaid } from "./intake-groups.ts";
import { CHECK_DESCRIPTIONS } from "./checks/not-run.ts";
import type { ReportBody } from "./report.ts";
import { printable } from "./render.ts";

const PLACES = 8;
const WIDTH = 110;

const short = (text: string): string => {
  const line = printable(text);
  return line.length > WIDTH ? `${line.slice(0, WIDTH - 1)}…` : line;
};

function groupLines(group: TakeoverGroup, n: number): string[] {
  return [
    "", `${n}. ${group.label[0]!.toUpperCase()}${group.label.slice(1)}: ${group.count}  [${group.reason}]`, `   What to do: ${group.next_step}`,
    ...group.items.slice(0, PLACES).map((i) => `   - ${printable(i.position ?? i.id)}${i.as_found === undefined ? "" : `: ${short(i.as_found)}`}`),
    ...(group.count > PLACES ? [`   - and ${group.count - PLACES} more`] : []),
  ];
}

const unlinkedLine = ({ left_unlinked: left, may_cite: may }: OpenTakeover): string[] => (left.count === 0 ? [] : ["",
  `${left.count} bracketed year(s) were left as text and linked to nothing: ${Object.entries(left.by_reason).sort(([a], [b]) => compareCodePoints(a, b)).map(([r, c]) => `${r.replaceAll("_", " ")} ${c}`).join(", ")}.`,
  "They are not findings and do not change the label. Each is listed in the project's intake items.",
  "A work reported as never cited may be cited in this text, so look before removing it.",
  ...(left.by_reason.uncertain_layout ? [`uncertain layout: ${takeoverSaid("uncertain_layout").label}.`, `   What to do: ${takeoverSaid("uncertain_layout").next_step}`] : []),
  ...(may.length === 0 ? [] : [
    `${may.length} of them may be citations: each names a listed first author and year, is a year kept apart from its author, or was left unlinked only because of a PDF's layout. Check these by hand:`,
    ...may.slice(0, PLACES).map((i) => `   - ${printable(i.position ?? i.id)}${i.as_found === undefined ? "" : `: ${short(i.as_found)}`}`),
    ...(may.length > PLACES ? [`   - and ${may.length - PLACES} more`] : []),
  ])]);

export function renderOpenTakeover(open: OpenTakeover): string[] {
  const lines: string[] = [];
  if (open.groups.length > 0) {
    lines.push("", "OPEN TAKEOVER ITEMS: what takeover could not settle or read. They are not findings and do not change the label.");
    open.groups.forEach((group, i) => lines.push(...groupLines(group, i + 1)));
  }
  if (open.repeats.length > 0) {
    lines.push("", `${open.repeats.length} reference-list entr${open.repeats.length === 1 ? "y is" : "ies are"} repeated word for word. Nothing was merged:`,
      ...open.repeats.slice(0, PLACES).map((r) => `   - ${r.items.length} times: ${short(r.as_found)}`),
      ...(open.repeats.length > PLACES ? [`   - and ${open.repeats.length - PLACES} more`] : []));
  }
  lines.push(...unlinkedLine(open));
  return lines;
}

/** Every open cause in one line, the largest first, so that the author can see where to begin. */
export function whereToStart(body: ReportBody): string[] {
  const causes = new Map<string, { check: string; reason: string; places: number; sources: Set<string>; next: string }>();
  for (const result of body.results.filter((r) => r.open)) {
    const key = `${result.check}\u0000${result.reason_code ?? ""}\u0000${result.check === "bib.uncited" ? result.suggestions[0] ?? "" : ""}`;
    const cause = causes.get(key) ?? { check: result.check, reason: result.reason_code ?? result.outcome, places: 0, sources: new Set<string>(), next: result.suggestions[0] ?? "" };
    causes.set(key, cause);
    cause.places++;
    if (result.source) cause.sources.add(result.source);
  }
  const open = body.takeover!.groups;
  const items = open.reduce((n, g) => n + g.count, 0);
  const takeoverLine = items === 0 ? [] : [`   Also ${items} open takeover item(s) in ${open.length} group(s), listed under OPEN TAKEOVER ITEMS after the findings.`];
  if (causes.size === 0) return takeoverLine.length > 0 ? ["", ...takeoverLine] : [];
  const ordered = [...causes.values()].sort((a, b) => b.places - a.places || compareCodePoints(a.check, b.check) || compareCodePoints(a.reason, b.reason));
  return ["", "WHERE TO START: each cause once, with how many results it has. Every result is listed below.",
    ...ordered.flatMap((c) => [
      `   ${String(c.places).padStart(5)}  ${CHECK_DESCRIPTIONS[c.check] ?? c.check}: ${c.reason.replaceAll("_", " ")}${c.sources.size > 0 ? `, ${c.sources.size} source(s)` : ""}  [${c.check}]`,
      ...(c.next ? [`          What to do: ${c.next}`] : []),
    ]), ...takeoverLine];
}

interface TakeoverSummary {
  original: { name: string };
  chapter: { path: string; title: string; division: string };
  counts: {
    footnotes: number; endnotes: number; citations: number; bound: number; ambiguous: number; unclassified: number; sources: number; claims: number;
    quotations: { attributed: number; unattributed: number };
  };
  author_date: { examined: number; linked: number; unresolved: number; unlinked: number } & DateAccount;
  reference_lists: { title: string; paragraph: number; entries: number; read: number; unread: number; ended_before?: { paragraph: number; as_found: string } }[];
  list_titles?: { taken: string[]; near: { paragraph: number; as_found: string }[] };
  look_at: { with_working_marker: number; to_entries_with_a_bracketed_note: number; to_entries_with_a_long_surname_form: number };
  takeover: OpenTakeover;
  comments: number;
  tracked_changes: number;
  carried: { italic: number; bold: number; right_to_left: number; block_quotes: number; list_items: number };
  not_converted: string[];
  revision_view: string;
  coverage: string[];
  /** Present for a PDF: what its layout reading reports. */
  pdf?: PdfSummary;
  libraries: LibrarySummary[];
  fields: FieldSummary[];
  bindings: {
    list_entries: { bound: number; several: number; beside_similar: number };
    field_sources: number;
    notes_written: number;
    notes_to_check: number;
    brackets_within: number;
    rows: { position: string; rule: string; source: string; as_found: string }[];
  };
}

interface LibrarySummary {
  name: string; status: string; batch: string; entries: number; added: number; held: number; similar: number;
  key_collisions: string[]; without_key: number;
}

interface FieldSummary { variant: string; fields: number; written: number; left: number }

const libraryLines = (libraries: LibrarySummary[]): string[] => libraries.flatMap((l) => l.status === "already_imported"
  ? [`Library ${printable(l.name)}: these bytes were imported before (${l.batch}), so its sources were used and nothing was imported again.`]
  : [
    `Library ${printable(l.name)} (${l.batch}): ${l.entries} entries, ${l.added} new candidate sources, ${l.held} already in the project and not made again${l.similar > 0 ? `, ${l.similar} new but like another source` : ""}.`,
    ...(l.key_collisions.length > 0 ? [`   Citation keys given to no record, because more than one claims each: ${short(l.key_collisions.join(", "))}.`] : []),
    ...(l.without_key > 0 ? [`   ${l.without_key} new source(s) have no citation key, so no marker can name them.`] : []),
    "   Support for library files saved by reference tools is untested.",
  ]);

const fieldLines = (fields: FieldSummary[]): string[] => fields.map((f) =>
  `${f.variant} (untested): ${f.fields} citation field(s) decoded, ${f.written} written as citations, ${f.left} left as typed and listed.`);

/** What bindings were made, with the rule behind each, a few shown. */
function bindingLines({ bindings }: TakeoverSummary): string[] {
  const { list_entries: list, rows } = bindings;
  const lines: string[] = [];
  if (list.bound + list.several + list.beside_similar > 0) {
    lines.push(`List entries bound to a source already there, with no new one made: ${list.bound}. Fitting several sources, bound to none: ${list.several}. Made new beside a source of the same first author and year: ${list.beside_similar}.`);
  }
  if (bindings.field_sources > 0) lines.push(`Sources made from embedded field data: ${bindings.field_sources}. The data is the reference manager's claim and is not verified.`);
  if (bindings.notes_written + bindings.notes_to_check > 0) {
    lines.push(`Notes written as citations from typed references: ${bindings.notes_written}. Notes left as typed with candidate sources: ${bindings.notes_to_check}.`);
  }
  if (bindings.brackets_within > 0) lines.push(`Bracketed years inside a written field or typed reference, whose author-date reading is not used: ${bindings.brackets_within}.`);
  if (rows.length > 0) {
    lines.push("Bindings, with the rule behind each. A binding names a source and verifies nothing:",
      ...rows.slice(0, PLACES).map((r) => `   - ${printable(r.position)}: ${r.rule.replaceAll("_", " ")} -> ${r.source}: ${short(r.as_found)}`),
      ...(rows.length > PLACES ? [`   - and ${rows.length - PLACES} more, in the full report`] : []));
  }
  return lines;
}

/** What `takeover --again` added. Nothing else changed. */
export function renderTakeoverAgain(body: {
  batch: string; original: { name: string }; libraries: LibrarySummary[]; fields: FieldSummary[];
  added: { reason: string; position: string; as_found: string; candidates?: string[] }[];
}): string {
  const lines = [
    `Read ${printable(body.original.name)} again (${body.batch}). No chapter file, citation, claim, source, setting, or earlier item was changed.`,
    ...libraryLines(body.libraries), ...fieldLines(body.fields),
  ];
  if (body.added.length === 0) {
    lines.push("", "Nothing new to tell you: no binding was found that the project does not already hold or list.");
  } else {
    lines.push("", `${body.added.length} new intake item(s). Each is for you to apply or leave:`);
    const reasons = [...new Set(body.added.map((a) => a.reason))];
    reasons.forEach((reason, n) => {
      const items = body.added.filter((a) => a.reason === reason);
      const said = takeoverSaid(reason);
      lines.push(...groupLines({
        category: "", reason, count: items.length, ...said,
        items: items.map((a) => ({ id: a.reason, position: a.position, as_found: `${a.as_found}${a.candidates ? ` [candidates: ${a.candidates.join(", ")}]` : ""}` })),
      }, n + 1));
    });
  }
  lines.push("", "Next: run `check` for the findings, grouped by cause.");
  return lines.join("\n");
}

const noList = (titles: TakeoverSummary["list_titles"]): string => [
  "No reference list was found, so no citation is linked.",
  ...(titles ? [
    `   A list starts at a paragraph that is only one of these, with or without a section number: ${titles.taken.join(", ")}.`,
    ...titles.near.map((n) => `   Paragraph ${n.paragraph} reads "${short(n.as_found)}". If it heads your list, retitle it in a copy of the file and take that copy over into a new project.`),
  ] : []),
].join("\n");

interface PdfSummary {
  layout_profile: string;
  producer?: string;
  creator?: string;
  pages: number;
  unread_pages: { page: number; state: string }[];
  lists: { title: string; page: number; separable: boolean; message?: string }[];
  removed: { page: number; rule: string; text?: string; stamp?: string }[];
  comments: number;
  form_values: unknown[];
  links: { count: number; addresses: { page: number; address: string }[] };
  attachments: { name: string }[];
  layers: string[];
  images: { page: number; images: number }[];
  account: { returned: number; paragraphs: number; noteMarkers: number; endnoteNumbers: number; removed: number; stamps: number };
}

interface DateAccount { profile?: string; unlinkedByReason?: Record<string, number>; items?: { unresolvedByReason: Record<string, number> } }

/** A partial import is said before anything else, with the pages it left out. */
const partialLines = (pdf: PdfSummary): string[] => (pdf.unread_pages.length === 0 ? [] : [
  `PARTIAL IMPORT: ${pdf.unread_pages.length} page(s) of ${pdf.pages} were not read: page ${pdf.unread_pages.map((p) => p.page).join(", ")}. Their text is not in the chapter.`,
]);

/** What a PDF reading could not vouch for, removed, or left out. Each thing to look at is also an open item below. */
function pdfLines(pdf: PdfSummary, dates: DateAccount): string[] {
  const unlinked = dates.unlinkedByReason?.uncertain_layout ?? 0;
  const incomplete = dates.items?.unresolvedByReason.list_incomplete ?? 0;
  const { account, links } = pdf;
  const images = pdf.images.reduce((n, p) => n + p.images, 0);
  const lines = [
    `PDF reading: layout profile ${pdf.layout_profile}, author-date profile ${dates.profile ?? "unknown"}. ${pdf.pages} page(s).${
      pdf.producer ?? pdf.creator ? ` The file states it was made by: ${short([pdf.creator, pdf.producer].filter(Boolean).join("; "))}.` : ""} Support for it is untested.`,
    `Left unlinked because the layout cannot be vouched for: ${unlinked} bracketed year(s). Citations not linked because their reference list is not whole: ${incomplete}.`,
    ...pdf.lists.filter((l) => !l.separable).map((l) => printable(l.message!)),
    `Comments: ${pdf.comments}. Filled form fields: ${pdf.form_values.length}. Links: ${links.count}, none fetched. Attachments, none opened: ${
      pdf.attachments.length === 0 ? "0" : short(pdf.attachments.map((a) => a.name).join(", "))}. Layers: ${pdf.layers.length}. Images, not read: ${images}.`,
    ...links.addresses.slice(0, PLACES).map((l) => `   - link on page ${l.page}: ${short(l.address)}`),
    ...(links.addresses.length > PLACES ? [`   - and ${links.addresses.length - PLACES} more link address(es), in the full report`] : []),
    `Every character read from the converted pages is accounted for: ${account.returned} returned, ${account.paragraphs} in paragraphs, ${
      account.noteMarkers + account.endnoteNumbers} as note markers and numbers, ${account.removed} in removed lines, ${account.stamps} in download stamps.`,
  ];
  if (pdf.removed.length > 0) {
    lines.push(`Removed lines: ${pdf.removed.length}.`,
      ...pdf.removed.slice(0, PLACES).map((r) => `   - page ${r.page}, ${r.rule.replaceAll(/[-_]/g, " ")}${r.text === undefined ? "" : `: ${short(r.text)}`}`),
      ...(pdf.removed.length > PLACES ? [`   - and ${pdf.removed.length - PLACES} more, in the full report`] : []));
  }
  return lines;
}

export function renderTakeover(body: TakeoverSummary): string {
  const { counts, author_date: dates, look_at: look, pdf } = body;
  const lines = [
    ...(pdf ? partialLines(pdf) : []),
    `Took over ${printable(body.original.name)} into ${body.chapter.path} ("${short(body.chapter.title)}"; ${body.chapter.division}).`,
    "Everything is unverified: nothing here has been checked against a source. The original was only read.",
    `Reading ${pdf ? "PDF" : "Word"} files is still untested as a supported format, so compare the chapter with your original.`,
    "",
    body.reference_lists.length === 0 ? noList(body.list_titles)
      : body.reference_lists.map((l) => `Reference list "${printable(l.title)}" at paragraph ${l.paragraph}: ${l.entries} entries, ${l.read} read and ${l.unread} unread.${
        l.ended_before ? `\n   The list was taken to end before paragraph ${l.ended_before.paragraph} ("${short(l.ended_before.as_found)}"), which does not look like an entry. It and the text after it, up to the next heading, are in the chapter. Move any real entry among them into the list.` : ""}`).join("\n"),
    `Bracketed years examined: ${dates.examined}: ${dates.linked} linked, ${dates.unresolved} unresolved, ${dates.unlinked} left as text.`,
    `Citations written: ${counts.citations}: ${counts.bound} linked to one list entry, ${counts.ambiguous} unresolved (key ?). A link names an entry; it verifies nothing.`,
    `Footnotes: ${counts.footnotes}. Endnotes: ${counts.endnotes}. Notes no rule read as a citation: ${counts.unclassified}.`,
    `Sources made from list entries: ${counts.sources}. Claims, unreviewed: ${counts.claims}.`,
    `Quotations, in double quotation marks or set as block quotations: ${counts.quotations.attributed} tied to one citation, ${counts.quotations.unattributed} not. Each one not tied to a citation is an open finding in \`check\`.`,
    ...(pdf ? pdfLines(pdf, dates)
      : [`Layout kept in the chapter: ${body.carried.block_quotes} block quotation(s), ${body.carried.list_items} list item(s), ${body.carried.italic} italic, ${body.carried.bold} bold and ${body.carried.right_to_left} right-to-left stretch(es).`,
        `Word comments: ${body.comments}. Tracked changes: ${body.tracked_changes}.${body.tracked_changes > 0 ? ` ${body.revision_view}` : ""}`]),
    ...libraryLines(body.libraries), ...fieldLines(body.fields), ...bindingLines(body),
  ];
  if (look.with_working_marker + look.to_entries_with_a_bracketed_note + look.to_entries_with_a_long_surname_form > 0) {
    lines.push(`Linked citations to look at by hand: ${look.with_working_marker} with a working marker, ${look.to_entries_with_a_bracketed_note} to an entry with a bracketed note, ${look.to_entries_with_a_long_surname_form} to an entry whose author names may run together.`);
  }
  lines.push(...renderOpenTakeover(body.takeover));
  lines.push("", "Not carried into the chapter (every place is in the full report and the import record):", ...body.not_converted.map((n) => `   - ${short(n)}`));
  lines.push("", "Limits of this version:", ...body.coverage.map((n) => `   - ${n}`));
  lines.push("", "Next: run `check` for the findings, grouped by cause.");
  return lines.join("\n");
}
