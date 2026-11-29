// construct.complete and construct.credit (CONTRACT-002 C; SD-005 BR-511;
// SD-007 BR-720) over the construct register. The first reads records only. The
// second reads fixed forms that stand directly beside a registered label. A form
// that names a registered originator passes. One that names another recorded
// person is not judged: such a form also writes that person's own use of a
// concept, or cites the claim made, so the check never fails on it. It reads no
// other wording: it cannot tell what a sentence says about who a concept is
// from, so a pass or silence is no proof that credit is right.
import { type Corpus, idOf, isObject, isRetired, type JsonObject, type LoadedFile, sha256 } from "@stemma/records";
import { type Chapter, type Citation, doubleQuotes, type Range, splitSentences } from "@stemma/manuscript";
import { once } from "../corpus-index.ts";
import { result } from "../findings.ts";
import type { Evidence, Result } from "../report.ts";
import { isReviewed, takesPart } from "../review.ts";
import { active, hasManuscript, sourcesByKey } from "./bibliography.ts";
import { cited, manuscriptOf, positionOf } from "./cited.ts";
import { foldName } from "./metadata.ts";
import { itemOf, subjectOf } from "./records.ts";

const list = (value: unknown): JsonObject[] => (Array.isArray(value) ? value.filter(isObject) : []);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);
const filled = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
const labelOf = (construct: JsonObject): string | undefined => (isObject(construct.label) ? filled(construct.label.value) : undefined);

// ---------- construct.complete ----------

const unreadableSource = (corpus: Corpus, id: string): boolean => corpus.records.some((f) =>
  (f.state === "unreadable" || f.state === "version_unsupported") && f.path === `records/sources/${id}.json`);

export function constructCompleteResults(corpus: Corpus): Result[] {
  const check = "construct.complete";
  return active(corpus, "construct").map((construct) => {
    const data = construct.data!;
    const ownership = data.ownership === "author" || data.ownership === "borrowed" ? data.ownership : undefined;
    const missing = [...(ownership ? [] : ["ownership"]), ...(filled(data.definition) ? [] : ["definition"])];
    const evidence: Evidence[] = [{ name: "construct_file", class: "location", value: construct.path }];
    const label = labelOf(data);
    if (label) evidence.push({ name: "construct_label", class: "manuscript", value: label });
    // FR-82: a check that reaches a suggestion shows it as one, until a person marks it reviewed.
    if (Array.isArray(data.origins) && isObject(data.created) && isObject(data.created.by) && data.created.by.kind === "model" && !isReviewed(construct)) {
      evidence.push({ name: "review_mark", class: "metadata", value: "a model suggested this from the chapter, and it is unreviewed" });
    }
    if (ownership) {
      evidence.push({ name: "ownership", class: "metadata", value: ownership === "author" ? "the author's own construct" : "borrowed from a source" });
    }
    let unread: string | undefined;
    if (ownership === "borrowed") {
      const named = filled(data.origin_source);
      const target = named === undefined ? undefined : corpus.byId.get(named);
      if (named !== undefined && !target && unreadableSource(corpus, named)) unread = `records/sources/${named}.json`;
      else if (target?.data?.kind !== "source" || isRetired(target.data)) {
        missing.push("origin source");
        if (named !== undefined) {
          evidence.push({ name: "origin_source_not_counted", class: "location",
            value: `${named}: ${!target?.data ? "no record has this ID" : target.data.kind !== "source" ? "it is not a source" : "the source is retired"}` });
        }
      } else evidence.push({ name: "origin_source", class: "location", value: named! });
    }
    if (missing.length > 0) evidence.push({ name: "missing", class: "metadata", value: missing.join(", ") });
    if (unread) evidence.push({ name: "cannot_be_read", class: "location", value: unread });
    const outcome = missing.length > 0 ? "fail" : unread ? "unverifiable" : "pass";
    return result({
      check, outcome, ...(outcome === "pass" ? {} : { reason: outcome === "fail" ? "construct_incomplete" : "record_unreadable" }),
      subject: subjectOf(construct), locus: idOf(construct) ?? construct.path, evidence, item: itemOf(construct),
    });
  });
}

// ---------- the people the project records ----------

/** The folded forms under which one name may be written in prose: whole, and by family name. */
function formsOf(name: unknown, variants: unknown): string[] {
  const out: string[] = [];
  if (isObject(name)) {
    const part = (key: string) => (typeof name[key] === "string" ? String(name[key]) : "");
    const family = [part("particle"), part("family")].filter(Boolean).join(" ");
    out.push(part("literal"), part("family"), family);
    if (family && part("given")) out.push(`${part("given")} ${family}`);
  }
  for (const variant of list(variants)) {
    const value = String(variant.value ?? "");
    const filed = /^([^,]+),\s*([^,]+)$/.exec(value);
    out.push(...(filed ? [`${filed[2]} ${filed[1]}`, filed[1]!] : [value]));
  }
  return [...new Set(out.map(foldName).filter((form) => form.length > 1))];
}

const shownName = (name: unknown): string => {
  if (!isObject(name)) return "";
  if (typeof name.literal === "string") return name.literal;
  return [name.given, name.particle, name.family, name.suffix].filter((p) => typeof p === "string" && p !== "").join(" ");
};

/** An agent record that can be read; a retired one still says what a person is called. */
function agentOf(corpus: Corpus, id: unknown): JsonObject | undefined {
  const data = typeof id === "string" ? corpus.byId.get(id)?.data : undefined;
  return data?.kind === "agent" ? data : undefined;
}

/** Every form of every name the project records: its agents, and the names its sources print. */
const recordedNames = (corpus: Corpus): Set<string> => once(corpus, "recorded names", () => new Set([
  ...active(corpus, "agent").flatMap((a) => formsOf(a.data!.name, a.data!.variants)),
  ...active(corpus, "source").flatMap((s) => list(s.data!.contributions).flatMap((c) => formsOf(c.as_printed, undefined))),
]));

/** Whether a run of capitalized words ends with one of these names, as "Unlike Mary Mapp" ends with "mapp". */
function endsWithName(run: string, names: Set<string>): boolean {
  const words = foldName(run).split(" ");
  return words.some((_, i) => names.has(words.slice(i).join(" ")));
}

/** Whether any stretch of a run of capitalized words is a recorded name. */
const holdsName = (run: string, names: Set<string>): boolean => {
  const words = foldName(run).split(" ");
  return words.some((_, from) => words.some((__, to) => to >= from && names.has(words.slice(from, to + 1).join(" "))));
};

// ---------- the register as the credit check reads it ----------

interface Entry {
  /** The label as the first construct under it writes it. */
  label: string;
  pattern: RegExp;
  constructs: LoadedFile[];
  originators: Set<string>;
  originNames: Set<string>;
  originSources: Set<string>;
  /** Originators as shown, and the originator records that cannot be read. */
  shown: string[];
  unread: string[];
}

/** One apostrophe for both, so that offsets stay as they were. */
const plain = (text: string): string => text.replace(/’/g, "'");
const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The constructs in effect by label, without regard to case: those that share one share their originators. */
const register = (corpus: Corpus): Entry[] => once(corpus, "construct register", () => {
  const entries = new Map<string, Entry>();
  for (const construct of active(corpus, "construct").filter(takesPart)) {
    const label = labelOf(construct.data!)?.trim();
    if (!label) continue;
    const words = plain(label).split(/\s+/);
    const key = words.join(" ").toLowerCase();
    const entry = entries.get(key) ?? {
      label, pattern: new RegExp(`(?<![\\p{L}\\p{N}-])${words.map(escaped).join("\\s+")}(?![\\p{L}\\p{N}-])`, "giu"),
      constructs: [], originators: new Set<string>(), originNames: new Set<string>(), originSources: new Set<string>(), shown: [], unread: [],
    };
    entries.set(key, entry);
    entry.constructs.push(construct);
    const origin = filled(construct.data!.origin_source);
    if (origin) entry.originSources.add(origin);
    for (const id of strings(construct.data!.originators)) {
      if (entry.originators.has(id)) continue;
      entry.originators.add(id);
      const agent = agentOf(corpus, id);
      if (!agent) {
        entry.unread.push(id);
        continue;
      }
      for (const form of formsOf(agent.name, agent.variants)) entry.originNames.add(form);
      entry.shown.push(shownName(agent.name));
    }
  }
  return [...entries.values()];
});

interface Mention { entry: Entry; start: number; end: number }

/** Where registered labels stand in a text. A label inside a longer one is the longer one's. */
function mentions(corpus: Corpus, text: string): Mention[] {
  const seen = plain(text);
  const found = register(corpus).flatMap((entry) => [...seen.matchAll(entry.pattern)]
    .map((m) => ({ entry, start: m.index, end: m.index + m[0].length })));
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  let reached = 0;
  return found.filter((m) => {
    if (m.start < reached) return false;
    reached = m.end;
    return true;
  });
}

// ---------- the two forms ----------

const WORD = String.raw`\p{Lu}[\p{L}\p{M}]*(?:'\p{Lu}[\p{L}\p{M}]*|-[\p{L}\p{M}]+)*\.?`;
const PARTICLE = "(?:van|von|de|der|den|del|da|di|du|la|le|ter|ten)";
/** Capitalized words, with the particles that names hold. */
const RUN = `(?:${PARTICLE}\\s+)*${WORD}(?:\\s+(?:${PARTICLE}\\s+)*${WORD})*`;

/** "Mapp's label" and "Jones' label". A citation taken out of the text leaves a space before the apostrophe. */
const POSSESSIVE = new RegExp(`(?<![\\p{L}\\p{N}])(${RUN})(?:\\s+et\\s+al\\.)?\\s*(?:'s|(?<=s)')\\s+["“'‘]?$`, "u");
/** The names before one joined to it by "and": any of several joint holders may be the originator. */
const JOINED = new RegExp(`(?<![\\p{L}\\p{N}])(${RUN})\\s*,?\\s+(?:and|&)\\s+$`, "u");
const LISTED = new RegExp(`(?<![\\p{L}\\p{N}])(${RUN})\\s*,\\s*$`, "u");
/** "label (Mapp 1901)", with an optional locator, naming one work. */
const PARENTHESIS = new RegExp(
  `^["”'’]?\\s*\\(\\s*(${RUN}(?:(?:\\s*,)?\\s+(?:and|&)\\s+${RUN}|\\s*,\\s*${RUN})*)(?:\\s+et\\s+al\\.)?\\s*,?\\s+(?:1[5-9]|20)\\d\\d[a-z]?(?:\\s*[,:][^();]*)?\\)`, "u");
/** Words that end in "'s" without owning anything. */
const NOT_NAMES = new Set(["it", "that", "there", "here", "what", "who", "he", "she", "let", "where"]);
/** A parenthesis that opens so points to a work; it does not say whom the concept is from. */
const LEAD_IN = /^(?:see|cf\.?|compare|also|e\.g\.)(?:\s|$)/iu;

/** What was not judged, in the words the report's coverage lines use. */
export const CREDIT_COVERAGE = {
  no_originator: "text that credits a construct with no registered originator was not judged (name its originator's agent record in `originators`)",
  other_party: "a possessive, parenthesis or citation beside a construct label that names a recorded person or work other than a registered originator's was not judged, since it may give that person's own use of the concept or cite the claim made (`check --format json` shows the words and whom they name)",
  unknown_name: "a possessive or a parenthesis beside a construct label that names no person the project records was not judged",
  other_wording: "a sentence that names a recorded person and a construct label in some other wording was not judged",
  clause_end: "a citation that ends a clause after a construct label may cite the whole clause, so it was not read as crediting the construct",
  unclear_citation: "a citation beside a construct label with a prefix, an unbound key, a work with no recorded author or no name in the text was not judged",
} as const;
type Uncovered = keyof typeof CREDIT_COVERAGE;

type Reading =
  /** The names credited, and whether one of them is a registered originator. */
  | { form: string; credited: string; originator: boolean; start: number; end: number }
  | { uncovered: Uncovered; start: number; end: number };

/** What a name or names written beside a label say, or why they are not judged. */
function judge(corpus: Corpus, entry: Entry, names: string[]): { originator: boolean } | { uncovered: Uncovered } {
  if (entry.originators.size === 0) return { uncovered: "no_originator" };
  if (names.some((name) => endsWithName(name, entry.originNames))) return { originator: true };
  return names.some((name) => endsWithName(name, recordedNames(corpus))) ? { originator: false } : { uncovered: "unknown_name" };
}

function possessive(corpus: Corpus, text: string, { entry, start, end }: Mention): Reading | undefined {
  const from = Math.max(0, start - 160);
  const before = text.slice(from, start);
  const found = POSSESSIVE.exec(before);
  if (!found || NOT_NAMES.has(found[1]!.toLowerCase())) return undefined;
  const names = [found[1]!];
  let at = found.index;
  for (let more = JOINED.exec(before.slice(0, at)); more; more = LISTED.exec(before.slice(0, at))) {
    names.unshift(more[1]!);
    at = more.index;
  }
  const said = judge(corpus, entry, names);
  const range = { start: from + at, end };
  return "uncovered" in said ? { ...said, ...range } : { form: "possessive", credited: names.join(" and "), ...said, ...range };
}

/** Whether nothing but the end of a clause follows. */
const endsClause = (rest: string): boolean => /^["”'’)\]]*\s*(?:[.;:?!]|$)/u.test(rest.trimStart());

function parenthesis(corpus: Corpus, text: string, { entry, start, end }: Mention): Reading | undefined {
  const found = PARENTHESIS.exec(text.slice(end, end + 200));
  if (!found) return undefined;
  const range = { start, end: end + found[0].length };
  if (LEAD_IN.test(found[1]!)) return { uncovered: "unclear_citation", ...range };
  if (endsClause(text.slice(range.end))) return { uncovered: "clause_end", ...range };
  const names = found[1]!.split(/\s*(?:,|&|\sand\s)\s*/u).filter(Boolean);
  const said = judge(corpus, entry, names);
  return "uncovered" in said ? { ...said, ...range } : { form: "parenthesis", credited: found[1]!, ...said, ...range };
}

/** A citation cluster of the manuscript that stands directly after a label: "label [@key] and so on". */
function cluster(corpus: Corpus, text: string, { entry, start }: Mention, citations: Citation[], offset: number): Reading | undefined {
  const range = { start, end: offset };
  // Without the author's name, such a citation prints no one beside the label.
  if (citations.every((c) => c.mode === "suppress-author")) return undefined;
  if (citations.some((c) => c.key === "?" || c.prefix !== undefined || c.mode !== undefined)) return { uncovered: "unclear_citation", ...range };
  if (endsClause(text.slice(offset))) return { uncovered: "clause_end", ...range };
  const sources = citations.map((c) => sourcesByKey(corpus).get(c.key) ?? []);
  // A key that names no single source is cite.key's.
  if (sources.some((s) => s.length !== 1)) return { uncovered: "unclear_citation", ...range };
  if (entry.originators.size === 0 && entry.originSources.size === 0) return { uncovered: "no_originator", ...range };
  const form = "citation";
  const authors = sources.map(([source]) => ({
    source: source!, by: list(source!.data!.contributions).filter((c) => c.role === "author").map((c) => {
      const agent = agentOf(corpus, c.agent);
      const name = agent?.name ?? c.as_printed;
      return { agent: typeof c.agent === "string" ? c.agent : undefined, shown: shownName(name), forms: formsOf(name, agent?.variants) };
    }).filter((a) => a.shown !== ""),
  }));
  const originator = authors.some(({ source, by }) => entry.originSources.has(idOf(source)!)
    || by.some((a) => (a.agent !== undefined && entry.originators.has(a.agent)) || a.forms.some((f) => entry.originNames.has(f))));
  const credited = [...new Set(authors.flatMap((a) => a.by.map((x) => x.shown)))].join("; ");
  if (originator) return { form, credited: credited || citations.map((c) => c.key).join("; "), originator, ...range };
  if (entry.originators.size === 0) return { uncovered: "no_originator", ...range };
  // One work with no recorded author could be the originator's.
  return authors.some((a) => a.by.length === 0) ? { uncovered: "unclear_citation", ...range } : { form, credited, originator, ...range };
}

/** One text the check reads: a block of a chapter, or without a manuscript a citation record's sentence. */
interface Read {
  text: string;
  subject: string;
  /** Tells this text apart from others, whatever else in the project changes. */
  anchor: string;
  /** Quoted stretches: what they credit is the quoted writer's doing. */
  quoted: Range[];
  sentences: { start: number; end: number; sentence?: { text: string; sha256: string } }[];
  where: Evidence[];
  item?: Result["item"];
  citationsAfter: (end: number) => { citations: Citation[]; offset: number } | undefined;
}

function blocksOf(chapter: Chapter): Read[] {
  return chapter.blocks.flatMap((block, index): Read[] => {
    // A block quote is the quoted writer's words, and unconverted text is not read.
    if (block.quoted || block.kind === "unconverted") return [];
    const spans: Range[] = [];
    const open: { start: number; quote: boolean }[] = [];
    for (const event of block.inline) {
      if ((event.type !== "open" && event.type !== "close") || event.format.type !== "span") continue;
      if (event.type === "open") open.push({ start: event.offset, quote: event.format.mark === "quote" });
      else {
        const begun = open.pop();
        if (begun?.quote) spans.push({ start: begun.start, end: event.offset });
      }
    }
    const pairs = doubleQuotes(block.text).pairs;
    const ranges = splitSentences(block.text, [...spans, ...pairs], block.inline.flatMap((e) => (e.type === "reference" ? [e.offset] : [])));
    const held = chapter.sentences.filter((s) => s.block === index);
    return [{
      text: block.text, subject: chapter.path, anchor: chapter.id, quoted: [...spans, ...pairs],
      sentences: ranges.map((range, n) => {
        const sentence = held.length === ranges.length ? held[n] : undefined;
        return { ...range, ...(sentence && sentence.text !== "" ? { sentence: { text: sentence.text, sha256: sentence.sha256 } } : {}) };
      }),
      // The block's own place; the sentence and the words are in the evidence too.
      where: [positionOf(chapter.path, block)],
      citationsAfter: (end) => {
        const event = block.inline.find((e) => e.type === "citations" && e.offset >= end && /^["”'’]?\s*$/u.test(block.text.slice(end, e.offset)));
        return event?.type === "citations" ? { citations: event.citations.map((i) => chapter.citations[i]!), offset: event.offset } : undefined;
      },
    }];
  });
}

function reads(corpus: Corpus): Read[] {
  const chapters = hasManuscript(corpus) ? manuscriptOf(corpus).chapters.flatMap(blocksOf) : [];
  const seen = new Set<string>();
  // The sentences that citation records hold, where those stand in for a chapter file (see `cited`).
  return chapters.concat(cited(corpus).sentences.filter(({ uses }) => !uses[0]!.written).flatMap(({ uses, text }): Read[] => {
    // Records that share a sentence read it once.
    if (seen.has(text)) return [];
    seen.add(text);
    const use = uses[0]!;
    return [{
      text, subject: use.subject, anchor: use.locus, quoted: doubleQuotes(text).pairs,
      sentences: [{ start: 0, end: text.length, ...(use.sentence ? { sentence: use.sentence } : {}) }],
      where: use.where, ...(use.item ? { item: use.item } : {}), citationsAfter: () => undefined,
    }];
  }));
}

const CAPITALIZED = new RegExp(`(?<![\\p{L}\\p{N}])${RUN}`, "gu");

export function constructCreditResults(corpus: Corpus): Result[] {
  const check = "construct.credit";
  if (register(corpus).length === 0) return [];
  const out: Result[] = [];
  const seen = new Map<string, number>();
  for (const read of reads(corpus)) {
    const text = plain(read.text);
    const found = mentions(corpus, text);
    if (found.length === 0) continue;
    const at = (offset: number) => Math.max(0, read.sentences.findLastIndex((s) => s.start <= offset));
    const emit = (mention: Mention, reading: Reading) => {
      const { entry } = mention;
      const held = read.sentences[at(mention.start)];
      const sentence = held?.sentence;
      const ids = entry.constructs.map((c) => idOf(c)!);
      const key = JSON.stringify([read.anchor, sentence?.sha256 ?? sha256(read.text), ids, "uncovered" in reading ? reading.uncovered : reading.form]);
      const n = seen.get(key) ?? 0;
      seen.set(key, n + 1);
      // A form that names another party is never a failure: it may not be credit at all.
      const other = !("uncovered" in reading) && !reading.originator;
      const unreadable = other && entry.unread.length > 0;
      const covered = "uncovered" in reading ? reading.uncovered : other && !unreadable ? "other_party" : undefined;
      const outcome = "uncovered" in reading || other ? "unverifiable" : "pass";
      const reason = covered !== undefined ? "attribution_not_read" : unreadable ? "record_unreadable" : undefined;
      const evidence: Evidence[] = [
        ...read.where,
        ...(held ? [{ name: "sentence", class: "manuscript" as const, value: sentence?.text ?? read.text.slice(held.start, held.end) }] : []),
        { name: "construct_label", class: "manuscript", value: entry.label },
        { name: "construct", class: "location", value: ids.join(", ") },
        ...(covered !== undefined ? [{ name: "coverage", class: "metadata" as const, value: CREDIT_COVERAGE[covered] }] : []),
        ...("uncovered" in reading
          ? []
          : [
            { name: "marked_text", class: "manuscript" as const, value: read.text.slice(reading.start, reading.end).trim() },
            { name: "form", class: "metadata" as const, value: reading.form },
            { name: "credited_to", class: "manuscript" as const, value: reading.credited },
            ...(entry.shown.length > 0 ? [{ name: "registered_originators", class: "metadata" as const, value: entry.shown.join("; ") }] : []),
          ]),
        ...(unreadable ? entry.unread.map((id) => ({ name: "cannot_be_read", class: "location" as const, value: id })) : []),
      ];
      out.push(result({
        check, outcome, ...(reason ? { reason } : {}), ...(covered !== undefined ? { coverage: true } : {}),
        subject: read.subject, locus: `${read.anchor}#credit#${sha256(key)}#${n}`, keyedFrom: [sentence?.text ?? read.text], evidence,
        ...(sentence ? { sentence } : read.item ? { item: read.item } : {}),
      }));
    };

    /** The sentences, with a label, where one of the forms was found. */
    const answered = new Set<string>();
    for (const mention of found) {
      const after = read.citationsAfter(mention.end);
      const readings = [
        possessive(corpus, text, mention),
        parenthesis(corpus, text, mention) ?? (after ? cluster(corpus, text, mention, after.citations, after.offset) : undefined),
      ].flatMap((r) => (r === undefined ? [] : [r]))
        // A form wholly inside quotation marks is what the quoted writer wrote.
        .filter((r) => !read.quoted.some((q) => q.start <= r.start && r.end <= q.end));
      for (const reading of readings) emit(mention, reading);
      if (readings.length > 0) answered.add(`${at(mention.start)} ${mention.entry.label}`);
    }
    // A recorded name elsewhere in the sentence may be credit in other words, which is not judged.
    for (const mention of found) {
      const n = at(mention.start);
      const key = `${n} ${mention.entry.label}`;
      const sentence = read.sentences[n];
      if (answered.has(key) || !sentence || read.quoted.some((q) => q.start <= mention.start && mention.end <= q.end)) continue;
      answered.add(key);
      let around = text.slice(sentence.start, sentence.end);
      for (const other of found) {
        if (other.start < sentence.start || other.end > sentence.end) continue;
        around = `${around.slice(0, other.start - sentence.start)}${"·".repeat(other.end - other.start)}${around.slice(other.end - sentence.start)}`;
      }
      if ([...around.matchAll(CAPITALIZED)].some((m) => holdsName(m[0], recordedNames(corpus)))) {
        emit(mention, { uncovered: "other_wording", start: mention.start, end: mention.end });
      }
    }
  }
  return out;
}
