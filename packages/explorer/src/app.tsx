// What the offline page and the served page share: the record browser with the
// open record's source beside it, and the move between it, the manuscript, and
// the served page's Search view. How data reaches them is each page's own.
import type { ReactNode } from "react";
import type { BannerData } from "../../graph/src/export.ts";
import { GraphBrowser } from "@documentdrivendx/arras-ui/browser";
import type { ArrasClient, SchemaApi } from "./arras-types.ts";
import { Banner } from "./Banner.tsx";
import { Frame } from "./Frame.tsx";
import { type ManuscriptRoute, manuscriptRouteOf, type SearchRoute, searchHref, searchRouteOf, sourceRouteOf, useHash, useLocationOfBrowser } from "./route.ts";
import { type GetSourceView, SourcePanel } from "./SourcePanel.tsx";

/**
 * What arras calls itself on this page. Its bar is the record view's, under
 * Stemma's frame, so what it shows in place of a product name is the view's.
 */
const BRAND = { name: "Stemma", wordmark: "Records", title: "Stemma explorer" };

export interface BrowserData {
  client: ArrasClient;
  schemaApi: SchemaApi;
  getView: GetSourceView;
}

/** The record browser, with the open citation's or passage's source beside it, or below it on a narrow screen. */
function Records({ client, schemaApi, getView }: BrowserData) {
  const [at, onLocation] = useLocationOfBrowser();
  const route = sourceRouteOf(at, "stemma");
  return (
    <div className="stemma-browser">
      <div className="stemma-records">
        <GraphBrowser brand={BRAND} client={client} schemaApi={schemaApi} onLocation={onLocation} />
      </div>
      {route ? <SourcePanel key={`${route.type}/${route.id}`} route={route} getView={getView} /> : null}
    </div>
  );
}

export interface Search {
  view(route: SearchRoute): ReactNode;
  /** The text last typed in the record browser's own search box. */
  last(): string;
}

/**
 * The frame and the data notice, then the record browser, or the manuscript when
 * the project has a report, or the served page's Search view.
 */
export function Explorer({ banner, served = false, manuscript, search, ...records }: BrowserData & {
  banner: BannerData; served?: boolean; manuscript: ((route: ManuscriptRoute) => ReactNode) | undefined; search?: Search;
}) {
  const hash = useHash();
  const route = manuscript && manuscriptRouteOf(hash);
  const searching = search && searchRouteOf(hash);
  return (
    <>
      <Frame data={banner}>
        {!manuscript && !search ? null : (
          <nav aria-label="Views" className="stemma-views">
            <a href="#/explore" aria-current={route || searching ? undefined : "page"}>Records</a>
            {search ? (
              <a href="#/search" aria-current={searching ? "page" : undefined} onClick={(event) => {
                if (searching) return;
                event.preventDefault();
                window.location.hash = searchHref({ type: undefined, page: 1, text: search.last() });
              }}>Search</a>
            ) : null}
            {manuscript ? <a href="#/manuscript" aria-current={route ? "page" : undefined}>Manuscript</a> : null}
          </nav>
        )}
      </Frame>
      <Banner data={banner} served={served} />
      {searching ? search!.view(searching) : route ? manuscript!(route) : <Records {...records} />}
    </>
  );
}
