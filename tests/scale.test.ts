// `check`, `graph export`, `unreviewed list` and `reviewed` must grow in proportion to a project. Work is
// counted, not timed: every read of a property of a loaded record. A rescan of
// all records for each item makes that count grow with the square of the size,
// so twice the project reads about four times as much.
import { expect, test } from "bun:test";
import { planAnnotation, planReviewed, runChecks, unreviewedListing } from "@stemma/core";
import { exportGraph } from "@stemma/graph";
import { type Corpus, digest, idOf, isRetired, loadCorpus, type LoadedFile, type ProjectContent } from "@stemma/records";
import { syntheticProject } from "../scripts/synthetic-project.ts";

/** A synthetic project with small pages, held in memory, with a note on one finding in three. */
function load(sources: number, unmatched: number): Corpus {
  const files = syntheticProject({ sources, unmatched, pages: [[2, 4], [6, 8]] });
  const content = (): ProjectContent => {
    const file = (path: string) => ({ path, bytes: new TextEncoder().encode(files.get(path)!) });
    const under = (directory: string) => [...files.keys()].filter((path) => path.startsWith(`${directory}/`)).sort().map(file);
    return { settings: file("stemma.json"), records: under("records"), sources: under("sources"), manuscript: [], research: [] };
  };
  const first = loadCorpus(content());
  const results = runChecks(first, {}).body.results;
  results.filter((r) => r.outcome !== "pass").filter((_, i) => i % 3 === 0).forEach((found, i) => {
    const note = planAnnotation(first, results, {
      finding: found.finding_key, effect: "explain", reason: "synthetic note", actor: { kind: "person", name: "synthetic" },
      now: new Date("2026-03-01T00:00:00Z"), token: () => `synnote${i.toString(36).padStart(13, "0")}`,
    });
    files.set(note.path, note.text);
  });
  return loadCorpus(content());
}

/** Array methods that compare the item they are given, and those that call back for each item. */
const BY_ITEM = ["includes", "indexOf", "lastIndexOf"] as const;
const BY_CALLBACK = ["every", "filter", "find", "findIndex", "findLast", "findLastIndex", "some"] as const;

interface Counted {
  corpus: Corpus;
  reads: () => number;
  /** Runs `work`, counting too the searches it makes of arrays of records. */
  watch: (work: () => unknown) => void;
}

/**
 * The same corpus, counting what is read of its records. A scan that only
 * compares records by identity, as `records.includes(file)` does, reads nothing
 * of any record, so two more things count: each place read from the list of
 * records itself, and, while `watch` runs, the length of any array of records
 * that is searched, the lists made from that one included. A search is counted
 * whole even where it stops early. A loop written out over such a list that only
 * compares is still not seen.
 */
function counted(corpus: Corpus): Counted {
  let reads = 0;
  const wrapped = new Map<LoadedFile, LoadedFile>();
  const proxies = new Set<unknown>();
  const wrap = (file: LoadedFile): LoadedFile => {
    const known = wrapped.get(file);
    if (known) return known;
    const made = new Proxy(file, {
      get: (target, name) => {
        reads++;
        return Reflect.get(target, name) as unknown;
      },
    });
    wrapped.set(file, made);
    proxies.add(made);
    return made;
  };
  const records = new Proxy(corpus.records.map(wrap), {
    get: (target, name, receiver) => {
      if (typeof name === "string" && /^\d+$/.test(name)) reads++;
      return Reflect.get(target, name, receiver) as unknown;
    },
  });
  const watch = (work: () => unknown): void => {
    const proto = Array.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
    const originals = [...BY_ITEM, ...BY_CALLBACK].map((name) => [name, proto[name]!] as const);
    for (const [name, original] of originals) {
      const byItem = (BY_ITEM as readonly string[]).includes(name);
      proto[name] = function (this: unknown[], ...args: unknown[]) {
        if (this.length > 0 && proxies.has(byItem ? args[0] : this[0])) reads += this.length;
        return Reflect.apply(original, this, args);
      };
    }
    try {
      work();
    } finally {
      for (const [name, original] of originals) proto[name] = original;
    }
  };
  return {
    corpus: {
      ...corpus, records,
      byId: new Map([...corpus.byId].map(([id, file]) => [id, wrap(file)])),
      texts: new Map([...corpus.texts].map(([id, text]) => [id, { ...text, manifest: wrap(text.manifest) }])),
    },
    reads: () => reads,
    watch,
  };
}

test("a scan that only compares records by identity is counted", () => {
  const sizes = [100, 400].map((size) => {
    const files = Array.from({ length: size }, (_, i) => ({ path: `records/${i}` }) as unknown as LoadedFile);
    const empty = { records: files, byId: new Map(), texts: new Map() } as unknown as Corpus;
    return [
      // Over the corpus's own list, and over a list made from it.
      (c: Corpus) => { for (let i = 0; i < c.records.length; i++) c.records.indexOf(c.records[i]!); },
      (c: Corpus) => { const kept = c.records.filter(() => true); for (const file of kept) kept.includes(file); },
      (c: Corpus) => { const kept = c.records.filter(() => true); for (const file of kept) kept.find((other) => other === file); },
    ].map((scan) => {
      const made = counted(empty);
      made.watch(() => scan(made.corpus));
      return made.reads();
    });
  });
  sizes[1]!.forEach((large, i) => expect(large / sizes[0]![i]!).toBeGreaterThan(12));
});

/** Every record that can be marked, named as `reviewed` takes it. */
const targets = (corpus: Corpus): string[] => corpus.records.flatMap((file) => {
  const data = file.data;
  if (!data || !["note", "claim", "attestation"].includes(String(data.kind)) || isRetired(data)) return [];
  const { review: _r, created: _c, changed: _m, legacy: _l, x: _x, ...content } = data;
  return [`${idOf(file)!}@${digest(content)}`];
});

type Run = (c: Corpus, wanted: string[]) => unknown;
const RUNS: Record<string, Run> = {
  check: (c) => runChecks(c, {}), export: (c) => exportGraph(c, { version: "0.0.0" }), unreviewed: (c) => unreviewedListing(c),
  reviewed: (c, wanted) => planReviewed(c, { targets: wanted, actor: { kind: "person", name: "synthetic" }, now: new Date("2026-03-02T00:00:00Z"), token: () => "synbatch" }),
};

for (const unmatched of [0, 100]) {
  test(`check, export and the review commands read records in proportion to the project, with ${unmatched}% of quotations unmatched`, () => {
    const [small, large] = [load(40, unmatched), load(160, unmatched)];
    for (const [name, run] of Object.entries(RUNS)) {
      const [a, b] = [counted(small), counted(large)];
      const [wanted, more] = [targets(small), targets(large)];
      a.watch(() => run(a.corpus, wanted));
      b.watch(() => run(b.corpus, more));
      expect(a.reads()).toBeGreaterThan(small.records.length);
      // Four times the project: in proportion is about 4, with the square about 16.
      expect(`${name} ${(b.reads() / a.reads() < 5)} ${(b.reads() / a.reads()).toFixed(1)}`).toStartWith(`${name} true`);
    }
  });
}
