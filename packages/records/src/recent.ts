// What was made from source text and can be made again, kept within a size
// limit, so that a run's memory does not grow with the text a project holds. A
// project whose text fits the limits makes each thing once, as if all were kept.

/**
 * The limits, in the units each cache counts: bytes of the part files whose
 * blocks are parsed, and characters of the source files whose views are made.
 * Not a limit on a project: a larger one reads some files more than once. A test
 * lowers them to show that nothing a run gives depends on them.
 */
export const SOURCE_TEXT_KEPT = { partBytes: 48_000_000, viewCharacters: 40_000_000 };

/**
 * When to collect: each time this much more has been let go, once the process
 * holds more than `floor` bytes of resident memory.
 */
const COLLECT = { every: 64_000_000, floor: 2_000_000_000 };
let letGo = 0;

/**
 * Frees what has been let go, in a run that has grown large; `size` is about how
 * many bytes or characters were. The runtime puts off collecting for longer on a
 * computer with more memory, so without this the text a large run has finished
 * with piles up. It changes no result, and a run that stays small is never
 * slowed by it.
 */
export function collectGarbage(size: number): void {
  letGo += size;
  if (letGo < COLLECT.every) return;
  letGo = 0;
  const runtime = (globalThis as { Bun?: { gc(synchronous: boolean): void } }).Bun;
  if (runtime && process.memoryUsage.rss() > COLLECT.floor) runtime.gc(true);
}

/**
 * Values by key, the least recently read dropped first once their sizes pass the
 * limit; the one just read is always kept. A value must be one that `make` would
 * give again, and no result may depend on getting the same object twice.
 */
export class Recent<K, V> {
  /** The least recently read first. */
  private readonly held = new Map<K, { value: V; size: number }>();
  private size = 0;
  private last?: K;

  constructor(private readonly limit: () => number) {}

  get(key: K, make: () => V, sizeOf: (value: V) => number): V {
    const known = this.held.get(key);
    if (!known) return this.put(key, make(), sizeOf);
    if (this.last !== key) {
      this.held.delete(key);
      this.held.set(key, known);
      this.last = key;
    }
    return known.value;
  }

  /** Keeps a value already made for a key that holds none. */
  put(key: K, value: V, sizeOf: (value: V) => number): V {
    const size = sizeOf(value);
    this.held.set(key, { value, size });
    this.size += size;
    this.last = key;
    let dropped = 0;
    for (const [oldest, entry] of this.held) {
      if (this.size <= this.limit() || oldest === key) break;
      this.held.delete(oldest);
      this.size -= entry.size;
      dropped += entry.size;
    }
    if (dropped > 0) collectGarbage(dropped);
    return value;
  }
}

/**
 * A string of its own with the same characters. A piece cut from a long string
 * may keep the whole of it in memory, so words kept from source text are copied.
 */
export const copied = (text: string): string => ` ${text}`.slice(1);

/**
 * `make` run over the items in the order of the key each has, so that what one
 * key reads is read together; the results are in the items' own order. `make`
 * must give the same for an item in whatever order the items are taken.
 */
export function groupedByKey<T, R>(items: readonly T[], keyOf: (item: T) => string, make: (item: T) => R): R[] {
  const keys = items.map(keyOf);
  const order = items.map((_, i) => i).sort((a, b) => (keys[a]! < keys[b]! ? -1 : keys[a]! > keys[b]! ? 1 : a - b));
  const out = new Array<R>(items.length);
  for (const i of order) out[i] = make(items[i]!);
  return out;
}
