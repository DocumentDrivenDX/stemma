// Which record the arras browser is showing. arras keeps its own routing in the
// URL fragment: its location stays uncontrolled, the fragment is read with its
// own parser, and `onLocation` tells of the moves that rewrite the fragment
// without a `hashchange`.
import { type ExploreLocation, parseExplore } from "@documentdrivendx/arras-ui/browser";
import { useCallback, useEffect, useState } from "react";
import { PAGE_SOURCES, type PageSource } from "../../core/src/typeset-pages.ts";
import type { SourceRoute } from "./SourcePanel.tsx";

export { PAGE_SOURCES, type PageSource };

const here = (): ExploreLocation | undefined => {
  const parsed = parseExplore(window.location.hash);
  return parsed.kind === "explore" ? parsed.loc : undefined;
};

export function sourceRouteOf(at: ExploreLocation | undefined, module: string): SourceRoute | undefined {
  if (!at || at.module !== module || at.history || !at.key || (at.type !== "Citation" && at.type !== "Passage")) return undefined;
  return { type: at.type, id: at.key };
}

export function useLocationOfBrowser(): [ExploreLocation | undefined, (to: ExploreLocation) => void] {
  const [at, setAt] = useState(here);
  useEffect(() => {
    const update = () => setAt(here());
    window.addEventListener("hashchange", update);
    window.addEventListener("popstate", update);
    return () => {
      window.removeEventListener("hashchange", update);
      window.removeEventListener("popstate", update);
    };
  }, []);
  // Called before arras writes the fragment, so the move itself is what to keep.
  const onLocation = useCallback((to: ExploreLocation) => setAt(to), []);
  return [at, onLocation];
}

// The manuscript's own routes. The record browser is not mounted on them, so
// arras's routing never reads one.
// The report's and the chapter files' views have the same routes, each under its own name.
export type ManuscriptRoute = (
  | { kind: "text" }
  | { kind: "quotation"; id: string }
  | { kind: "citation"; note: number; index: number }
  | { kind: "source"; id: string }
) & { chapters?: true };

export function manuscriptHref(route: ManuscriptRoute): string {
  const base = route.chapters ? "#/chapters" : "#/manuscript";
  if (route.kind === "text") return base;
  const rest = route.kind === "citation" ? `${route.note}/${route.index}` : encodeURIComponent(route.id);
  return `${base}/${route.kind}/${rest}`;
}

/** The manuscript route a fragment names, or nothing when it is the record browser's. */
export function manuscriptRouteOf(hash: string, view: "manuscript" | "chapters" = "manuscript"): ManuscriptRoute | undefined {
  const [first, second, third, fourth, ...more] = hash.replace(/^#\/?/, "").split("/");
  if (first !== view) return undefined;
  const of = view === "chapters" ? { chapters: true as const } : {};
  const text: ManuscriptRoute = { kind: "text", ...of };
  if (more.length > 0 || !third) return text;
  if (second === "citation") {
    return /^\d+$/.test(third) && /^\d+$/.test(fourth ?? "") ? { kind: "citation", note: Number(third), index: Number(fourth), ...of } : text;
  }
  if ((second !== "quotation" && second !== "source") || fourth !== undefined) return text;
  try {
    return { kind: second, id: decodeURIComponent(third), ...of };
  } catch {
    return text;
  }
}

// The served page's typeset pages: of one kind, at a page, at a sentence, or at
// the sentences that rest on a record.
export type PagesRoute = { kind: PageSource } & (
  | { at: "page"; page: number }
  | { at: "sentence"; locus: string }
  | { at: "record"; id: string }
);

export function pagesHref(route: PagesRoute): string {
  const last = route.at === "page" ? String(route.page) : encodeURIComponent(route.at === "sentence" ? route.locus : route.id);
  return `#/pages/${route.kind}/${route.at}/${last}`;
}

/** The pages route a fragment names, or nothing when it is another view's. */
export function pagesRouteOf(hash: string): PagesRoute | undefined {
  const [first, kind, at, last, ...more] = hash.replace(/^#\/?/, "").split("/");
  if (first !== "pages") return undefined;
  const none: PagesRoute = { kind: PAGE_SOURCES.find((one) => one === kind) ?? PAGE_SOURCES[0]!, at: "page", page: 1 };
  if (more.length > 0 || !last || kind !== none.kind) return none;
  if (at === "page") return /^[1-9]\d{0,5}$/.test(last) ? { ...none, page: Number(last) } : none;
  if (at !== "sentence" && at !== "record") return none;
  try {
    const name = decodeURIComponent(last);
    return at === "sentence" ? { kind: none.kind, at, locus: name } : { kind: none.kind, at, id: name };
  } catch {
    return none;
  }
}

// The served page's Search view. Its text is in the fragment, which no request
// carries, so that Back returns to the same page of results.
export interface SearchRoute {
  type: string | undefined;
  /** From 1. */
  page: number;
  text: string;
}

export function searchHref({ type, page, text }: SearchRoute): string {
  return text === "" ? "#/search" : `#/search/${type === undefined ? "all" : encodeURIComponent(type)}/${page}/${encodeURIComponent(text.toWellFormed())}`;
}

/** The search a fragment names, or nothing when it is another view's. */
export function searchRouteOf(hash: string): SearchRoute | undefined {
  const [first, type, page, text, ...more] = hash.replace(/^#\/?/, "").split("/");
  if (first !== "search") return undefined;
  const none: SearchRoute = { type: undefined, page: 1, text: "" };
  if (more.length > 0 || !type || !/^[1-9]\d{0,8}$/.test(page ?? "") || !text) return none;
  try {
    return { type: type === "all" ? undefined : decodeURIComponent(type), page: Number(page), text: decodeURIComponent(text) };
  } catch {
    return none;
  }
}

// The two map views' routes. The chosen scope and the chosen place are in the
// fragment, so that Back from a record comes back to them.
export type MapRoute =
  | { map: "argument"; scope?: { kind: "chapter" | "branch"; id: string } }
  | { map: "places"; place?: string };

export function mapHref(route: MapRoute): string {
  if (route.map === "places") return route.place === undefined ? "#/maps/places" : `#/maps/places/place/${encodeURIComponent(route.place)}`;
  return route.scope === undefined ? "#/maps/argument" : `#/maps/argument/${route.scope.kind}/${encodeURIComponent(route.scope.id)}`;
}

/** The map view a fragment names, or nothing when it is another view's. */
export function mapRouteOf(hash: string): MapRoute | undefined {
  const [first, map, kind, id, ...more] = hash.replace(/^#\/?/, "").split("/");
  if (first !== "maps" || (map !== "argument" && map !== "places")) return undefined;
  if (more.length > 0 || !id) return { map };
  try {
    const named = decodeURIComponent(id);
    if (map === "places") return kind === "place" ? { map, place: named } : { map };
    return kind === "chapter" || kind === "branch" ? { map, scope: { kind, id: named } } : { map };
  } catch {
    return { map };
  }
}

// The documents view (CONTRACT-005 O), where the page opens: the list of
// documents, one source read as a document, or one of its passages chosen. A
// passage named alone opens in whatever source it was captured from.
export interface DocumentsRoute { source?: string; passage?: string }

export function documentsHref(route: DocumentsRoute): string {
  const passage = route.passage === undefined ? "" : `/passage/${encodeURIComponent(route.passage)}`;
  return route.source === undefined ? `#/documents${passage}` : `#/documents/${encodeURIComponent(route.source)}${passage}`;
}

/** The documents route a fragment names, or nothing when it is another view's. An empty fragment is the documents list. */
export function documentsRouteOf(hash: string): DocumentsRoute | undefined {
  const path = hash.replace(/^#\/?/, "");
  if (path === "") return {};
  const [first, ...rest] = path.split("/");
  if (first !== "documents") return undefined;
  try {
    const parts = rest.map((part) => decodeURIComponent(part));
    if (parts.length === 2 && parts[0] === "passage" && parts[1]) return { passage: parts[1] };
    if (parts.length === 1 && parts[0]) return { source: parts[0] };
    if (parts.length === 3 && parts[0] && parts[1] === "passage" && parts[2]) return { source: parts[0], passage: parts[2] };
  } catch {
    // A fragment that does not decode names no document.
  }
  return {};
}

/** A record's page in the record browser. */
export const recordHref = (type: string, key: string): string => `#/explore/stemma/${encodeURIComponent(type)}/${encodeURIComponent(key)}`;

export function useHash(): string {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const update = () => setHash(window.location.hash);
    window.addEventListener("hashchange", update);
    window.addEventListener("popstate", update);
    return () => {
      window.removeEventListener("hashchange", update);
      window.removeEventListener("popstate", update);
    };
  }, []);
  return hash;
}
