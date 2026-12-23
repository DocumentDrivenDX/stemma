import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { catalogPut, type JsonObject, sha256 } from "@stemma/records";
import { readProject } from "@stemma/workspace";
import { temporary } from "./helpers.ts";
import { content, PAGES, type Page, project } from "./source-view-fixture.ts";

export const SMALL_CITATION = "cit-onepage00001";

const pages = (): Page[] => [
  ...structuredClone(PAGES),
  { label: "4", blocks: [{ role: "paragraph", content: "The subsidence of the floor let the reef grow upward." }] },
];

const REPORT = {
  manuscript: "report.src",
  quotations: [
    { id: "one", cites: "volume1850", passages: [{ passage: "psg-onepage00001" }] },
    { id: "two", cites: "volume1850", passages: [{ passage: "psg-twopages0001" }] },
    { id: "note", cites: "volume1850", passages: [{ passage: "psg-footnote0001" }] },
  ],
};

export const SMALL_SENTENCE = "This report argues that the shape of a reef was never the evidence for it.";

const TEMPLATE = `# A *Report* on a Reef

The reef: {{q:one}}.[^one] Both {{q:two}}.[^two] ${SMALL_SENTENCE} The soundings were invented.[^note|An invented comment stands in this note.]

{{bibliography}}
`;

export function smallProject(dir = join(temporary(), "small")): string {
  const made = content(project({ pages: pages() }));
  const put = (path: string, bytes: Uint8Array | string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), bytes);
  };
  put("stemma.json", made.settings.bytes!);
  for (const file of [...made.records, ...made.sources]) put(file.path, file.bytes!);
  put("report/report.json", JSON.stringify(REPORT));
  put("report/report.src", TEMPLATE);
  return dir;
}


export function putSegment(root: string, text: string): string {
  const path = `catalog/seg-${sha256(text)}.jsonl`;
  mkdirSync(join(root, "catalog"), { recursive: true });
  writeFileSync(join(root, path), text);
  return path;
}

export function catalogFixture(root: string): JsonObject[] {
  const { records } = readProject(root);
  const bodies = records.map((file) => JSON.parse(new TextDecoder().decode(file.bytes!)) as JsonObject);
  putSegment(root, bodies.map((body) => catalogPut(body)).join(""));
  for (const file of records) rmSync(join(root, file.path));
  return bodies;
}
