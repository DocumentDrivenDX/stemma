// The canonical text form of CONTRACT-001 D. It uses nothing of the runtime, so
// that the reviewer's page writes a comment file in the same form.

export function compareCodePoints(a: string, b: string): number {
  // No arrays are made: this runs for every key of every record written.
  let i = 0;
  for (; i < a.length && i < b.length; ) {
    const left = a.codePointAt(i)!;
    const difference = left - b.codePointAt(i)!;
    if (difference !== 0) return difference;
    i += left > 0xffff ? 2 : 1;
  }
  // What is left of the longer one, in code points.
  const points = (text: string) => { let n = 0; for (let at = i; at < text.length; at += text.codePointAt(at)! > 0xffff ? 2 : 1) n++; return n; };
  return points(a) - points(b);
}

/** Fields whose exact code points are kept (CONTRACT-001 D). */
const EXACT_STRINGS = /^\/legacy\/\d+\/(entry_text|fields\/\d+\/value)$|^\/blocks\/\d+\/text$/;

export function write(value: unknown, indent: string, field: string): string {
  if (typeof value === "string") {
    return JSON.stringify(EXACT_STRINGS.test(field) ? value : value.replace(/\r\n?/g, "\n"));
  }
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    const items = value.map((item, i) => inner + write(item, inner, `${field}/${i}`));
    return `[\n${items.join(",\n")}\n${indent}]`;
  }
  const object = value as Record<string, unknown>;
  const keys = Object.keys(object).filter((k) => object[k] !== undefined).sort(compareCodePoints);
  if (keys.length === 0) return "{}";
  const entries = keys.map((k) => `${inner}${JSON.stringify(k)}: ${write(object[k], inner, `${field}/${k}`)}`);
  return `{\n${entries.join(",\n")}\n${indent}}`;
}

export function canonical(value: unknown): string {
  return `${write(value, "", "")}\n`;
}
