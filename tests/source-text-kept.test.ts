// A run keeps parsed source text only while room allows, and writes export files
// in pieces. Neither may change a byte of what a run gives.
import { afterAll, expect, test } from "bun:test";
import { runChecks } from "@stemma/core";
import { exportGraph, fillPage, jsonContent, jsonText, PLACEHOLDERS } from "@stemma/graph";
import { canonical, canonicalPieces, groupedByKey, loadCorpus, type ProjectContent, Recent, SOURCE_TEXT_KEPT } from "@stemma/records";
import { syntheticProject } from "../scripts/synthetic-project.ts";

const kept = { ...SOURCE_TEXT_KEPT };
afterAll(() => Object.assign(SOURCE_TEXT_KEPT, kept));

const files = syntheticProject({ sources: 12, unmatched: 30, pages: [[2, 4], [5, 7]] });
const content = (): ProjectContent => {
  const file = (path: string) => ({ path, bytes: new TextEncoder().encode(files.get(path)!) });
  const under = (directory: string) => [...files.keys()].filter((path) => path.startsWith(`${directory}/`)).sort().map(file);
  return { settings: file("stemma.json"), records: under("records"), sources: under("sources"), manuscript: [], research: [] };
};
const template = Object.values(PLACEHOLDERS).map((mark) => `<script type="application/json">${mark}</script>`).join("\n");

/** Everything `check` and `graph export --page` give for the project, read with these limits. */
function given(limits: typeof SOURCE_TEXT_KEPT) {
  Object.assign(SOURCE_TEXT_KEPT, limits);
  const corpus = loadCorpus(content());
  const part = [...corpus.texts.values()][0]!.parts[0]!;
  const first = part.blocks;
  const report = canonical(runChecks(corpus, {}).body);
  // A low cap, so that some views are left out and others made again.
  const exported = exportGraph(corpus, { version: "0.0.0", template, sourceViewsCap: 40_000 });
  return {
    report, files: exported.files.map((f) => [f.name, f.text]), views: Object.keys(exported.sourceViews),
    parsedAgain: part.blocks !== first, blocks: part.blocks, first,
  };
}

test("a project whose text is let go and read again gives the same bytes", () => {
  const whole = given(kept);
  const little = given({ partBytes: 1, viewCharacters: 1 });
  // The limits were in effect: the first part was parsed again under the low ones only, to the same blocks.
  expect(whole.parsedAgain).toBe(false);
  expect(little.parsedAgain).toBe(true);
  expect(little.blocks).toEqual(little.first);
  expect(little.report).toBe(whole.report);
  expect(little.files).toEqual(whole.files);
  expect(little.views).toEqual(whole.views);
});

test("values past the limit are let go, the least recently read first, and the one just read is kept", () => {
  const recent = new Recent<string, { key: string }>(() => 2);
  const read = (key: string) => recent.get(key, () => ({ key }), () => 1);
  const [a, b] = [read("a"), read("b")];
  expect(read("a")).toBe(a);
  read("c");
  expect(read("a")).toBe(a);
  expect(read("b")).not.toBe(b);
  const large = recent.get("large", () => ({ key: "large" }), () => 10);
  expect(recent.get("large", () => ({ key: "again" }), () => 10)).toBe(large);
});

test("items taken in order of their key give results in their own order", () => {
  const seen: string[] = [];
  expect(groupedByKey(["b1", "a1", "b2", "a2"], (item) => item[0]!, (item) => (seen.push(item), item.toUpperCase()))).toEqual(["B1", "A1", "B2", "A2"]);
  expect(seen).toEqual(["a1", "a2", "b1", "b2"]);
});

test("a document written in pieces is the canonical document", () => {
  const values = [
    null, 3, "a\r\nb <c> \ud800", [], {}, { b: [], a: {}, gone: undefined }, [1, [2, [3, [4]]], {}],
    { legacy: [{ entry_text: "x\r\ny", fields: [{ value: "z\r\n" }] }], blocks: [{ text: "k\r\n" }], "__proto__ ": true },
    // More than one piece, with characters outside the basic plane and a `<` to escape.
    { records: Array.from({ length: 3000 }, (_, i) => ({ key: `r${i}`, text: `𝒜 <${"é".repeat(400)}>` })) },
  ];
  for (const value of values) expect([...canonicalPieces(value)].join("")).toBe(canonical(value));
  const large = values.at(-1)!;
  const pieces = jsonContent(large);
  expect(pieces.length).toBeGreaterThan(1);
  expect(Buffer.concat(pieces).equals(Buffer.from(jsonText(large)))).toBe(true);
  // A page is filled as before: a mark that stands in the data is left as it is.
  const data = { banner: "1", stemma: "2", graph: `"${PLACEHOLDERS.banner} $&"`, sourceviews: "4", manuscript: "5", maps: "6" };
  expect(fillPage(template, data)).toContain(data.graph);
});
