// Voice and style profiles (FR-69, FR-70; CONTRACT-002 B7; SD-014): the shipped
// profiles as they are read, the profile a project has in effect, a change to
// it, and the comparison of a passage before and after a restyle. A profile is
// guidance for drafting. Nothing here judges prose, and no check reads one.
import { canonical, type Corpus, idOf, isGuidanceId, isObject, isRetired, type JsonObject, KINDS, type LoadedFile, RECORD_SCHEMA, recordPath, sha256 } from "@stemma/records";
import { type Chapter, type Citation, doubleQuotes, readManuscript } from "@stemma/manuscript";
import { assertValid, type FileWrite } from "./capture.ts";
import { type Actor, InvalidInput, stampTime } from "./operations.ts";
import { inputObject, statedText } from "./project-start.ts";
import { isReviewed, takesPart } from "./review.ts";

/** What no profile entry changes (AMD-03). It is an instruction: no script proves that a rewrite kept a claim's meaning. */
export const VOICE_PRECEDENCE = "A voice profile never changes a quotation or what a claim asserts. An entry that asks for either is not followed for that text.";

export interface GuidanceEntry { lid: string; text: string }

export interface ShippedProfile {
  id: string;
  version: number;
  title: string;
  summary: string;
  entries: GuidanceEntry[];
  /** SHA-256 of the file's text with LF line ends. */
  sha256: string;
}

/** A shipped profile's file: `# <title>`, a summary, then each entry under `## <entry id>`. */
export function parseShippedProfile(id: string, version: number, text: string): ShippedProfile {
  const lf = text.replace(/\r\n/g, "\n");
  const [head, ...sections] = lf.split(/^## /m);
  const title = /^# (.+)\n/.exec(head!)?.[1];
  const entries = sections.map((section) => {
    const [lid, ...body] = section.split("\n");
    return { lid: lid!.trim(), text: body.join("\n").trim() };
  });
  if (title === undefined || entries.length === 0 || entries.some((e) => !isGuidanceId(e.lid) || e.text === "") || new Set(entries.map((e) => e.lid)).size !== entries.length) {
    throw new Error(`The shipped voice profile ${id}/${version} is not in the profile file form.`);
  }
  return { id, version, title, summary: head!.slice(head!.indexOf("\n") + 1).trim(), entries, sha256: sha256(lf) };
}

/** Each profile's newest shipped version. */
export function latestProfiles(shipped: ShippedProfile[]): ShippedProfile[] {
  const latest = new Map<string, ShippedProfile>();
  for (const profile of shipped) if ((latest.get(profile.id)?.version ?? 0) < profile.version) latest.set(profile.id, profile);
  return [...latest.values()];
}

export interface EffectiveEntry extends GuidanceEntry {
  /** `shipped`, or the project record that added or replaced it. */
  from: string;
  overrides?: string;
}

export interface VoiceRecordState { record: string; mark: "reviewed" | "unreviewed"; entries: string[]; examples: string[] }

export interface EffectiveVoice {
  /** Absent when no profile is in use: drafting then goes on without one. */
  profile?: { base: string; version?: number; title?: string; record: string };
  entries: EffectiveEntry[];
  /** Entries of the project's that are not applied until revised. */
  left_out: { record: string; entry: string; why: string }[];
  /** What the author is to be told before drafting uses the profile. */
  notices: string[];
  /** The project records the profile is made of, oldest first. */
  records: VoiceRecordState[];
}

/** Applies one entry to a list, or says why it cannot be applied. */
function apply(entries: EffectiveEntry[], entry: GuidanceEntry & { overrides?: string }, from: string): string | undefined {
  const { lid, text, overrides } = entry;
  if (entries.some((e) => e.lid === lid && lid !== overrides)) return `An entry named ${lid} is already in the profile. To replace it, give "overrides": "${lid}".`;
  if (overrides === undefined) {
    entries.push({ lid, text, from });
    return undefined;
  }
  const at = entries.findIndex((e) => e.lid === overrides);
  if (at < 0) return `It overrides ${overrides}, which is not in the profile: the shipped profile changed, or the change that added it was retired.`;
  entries[at] = { lid, text, from, overrides };
  return undefined;
}

const guidanceOf = (data: JsonObject): (GuidanceEntry & { overrides?: string })[] =>
  (Array.isArray(data.entries) ? data.entries.filter(isObject) : []) as unknown as (GuidanceEntry & { overrides?: string })[];

/**
 * The profile in effect: the newest shipped version of the base, then what each
 * of the project's records of that base adds or replaces, oldest first. A retired
 * record is skipped, so retiring a change takes it out and retiring the latest
 * choice brings back what was in use before it.
 */
export function resolveVoice(corpus: Corpus, shipped: ShippedProfile[]): EffectiveVoice {
  const out: EffectiveVoice = { entries: [], left_out: [], notices: [], records: [] };
  const pointer = corpus.settings.data?.voice_profile;
  if (typeof pointer !== "string") return out;
  const chain: LoadedFile[] = [];
  const seen = new Set<string>();
  let next: unknown = pointer;
  let base: string | undefined;
  while (typeof next === "string" && !seen.has(next)) {
    seen.add(next);
    const file: LoadedFile | undefined = corpus.byId.get(next);
    if (file?.data?.kind !== "voice_profile") {
      out.notices.push(`The voice profile record ${next} cannot be read, so it and what came before it are not applied. \`check\` explains it.`);
      break;
    }
    next = file.data.previous;
    if (isRetired(file.data)) continue;
    if (!takesPart(file)) {
      out.notices.push(`The voice profile record ${idOf(file)} breaks a record rule, so it is not applied. \`check\` explains it.`);
      continue;
    }
    if (base !== undefined && file.data.base_id !== base) break;
    base = String(file.data.base_id);
    chain.unshift(file);
  }
  if (base === undefined) return out;
  const head = chain.at(-1)!;
  const profile = latestProfiles(shipped).find((p) => p.id === base);
  out.profile = { base, ...(profile ? { version: profile.version, title: profile.title } : {}), record: idOf(head)! };
  if (idOf(head) !== pointer) out.notices.push("The latest choice or change is retired or not applied, so what was in use before it applies.");
  if (!profile) {
    out.notices.push(`This version of Stemma ships no profile named ${base}, so only the project's own entries are listed. Choose a shipped profile with \`voice record\`.`);
  } else {
    out.entries = profile.entries.map((e) => ({ ...e, from: "shipped" }));
    if (head.data!.base_sha256 !== profile.sha256) {
      const was = shipped.find((p) => p.id === base && p.sha256 === head.data!.base_sha256);
      out.notices.push(`The shipped profile ${base} has changed since the project's profile was recorded (${was ? `against version ${was.version}` : "against a text this version does not ship"}). Version ${profile.version} is applied. Read it with the project's entries before drafting with it; recording the choice again with \`voice record\` ends this notice.`);
    }
  }
  const examples = corpus.records.filter((f) => f.state === "ok" && f.data?.kind === "voice_example" && !isRetired(f.data));
  for (const file of chain) {
    const id = idOf(file)!;
    for (const entry of guidanceOf(file.data!)) {
      const why = apply(out.entries, entry, id);
      if (why !== undefined) out.left_out.push({ record: id, entry: entry.lid, why });
    }
    out.records.push({
      record: id, mark: isReviewed(file) ? "reviewed" : "unreviewed", entries: guidanceOf(file.data!).map((e) => e.lid),
      examples: examples.filter((f) => f.data!.profile === id).map((f) => idOf(f)!),
    });
  }
  return out;
}

export interface VoiceChange { entry: string; action: "added" | "replaced"; text: string; replaces?: string; was?: string }

export interface VoiceRecordPlan {
  /** The new profile record, its examples, and stemma.json, written together. Empty when nothing would change. */
  files: FileWrite[];
  record?: string;
  base: string;
  /** The profile that was in use, when the base changes. */
  was_base?: string;
  changes: VoiceChange[];
  examples: string[];
  /** Quoted words found in the examples, from which no style is to be learned. */
  quoted_in_examples: { example: string; words: string }[];
}

export interface VoiceRecordRequest { corpus: Corpus; shipped: ShippedProfile[]; input: string; actor: Actor; now: Date; token: () => string }

const VOICE_SHAPE = 'The input is {"base"?: "<shipped profile id>", "entries"?: [{"lid", "text", "overrides"?}], "examples"?: ["<passage of the author\'s own writing>"], "provided_by"?: "<the author\'s name>", "model"?, "prompt_version"?}.';
const VOICE_FIELDS = ["base", "entries", "examples", "provided_by", "model", "prompt_version"];

/**
 * The quoted words of an example that can be told apart: words between double
 * quotation marks, and lines of a Markdown block quote. Other quoting is not
 * detected.
 */
export function quotedIn(example: string): string[] {
  const blocks = example.split(/\r?\n/).filter((line) => /^\s*>/.test(line)).map((line) => line.replace(/^\s*>\s?/, "")).filter((line) => line !== "");
  const rest = example.split(/\r?\n/).filter((line) => !/^\s*>/.test(line)).join("\n");
  return [...(blocks.length > 0 ? [blocks.join(" ")] : []), ...doubleQuotes(rest).pairs.map((p) => rest.slice(p.start + 1, p.end - 1))];
}

export function planVoiceRecord(request: VoiceRecordRequest): VoiceRecordPlan {
  const { corpus, shipped, actor, now, token } = request;
  const value = inputObject(request.input, VOICE_SHAPE);
  if (Object.keys(value).some((key) => !VOICE_FIELDS.includes(key))) throw new InvalidInput(VOICE_SHAPE);
  const list = (name: string): unknown[] => {
    const item = value[name] ?? [];
    if (!Array.isArray(item)) throw new InvalidInput(VOICE_SHAPE);
    return item;
  };
  const optional = (name: string): string | undefined => (value[name] === undefined ? undefined : statedText(value[name], name));
  const given = list("entries").map((item) => {
    if (!isObject(item) || Object.keys(item).some((k) => !["lid", "text", "overrides"].includes(k))) throw new InvalidInput(VOICE_SHAPE);
    const entry = {
      lid: statedText(item.lid, "An entry's lid"), text: statedText(item.text, "An entry's text"),
      ...(item.overrides === undefined ? {} : { overrides: statedText(item.overrides, "An entry's overrides") }),
    };
    if (!isGuidanceId(entry.lid)) throw new InvalidInput(`An entry's lid is at most 40 lowercase letters, digits and single hyphens: ${entry.lid} is not.`);
    return entry;
  });
  const examples = list("examples").map((item) => statedText(item, "An example"));

  const current = resolveVoice(corpus, shipped);
  const base = optional("base") ?? current.profile?.base;
  const available = latestProfiles(shipped).map((p) => p.id).join(", ");
  if (base === undefined) throw new InvalidInput(`No voice profile is in use, so name one in "base": ${available}.`);
  const profile = latestProfiles(shipped).find((p) => p.id === base);
  if (!profile) throw new InvalidInput(`No shipped voice profile is named ${base}. Shipped: ${available}.`);
  if (examples.length > 0 && given.length === 0) throw new InvalidInput("An example is saved with the change made from it, so give the change in \"entries\".");

  const same = current.profile?.base === base;
  const working: EffectiveEntry[] = same ? [...current.entries] : profile.entries.map((e) => ({ ...e, from: "shipped" }));
  const changes = given.map((entry): VoiceChange => {
    const was = entry.overrides === undefined ? undefined : working.find((e) => e.lid === entry.overrides)?.text;
    const why = apply(working, entry, "new");
    if (why !== undefined) throw new InvalidInput(why);
    return { entry: entry.lid, text: entry.text, ...(entry.overrides === undefined ? { action: "added" } : { action: "replaced", replaces: entry.overrides, was: was! }) };
  });
  const plan: VoiceRecordPlan = {
    files: [], base, ...(!same && current.profile ? { was_base: current.profile.base } : {}), changes, examples: [], quoted_in_examples: [],
  };
  // The same choice again changes nothing, unless it records that the shipped text is now another.
  if (same && given.length === 0 && corpus.byId.get(current.profile!.record)?.data?.base_sha256 === profile.sha256) return plan;
  if (!corpus.settings.formattable) throw new InvalidInput("stemma.json holds values that rewriting would change. Correct it first.");

  const created = { at: stampTime(now), by: { ...actor } };
  const make = (kind: "voice_profile" | "voice_example", fields: JsonObject): string => {
    const id = `${KINDS[kind]!.prefix}${token()}`;
    const text = canonical({ schema: RECORD_SCHEMA, id, kind, created, ...fields });
    assertValid(kind === "voice_profile" ? "VoiceProfile" : "VoiceExample", kind, text);
    plan.files.push({ path: recordPath(kind, id), text });
    return id;
  };
  const pointer = corpus.settings.data!.voice_profile;
  const model = optional("model") ?? (actor.kind === "model" ? actor.name : undefined);
  const promptVersion = optional("prompt_version");
  plan.record = make("voice_profile", {
    base_id: base, base_sha256: profile.sha256, ...(given.length > 0 ? { entries: given } : {}),
    ...(typeof pointer === "string" && corpus.byId.get(pointer)?.data?.kind === "voice_profile" ? { previous: pointer } : {}),
    ...(model === undefined ? {} : { model }), ...(promptVersion === undefined ? {} : { prompt_version: promptVersion }),
    // In effect at once, and unreviewed until the author says otherwise (FR-70).
    review: { state: "unreviewed" },
  });
  const author = optional("provided_by");
  const provided = author === undefined ? created : { at: created.at, by: { kind: "person", name: author } };
  for (const text of examples) {
    const id = make("voice_example", { profile: plan.record, text, provided });
    plan.examples.push(id);
    for (const words of quotedIn(text)) plan.quoted_in_examples.push({ example: id, words });
  }
  plan.files.push({ path: corpus.settings.path, text: canonical({ ...corpus.settings.data!, voice_profile: plan.record }) });
  return plan;
}

export interface Difference { removed: string[]; added: string[] }

export interface ClaimDifference {
  claims: string[];
  /** `gone` and `new` are anchors on one side only; `changed` is one on both whose words or sentences differ. */
  change: "gone" | "new" | "changed";
  before: string[];
  after: string[];
}

export interface RestyleComparison {
  compared: { quotations: [number, number]; citations: [number, number]; claim_anchors: [number, number] };
  quotations: Difference;
  citations: Difference;
  claims: ClaimDifference[];
  /** Double quotation marks with no partner: what they quote was not read, so it was not compared. */
  unpaired_quote_marks: [number, number];
  differs: boolean;
}

/** What one list holds that the other does not, each as often as it is there. */
function missingFrom(list: string[], other: string[]): string[] {
  const left = new Map<string, number>();
  for (const item of other) left.set(item, (left.get(item) ?? 0) + 1);
  return list.filter((item) => {
    const count = left.get(item) ?? 0;
    if (count > 0) left.set(item, count - 1);
    return count === 0;
  });
}

const difference = (before: string[], after: string[]): Difference => ({ removed: missingFrom(before, after), added: missingFrom(after, before) });

function readPassage(text: string, which: string): Chapter {
  // The reader reads chapter files, so the text is given a chapter's name. Nothing is looked up under it.
  const read = readManuscript([{ path: "manuscript/chp-comparison0000.md", bytes: new TextEncoder().encode(text) }]);
  const [problem] = read.problems;
  if (problem) throw new InvalidInput(`The ${which} text cannot be read as manuscript text (line ${problem.line}, column ${problem.column}: ${problem.detail}), so nothing was compared.`);
  return read.chapters[0]!;
}

const citationWords = (c: Citation): string =>
  [c.prefix, c.mode, c.id, `@${c.key}`, c.locator ? `${c.locator.label} ${c.locator.value}` : undefined, c.suffix].filter((part) => part !== undefined).join(" ");

const quotationWords = (q: Chapter["quotations"][number]): string => `"${q.text}"${q.citation ? ` [${citationWords(q.citation)}]` : ""}`;

/** The words of each claim anchor and of each sentence it runs through, by the claims it names. */
function anchors(chapter: Chapter): Map<string, { ids: string[]; marked: string[]; sentences: string[] }> {
  const out = new Map<string, { ids: string[]; marked: string[]; sentences: string[] }>();
  for (const span of chapter.claims) {
    const ids = [...span.ids].sort();
    const key = ids.join(" ");
    const held = out.get(key) ?? { ids, marked: [], sentences: [] };
    held.marked.push(span.text);
    held.sentences.push(...span.sentences.map((i) => chapter.sentences[i]!.text));
    out.set(key, held);
  }
  return out;
}

/**
 * What a restyle changed that a script can see (BR-1406): quotations, citations,
 * and every sentence inside a claim anchor. It does not say whether a changed
 * sentence still asserts what its claim does.
 */
export function compareRestyle(before: string, after: string): RestyleComparison {
  const [one, two] = [readPassage(before, "first"), readPassage(after, "second")];
  const quotations = difference(one.quotations.map(quotationWords), two.quotations.map(quotationWords));
  const citations = difference(one.citations.map(citationWords), two.citations.map(citationWords));
  const [was, is] = [anchors(one), anchors(two)];
  const claims: ClaimDifference[] = [];
  for (const key of new Set([...was.keys(), ...is.keys()])) {
    const a = was.get(key);
    const b = is.get(key);
    if (!a) claims.push({ claims: b!.ids, change: "new", before: [], after: b!.sentences });
    else if (!b) claims.push({ claims: a.ids, change: "gone", before: a.sentences, after: [] });
    else {
      const sentences = difference(a.sentences, b.sentences);
      const marked = difference(a.marked, b.marked);
      const changed = sentences.removed.length + sentences.added.length > 0 ? sentences : marked;
      if (changed.removed.length + changed.added.length > 0) claims.push({ claims: a.ids, change: "changed", before: changed.removed, after: changed.added });
    }
  }
  const unpaired: [number, number] = [one.unpairedQuoteMarks.length, two.unpairedQuoteMarks.length];
  return {
    compared: { quotations: [one.quotations.length, two.quotations.length], citations: [one.citations.length, two.citations.length], claim_anchors: [one.claims.length, two.claims.length] },
    quotations, citations, claims, unpaired_quote_marks: unpaired,
    differs: [quotations.removed, quotations.added, citations.removed, citations.added, claims, unpaired.filter((n) => n > 0)].some((list) => list.length > 0),
  };
}
