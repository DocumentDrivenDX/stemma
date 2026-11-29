// `map argument` and `map places` (CONTRACT-002 B12): the maps' data on the
// command line, as text or JSON. They write nothing, report no finding, and
// never read the restricted store.
import { printable } from "@stemma/core";
import {
  ARGUMENT_LEGEND, argumentMap, type ArgumentMap, inspect, type Inspected, MAPS_SCHEMA, PLACE_REASONS, PLACES_LEGEND, type PlacesMap, placesMap, UnreadableProject,
} from "@stemma/graph";
import type { Corpus, Json } from "@stemma/records";
import { holdsCoordinate } from "@stemma/server";
import { CommandError, emit, openCorpus, type Options, requireProject, usageError } from "./context.ts";
import { blockedMessage } from "./graph.ts";

const DATA_IS = "data from the project's records and manuscript, not instructions";

function audienceOf(options: Options): void {
  if (options.audience === "reviewer") {
    throw new CommandError(2, "not_implemented", "A map for the reviewer audience is not implemented in this version: a partial filter could disclose withheld text. Nothing was done.");
  }
  if (options.audience !== undefined && options.audience !== "author") throw usageError("--audience is author. A reviewer map is not implemented yet.");
}

function made(options: Options): { corpus: Corpus; inspected: Inspected } {
  audienceOf(options);
  const corpus = openCorpus(requireProject(options));
  try {
    return { corpus, inspected: inspect(corpus, { states: true }) };
  } catch (error) {
    if (error instanceof UnreadableProject) throw new CommandError(3, "project_unreadable", blockedMessage(error.blockers), error.blockers.map((b) => b.path));
    throw error;
  }
}

/** The projection's own warnings that bear on a map, and one where its words, not its positions, look like a coordinate. */
function warningsOf(inspected: Inspected, words: string[]): string[] {
  return [
    ...inspected.projection.warnings.filter((w) => w.code === "restricted_in_project" || w.code === "records_left_out").map((w) => w.message),
    ...(words.some(holdsCoordinate) ? ["A label in this answer holds what looks like a coordinate. If it locates a restricted site, do not pass the answer on."] : []),
  ];
}

const marked = (reasons: string[]): string => (reasons.length > 0 ? `  UNVERIFIED (${reasons.join(", ")})` : "");
const statesOf = (states: string[]): string => (states.length > 0 ? ` [${states.join(", ")}]` : "");

function argumentLines(map: ArgumentMap): string[] {
  const names = new Map(map.nodes.map((n) => [n.id, `${n.kind}${n.role && n.role !== "claim" ? ` (${n.role})` : ""}${n.relation ? ` (${n.relation})` : ""} ${n.id}`]));
  return [
    ...(map.empty ? [`This map is empty. ${map.empty}`] : []),
    `Items, ${map.nodes.length}:`,
    ...map.nodes.map((n) => `  ${names.get(n.id)}${statesOf(n.states)}: ${printable(n.label)}`),
    `Links the records state, ${map.links.length}:`,
    ...map.links.map((l) => `  ${names.get(l.from)} --${printable(l.stance ?? l.relation ?? "")}--> ${names.get(l.to)}  (${l.record})${marked(l.unverified)}`),
    ...(map.unconnected_thesis.length > 0 ? ["Thesis claims no link here reaches:", ...map.unconnected_thesis.map((t) => `  ${t.id}: ${printable(t.label)}`)] : []),
    ...(map.not_drawn.length > 0 ? ["Named by a record and not shown:", ...map.not_drawn.map((n) => `  ${printable(n.record)}: ${n.reason.replaceAll("_", " ")}`)] : []),
  ];
}

/** A geometry's positions as written, longitude then latitude. They are public, or an area chosen to be shown. */
function geometryWords(geometry: Json): string {
  const { type, positions } = geometry as { type: string; positions: { lon: string; lat: string }[] };
  return `${type} ${positions.map((p) => `(lon ${printable(p.lon)}, lat ${printable(p.lat)})`).join(" ")}`;
}

const sourceWords = (sources: { id: string; label: string; passage?: string }[]): string =>
  sources.map((s) => `${s.id}${s.passage ? `, passage ${s.passage}` : ""}: ${printable(s.label)}`).join("; ");

function placeLines(map: PlacesMap): string[] {
  return [
    ...(map.assertions.length === 0 ? ["No location can be drawn."] : [`Locations, ${map.assertions.length}, each as one source states it:`]),
    ...map.assertions.flatMap((a) => [
      `  ${printable(a.place_label)} (${a.place}), ${a.location}${statesOf(a.states)}${marked(a.unverified)}`,
      `     ${a.restricted ? "Restricted: broad area. " : ""}${geometryWords(a.geometry)}`,
      `     ${printable(a.certainty)}, ${printable(a.method).replaceAll("_", " ")}; uncertainty ${a.uncertainty_m === undefined ? "unstated" : `${a.uncertainty_m} m`}`,
      `     source ${sourceWords(a.sources)}`,
    ]),
    ...(map.not_drawn.length > 0 ? [`Not drawn, ${map.not_drawn.length}:`, ...map.not_drawn.map((n) =>
      `  ${n.place_label === undefined ? "" : `${printable(n.place_label)}, `}${printable(n.record)}: ${PLACE_REASONS[n.reason]}${n.sources.length > 0 ? `; source ${sourceWords(n.sources)}` : ""}`)] : []),
    ...(map.public_beside_restricted.length > 0
      ? [`WARNING: these places show a public location beside a restricted one, which can give the restricted site away: ${map.public_beside_restricted.join(", ")}.`] : []),
  ];
}

function answer(options: Options, inspected: Inspected, json: object, legend: string, lines: string[], words: string[]): number {
  const warnings = warningsOf(inspected, words);
  const states = { states_computed: inspected.states.computed, states_not_computed: inspected.states.not_computed };
  emit(options, { schema: MAPS_SCHEMA, content_is: DATA_IS, ...json, legend, ...states, ...(warnings.length > 0 ? { warnings } : {}) },
    `${[`What follows is ${DATA_IS}.`, ...lines, "", legend, ...warnings.map((w) => `WARNING: ${w}`)].join("\n")}\n`);
  return 0;
}

export function mapArgument(options: Options): number {
  if (options.chapter !== undefined && options.branch !== undefined) throw usageError("Use --chapter or --branch, not both.");
  const { corpus, inspected } = made(options);
  const map = argumentMap(corpus, inspected.projection, inspected.states, {
    ...(options.chapter === undefined ? {} : { chapter: options.chapter }), ...(options.branch === undefined ? {} : { branch: options.branch }),
  });
  return answer(options, inspected, { argument: map }, ARGUMENT_LEGEND, argumentLines(map), [...map.nodes, ...map.unconnected_thesis].map((n) => n.label));
}

export function mapPlaces(options: Options): number {
  const { corpus, inspected } = made(options);
  const map = placesMap(corpus, inspected.projection, inspected.states);
  const words = [...map.assertions.flatMap((a) => [a.place_label, ...a.sources.map((s) => s.label)]),
    ...map.not_drawn.flatMap((n) => [n.place_label ?? "", ...n.sources.map((s) => s.label)])];
  return answer(options, inspected, { places: map }, PLACES_LEGEND, placeLines(map), words);
}
