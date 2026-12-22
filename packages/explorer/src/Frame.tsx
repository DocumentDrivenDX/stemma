import type { ReactNode } from "react";
import type { BannerData } from "../../graph/src/export.ts";

export function Frame({ data, children }: { data: BannerData; children?: ReactNode }) {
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
