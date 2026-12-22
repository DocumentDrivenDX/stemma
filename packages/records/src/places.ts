
export interface Place {
  number?: string;
  headings?: string[];
  anchor?: string;
  paragraphs?: number[];
}

export const PLACE_ANCHOR = /^[^\s,;“”]{1,200}$/u;

const NUMBER = "(?:\\d{1,3}|[A-Z])(?:\\.\\d{1,3})*";
export const SECTION_NUMBER = new RegExp(`^${NUMBER}$`);

const QUOTED = "“[^“”]+”";
const LIST = "\\d{1,5}(?:[-–]\\d{1,5})?(?:, \\d{1,5}(?:[-–]\\d{1,5})?)*";
const PLACE = new RegExp(`(?:(?:#([^\\s,;“”]{1,200}) > )?(${QUOTED}(?: > ${QUOTED})*)|(${NUMBER}))(?:, paras?\\. (${LIST}))?(?:$|; (?!$))`, "y");

export function paragraphList(text: string): number[] | undefined {
  const out: number[] = [];
  for (const piece of text.split(/\s*,\s*/)) {
    const range = /^(\d{1,5})(?:\s*[-–—]{1,2}\s*(\d{1,5}))?$/.exec(piece.trim());
    if (!range) return undefined;
    const [first, last] = [Number(range[1]), Number(range[2] ?? range[1])];
    if (first < 1 || last < first || last - first >= 1000) return undefined;
    for (let n = first; n <= last; n++) out.push(n);
  }
  return out;
}

export function writeParagraphs(numbers: number[], dash = "-"): string {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0, j = 0; i < sorted.length; i = j + 1) {
    for (j = i; sorted[j + 1] === sorted[j]! + 1; j++);
    out.push(i === j ? String(sorted[i]) : `${sorted[i]}${dash}${sorted[j]}`);
  }
  return out.join(", ");
}

const paragraphWords = (numbers: number[], dash: string): string => `${numbers.length > 1 ? "paras." : "para."} ${writeParagraphs(numbers, dash)}`;

export const innerHeading = (heading: string): string => heading.replace(/[“"]/g, (m) => (m === '"' ? "'" : "‘")).replace(/”/g, "’");

const placeText = (place: Place): string => {
  const name = place.number ?? `${place.anchor !== undefined ? `#${place.anchor} > ` : ""}${(place.headings ?? []).map((h) => `“${h}”`).join(" > ")}`;
  return place.paragraphs && place.paragraphs.length > 0 ? `${name}, ${paragraphWords(place.paragraphs, "-")}` : name;
};

export const writePlaces = (places: Place[]): string => places.map(placeText).join("; ");

export function readPlaces(value: string): Place[] | undefined {
  const out: Place[] = [];
  PLACE.lastIndex = 0;
  while (PLACE.lastIndex < value.length) {
    const found = PLACE.exec(value);
    if (!found) return undefined;
    const paragraphs = found[4] === undefined ? undefined : paragraphList(found[4]);
    if (found[4] !== undefined && !paragraphs) return undefined;
    out.push({
      ...(found[2] !== undefined ? { ...(found[1] !== undefined ? { anchor: found[1] } : {}), headings: found[2].slice(1, -1).split("” > “") } : { number: found[3]! }),
      ...(paragraphs ? { paragraphs } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

export function joinPlaces(values: string[]): string | undefined {
  const joined: Place[] = [];
  for (const value of values) {
    const places = readPlaces(value);
    if (!places) return undefined;
    for (const place of places) {
      const last = joined.at(-1);
      const same = last && writePlaces([{ ...last, paragraphs: [] }]) === writePlaces([{ ...place, paragraphs: [] }]);
      if (same && (last.paragraphs === undefined) === (place.paragraphs === undefined)) {
        if (place.paragraphs) last.paragraphs = [...new Set([...last.paragraphs!, ...place.paragraphs])].sort((a, b) => a - b);
      } else joined.push({ ...place });
    }
  }
  return writePlaces(joined);
}

export function printedPlaces(value: string): string | undefined {
  const places = readPlaces(value);
  if (!places || !places.every((p) => p.headings || p.paragraphs)) return undefined;
  return places.map((place) => {
    const paragraphs = place.paragraphs ? paragraphWords(place.paragraphs, "–") : undefined;
    if (place.number !== undefined) return `§ ${place.number}${paragraphs ? `, ${paragraphs}` : ""}`;
    const headings = place.headings!.map((h) => `“${h}”`);
    const own = headings.pop()!;
    const names = [own, ...headings.reverse()].join(" under ");
    if (place.anchor !== undefined) return `${names} (#${place.anchor})${paragraphs ? `, ${paragraphs}` : ""}`;
    return paragraphs ? `${names.slice(0, -1)},” ${paragraphs}` : names;
  }).join("; ");
}
