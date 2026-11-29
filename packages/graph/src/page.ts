// Fills the page template built with Stemma. The data goes into script elements
// of type application/json, whose text the browser neither runs nor changes.
import { bytesOfText, type Content } from "./content.ts";

/** The places in the template, by the name of what goes there. */
export const PLACEHOLDERS: Record<string, string> = {
  banner: "__STEMMA_BANNER_JSON__", stemma: "__STEMMA_MODULE_JSON__", graph: "__STEMMA_GRAPH_JSON__", sourceviews: "__STEMMA_SOURCEVIEWS_JSON__",
  manuscript: "__STEMMA_MANUSCRIPT_JSON__", maps: "__STEMMA_MAPS_JSON__",
};

/** The template's own text and, at each mark, what goes there. Text put in is never looked at for a mark. */
function placed<T>(template: string, data: Record<string, T>, unescaped: (value: T) => boolean): (string | { value: T })[] {
  const names = new Map(Object.entries(PLACEHOLDERS).map(([name, mark]) => [mark, name]));
  const used = new Set<string>();
  // With the marks captured, they stand at the odd places.
  const out = template.split(new RegExp(`(${[...names.keys()].join("|")})`)).map((piece, i): string | { value: T } => {
    if (i % 2 === 0) return piece;
    const name = names.get(piece)!;
    const value = data[name];
    if (value === undefined || used.has(name)) throw new Error(`The page template does not hold ${piece} exactly once.`);
    if (unescaped(value)) throw new Error(`The ${name} data holds an unescaped "<".`);
    used.add(name);
    return { value };
  });
  if (used.size !== names.size) throw new Error("The page template lacks a place for its data.");
  return out;
}

export function fillPage(template: string, data: Record<string, string>): string {
  return placed(template, data, (text) => text.includes("<")).map((p) => (typeof p === "string" ? p : p.value)).join("");
}

/** The filled page in pieces: the data's own pieces stand in it, so none of it is copied. */
export function fillPageContent(template: string, data: Record<string, Content>): Content {
  return placed(template, data, (content) => content.some((piece) => piece.includes(0x3c)))
    .flatMap((p) => (typeof p === "string" ? [bytesOfText(p)] : p.value));
}
