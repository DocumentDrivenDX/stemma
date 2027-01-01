import "./collector.ts";
import { dataIdentity, exportBlockers, servedData } from "@stemma/graph";
import { manuscriptView } from "@stemma/publish";
import { answersOf, serveSnapshot } from "@stemma/server";
import { CommandError, openCorpus, VERSION } from "./context.ts";
import { snapshotReading, snapshotTexts } from "./snapshot-reading.ts";
import { blockedMessage } from "./graph.ts";

function readable(root: string) {
  const corpus = openCorpus(root);
  const blockers = exportBlockers(corpus);
  if (blockers.length > 0) throw new CommandError(3, "project_unreadable", blockedMessage(blockers), blockers.map((b) => b.path));
  return corpus;
}

serveSnapshot({
  async build(root) {
    const data = (() => {
      const corpus = readable(root);
      const include = corpus.settings.data?.bibliography_include;
      return servedData(corpus, { version: VERSION, manuscript: (exported) => manuscriptView(corpus, Array.isArray(include) ? include.map(String) : [], exported) });
    })();
    const answer = await answersOf({
      ...data,
      texts: snapshotTexts(() => readable(root), data.data_identity),
      ...(data.manuscript.chapters === undefined ? {} : { reading: snapshotReading(() => readable(root), data.data_identity) }),
    });
    Bun.gc(true);
    return { built: { data_identity: data.data_identity, entries: data.banner.counts.entities, warnings: data.banner.warnings }, answer };
  },
  async identity(root) {
    const identity = dataIdentity(readable(root)).data_identity;
    Bun.gc(true);
    return identity;
  },
});
