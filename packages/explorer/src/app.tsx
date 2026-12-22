import type { ReactNode } from "react";
import type { BannerData } from "../../graph/src/export.ts";
import { GraphBrowser } from "@documentdrivendx/arras-ui/browser";
import type { ArrasClient, SchemaApi } from "./arras-types.ts";
import { Banner } from "./Banner.tsx";
import { COMMENTS_HREF } from "./Comments.tsx";
import { Frame } from "./Frame.tsx";
import { Documents, type DocumentsData, DocumentsSource } from "./Documents.tsx";
import {
  documentsHref, documentsRouteOf, type ManuscriptRoute, manuscriptRouteOf, mapHref, type MapRoute, mapRouteOf, PAGE_SOURCES, pagesHref, type PagesRoute, pagesRouteOf,
  type SearchRoute, searchHref, searchRouteOf, sourceRouteOf, useHash, useLocationOfBrowser,
} from "./route.ts";
import { type GetSourceView, SourcePanel } from "./SourcePanel.tsx";

const BRAND = { name: "Stemma", wordmark: "Records", title: "Stemma explorer" };

export interface BrowserData {
  client: ArrasClient;
  schemaApi: SchemaApi;
  getView: GetSourceView;
}

const TRACED_TYPES = ["Claim", "Attestation", "Note", "Passage", "Source", "Citation"];

export interface Commenting {
  count: number;
  beside(claim: string): ReactNode;
  view(): ReactNode;
}

function Records({ client, schemaApi, getView, typeset, commenting }: BrowserData & { typeset: boolean; commenting: Commenting | undefined }) {
  const [at, onLocation] = useLocationOfBrowser();
  const route = sourceRouteOf(at, "stemma");
  const claim = commenting && at && !at.history && at.module === "stemma" && at.type === "Claim" ? at.key : undefined;
  const traced = typeset && at && !at.history && at.module === "stemma" && at.key && TRACED_TYPES.includes(at.type ?? "") ? at.key : undefined;
  const read = at && !at.history && at.module === "stemma" && at.key ? (at.type === "Source" ? { source: at.key } : at.type === "Passage" ? { passage: at.key } : undefined) : undefined;
  return (
    <div className="stemma-browser">
      {read === undefined ? null : (
        <p className="stemma-to-pages"><a href={documentsHref(read)}>{read.source === undefined ? "This passage where it stands in its source’s text" : "Read this source as a document, with its passages marked"}</a></p>
      )}
      {traced === undefined ? null : (
        <p className="stemma-to-pages"><a href={pagesHref({ kind: PAGE_SOURCES[0]!, at: "record", id: traced })}>Sentences on the typeset pages that lead from this record</a></p>
      )}
      {claim ? commenting!.beside(claim) : null}
      <div className="stemma-records">
        <GraphBrowser brand={BRAND} client={client} schemaApi={schemaApi} onLocation={onLocation} />
      </div>
      {route ? <SourcePanel key={`${route.type}/${route.id}`} route={route} getView={getView} /> : null}
    </div>
  );
}

export interface Search {
  view(route: SearchRoute): ReactNode;
  last(): string;
}

export interface Maps {
  argument: boolean;
  places: boolean;
  view(route: MapRoute): ReactNode;
}

export function Explorer({ banner, served = false, manuscript, chapters, maps, pages, search, commenting, documents, ...records }: BrowserData & {
  banner: BannerData; served?: boolean; commenting?: Commenting; manuscript: ((route: ManuscriptRoute) => ReactNode) | undefined;
  chapters: ((route: ManuscriptRoute) => ReactNode) | undefined; maps: Maps | undefined; pages?: ((route: PagesRoute) => ReactNode) | undefined; search?: Search;
  documents: DocumentsData;
}) {
  const hash = useHash();
  const reading = documentsRouteOf(hash);
  const report = manuscript && manuscriptRouteOf(hash);
  const chapter = chapters && manuscriptRouteOf(hash, "chapters");
  const route = report || chapter;
  const searching = search && searchRouteOf(hash);
  const mapped = maps && mapRouteOf(hash);
  const argued = maps?.argument === true;
  const placed = maps?.places === true;
  const paged = pages && pagesRouteOf(hash);
  const comments = commenting !== undefined && hash === COMMENTS_HREF;
  return (
    <DocumentsSource value={documents}>
      <Frame data={banner}>
        <nav aria-label="Views" className="stemma-views">
          <a href={documentsHref({})} aria-current={reading ? "page" : undefined}>Documents</a>
          <a href="#/explore" aria-current={reading || route || searching || mapped || paged || comments ? undefined : "page"}>Records</a>
          {commenting ? <a href={COMMENTS_HREF} aria-current={comments ? "page" : undefined}>Your comments ({commenting.count})</a> : null}
          {search ? (
            <a href="#/search" aria-current={searching ? "page" : undefined} onClick={(event) => {
              if (searching) return;
              event.preventDefault();
              window.location.hash = searchHref({ type: undefined, page: 1, text: search.last() });
            }}>Search</a>
          ) : null}
          {manuscript ? <a href="#/manuscript" aria-current={report ? "page" : undefined}>Manuscript</a> : null}
          {chapters ? <a href="#/chapters" aria-current={chapter ? "page" : undefined}>Chapters</a> : null}
          {argued ? <a href={mapHref({ map: "argument" })} aria-current={mapped?.map === "argument" ? "page" : undefined}>Argument map</a> : null}
          {placed ? <a href={mapHref({ map: "places" })} aria-current={mapped?.map === "places" ? "page" : undefined}>Places</a> : null}
          {pages ? <a href={pagesHref({ kind: PAGE_SOURCES[0]!, at: "page", page: 1 })} aria-current={paged ? "page" : undefined}>Pages</a> : null}
        </nav>
      </Frame>
      <Banner data={banner} served={served} />
      {reading ? <Documents data={documents} route={reading} getView={records.getView} />
        : comments ? commenting!.view() : searching ? search!.view(searching) : mapped ? maps!.view(mapped) : paged ? pages!(paged) : report ? manuscript!(report) : chapter ? chapters!(chapter) : <Records {...records} typeset={pages !== undefined} commenting={commenting} />}
    </DocumentsSource>
  );
}
