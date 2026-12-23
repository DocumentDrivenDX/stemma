import { manuscriptHref, recordHref } from "./route.ts";

export const LINKED_TYPES: Record<string, string> = {
  src: "Source", agt: "Agent", txt: "SourceText", psg: "Passage", nte: "Note", clm: "Claim", att: "Attestation", inf: "Inference",
  con: "Construct", mth: "Method", chp: "Chapter", cit: "Citation", plc: "Place", pnm: "PlaceName", loc: "PlaceLocation",
  pas: "PlaceAssertion", sch: "Search", sup: "SupportRecord", ann: "Annotation", pln: "Plan",
};

export const typeOfRecord = (id: string): string | undefined => LINKED_TYPES[/^([a-z]{3})-[a-z0-9]+$/.exec(id)?.[1] ?? ""];

const OF_RECORDS = new Set(["restricted_in_project", "broken_references", "source_views_cut", "coordinates_in_views"]);
const OF_THE_REPORT = new Set(["manuscript_incomplete", "coordinates_in_manuscript"]);

export function namedHref(warning: string, name: string): string | undefined {
  if (OF_THE_REPORT.has(warning)) {
    const quotation = /^quotation (\S+)$/.exec(name)?.[1];
    return quotation === undefined ? undefined : manuscriptHref({ kind: "quotation", id: quotation });
  }
  const type = OF_RECORDS.has(warning) ? typeOfRecord(name) : undefined;
  return type === undefined ? undefined : recordHref(type, name);
}
