// The value of a `section` locator that names a place a reader can find in a
// source with no pages (CONTRACT-001 G; FR-101): the section number the
// document states, or its heading text, then the paragraph within that section.
//
//   4.2, para. 3
//   “Isolation levels”, paras. 2-3
//   “Locks” > “Waiting”, para. 1            a heading that repeats, under its parent
//   #pro-devs > “Databases”, para. 2         one that repeats with its parents too, by its anchor
//   4.2, para. 6; 4.3, para. 1              words that run into the next section

/** One place: a section, by its stated number or by its headings, and paragraphs within it. */
export interface Place {
  number?: string;
  /** The heading text, after the headings above it where it needs them to be found. */
  headings?: string[];
  /** The original's own anchor of the first heading listed, where the headings alone repeat. */
  anchor?: string;
  paragraphs?: number[];
}

/** An anchor that a place can name: the form leaves no room for white space, a comma, a semicolon or a curly quotation mark. */
export const PLACE_ANCHOR = /^[^\s,;“”]{1,200}$/u;

const NUMBER = "(?:\\d{1,3}|[A-Z])(?:\\.\\d{1,3})*";
export const SECTION_NUMBER = new RegExp(`^${NUMBER}$`);

// A heading as written here holds no double quotation mark of its own (`innerHeading`).
const QUOTED = "“[^“”]+”";
const LIST = "\\d{1,5}(?:[-–]\\d{1,5})?(?:, \\d{1,5}(?:[-–]\\d{1,5})?)*";
const PLACE = new RegExp(`(?:(?:#([^\\s,;“”]{1,200}) > )?(${QUOTED}(?: > ${QUOTED})*)|(${NUMBER}))(?:, paras?\\. (${LIST}))?(?:$|; (?!$))`, "y");

/** `2-4, 7` as the numbers it names; undefined when a range runs backwards or is far too long. */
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

/** `2-4, 7`, from the numbers in order. */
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

/** A heading as it stands inside the double marks that quote it: its own quotation marks become single ones. */
export const innerHeading = (heading: string): string => heading.replace(/[“"]/g, (m) => (m === '"' ? "'" : "‘")).replace(/”/g, "’");

const placeText = (place: Place): string => {
  const name = place.number ?? `${place.anchor !== undefined ? `#${place.anchor} > ` : ""}${(place.headings ?? []).map((h) => `“${h}”`).join(" > ")}`;
  return place.paragraphs && place.paragraphs.length > 0 ? `${name}, ${paragraphWords(place.paragraphs, "-")}` : name;
};

export const writePlaces = (places: Place[]): string => places.map(placeText).join("; ");

/** The places a value names, when it is wholly in the form above. */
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

/** One value for places in order: the paragraphs of one section are listed together. */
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

/**
 * The place as a built citation prints it: "§ 4.2, para. 3" or "“Isolation
 * levels,” para. 2". Undefined for any other value, which the citation style
 * prints with its own term, as it does a bare section number.
 */
export function printedPlaces(value: string): string | undefined {
  const places = readPlaces(value);
  if (!places || !places.every((p) => p.headings || p.paragraphs)) return undefined;
  return places.map((place) => {
    const paragraphs = place.paragraphs ? paragraphWords(place.paragraphs, "–") : undefined;
    if (place.number !== undefined) return `§ ${place.number}${paragraphs ? `, ${paragraphs}` : ""}`;
    const headings = place.headings!.map((h) => `“${h}”`);
    const own = headings.pop()!;
    // The comma after a heading goes inside its marks, as the style puts it.
    const names = [own, ...headings.reverse()].join(" under ");
    if (place.anchor !== undefined) return `${names} (#${place.anchor})${paragraphs ? `, ${paragraphs}` : ""}`;
    return paragraphs ? `${names.slice(0, -1)},” ${paragraphs}` : names;
  }).join("; ");
}
