import type { LocationAssertion, MapLink, MapNode } from "../../graph/src/maps.ts";

export const MOST_DRAWN_NODES = 120;
export const MOST_DRAWN_LINKS = 360;
export const MOST_DRAWN_MARKS = 300;

export const BOX = { width: 220, height: 62, across: 130, down: 22, margin: 16 };
const PASSING = 18;
const MOST_PASSING = 600;

export interface Placed { node: MapNode; x: number; y: number }
export interface Drawn {
  link: MapLink;
  from: Placed;
  to: Placed;
  by: { x: number; y: number }[];
  end: number;
}

export interface ArgumentLayout {
  placed: Placed[];
  drawn: Drawn[];
  width: number;
  height: number;
}

const ORDER: Record<string, number> = { thesis: 0, claim: 1, rival_reading: 2, objection: 3 };
const rank = (node: MapNode): number => (node.kind === "claim" ? ORDER[node.role ?? "claim"] ?? 1 : 4);

function chosen(nodes: MapNode[], links: MapLink[], most: number): MapNode[] {
  if (nodes.length <= most) return nodes;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const joined = new Map<string, string[]>();
  for (const { from, to } of links) {
    for (const [a, b] of [[from, to], [to, from]] as const) {
      const held = joined.get(a);
      if (held) held.push(b);
      else joined.set(a, [b]);
    }
  }
  const taken = new Set<string>();
  for (const start of [...nodes].sort((a, b) => rank(a) - rank(b))) {
    if (taken.size >= most) break;
    if (taken.has(start.id)) continue;
    taken.add(start.id);
    const queue = [start.id];
    for (let at = 0; at < queue.length && taken.size < most; at++) {
      for (const other of joined.get(queue[at]!) ?? []) {
        if (taken.size >= most) break;
        if (taken.has(other) || !byId.has(other)) continue;
        taken.add(other);
        queue.push(other);
      }
    }
  }
  return nodes.filter((n) => taken.has(n.id));
}

export function layoutArgument(nodes: MapNode[], links: MapLink[], most = MOST_DRAWN_NODES, mostLinks = MOST_DRAWN_LINKS): ArgumentLayout {
  const some = chosen(nodes, links, most);
  const byId = new Map(some.map((n) => [n.id, n]));
  const shown = links.filter((l) => byId.has(l.from) && byId.has(l.to)).slice(0, mostLinks);
  const targets = new Map<string, string[]>();
  for (const { from, to } of shown) {
    if (byId.get(to)!.kind === "construct") continue;
    const held = targets.get(from);
    if (held) held.push(to);
    else targets.set(from, [to]);
  }
  const depths = new Map<string, number>();
  const walking = new Set<string>();
  const depth = (id: string): number => {
    const known = depths.get(id);
    if (known !== undefined) return known;
    walking.add(id);
    let found = 0;
    for (const target of targets.get(id) ?? []) if (!walking.has(target)) found = Math.max(found, depth(target) + 1);
    walking.delete(id);
    depths.set(id, found);
    return found;
  };
  for (const node of some) if (node.kind !== "construct") depth(node.id);
  const deepest = Math.max(-1, ...depths.values());
  const wanted = some.map((n) => (n.kind === "construct" ? deepest + 1 : depths.get(n.id)!));
  const used = [...new Set(wanted)].sort((a, b) => a - b);
  const columnOf = new Map(some.map((n, i) => [n.id, used.indexOf(wanted[i]!)]));

  interface Slot { id?: MapNode; after: Slot[]; y: number; order: number }
  const columns: Slot[][] = used.map(() => []);
  const slotOf = new Map<string, Slot>();
  some.forEach((node, i) => {
    const slot: Slot = { id: node, after: [], y: 0, order: i };
    slotOf.set(node.id, slot);
    columns[columnOf.get(node.id)!]!.push(slot);
  });
  let passing = 0;
  const routes = shown.map((link) => {
    const [a, b] = [columnOf.get(link.from)!, columnOf.get(link.to)!];
    const [low, high] = a < b ? [link.from, link.to] : [link.to, link.from];
    const between: Slot[] = [];
    let last = slotOf.get(low)!;
    if (passing + Math.abs(a - b) - 1 <= MOST_PASSING) {
      for (let c = Math.min(a, b) + 1; c < Math.max(a, b); c++) {
        const slot: Slot = { after: [last], y: 0, order: some.length + passing++ };
        columns[c]!.push(slot);
        between.push(last = slot);
      }
    }
    if (a !== b) slotOf.get(high)!.after.push(last);
    return { between: a < b ? between : between.reverse(), columns: between.map((_, i) => (a < b ? a + i + 1 : a - i - 1)) };
  });

  const left = (column: number) => BOX.margin + column * (BOX.width + BOX.across);
  let height = BOX.height + 2 * BOX.margin;
  for (const held of columns) {
    const near = new Map(held.map((s) => [s, s.after.length > 0 ? s.after.reduce((sum, one) => sum + one.y, 0) / s.after.length : Number.POSITIVE_INFINITY]));
    held.sort((a, b) => {
      const [x, y] = [near.get(a)!, near.get(b)!];
      return x !== y ? (x < y ? -1 : 1) : (a.id ? rank(a.id) : 4) - (b.id ? rank(b.id) : 4) || a.order - b.order;
    });
    let y = BOX.margin;
    for (const slot of held) {
      const tall = slot.id ? BOX.height : PASSING;
      slot.y = y + tall / 2;
      y += tall + (slot.id ? BOX.down : 4);
    }
    height = Math.max(height, y + BOX.margin);
  }
  const placed = new Map(some.map((node) => [node.id, { node, x: left(columnOf.get(node.id)!), y: slotOf.get(node.id)!.y - BOX.height / 2 }]));
  const drawn: Drawn[] = shown.map((link, i) => ({
    link, from: placed.get(link.from)!, to: placed.get(link.to)!, end: BOX.height / 2,
    by: routes[i]!.between.map((slot, at) => ({ x: left(routes[i]!.columns[at]!), y: slot.y })),
  }));
  const ending = new Map<string, Drawn[]>();
  for (const one of drawn) {
    const side = `${one.link.to} ${one.from.x < one.to.x}`;
    const held = ending.get(side);
    if (held) held.push(one);
    else ending.set(side, [one]);
  }
  for (const held of ending.values()) {
    held.sort((a, b) => (a.by.at(-1)?.y ?? a.from.y) - (b.by.at(-1)?.y ?? b.from.y))
      .forEach((one, i) => (one.end = (BOX.height * (i + 1)) / (held.length + 1)));
  }
  return {
    placed: some.map((n) => placed.get(n.id)!),
    drawn,
    width: 2 * BOX.margin + Math.max(1, used.length) * (BOX.width + BOX.across) - BOX.across + 60,
    height,
  };
}

export const OPPOSING: ReadonlySet<string> = new Set(["contradicts", "attacks", "undercuts"]);

export const SHEET = { width: 800, height: 500 };
export const LEAST_FITTED = 2;
export const NARROWEST = 0.02;
export const WIDEST = 400;
const METRES_PER_DEGREE = 111_320;

export interface Shape {
  letter: string;
  assertion: LocationAssertion;
  area: boolean;
  points: [number, number][];
}

export interface View {
  lon: number;
  lat: number;
  span: number;
  stretch: number;
}

export function letterOf(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    n--;
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26);
  }
  return out;
}

const positionsOf = (geometry: unknown): [number, number][] => {
  const { positions } = geometry as { positions?: { lon?: unknown; lat?: unknown }[] };
  return (Array.isArray(positions) ? positions : []).flatMap((p): [number, number][] => {
    const at: [number, number] = [Number(p.lon), Number(p.lat)];
    return typeof p.lon === "string" && typeof p.lat === "string" && at.every(Number.isFinite) ? [at] : [];
  });
};

const near = (lon: number, beside: number): number => lon - 360 * Math.round((lon - beside) / 360);

export function shapesOf(assertions: LocationAssertion[]): Shape[] {
  const read = assertions.map((assertion, i) => ({
    letter: letterOf(i), assertion, area: (assertion.geometry as { type?: unknown }).type === "Polygon", points: positionsOf(assertion.geometry),
  }));
  const firsts = read.flatMap((s) => (s.points[0] ? [s.points[0][0]] : [])).sort((a, b) => a - b);
  let start = firsts[0] ?? 0;
  let widest = firsts.length > 0 ? firsts[0]! + 360 - firsts.at(-1)! : 0;
  for (let i = 1; i < firsts.length; i++) {
    if (firsts[i]! - firsts[i - 1]! > widest) {
      widest = firsts[i]! - firsts[i - 1]!;
      start = firsts[i]!;
    }
  }
  return read.filter((s) => s.points.length > 0).map((s) => {
    let last = ((((s.points[0]![0] - start) % 360) + 360) % 360) + start;
    return { ...s, points: s.points.map(([lon, lat]): [number, number] => [last = near(lon, last), lat]) };
  });
}

export function reach(metres: number, lat: number): { lon: number; lat: number } {
  const across = Math.max(Math.cos((lat * Math.PI) / 180), 0.05);
  return { lon: Math.min(metres / (METRES_PER_DEGREE * across), 180), lat: Math.min(metres / METRES_PER_DEGREE, 90) };
}

export const circled = (shape: Shape): boolean => !shape.area && shape.assertion.uncertainty_m !== undefined;

export function fitView(shapes: Shape[]): View {
  let [west, east, south, north] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (const shape of shapes) {
    for (const [lon, lat] of shape.points) {
      const r = circled(shape) ? reach(shape.assertion.uncertainty_m!, lat) : { lon: 0, lat: 0 };
      [west, east] = [Math.min(west, lon - r.lon), Math.max(east, lon + r.lon)];
      [south, north] = [Math.min(south, lat - r.lat), Math.max(north, lat + r.lat)];
    }
  }
  if (shapes.length === 0) return { lon: 0, lat: 0, span: 180, stretch: 1 };
  const lat = (south + north) / 2;
  const stretch = Math.max(Math.cos((lat * Math.PI) / 180), 0.2);
  const needed = Math.max(north - south, ((east - west) * stretch * SHEET.height) / SHEET.width);
  return { lon: (west + east) / 2, lat, span: Math.min(WIDEST, Math.max(LEAST_FITTED, needed * 1.2)), stretch };
}

export function project(view: View, lon: number, lat: number): [number, number] {
  const scale = SHEET.height / view.span;
  return [SHEET.width / 2 + (lon - view.lon) * view.stretch * scale, SHEET.height / 2 - (lat - view.lat) * scale];
}

export type Move = "in" | "out" | "north" | "south" | "east" | "west";

export function moved(view: View, move: Move): View {
  if (move === "in") return { ...view, span: Math.max(NARROWEST, view.span / 1.6) };
  if (move === "out") return { ...view, span: Math.min(WIDEST, view.span * 1.6) };
  const step = view.span / 4;
  if (move === "north") return { ...view, lat: Math.min(90, view.lat + step) };
  if (move === "south") return { ...view, lat: Math.max(-90, view.lat - step) };
  return { ...view, lon: view.lon + ((move === "east" ? step : -step) / view.stretch) };
}

const STEPS = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 45, 60, 90];

export interface GridLine { at: number; label: string }

function lines(from: number, to: number, label: (value: number) => string): GridLine[] {
  const step = STEPS.find((s) => (to - from) / s <= 7) ?? STEPS.at(-1)!;
  const places = Math.max(0, -Math.floor(Math.log10(step)));
  const out: GridLine[] = [];
  for (let n = Math.ceil(from / step); n * step <= to; n++) out.push({ at: n * step, label: label(Number((n * step).toFixed(places))) });
  return out;
}

const named = (value: number, positive: string, negative: string): string => (value === 0 ? "0°" : `${Math.abs(value)}° ${value > 0 ? positive : negative}`);

export function gridOf(view: View): { lon: GridLine[]; lat: GridLine[] } {
  const half = (view.span * SHEET.width) / SHEET.height / view.stretch / 2;
  const turned = (lon: number) => {
    const within = Number((((((lon + 180) % 360) + 360) % 360) - 180).toFixed(3));
    return Math.abs(within) === 180 ? "180°" : named(within, "E", "W");
  };
  return {
    lon: lines(view.lon - Math.min(half, 180), view.lon + Math.min(half, 180), turned),
    lat: lines(Math.max(-90, view.lat - view.span / 2), Math.min(90, view.lat + view.span / 2), (v) => named(v, "N", "S")),
  };
}
