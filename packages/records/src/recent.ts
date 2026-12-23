
export const SOURCE_TEXT_KEPT = { partBytes: 48_000_000, viewCharacters: 40_000_000 };

const COLLECT_EVERY = 64_000_000;
let letGo = 0;
let collector: (() => void) | undefined;

export function setCollector(collect: () => void): void {
  collector = collect;
}

export function collectGarbage(size: number): void {
  letGo += size;
  if (letGo < COLLECT_EVERY) return;
  letGo = 0;
  collector?.();
}

export class Recent<K, V> {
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

export const copied = (text: string): string => ` ${text}`.slice(1);

export function groupedByKey<T, R>(items: readonly T[], keyOf: (item: T) => string, make: (item: T) => R): R[] {
  const keys = items.map(keyOf);
  const order = items.map((_, i) => i).sort((a, b) => (keys[a]! < keys[b]! ? -1 : keys[a]! > keys[b]! ? 1 : a - b));
  const out = new Array<R>(items.length);
  for (const i of order) out[i] = make(items[i]!);
  return out;
}
