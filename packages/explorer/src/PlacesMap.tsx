// The places map (FR-67; US-096, US-097; CONTRACT-005 J, "Map views"): each
// sourced location the data gives, drawn apart on a plain grid of longitude and
// latitude, and all of them in words. There is no background map, and nothing is
// fetched. The data holds no restricted position (CONTRACT-002 B12): the page
// draws what it is given and nothing else, works out no position, centre or
// average, and looks no name up. Everything from a record is a text node.
import { Fragment, useState } from "react";
import { PLACE_REASONS, PLACES_LEGEND } from "../../graph/src/map-scope.ts";
import type { LocationAssertion, MapSource, PlaceRow, PlacesMap } from "../../graph/src/maps.ts";
import {
  circled, fitView, gridOf, type Move, MOST_DRAWN_MARKS, moved, project, reach, type Shape, shapesOf, SHEET, type View, letterOf,
} from "./map-layout.ts";
import { Forms, Heading, plain, RecordLink, useForm, useMore, words } from "./Maps.tsx";
import { type MapRoute, mapHref } from "./route.ts";
import { Text } from "./SourcePanel.tsx";

export const NO_BACKGROUND = "There is no background map: no coastlines, borders, terrain or place names. The grid shows longitude and latitude only. It is drawn flat, so distances and shapes are stretched away from the middle of the view. A mark is no more exact than its record: see each location’s certainty and stated uncertainty.";

const geometryOf = (a: LocationAssertion) => a.geometry as { type: string; positions: { lon: string; lat: string }[] };

const uncertainty = (a: LocationAssertion): string => (a.uncertainty_m === undefined ? "uncertainty distance not stated" : `stated uncertainty ${a.uncertainty_m} m`);

const periodWords = (period: unknown): string => {
  const p = (period ?? {}) as { edtf?: unknown; as_printed?: unknown; literal?: unknown; calendar?: unknown };
  return [p.as_printed, p.literal, p.edtf, p.calendar].filter((v): v is string => typeof v === "string").join(", ");
};

const sourceNames = (sources: MapSource[]): string => sources.map((s) => plain(s.label)).join("; ");

function Sources({ sources }: { sources: MapSource[] }) {
  return (
    <>
      {sources.map((s, i) => (
        <Fragment key={i}>
          {i > 0 ? "; " : null}
          <RecordLink id={s.id} type="Source"><Text value={s.label} /></RecordLink>
          {s.passage === undefined ? null : <> (<RecordLink id={s.passage} type="Passage">the passage</RecordLink>)</>}
        </Fragment>
      ))}
    </>
  );
}

/** One source's statement of where a place is, in words: everything its mark shows, and more. */
function Assertion({ letter, a }: { letter: string; a: LocationAssertion }) {
  const { type, positions } = geometryOf(a);
  const at = (p: { lon: string; lat: string }) => `longitude ${plain(p.lon)}, latitude ${plain(p.lat)}`;
  return (
    <li data-location={a.location}>
      <strong>Location {letter}</strong>, according to <Sources sources={a.sources} />.{" "}
      {a.restricted ? <><strong>Restricted: broad area.</strong> Only an area its author chose to show is held here. </> : null}
      {type === "Point" ? `Point at ${at(positions[0]!)}` : `Area with corners at ${positions.slice(0, 12).map(at).join("; ")}${positions.length > 12 ? `; and ${positions.length - 12} more` : ""}`}.{" "}
      Certainty: <Text value={words(a.certainty)} />. Method: <Text value={words(a.method)} />. {uncertainty(a).replace(/^./, (c) => c.toUpperCase())}.
      {a.period === undefined ? null : <> Period: <Text value={periodWords(a.period)} />.</>}
      {a.unverified.length > 0 ? <span className="stemma-map-unverified"> ? unverified: no review is recorded for it <code className="stemma-code">{a.unverified.join(", ")}</code></span> : null}
      {a.states.length > 0 ? <span className="stemma-hit-type"> {a.states.map(words).join(", ")}</span> : null}
      {" "}<RecordLink id={a.location} type="PlaceLocation">Open this location’s record</RecordLink>
    </li>
  );
}

function Row({ row }: { row: PlaceRow }) {
  return (
    <li>
      {row.place === undefined ? null : <><RecordLink id={row.place} type="Place"><Text value={row.place_label ?? row.place} /></RecordLink>, </>}
      {/* A record left out is named by its file, and has no page. */}
      {row.record === row.place ? null : row.reason === "record_left_out" ? <code><Text value={row.record} /></code>
        : <RecordLink id={row.record} type="PlaceLocation">its location record</RecordLink>}
      {row.record === row.place ? null : ": "}
      <strong><Text value={PLACE_REASONS[row.reason] ?? words(row.reason)} /></strong>
      {row.sources.length > 0 ? <>; source <Sources sources={row.sources} /></> : null}
    </li>
  );
}

interface Held { place: string; label: string; items: { letter: string; a: LocationAssertion }[] }

/** The drawn-able locations by place, lettered in the data's order, as the marks are. */
function byPlace(places: PlacesMap): Held[] {
  const held = new Map<string, Held>();
  places.assertions.forEach((a, i) => {
    const one = held.get(a.place) ?? { place: a.place, label: a.place_label, items: [] };
    one.items.push({ letter: letterOf(i), a });
    held.set(a.place, one);
  });
  return [...held.values()];
}

/** Said only where the records give more than one position. It names none as right. */
const differ = (one: Held): string | undefined => (new Set(one.items.map((i) => JSON.stringify(i.a.geometry))).size > 1
  ? `${one.items.length} locations are recorded for this place, and they differ. None is merged with another or preferred.` : undefined);

function PlaceWords({ one, rows = [] }: { one: Held; rows?: PlaceRow[] }) {
  return (
    <>
      {differ(one) === undefined ? null : <p>{differ(one)}</p>}
      <ul>{one.items.map(({ letter, a }) => <Assertion key={a.location} letter={letter} a={a} />)}</ul>
      {rows.length === 0 ? null : <><p>Also recorded for this place and not drawn:</p><ul>{rows.map((r, i) => <Row key={i} row={r} />)}</ul></>}
    </>
  );
}

function Selected({ places, held, place }: { places: PlacesMap; held: Held[]; place: string }) {
  const one = held.find((h) => h.place === place);
  const rows = places.not_drawn.filter((r) => r.place === place);
  const label = one?.label ?? rows.find((r) => r.place_label !== undefined)?.place_label;
  return (
    <section aria-label="Chosen place" className="stemma-map-chosen">
      {label === undefined ? <p>No place that this page holds has that ID.</p> : (
        <>
          <h2 className="st:text-base st:font-semibold">Chosen place: <Text value={label} /></h2>
          <p><RecordLink id={place} type="Place">Open the place’s record</RecordLink> · <a href={mapHref({ map: "places" })}>Clear the choice</a></p>
          {one ? <PlaceWords one={one} rows={rows} /> : <ul>{rows.map((r, i) => <Row key={i} row={r} />)}</ul>}
        </>
      )}
    </section>
  );
}

const nameOfMark = ({ letter, assertion: a }: Shape): string =>
  `Location ${letter} for ${plain(a.place_label)}, according to ${sourceNames(a.sources)}, ${plain(words(a.certainty))}, ${a.restricted ? "restricted: broad area, " : ""}${uncertainty(a)}${a.unverified.length > 0 ? ", unverified" : ""}. Show this place`;

function Mark({ shape, view, chosen }: { shape: Shape; view: View; chosen: boolean }) {
  const at = shape.points.map(([lon, lat]) => project(view, lon, lat));
  const a = shape.assertion;
  // An area's letter stands at its northernmost corner: no centre is worked out.
  const corner = at.reduce((best, p) => (p[1] < best[1] ? p : best), at[0]!);
  let circle = null;
  if (circled(shape)) {
    const r = reach(a.uncertainty_m!, shape.points[0]![1]);
    const [east, north] = project(view, shape.points[0]![0] + r.lon, shape.points[0]![1] + r.lat);
    circle = <ellipse className="stemma-map-reach" cx={at[0]![0]} cy={at[0]![1]} rx={east - at[0]![0]} ry={at[0]![1] - north} strokeDasharray="6 4" />;
  }
  return (
    <a href={mapHref({ map: "places", place: a.place })} aria-label={nameOfMark(shape)} aria-current={chosen ? "true" : undefined} data-mark={a.location}>
      <title>{nameOfMark(shape)}</title>
      {circle}
      {shape.area ? (
        <>
          <polygon className="stemma-map-area" points={at.map((p) => p.join(",")).join(" ")} {...(a.restricted ? { fill: "url(#stemma-hatch)" } : { fill: "none" })} />
          <text className="stemma-map-letter" x={corner[0]} y={corner[1] - 5} textAnchor="middle">{shape.letter}</text>
          {a.restricted ? <text className="stemma-map-label" x={corner[0]} y={corner[1] + 16} textAnchor="middle">Restricted: broad area</text> : null}
        </>
      ) : (
        <>
          <circle className="stemma-map-point" cx={at[0]![0]} cy={at[0]![1]} r={5} />
          <text className="stemma-map-letter" x={at[0]![0] + 8} y={at[0]![1] - 7}>{shape.letter}</text>
        </>
      )}
    </a>
  );
}

const MOVES: [Move, string][] = [
  ["in", "Zoom in"], ["out", "Zoom out"], ["north", "Move north"], ["south", "Move south"], ["west", "Move west"], ["east", "Move east"],
];

function Drawing({ places, chosen }: { places: PlacesMap; chosen: string | undefined }) {
  const all = shapesOf(places.assertions);
  // The chosen place's marks come first, so that a bounded drawing holds them.
  const shapes = [...all.filter((s) => s.assertion.place === chosen), ...all.filter((s) => s.assertion.place !== chosen)].slice(0, MOST_DRAWN_MARKS);
  const [view, setView] = useState(() => fitView(shapes));
  const grid = gridOf(view);
  const seen = shapes.filter((shape) => {
    const at = shape.points.map(([lon, lat]) => project(view, lon, lat));
    const [xs, ys] = [at.map((p) => p[0]), at.map((p) => p[1])];
    return Math.max(...xs) >= 0 && Math.min(...xs) <= SHEET.width && Math.max(...ys) >= 0 && Math.min(...ys) <= SHEET.height;
  });
  // The chosen place's marks are drawn last, over the others.
  const ordered = [...seen].sort((a, b) => Number(a.assertion.place === chosen) - Number(b.assertion.place === chosen));
  return (
    <>
      <div role="group" aria-label="Move the map" className="stemma-map-controls">
        {MOVES.map(([move, label]) => <button key={move} type="button" onClick={() => setView((v) => moved(v, move))}>{label}</button>)}
        <button type="button" onClick={() => setView(fitView(shapes))}>Fit</button>
      </div>
      {all.length > shapes.length ? (
        <p role="status" className="stemma-map-partial" data-testid="stemma-map-partial">
          <strong>This drawing is partial:</strong> {shapes.length} of {all.length} locations are drawn. The list holds all of them.
        </p>
      ) : null}
      {seen.length < shapes.length ? <p role="status">{shapes.length - seen.length} drawn locations lie outside this view. Fit shows them.</p> : null}
      <div className="stemma-map-sheet">
        <svg className="stemma-map stemma-map-places" role="group" viewBox={`0 0 ${SHEET.width} ${SHEET.height}`}
          aria-label={`Grid of longitude and latitude with ${ordered.length} lettered locations and no background map. The list holds the same in words.`}>
          <defs>
            <pattern id="stemma-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line className="stemma-map-hatch" x1="0" y1="0" x2="0" y2="8" />
            </pattern>
          </defs>
          <g aria-hidden="true">
            {grid.lon.map((line) => {
              const [x] = project(view, line.at, view.lat);
              return (
                <Fragment key={`lon ${line.at}`}>
                  <line className="stemma-map-grid" x1={x} x2={x} y1={0} y2={SHEET.height} />
                  <text className="stemma-map-degrees" x={x + 3} y={SHEET.height - 5}>{line.label}</text>
                </Fragment>
              );
            })}
            {grid.lat.map((line) => {
              const [, y] = project(view, view.lon, line.at);
              return (
                <Fragment key={`lat ${line.at}`}>
                  <line className="stemma-map-grid" x1={0} x2={SHEET.width} y1={y} y2={y} />
                  <text className="stemma-map-degrees" x={4} y={y - 3}>{line.label}</text>
                </Fragment>
              );
            })}
          </g>
          {ordered.map((shape) => <Mark key={shape.assertion.location} shape={shape} view={view} chosen={shape.assertion.place === chosen} />)}
        </svg>
      </div>
    </>
  );
}

function Listed({ held }: { held: Held[] }) {
  const { shown, more } = useMore(held.length);
  return (
    <div data-testid="stemma-map-list">
      {held.slice(0, shown).map((one) => (
        <section key={one.place} aria-label={`Place: ${plain(one.label)}`}>
          <h2 className="st:text-base st:font-semibold"><a href={mapHref({ map: "places", place: one.place })}><Text value={one.label} /></a></h2>
          <p><RecordLink id={one.place} type="Place">Open the place’s record</RecordLink></p>
          <PlaceWords one={one} />
        </section>
      ))}
      {more}
    </div>
  );
}

function NotDrawnList({ rows }: { rows: PlaceRow[] }) {
  const { shown, more } = useMore(rows.length);
  return (
    <section aria-label="Not drawn">
      <h2 className="st:text-base st:font-semibold">Not drawn: {rows.length}</h2>
      <ul>{rows.slice(0, shown).map((r, i) => <Row key={i} row={r} />)}</ul>
      {more}
    </section>
  );
}

export function PlacesView({ places, route }: { places: PlacesMap; route: MapRoute & { map: "places" } }) {
  const [form, setForm] = useForm();
  const held = byPlace(places);
  return (
    <main className="stemma-maps">
      <Heading>Places</Heading>
      <div className="stemma-statement">
        <p><strong>{NO_BACKGROUND}</strong></p>
        <p>{PLACES_LEGEND} Leaving out restricted positions does not show that no location is disclosed.</p>
      </div>
      {places.public_beside_restricted.length > 0 ? (
        <div role="note" className="stemma-statement">
          <p><strong>Warning.</strong> These places show a public location beside a restricted one, which can give the restricted site away:</p>
          <ul>{places.public_beside_restricted.map((id) => <li key={id}><a href={mapHref({ map: "places", place: id })}><Text value={held.find((h) => h.place === id)?.label ?? id} /></a></li>)}</ul>
        </div>
      ) : null}
      <p role="status" data-testid="stemma-map-counts">
        {places.assertions.length} locations of {held.length} places can be drawn; {places.not_drawn.length} entries are not drawn.
      </p>
      {route.place === undefined ? null : <Selected key={route.place} places={places} held={held} place={route.place} />}
      {places.assertions.length === 0 ? (
        <p><strong>{places.not_drawn.length === 0 ? "No places to show." : "No location can be drawn."}</strong></p>
      ) : (
        <>
          <Forms form={form} choose={setForm} />
          {form === "map" ? <Drawing places={places} chosen={route.place} /> : <Listed held={held} />}
        </>
      )}
      {places.not_drawn.length > 0 ? <NotDrawnList rows={places.not_drawn} /> : null}
    </main>
  );
}
