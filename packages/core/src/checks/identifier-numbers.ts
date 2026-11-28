// Which numbers in a citing sentence are identifiers, not figures to look for in
// the cited source (CONTRACT-002 C, "Numbers left out"; TCH-01). A number is left
// out only where something says what it is. An ambiguous one, such as "3.5" with
// nothing before it, is still checked, and so is every percentage.

export type LeftOutRule = "dotted_number" | "version_word" | "section_word" | "standard_number" | "named_version";

export interface LeftOut { figure: string; rule: LeftOutRule }

/** A figure as it stands in a sentence. */
export interface Occurrence { figure: string; start: number; end: number }

/** What a cited source calls itself: its titles, and the versions recorded for what was captured. */
export interface SourceNames { names: string[]; versions: string[] }

/** The words for each rule, for a report. */
export const LEFT_OUT_WORDS: Record<LeftOutRule, string> = {
  dotted_number: "it has three or more parts joined by dots, as versions and section numbers do",
  version_word: "it follows a word for a version or release",
  section_word: "it follows a word or sign for a section or chapter, or #",
  standard_number: "it follows the name of a standards series",
  named_version: "the cited source's record or captured version gives it as part of its name or version",
};

interface Cue { rule: LeftOutRule; before: RegExp; list?: boolean }

// Each ends where the number begins. A word in the plural may govern a list of numbers.
const word = (words: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})\\s*$`, "iu");
const CUES: Cue[] = [
  { rule: "version_word", before: word("versions|releases"), list: true },
  { rule: "version_word", before: word("version|release|v\\.?") },
  { rule: "section_word", before: word("sections|secs\\.|chapters|clauses|appendices"), list: true },
  { rule: "section_word", before: word("section|sec\\.|chapter|ch\\.|clause|appendix") },
  { rule: "section_word", before: /§§\s*$/u, list: true },
  { rule: "section_word", before: /[§#]\s*$/u },
  { rule: "standard_number", before: /(?<![\p{L}\p{N}])RFCs\s*$/u, list: true },
  // Standards series are written in capitals, so a word that only looks like one is not read as it.
  { rule: "standard_number", before: /(?<![\p{L}\p{N}])(?:RFC|BCP|STD|PEP|ISO(?:\/IEC)?(?:\/IEEE)?|IEC|IEEE|ANSI|FIPS|ECMA)(?:\s|-)*$/u },
];

const PERCENT = /^\s?(?:%|per\s?cent)/iu;
/** Written against the number before it, it is a part of the same identifier, as in "8601-1". */
const ATTACHED = /^[-:–]$/u;
const LIST_JOINER = /^(?:\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or|to|through)\s+|\s*(?:&|–|—|-)\s*)$/u;
const COMMA_ONLY = /^\s*,\s*$/u;

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The word written before the number, with the number, as the source's own name
 * writes the two: "Invented Engine 16" in a title or a captured version. The word
 * starts with a capital, as a name does, and the record may give a longer version
 * ("9.6" of "9.6.0").
 */
function namedBySource(text: string, found: Occurrence, sources: SourceNames[]): boolean {
  const named = /(?<![\p{L}\p{N}])(\p{Lu}[\p{L}\p{N}+_-]*)\s+$/u.exec(text.slice(0, found.start))?.[1];
  const inName = named === undefined ? undefined
    : new RegExp(`(?<![\\p{L}\\p{N}])${escape(named)}\\s+${escape(found.figure)}(?![\\p{L}\\p{N}]|[,]\\d)`, "u");
  return sources.some((source) =>
    (inName !== undefined && [...source.names, ...source.versions].some((name) => inName.test(name)))
    // A captured version with a dot is not a count of anything, wherever the sentence writes it.
    || (found.figure.includes(".") && source.versions.some((v) => v.replace(/^v(?=\d)/i, "") === found.figure)));
}

/** Three or more dot-separated parts, unless they group thousands, as in 1.250.000. */
const dotted = (figure: string) => /^\d+(?:\.\d+){2,}$/.test(figure) && !/^\d{1,3}(?:\.\d{3}){2,}$/.test(figure);

/** The rule that leaves out each occurrence, by its place in the list. */
export function leftOutOf(text: string, found: Occurrence[], sources: SourceNames[]): Map<number, LeftOutRule> {
  const out = new Map<number, LeftOutRule>();
  const percent = (o: Occurrence) => o.figure.endsWith("%") || PERCENT.test(text.slice(o.end));
  found.forEach((occurrence, at) => {
    if (percent(occurrence) || out.has(at)) return;
    const cue = CUES.find((c) => c.before.test(text.slice(0, occurrence.start)));
    const rule = cue?.rule ?? (dotted(occurrence.figure) ? "dotted_number" : namedBySource(text, occurrence, sources) ? "named_version" : undefined);
    if (!rule) return;
    out.set(at, rule);
    if (!cue) return;
    // What follows may be part of the same identifier, or the rest of a list after a plural word.
    let last = at;
    // After commas alone, numbers are held until "and", "or" or the like shows the list went on.
    let held: number[] = [];
    for (let next = at + 1; next < found.length; next++) {
      const between = text.slice(found[last]!.end, found[next]!.start);
      if (percent(found[next]!)) break;
      if (ATTACHED.test(between)) out.set(next, rule);
      else if (!cue.list || !LIST_JOINER.test(between)) break;
      else if (COMMA_ONLY.test(between)) held.push(next);
      else {
        for (const i of [...held, next]) out.set(i, rule);
        held = [];
      }
      last = next;
    }
  });
  return out;
}
