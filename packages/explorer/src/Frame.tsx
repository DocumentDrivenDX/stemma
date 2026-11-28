// The app frame (DESIGN.md, App frame and UX-05): one header on every view, with
// the project, the audience, the data shown, and the views. The record browser's
// own bar under it is that view's search bar. Everything here is a text node.
import type { ReactNode } from "react";
import type { BannerData } from "../../graph/src/export.ts";

export function Frame({ data, children }: { data: BannerData; children?: ReactNode }) {
  // A named region, not a header element: arras's bar is a banner landmark, and a page may have one.
  return (
    <section className="stemma-frame" aria-label="Stemma">
      <p className="stemma-identity">
        <strong>Stemma</strong> <span>Project <code>{data.project_id}</code></span> <span>For the {data.audience}</span>{" "}
        <span>Data ID <code data-testid="data-identity">{data.data_identity.slice(0, 12)}</code></span>
      </p>
      {children}
    </section>
  );
}
