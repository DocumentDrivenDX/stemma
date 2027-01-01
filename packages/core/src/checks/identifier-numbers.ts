
export type LeftOutRule = "dotted_number" | "version_word" | "section_word" | "standard_number" | "named_version";

export interface LeftOut { figure: string; rule: LeftOutRule }

export interface Occurrence { figure: string; start: number; end: number }

export interface SourceNames { names: string[]; versions: string[] }

export const LEFT_OUT_WORDS: Record<LeftOutRule, string> = {
  dotted_number: "it has three or more parts joined by dots, as versions and section numbers do",
  version_word: "it follows a word for a version or release",
  section_word: "it follows a word or sign for a section or chapter, or #",
  standard_number: "it follows the name of a standards series",
  named_version: "the cited source's record or captured version gives it as part of its name or version",
};

interface Cue { rule: LeftOutRule; before: RegExp; list?: boolean }

const word = (words: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})\\s*$`, "iu");
const CUES: Cue[] = [
  { rule: "version_word", before: word("versions|releases"), list: true },
  { rule: "version_word", before: word("version|release|v\\.?") },
  { rule: "section_word", before: word("sections|secs\\.|chapters|clauses|appendices"), list: true },
  { rule: "section_word", before: word("section|sec\\.|chapter|ch\\.|clause|appendix") },
  { rule: "section_word", before: /§§\s*$/u, list: true },
  { rule: "section_word", before: /[§#]\s*$/u },
  { rule: "standard_number", before: /(?<![\p{L}\p{N}])RFCs\s*$/u, list: true },
  { rule: "standard_number", before: /(?<![\p{L}\p{N}])(?:RFC|BCP|STD|PEP|ISO(?:\/IEC)?(?:\/IEEE)?|IEC|IEEE|ANSI|FIPS|ECMA)(?:\s|-)*$/u },
];

const PERCENT = /^\s?(?:%|per\s?cent)/iu;
const ATTACHED = /^[-:–]$/u;
const LIST_JOINER = /^(?:\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or|to|through)\s+|\s*(?:&|–|—|-)\s*)$/u;
const COMMA_ONLY = /^\s*,\s*$/u;

export const AFTER_LIST_NUMBER = new RegExp(`^(?:\\s*$|[.,;:!?)\\]"”'’_]|\\s*[(\\[_&–—]|\\s+-\\s|\\s*(?:${[
  "and|or|nor|but|to|through|of|in|on|at|for|from|with|by|as|than|that|which|when|where|while|if|so|not|only|each|all|both|also",
  "is|are|was|were|be|has|have|had|do|does|did|will|would|can|could|may|might|must|shall|should",
  "say|says|show|shows|describe|describes|cover|covers|differ|differs|define|defines|apply|applies",
  "respectively|inclusive|onwards?",
].join("|")})(?![\\p{L}\\p{N}-]))`, "iu");

const QUANTITY_AFTER = /^(?:\s?×|-?\s?(?:times|fold|x|ms|µs|μs|ns|s|secs?|seconds?|milliseconds?|minutes?|hours?|days?|weeks?|months?|years?|bytes?|[KMGT]i?B|[kMG]Hz|(?:percentage )?points?)(?![\p{L}\p{N}]))/iu;

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function namedBySource(text: string, found: Occurrence, sources: SourceNames[]): boolean {
  const named = /(?<![\p{L}\p{N}])(\p{Lu}[\p{L}\p{N}+_-]*)\s+$/u.exec(text.slice(0, found.start))?.[1];
  if (named === undefined || QUANTITY_AFTER.test(text.slice(found.end))) return false;
  const inName = new RegExp(`(?<![\\p{L}\\p{N}])${escape(named)}\\s+${escape(found.figure)}(?![\\p{L}\\p{N}]|[,]\\d)`, "u");
  return sources.some((source) => [...source.names, ...source.versions].some((name) => inName.test(name)));
}

const dotted = (figure: string) => /^\d+(?:\.\d+){2,}$/.test(figure) && !/^\d{1,3}(?:\.\d{3}){2,}$/.test(figure);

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
    let last = at;
    let held: number[] = [];
    for (let next = at + 1; next < found.length; next++) {
      const between = text.slice(found[last]!.end, found[next]!.start);
      if (percent(found[next]!)) break;
      if (ATTACHED.test(between)) out.set(next, rule);
      else if (!cue.list || !LIST_JOINER.test(between)) break;
      else if (COMMA_ONLY.test(between)) held.push(next);
      else if (!AFTER_LIST_NUMBER.test(text.slice(found[next]!.end))) break;
      else {
        for (const i of [...held, next]) out.set(i, rule);
        held = [];
      }
      last = next;
    }
  });
  return out;
}
