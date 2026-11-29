// The argument map (FR-66; US-095; CONTRACT-005 J, "Map views"): the scope's
// items and the links the records state, drawn, and the same items and links as
// a list. It only shows: nothing here changes a record, adds a link or judges an
// argument. Everything from a record is a text node, in the drawing too.
import { type ReactNode, useEffect, useRef, useState } from "react";
import { ARGUMENT_LEGEND, branchOf } from "../../graph/src/map-scope.ts";
import type { MapLink, MapNode, MapsData, NotDrawn } from "../../graph/src/maps.ts";
import { splitControls } from "../../records/src/visible.ts";
import { BOX, type Drawn, layoutArgument, OPPOSING, type Placed } from "./map-layout.ts";
import { typeOfRecord } from "./named.ts";
import { type MapRoute, mapHref, recordHref } from "./route.ts";
import { Text } from "./SourcePanel.tsx";

/** How many items of a list are shown before the reader asks for more. */
export const LIST_PAGE = 100;
/** Past this many claims, a branch is chosen from the list and not from the scope menu. */
const MOST_OPTIONS = 500;

/** Record text as one plain string, with each hidden character shown, for a drawing and for names. */
export const plain = (value: string): string => splitControls(value).map((p) => ("text" in p ? p.text : `[${p.control}]`)).join("");

export const words = (code: string): string => code.replaceAll("_", " ");

/** The heading, which takes the focus when the view opens. */
export function Heading({ children }: { children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return <h1 ref={heading} tabIndex={-1} className="st:text-xl st:font-semibold">{children}</h1>;
}

export function RecordLink({ id, type = typeOfRecord(id), children }: { id: string; type?: string | undefined; children: ReactNode }) {
  return type === undefined ? <Text value={id} /> : <a href={recordHref(type, id)}>{children}</a>;
}

export type Form = "map" | "list";

/** A narrow screen opens on the list, a wide one on the drawing. */
export function useForm(): [Form, (form: Form) => void] {
  return useState<Form>(() => (window.matchMedia("(min-width: 60rem)").matches ? "map" : "list"));
}

export function Forms({ form, choose }: { form: Form; choose(form: Form): void }) {
  return (
    <div role="group" aria-label="Show as" className="stemma-map-forms">
      {(["map", "list"] as const).map((one) => (
        <button key={one} type="button" aria-pressed={form === one} onClick={() => choose(one)}>{one === "map" ? "Map" : "List"}</button>
      ))}
    </div>
  );
}

/** A list shown a page at a time, which says how much of it is shown. */
export function useMore(total: number, page = LIST_PAGE): { shown: number; more: ReactNode } {
  const [shown, setShown] = useState(page);
  return {
    shown: Math.min(shown, total),
    more: total <= shown ? null : (
      <p>
        Listed here: {shown} of {total}.{" "}
        <button type="button" onClick={() => setShown(shown + page)}>Show {Math.min(page, total - shown)} more</button>
      </p>
    ),
  };
}

const ROLES: Record<string, string> = { thesis: "Thesis", claim: "Claim", rival_reading: "Rival reading", objection: "Objection" };
const KINDS: Record<string, string> = { note: "Note", passage: "Passage", construct: "Construct" };

export const kindOf = (node: MapNode): string => (node.kind === "claim" ? ROLES[node.role ?? "claim"] ?? "Claim"
  : node.kind === "inference" ? `Relation: ${plain(words(node.relation ?? "unnamed"))}` : KINDS[node.kind] ?? node.kind);

const REASONS: Record<MapLink["unverified"][number], string> = {
  unreviewed: "no review is recorded for it",
  no_support_judgment_for_this_stance: "support is not judged for this stance",
  no_passage: "no passage is offered for it",
  support_missing: "no support record is held",
  support_stale: "its support record is out of date",
  support_only_partial: "a model judged the support only partial",
  support_unsupported: "a model judged it not supported",
  support_cannot_be_told: "its support cannot be told",
};

const saidBy = (link: MapLink): string => words(link.stance ?? link.relation ?? "linked to");
const unverifiedWords = (link: MapLink): string => link.unverified.map((r) => REASONS[r] ?? words(r)).join("; ");

// ---------- drawing ----------

/** At most two lines of a box, cut with a mark that says so. The whole text is the box's title and in the list. */
function cut(text: string, width = 30): string[] {
  const letters = [...plain(text).replace(/\s+/g, " ").trim()];
  const out: string[] = [];
  for (let at = 0; at < letters.length && out.length < 2;) {
    let end = Math.min(letters.length, at + width);
    const space = end < letters.length ? letters.lastIndexOf(" ", end) : -1;
    if (space > at + width / 2) end = space;
    out.push(letters.slice(at, end).join(""));
    at = letters[end] === " " ? end + 1 : end;
    if (out.length === 2 && at < letters.length) out[1] = `${out[1]!.slice(0, -1)}…`;
  }
  return out;
}

/** The outline that names the kind without color. */
function Outline({ node }: { node: MapNode }) {
  const { width: w, height: h } = BOX;
  if (node.kind === "inference") return <polygon className="stemma-map-box" points={`12,0 ${w - 12},0 ${w},12 ${w},${h - 12} ${w - 12},${h} 12,${h} 0,${h - 12} 0,12`} />;
  if (node.kind === "construct") return <polygon className="stemma-map-box" points={`18,0 ${w - 18},0 ${w},${h / 2} ${w - 18},${h} 18,${h} 0,${h / 2}`} />;
  if (node.kind !== "claim") return <rect className="stemma-map-box" width={w} height={h} rx={18} />;
  const dashes = node.role === "rival_reading" ? "9 5" : node.role === "objection" ? "9 4 2 4" : undefined;
  return (
    <>
      <rect className="stemma-map-box" width={w} height={h} {...(dashes === undefined ? {} : { strokeDasharray: dashes })} />
      {node.role === "thesis" ? <rect className="stemma-map-box" x={4} y={4} width={w - 8} height={h - 8} /> : null}
    </>
  );
}

function Box({ at }: { at: Placed }) {
  const { node } = at;
  const kind = `${kindOf(node)}${node.states.includes("unreviewed") ? " · unreviewed" : ""}`;
  const [first = "", second] = cut(node.label);
  const type = typeOfRecord(node.id);
  const inside = (
    <>
      <title>{`${kindOf(node)}: ${plain(node.label)}`}</title>
      <Outline node={node} />
      {/* A drawing of its own, which cuts what is too wide for the box. */}
      <svg x={14} y={4} width={BOX.width - 28} height={BOX.height - 8}>
        <text className="stemma-map-kind" y={13}>{cut(kind, 34)[0]}</text>
        <text y={31} direction="ltr" style={{ unicodeBidi: "isolate" }}>{first}</text>
        {second === undefined ? null : <text y={47} style={{ unicodeBidi: "isolate" }}>{second}</text>}
      </svg>
    </>
  );
  return (
    <g transform={`translate(${at.x} ${at.y})`}>
      {type === undefined ? inside : <a href={recordHref(type, node.id)} aria-label={`${kindOf(node)}: ${plain(node.label)}. Open its record`} data-node={node.id}>{inside}</a>}
    </g>
  );
}

/** The line through the gaps between its columns, and where its name stands: in the gap beside the item it starts at. */
function path({ from, to, by, end }: Drawn): { d: string; at: [number, number] } {
  const start = from.y + BOX.height / 2;
  let curve: [number, number, number, number, number, number];
  let d: string;
  if (from.x === to.x) {
    // Two of one column: out to the right and back.
    const x = from.x + BOX.width;
    curve = [x, x + 55, x + 55, x, start, to.y + end];
    d = `M ${x} ${start} C ${x + 55} ${start}, ${x + 55} ${to.y + end}, ${x} ${to.y + end}`;
  } else {
    const back = from.x > to.x;
    const near = (x: number) => (back ? x + BOX.width : x);
    const far = (x: number) => (back ? x : x + BOX.width);
    let [x, y] = [far(from.x), start];
    d = `M ${x} ${y}`;
    let first: typeof curve | undefined;
    for (const [i, stop] of [...by, { x: to.x, y: to.y + end }].entries()) {
      const next = near(stop.x);
      const middle = (x + next) / 2;
      d += ` C ${middle} ${y}, ${middle} ${stop.y}, ${next} ${stop.y}`;
      first ??= [x, middle, middle, next, y, stop.y];
      // Straight past a column it only passes.
      if (i < by.length) d += ` L ${far(stop.x)} ${stop.y}`;
      [x, y] = [far(stop.x), stop.y];
    }
    curve = first!;
  }
  const [a, b, c, e, y1, y2] = curve;
  // A little of the way along, where links from one item have parted.
  const t = 0.32;
  const along = (p: number, q: number, r: number, s: number) => (1 - t) ** 3 * p + 3 * (1 - t) ** 2 * t * q + 3 * (1 - t) * t ** 2 * r + t ** 3 * s;
  return { d, at: [along(a, b, c, e), along(y1, y1, y2, y2)] };
}

function Line({ drawn }: { drawn: Drawn }) {
  const { link } = drawn;
  const { d, at } = path(drawn);
  const opposing = OPPOSING.has(link.stance ?? link.relation ?? "");
  const unverified = link.unverified.length > 0;
  const label = cut(saidBy(link), 20)[0] ?? "";
  return (
    <g data-link={link.record}>
      <path className="stemma-map-line" d={d} fill="none" markerEnd={`url(#stemma-end-${opposing ? "bar" : "arrow"})`}
        {...(unverified ? { strokeDasharray: "2 4" } : opposing ? { strokeDasharray: "9 5" } : {})} />
      <text className="stemma-map-label" x={at[0]} y={at[1] - (unverified ? 15 : 4)} textAnchor="middle">{label}</text>
      {unverified ? <text className="stemma-map-label" x={at[0]} y={at[1] - 3} textAnchor="middle">? unverified</text> : null}
    </g>
  );
}

function Drawing({ nodes, links }: { nodes: MapNode[]; links: MapLink[] }) {
  const layout = layoutArgument(nodes, links);
  const [zoom, setZoom] = useState(1);
  const box = useRef<HTMLDivElement>(null);
  const fit = () => {
    const wide = box.current?.clientWidth;
    if (wide) setZoom(Math.max(0.25, Math.min(1, (wide - 8) / layout.width)));
  };
  const partial = layout.placed.length < nodes.length || layout.drawn.length < links.length;
  return (
    <>
      <div role="group" aria-label="Drawing size" className="stemma-map-controls">
        <button type="button" onClick={() => setZoom((z) => Math.min(2, z * 1.25))}>Zoom in</button>
        <button type="button" onClick={() => setZoom((z) => Math.max(0.25, z / 1.25))}>Zoom out</button>
        <button type="button" onClick={fit}>Fit width</button>
      </div>
      {partial ? (
        <p role="status" className="stemma-map-partial" data-testid="stemma-map-partial">
          <strong>This drawing is partial:</strong> {layout.placed.length} of {nodes.length} items and {layout.drawn.length} of {links.length} links are
          drawn. The list holds all of them. A chapter or one claim’s branch gives a smaller map.
        </p>
      ) : null}
      <div ref={box} className="stemma-map-sheet" role="region" aria-label="Argument map drawing, which scrolls" tabIndex={0}>
        <svg className="stemma-map" role="group" aria-label={`Drawing of ${layout.placed.length} items and ${layout.drawn.length} links. The list holds the same in words.`}
          width={layout.width * zoom} height={layout.height * zoom} viewBox={`0 0 ${layout.width} ${layout.height}`}>
          <defs>
            <marker id="stemma-end-arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto">
              <path className="stemma-map-end" d="M0 0 L10 5 L0 10 z" />
            </marker>
            <marker id="stemma-end-bar" viewBox="0 0 10 14" refX="9" refY="7" markerWidth="10" markerHeight="14" markerUnits="userSpaceOnUse" orient="auto">
              <path className="stemma-map-end" d="M6 0 H10 V14 H6 z" />
            </marker>
          </defs>
          {layout.drawn.map((one, i) => <Line key={i} drawn={one} />)}
          {layout.placed.map((at) => <Box key={at.node.id} at={at} />)}
        </svg>
      </div>
    </>
  );
}

function Key() {
  return (
    <details className="stemma-map-key">
      <summary>Key to the drawing</summary>
      <ul>
        <li>Every item names its kind. Thesis: double border. Claim: solid border. Rival reading: dashed. Objection: dash and dot.</li>
        <li>A note or passage (evidence): rounded corners. A relation between claims: cut corners. A construct: six sides.</li>
        <li>An arrow runs from what bears to what it bears on, and each link is named by the stance or relation its record writes.</li>
        <li>Contradicts, attacks and undercuts: a bar at the end, and a dashed line.</li>
        <li>Unverified: a dotted line, with “? unverified”. An unverified opposing link keeps its bar.</li>
      </ul>
    </details>
  );
}

// ---------- list ----------

const GROUPS: [string, (n: MapNode) => boolean][] = [
  ["Thesis", (n) => n.kind === "claim" && n.role === "thesis"],
  ["Claims", (n) => n.kind === "claim" && (n.role ?? "claim") === "claim"],
  ["Rival readings and objections", (n) => n.kind === "claim" && (n.role === "rival_reading" || n.role === "objection")],
  ["Relations between claims", (n) => n.kind === "inference"],
  ["Evidence", (n) => n.kind === "note" || n.kind === "passage"],
  ["Constructs", (n) => n.kind === "construct"],
];

/** Every item of the scope, each with the links that end at it. A link ends at one item, so each is listed once. */
function List({ nodes, links }: { nodes: MapNode[]; links: MapLink[] }) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const into = new Map<string, MapLink[]>();
  for (const link of links) {
    const held = into.get(link.to);
    if (held) held.push(link);
    else into.set(link.to, [link]);
  }
  const grouped = GROUPS.map(([name, holds]) => ({ name, nodes: nodes.filter(holds) })).filter((g) => g.nodes.length > 0);
  const { shown, more } = useMore(grouped.reduce((n, g) => n + g.nodes.length, 0));
  let before = 0;
  return (
    <div data-testid="stemma-map-list">
      {grouped.map((group) => {
        const some = group.nodes.slice(0, Math.max(0, shown - before));
        before += group.nodes.length;
        if (some.length === 0) return null;
        return (
          <section key={group.name} aria-label={group.name}>
            <h2 className="st:text-base st:font-semibold">{group.name}: {group.nodes.length}</h2>
            <ul>
              {some.map((node) => (
                <li key={node.id} data-item={node.id}>
                  <span className="stemma-map-what">{kindOf(node)}:</span> <RecordLink id={node.id}><Text value={node.label} /></RecordLink>
                  {node.states.length > 0 ? <span className="stemma-hit-type"> {node.states.map(words).join(", ")}</span> : null}
                  {node.kind === "claim" ? <> <a className="st:text-sm" href={mapHref({ map: "argument", scope: { kind: "branch", id: node.id } })} aria-label={`Map the branch of ${plain(node.label)}`}>Map its branch</a></> : null}
                  {into.has(node.id) ? (
                    <ul>
                      {into.get(node.id)!.map((link, i) => {
                        const from = byId.get(link.from)!;
                        return (
                          <li key={i} data-link={link.record}>
                            From {kindOf(from).toLowerCase()} <RecordLink id={from.id}><Text value={from.label} /></RecordLink>:{" "}
                            <strong><Text value={saidBy(link)} /></strong> this
                            {link.unverified.length > 0 ? <span className="stemma-map-unverified"> ? unverified: {unverifiedWords(link)} <code className="stemma-code">{link.unverified.join(", ")}</code></span> : null}
                            {link.states.length > 0 ? <span className="stemma-hit-type"> {link.states.map(words).join(", ")}</span> : null}
                            {/* A link a claim or construct states is in that record, which is already linked above. */}
                            {link.record === link.from || link.record === link.to ? null : <>{" "}(<RecordLink id={link.record}>the record that states this link</RecordLink>)</>}
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {more}
    </div>
  );
}

// ---------- the view ----------

interface Scoped {
  title: string;
  nodes: MapNode[];
  links: MapLink[];
  empty?: string | undefined;
  unconnected: { id: string; label: string }[];
  /** Records named and not shown, and whether the list is of the whole project and not of this scope. */
  notDrawn: NotDrawn[];
  notDrawnOfAll?: boolean;
}

function scopedTo(data: MapsData, route: MapRoute & { map: "argument" }): Scoped {
  const whole = data.argument;
  const { scope } = route;
  if (scope === undefined) return { title: "the whole project", nodes: whole.nodes, links: whole.links, empty: whole.empty, unconnected: whole.unconnected_thesis, notDrawn: whole.not_drawn };
  const none = (title: string, empty: string): Scoped => ({ title, nodes: [], links: [], empty, unconnected: [], notDrawn: [] });
  if (scope.kind === "chapter") {
    const found = data.chapter_maps.find((c) => c.chapter === scope.id);
    if (!found) return none("a chapter not held here", "No chapter in effect that this page holds has that ID.");
    const held = new Set(found.nodes);
    return {
      title: `chapter ${plain(found.label)}`, nodes: whole.nodes.filter((n) => held.has(n.id)), links: found.links.map((i) => whole.links[i]!),
      empty: found.empty, unconnected: found.unconnected_thesis, notDrawn: found.not_drawn,
    };
  }
  const branch = branchOf(whole, scope.id);
  const claim = branch.nodes.find((n) => n.id === scope.id);
  if (!claim) return none("a claim not held here", "No claim in effect that this page holds has that ID.");
  const linked = new Set(branch.links.flatMap((l) => [l.from, l.to]));
  return {
    title: `the branch of ${plain(claim.label)}`, ...branch,
    unconnected: whole.nodes.filter((n) => n.kind === "claim" && n.role === "thesis" && !linked.has(n.id)),
    notDrawn: whole.not_drawn, notDrawnOfAll: true,
  };
}

const NOT_SHOWN: Record<string, string> = { no_record: "no record has this ID", retired: "the record is retired", record_left_out: "the record is left out of what is shown" };

function Absences({ scoped }: { scoped: Scoped }) {
  const { nodes, unconnected, notDrawn } = scoped;
  const missing = [
    ["thesis", nodes.some((n) => n.role === "thesis")], ["rival reading", nodes.some((n) => n.role === "rival_reading")],
    ["construct", nodes.some((n) => n.kind === "construct")],
  ].filter(([, there]) => !there).map(([name]) => name as string);
  return (
    <>
      {missing.length > 0 && nodes.length > 0 ? <p>This map holds no {missing.join(", no ")}. None is made up.</p> : null}
      {unconnected.length > 0 ? (
        <details>
          <summary>Thesis claims no link in this map reaches: {unconnected.length}</summary>
          <ul>{unconnected.slice(0, LIST_PAGE).map((t) => <li key={t.id}><RecordLink id={t.id}><Text value={t.label} /></RecordLink></li>)}</ul>
          {unconnected.length > LIST_PAGE ? <p>And {unconnected.length - LIST_PAGE} more.</p> : null}
        </details>
      ) : null}
      {notDrawn.length > 0 ? (
        <details>
          <summary>Named by a record and not shown{scoped.notDrawnOfAll ? ", anywhere in the project" : ""}: {notDrawn.length}</summary>
          <ul>{notDrawn.slice(0, LIST_PAGE).map((n, i) => <li key={i}><code><Text value={n.record} /></code>: {NOT_SHOWN[n.reason] ?? words(n.reason)}</li>)}</ul>
          {notDrawn.length > LIST_PAGE ? <p>And {notDrawn.length - LIST_PAGE} more, in <code>stemma.maps.json</code> and <code>map argument</code>.</p> : null}
        </details>
      ) : null}
    </>
  );
}

function ScopeMenu({ data, route }: { data: MapsData; route: MapRoute & { map: "argument" } }) {
  const claims = data.argument.nodes.filter((n) => n.kind === "claim");
  const value = route.scope ? `${route.scope.kind}:${route.scope.id}` : "";
  const known = value === "" || (route.scope!.kind === "chapter" ? data.chapter_maps.some((c) => c.chapter === route.scope!.id)
    : claims.length <= MOST_OPTIONS && claims.some((c) => c.id === route.scope!.id));
  return (
    <label className="stemma-map-scope">
      Scope{" "}
      <select value={value} onChange={(event) => {
        const [kind, id] = event.target.value.split(/:(.*)/s);
        window.location.hash = mapHref(kind === "chapter" || kind === "branch" ? { map: "argument", scope: { kind, id: id! } } : { map: "argument" });
      }}>
        <option value="">Whole project</option>
        {known ? null : <option value={value}>The scope in the address</option>}
        {data.chapter_maps.length === 0 ? null : (
          <optgroup label="Chapters">{data.chapter_maps.map((c) => <option key={c.chapter} value={`chapter:${c.chapter}`}>{cut(c.label, 60)[0]}</option>)}</optgroup>
        )}
        {claims.length === 0 || claims.length > MOST_OPTIONS ? null : (
          <optgroup label="The branch of one claim">{claims.map((c) => <option key={c.id} value={`branch:${c.id}`}>{`${kindOf(c)}: ${cut(c.label, 60)[0]}`}</option>)}</optgroup>
        )}
      </select>
      {claims.length > MOST_OPTIONS ? <span className="st:text-sm st:text-muted"> For one claim’s branch, use “Map its branch” in the list.</span> : null}
    </label>
  );
}

/** Give it a key of its route's scope, so that nothing of another scope's drawing or list stays. */
function ScopedMap({ scoped, form }: { scoped: Scoped; form: Form }) {
  return form === "map" ? <Drawing nodes={scoped.nodes} links={scoped.links} /> : <List nodes={scoped.nodes} links={scoped.links} />;
}

export function ArgumentView({ data, route }: { data: MapsData; route: MapRoute & { map: "argument" } }) {
  const [form, setForm] = useForm();
  const scoped = scopedTo(data, route);
  const unverified = scoped.links.filter((l) => l.unverified.length > 0).length;
  return (
    <main className="stemma-maps">
      <Heading>Argument map: <Text value={scoped.title} /></Heading>
      <ScopeMenu data={data} route={route} />
      <p role="status" data-testid="stemma-map-counts">
        {scoped.nodes.length} items and {scoped.links.length} links in this scope; {unverified} of the links are marked unverified.
      </p>
      <p className="stemma-statement"><strong>Only links that records state are shown. No mark is proof.</strong> {ARGUMENT_LEGEND}</p>
      {scoped.nodes.length === 0 ? (
        <p><strong>No claims in this scope.</strong> <Text value={scoped.empty ?? ""} /></p>
      ) : (
        <>
          {scoped.empty === undefined ? null : <p><Text value={scoped.empty} /></p>}
          <Forms form={form} choose={setForm} />
          <Key />
          <ScopedMap key={mapHref(route)} scoped={scoped} form={form} />
        </>
      )}
      <Absences scoped={scoped} />
    </main>
  );
}
