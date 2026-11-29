// What a warning's list names, and where each can be opened (DESIGN.md UX-04).
import { manuscriptHref, recordHref } from "./route.ts";

/** The record kinds a warning can name that the record browser holds, by ID prefix. A test compares this with the record definitions. */
export const LINKED_TYPES: Record<string, string> = {
  src: "Source", agt: "Agent", txt: "SourceText", psg: "Passage", nte: "Note", clm: "Claim", att: "Attestation", inf: "Inference",
  con: "Construct", mth: "Method", chp: "Chapter", cit: "Citation", plc: "Place", pnm: "PlaceName", loc: "PlaceLocation",
  pas: "PlaceAssertion", sch: "Search", sup: "SupportRecord", ann: "Annotation", pln: "Plan",
};

/** The type under which the record browser holds a record, by its ID. */
export const typeOfRecord = (id: string): string | undefined => LINKED_TYPES[/^([a-z]{3})-[a-z0-9]+$/.exec(id)?.[1] ?? ""];

/** Warnings whose records are in what the page shows. The others name files left out of it. */
const OF_RECORDS = new Set(["restricted_in_project", "broken_references", "source_views_cut", "coordinates_in_views"]);
/** Warnings that name places in the report. Only a quotation has an address of its own. */
const OF_THE_REPORT = new Set(["manuscript_incomplete", "coordinates_in_manuscript"]);

export function namedHref(warning: string, name: string): string | undefined {
  if (OF_THE_REPORT.has(warning)) {
    const quotation = /^quotation (\S+)$/.exec(name)?.[1];
    return quotation === undefined ? undefined : manuscriptHref({ kind: "quotation", id: quotation });
  }
  const type = OF_RECORDS.has(warning) ? typeOfRecord(name) : undefined;
  return type === undefined ? undefined : recordHref(type, name);
}
