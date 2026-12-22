import { type Corpus, isRetired, type LoadedFile } from "@stemma/records";

const known = new WeakMap<Corpus, Map<string, unknown>>();

export function once<T>(corpus: Corpus, name: string, make: () => T): T {
  let made = known.get(corpus);
  if (!made) known.set(corpus, made = new Map());
  if (!made.has(name)) made.set(name, make());
  return made.get(name) as T;
}

export function grouped<K, T>(items: Iterable<T>, keysOf: (item: T) => Iterable<K>): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const item of items) {
    for (const key of keysOf(item)) {
      const list = out.get(key);
      if (!list) out.set(key, [item]);
      else if (list.at(-1) !== item) list.push(item);
    }
  }
  return out;
}

const NONE: LoadedFile[] = [];

export const activeRecords = (corpus: Corpus, kind: string): LoadedFile[] =>
  once(corpus, "active", () => grouped(corpus.records.filter((f) => f.state === "ok" && f.data !== undefined && !isRetired(f.data)), (f) => [f.data!.kind]))
    .get(kind) ?? NONE;

export const activeWhere = (corpus: Corpus, kind: string, field: string, value: unknown): LoadedFile[] =>
  once(corpus, `active ${kind} by ${field}`, () => grouped<unknown, LoadedFile>(activeRecords(corpus, kind), (f) => [f.data![field]])).get(value) ?? NONE;
