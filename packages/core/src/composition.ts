// `plan record`, `plan bundle` and `activity record` (FR-24, FR-25; SD-006
// BR-601 to BR-609; CONTRACT-002 B9). A model writes the outline and the prose.
// This code stores the plan it was given and says what in the ledger is in effect
// and whether each item is reviewed. It writes no claim and judges no argument,
// and nothing waits for a plan, a review, or an activity record.
import {
  canonical, type Corpus, idOf, isObject, isRetired, type Json, type JsonObject, KINDS, type LoadedFile, RECORD_SCHEMA, recordPath,
} from "@stemma/records";
import { assertValid, type FileWrite } from "./capture.ts";
import { manuscriptOf } from "./checks/cited.ts";
import { itemOf } from "./checks/records.ts";
import { activeRecords, activeWhere } from "./corpus-index.ts";
import { SourceTexts } from "./matching/texts.ts";
import { type Actor, InvalidInput, prepareRecord, refuseUnsafe, stampTime } from "./operations.ts";
import { inputObject, statedText } from "./project-start.ts";
import { claimReach, isReviewed, takesPart } from "./review.ts";
import { passageState, supportingPassages } from "./support.ts";
import { type EffectiveVoice, resolveVoice, type ShippedProfile, VOICE_PRECEDENCE } from "./voice.ts";

export const PLAN_BUNDLE_SCHEMA = "stemma.plan-bundle/0";
/** How much of one passage or note a bundle holds (an assumption). */
export const BUNDLE_TEXT_LIMIT = 2_000;

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);
const textOf = (value: unknown): string => (typeof value === "string" ? value : "");
const markOf = (file: LoadedFile): "reviewed" | "unreviewed" => (isReviewed(file) ? "reviewed" : "unreviewed");

const inEffect = (corpus: Corpus, kind: string): LoadedFile[] => activeRecords(corpus, kind).filter((f) => takesPart(f) && idOf(f) !== undefined);

/** The record of this kind that is in effect under this ID, or why none counts. */
function named(corpus: Corpus, id: string, kind: string): { file: LoadedFile } | { why: string } {
  const file = corpus.byId.get(id);
  if (!file?.data) return { why: "no record with this ID can be read" };
  if (file.data.kind !== kind) return { why: `it is not a ${kind} record` };
  if (isRetired(file.data)) return { why: "it is retired" };
  return takesPart(file) ? { file } : { why: "it breaks a record rule, which `check` explains" };
}

const chapterOrder = (a: LoadedFile, b: LoadedFile): number =>
  (Number(a.data!.order) || 0) - (Number(b.data!.order) || 0) || String(idOf(a)).localeCompare(String(idOf(b)));

/** The plans in effect of one type, and for a chapter specification of one chapter. */
export const plansInEffect = (corpus: Corpus, type: "outline" | "chapter_spec", chapter?: string): LoadedFile[] =>
  inEffect(corpus, "plan").filter((p) => p.data!.plan_type === type && (type === "outline" || p.data!.chapter === chapter));

// ---------- plan record ----------

const LISTS = [["claims", "claim"], ["constructs", "construct"], ["methods", "method"]] as const;

interface PlanBody { body: string; claims: string[]; constructs: string[]; methods: string[] }

const PLAN_SHAPE = 'The input is one plan. An outline: {"plan_type": "outline", "body": "…", "claims"?, "constructs"?, "methods"?, "chapters"?: [{"chapter"?: "<chapter id>", "title"?: "…", "matter"?: "front|body|back", "body"?: "…", "claims"?, "constructs"?, "methods"?}]}, its chapters in order. One chapter specification: {"plan_type": "chapter_spec", "chapter": "<chapter id>", "body": "…", "claims"?, "constructs"?, "methods"?}. The lists hold record IDs.';

function onlyFields(value: JsonObject, allowed: string[]): void {
  if (Object.keys(value).some((key) => !allowed.includes(key))) throw new InvalidInput(PLAN_SHAPE);
}

/** A plan's text and the records it names, each of which is in effect now: a plan invents none. */
function planBody(corpus: Corpus, value: JsonObject): PlanBody {
  const out: PlanBody = { body: statedText(value.body, "A plan's body"), claims: [], constructs: [], methods: [] };
  for (const [field, kind] of LISTS) {
    const list = value[field] ?? [];
    if (!Array.isArray(list) || list.some((id) => typeof id !== "string")) throw new InvalidInput(PLAN_SHAPE);
    for (const id of new Set(list as string[])) {
      const found = named(corpus, id, kind);
      if ("why" in found) throw new InvalidInput(`\`${field}\` names ${id}, but ${found.why}. A plan names only records in effect; planning makes none.`);
      out[field].push(id);
    }
  }
  return out;
}

const hasPlanFields = (value: JsonObject): boolean => LISTS.some(([field]) => value[field] !== undefined);

export interface PlanWritten {
  plan_type: "outline" | "chapter_spec";
  chapter?: string;
  record: string;
  state: "added" | "revised" | "unchanged";
  /** The earlier versions this one retired. */
  replaced: string[];
  review: "reviewed" | "unreviewed";
}

export interface ChapterSupport {
  chapter: string;
  title: string;
  /** The specification in effect, where there is one. */
  specification?: string;
  /** Claims the specification names that reach a passage offered as support, and those that do not. */
  supported: string[];
  without_passage: string[];
}

export interface PlanRecordPlan {
  files: FileWrite[];
  plans: PlanWritten[];
  /** Chapter records made or changed by an outline. */
  chapter_records: { chapter: string; title: string; state: "created" | "changed" }[];
}

export interface PlanRecordRequest { corpus: Corpus; input: string; actor: Actor; now: Date; token: () => string }

export function planPlanRecord(request: PlanRecordRequest): PlanRecordPlan {
  const { corpus, actor, token } = request;
  const stamp = { at: stampTime(request.now), by: { ...actor } as unknown as JsonObject };
  const value = inputObject(request.input, PLAN_SHAPE);
  refuseUnsafe(value, "The plan");
  const type = value.plan_type;
  if (type !== "outline" && type !== "chapter_spec") throw new InvalidInput(PLAN_SHAPE);
  const out: PlanRecordPlan = { files: [], plans: [], chapter_records: [] };

  /** A new version where the plan differs from the one in effect; the earlier ones are retired and stay. */
  const version = (planType: "outline" | "chapter_spec", chapter: string | undefined, next: PlanBody): void => {
    const current = plansInEffect(corpus, planType, chapter);
    const same = (file: LoadedFile) => file.data!.body === next.body && LISTS.every(([field]) => canonical(strings(file.data![field])) === canonical(next[field]));
    const about = { plan_type: planType, ...(chapter === undefined ? {} : { chapter }) };
    if (current.length === 1 && same(current[0]!)) {
      out.plans.push({ ...about, record: idOf(current[0]!)!, state: "unchanged", replaced: [], review: markOf(current[0]!) });
      return;
    }
    for (const file of current) {
      if (!file.formattable) throw new InvalidInput(`${file.path} holds values that rewriting would change. Correct it first.`);
    }
    const id = `${KINDS.plan!.prefix}${token()}`;
    const record: JsonObject = {
      schema: RECORD_SCHEMA, id, kind: "plan", created: stamp, ...about, body: next.body,
      ...Object.fromEntries(LISTS.flatMap(([field]) => (next[field].length > 0 ? [[field, next[field]]] : []))),
      review: { state: "unreviewed" },
    };
    // The author's own edit keeps a reviewed plan reviewed; any other writer's new version is unreviewed (BR-604).
    const keeps = actor.kind === "person" && current.length === 1 && isReviewed(current[0]!);
    if (keeps) {
      const digest = itemOf({ ...current[0]!, data: record })!.content_sha256;
      record.review = { ...(current[0]!.data!.review as JsonObject), content_sha256: digest };
    }
    const text = canonical(record);
    assertValid("Plan", "plan", text);
    out.files.push({ path: recordPath("plan", id), text });
    for (const file of current) {
      const retired = { stamp, reason: "A newer version was recorded with `plan record`.", replaced_by: id };
      out.files.push({ path: file.path, text: canonical({ ...file.data!, retired }) });
    }
    out.plans.push({ ...about, record: id, state: current.length > 0 ? "revised" : "added", replaced: current.map((f) => idOf(f)!), review: keeps ? "reviewed" : "unreviewed" });
  };

  if (type === "chapter_spec") {
    onlyFields(value, ["plan_type", "chapter", "body", "claims", "constructs", "methods"]);
    const chapter = statedText(value.chapter, "A chapter specification's chapter");
    const found = named(corpus, chapter, "chapter");
    if ("why" in found) throw new InvalidInput(`The specification is for ${chapter}, but ${found.why}. An outline makes the record of a new chapter.`);
    version("chapter_spec", chapter, planBody(corpus, value));
    return out;
  }

  onlyFields(value, ["plan_type", "body", "claims", "constructs", "methods", "chapters"]);
  version("outline", undefined, planBody(corpus, value));
  if (value.chapters === undefined) return out;
  if (!Array.isArray(value.chapters) || value.chapters.length === 0) throw new InvalidInput(PLAN_SHAPE);

  const chapters = inEffect(corpus, "chapter").sort(chapterOrder);
  const listed = new Set<string>();
  const titles = new Set<string>();
  const write = (record: JsonObject, path: string, state: "created" | "changed") => {
    const text = canonical(record);
    assertValid("Chapter", "chapter", text);
    out.files.push({ path, text });
    out.chapter_records.push({ chapter: String(record.id), title: String(record.title), state });
  };
  const specs: [string, PlanBody][] = [];
  value.chapters.forEach((entry, position) => {
    if (!isObject(entry)) throw new InvalidInput(PLAN_SHAPE);
    onlyFields(entry, ["chapter", "title", "matter", "body", "claims", "constructs", "methods"]);
    const title = entry.title === undefined ? undefined : statedText(entry.title, "A chapter's title");
    const matter = entry.matter;
    if (matter !== undefined && matter !== "front" && matter !== "body" && matter !== "back") throw new InvalidInput(PLAN_SHAPE);
    let id: string;
    if (entry.chapter !== undefined) {
      id = statedText(entry.chapter, "A chapter ID");
      const found = named(corpus, id, "chapter");
      if ("why" in found) throw new InvalidInput(`The outline names the chapter ${id}, but ${found.why}.`);
      if (listed.has(id)) throw new InvalidInput(`The outline names the chapter ${id} twice.`);
      const data = found.file.data!;
      const next: JsonObject = { ...data, order: position + 1, ...(title === undefined ? {} : { title }), ...(matter === undefined ? {} : { matter }) };
      if (canonical(next) !== canonical(data)) {
        if (!found.file.formattable) throw new InvalidInput(`${found.file.path} holds values that rewriting would change. Correct it first.`);
        write({ ...next, changed: stamp }, found.file.path, "changed");
      }
    } else {
      if (title === undefined) throw new InvalidInput("A new chapter needs a title, and one that exists is named by its `chapter` ID.");
      const held = chapters.find((c) => c.data!.title === title);
      // Without this, recording an outline again would make every chapter a second time.
      if (held) throw new InvalidInput(`The project already has a chapter titled that way: name it as "chapter": "${idOf(held)}".`);
      if (titles.has(title)) throw new InvalidInput("Two new chapters of the outline have the same title.");
      titles.add(title);
      id = `${KINDS.chapter!.prefix}${token()}`;
      write({ schema: RECORD_SCHEMA, id, kind: "chapter", created: stamp, title, order: position + 1, matter: matter ?? "body" }, recordPath("chapter", id), "created");
    }
    listed.add(id);
    if (entry.body !== undefined) specs.push([id, planBody(corpus, entry)]);
    else if (hasPlanFields(entry)) throw new InvalidInput("A chapter's specification needs a body beside the records it names.");
  });
  // Chapters the outline leaves out keep their records and their order among themselves, after those it lists.
  chapters.filter((c) => !listed.has(idOf(c)!)).forEach((chapter, i) => {
    const order = listed.size + i + 1;
    if (Number(chapter.data!.order) === order) return;
    if (!chapter.formattable) throw new InvalidInput(`${chapter.path} holds values that rewriting would change. Correct it first.`);
    write({ ...chapter.data!, order, changed: stamp }, chapter.path, "changed");
  });
  for (const [chapter, body] of specs) version("chapter_spec", chapter, body);
  return out;
}

/** Of the claims a specification names, those that reach a passage record in effect offered as support. */
function supportOf(corpus: Corpus, claims: string[]): { supported: string[]; without_passage: string[] } {
  const reaches = (claim: string) => [...supportingPassages(corpus, claim).passages.keys()].some((id) => "file" in named(corpus, id, "passage"));
  const inForce = claims.filter((id) => "file" in named(corpus, id, "claim"));
  return { supported: inForce.filter(reaches), without_passage: inForce.filter((id) => !reaches(id)) };
}

export interface OutlineCoverage {
  /** Each chapter in order, with what its specification rests on. */
  chapters: ChapterSupport[];
  /** Constructs and methods in effect that no plan in effect names. */
  not_named: { record: string; kind: "construct" | "method" }[];
}

/** What the plans in effect rest on and leave out. It is no finding: a chapter with no entry is shown, and no claim is made for it. */
export function outlineCoverage(corpus: Corpus): OutlineCoverage {
  const plans = inEffect(corpus, "plan");
  const used = new Set(plans.flatMap((p) => [...strings(p.data!.constructs), ...strings(p.data!.methods)]));
  return {
    chapters: inEffect(corpus, "chapter").sort(chapterOrder).map((chapter) => {
      const id = idOf(chapter)!;
      const specs = plansInEffect(corpus, "chapter_spec", id);
      return {
        chapter: id, title: textOf(chapter.data!.title), ...(specs[0] ? { specification: idOf(specs[0])! } : {}),
        ...supportOf(corpus, [...new Set(specs.flatMap((s) => strings(s.data!.claims)))]),
      };
    }),
    not_named: (["construct", "method"] as const).flatMap((kind) =>
      inEffect(corpus, kind).filter((f) => !used.has(idOf(f)!)).map((f) => ({ record: idOf(f)!, kind }))),
  };
}

// ---------- plan bundle ----------

const cut = (text: string): { text: string; text_trimmed?: true } => {
  const points = Array.from(text);
  return points.length <= BUNDLE_TEXT_LIMIT ? { text } : { text: points.slice(0, BUNDLE_TEXT_LIMIT).join(""), text_trimmed: true };
};

const pick = (data: JsonObject, fields: string[]): JsonObject =>
  Object.fromEntries(fields.flatMap((name) => (data[name] === undefined ? [] : [[name, data[name]!]])));

const shownPlan = (file: LoadedFile): JsonObject => ({ record: idOf(file)!, review: markOf(file), ...pick(file.data!, ["chapter", "body", "claims", "constructs", "methods"]) });

const SHOWN_FIELDS: Record<string, string[]> = {
  claim: ["text", "role", "confidence", "reason", "own", "constructs", "methods"],
  inference: ["premises", "conclusion", "relation", "warrant"],
  construct: ["label", "ownership", "definition", "originators", "origin_source", "chapters"],
  method: ["statement", "applies_to", "draws_on"],
};

const shown = (file: LoadedFile): JsonObject => ({ record: idOf(file)!, review: markOf(file), ...pick(file.data!, SHOWN_FIELDS[String(file.data!.kind)] ?? []) });

/** One line of the ledger: what a claim says and how much evidence is linked, with no source text. */
function ledgerLine(corpus: Corpus, claim: LoadedFile): JsonObject {
  const id = idOf(claim)!;
  const stances: Record<string, number> = {};
  for (const attestation of activeWhere(corpus, "attestation", "claim", id).filter(takesPart)) {
    const stance = textOf(attestation.data!.stance);
    stances[stance] = (stances[stance] ?? 0) + 1;
  }
  return { ...shown(claim), evidence: stances, supporting_passages: supportingPassages(corpus, id).passages.size };
}

/** A passage as the drafting inputs give it: its bounded words, where it is, and the key to cite it by. */
function shownPassage(corpus: Corpus, texts: SourceTexts, id: string): JsonObject {
  const state = passageState(corpus, texts, id);
  const data = state.record?.data;
  if (!data) return { record: id, unreadable: true };
  const source = corpus.byId.get(String(data.source))?.data;
  const quote = isObject(data.quote) ? textOf(data.quote.exact) : "";
  return {
    record: id, source: String(data.source),
    ...(source && typeof source.citation_key === "string" ? { citation_key: source.citation_key } : {}),
    ...(source ? { source_admission: textOf(source.admission) } : {}),
    ...(data.locator === undefined ? {} : { locator: data.locator }),
    ...cut(quote),
    state: state.state, ...(state.why.length > 0 ? { why: state.why } : {}),
  };
}

export interface BundleRequest { corpus: Corpus; shipped: ShippedProfile[]; chapter?: string; claims?: string[] }

export interface PlanBundle {
  schema: typeof PLAN_BUNDLE_SCHEMA;
  /** `planning`, with no chapter: what an outline is derived from. `drafting`: one chapter's inputs. */
  purpose: "planning" | "drafting";
  inputs: { thesis: JsonObject[]; audience?: Json; scope?: Json; citation_style?: Json };
  standing_rules?: string;
  voice: { in_effect?: EffectiveVoice; precedence: string };
  outline: JsonObject[];
  /** For planning: each chapter in order with what its specification rests on. */
  chapters?: (ChapterSupport & { specifications: JsonObject[] })[];
  chapter?: { record: string; title: string; order: number; manuscript?: string };
  /** The chapter's specification in effect. Empty when it has none, which stops nothing. */
  specification?: JsonObject[];
  /** For drafting: the claims the chapter is to rest on, each with its evidence. */
  claims?: JsonObject[];
  /** The ledger without source text: for planning, and for drafting where no claim but the thesis is named for the chapter. */
  ledger?: JsonObject[];
  passages?: JsonObject[];
  relations?: JsonObject[];
  premises?: JsonObject[];
  constructs: JsonObject[];
  /** For drafting: constructs in effect that belong to other chapters. */
  other_constructs?: JsonObject[];
  methods: JsonObject[];
  /** Records named for the chapter that have no effect, and why. */
  left_out: { record: string; why: string }[];
  /** Every record the bundle gives that has no review mark that applies. */
  unreviewed: string[];
  notes_on_use: string[];
}

export function planBundle(request: BundleRequest): PlanBundle {
  const { corpus } = request;
  const settings = corpus.settings.data ?? {};
  const unreviewed = new Set<string>();
  const seen = (item: JsonObject): JsonObject => {
    if (item.review === "unreviewed") unreviewed.add(String(item.record));
    return item;
  };
  const theses = inEffect(corpus, "claim").filter((f) => f.data!.role === "thesis");
  const voice = resolveVoice(corpus, request.shipped);
  for (const r of voice.records) if (r.mark === "unreviewed") unreviewed.add(r.record);
  const outline = plansInEffect(corpus, "outline").map((p) => seen(shownPlan(p)));
  const bundle: PlanBundle = {
    schema: PLAN_BUNDLE_SCHEMA, purpose: request.chapter === undefined ? "planning" : "drafting",
    inputs: { thesis: theses.map((t) => seen(shown(t))), ...pick(settings, ["audience", "scope", "citation_style"]) },
    ...(corpus.rules?.bytes ? { standing_rules: new TextDecoder().decode(corpus.rules.bytes) } : {}),
    voice: { ...(voice.profile ? { in_effect: voice } : {}), precedence: VOICE_PRECEDENCE },
    outline, constructs: [], methods: inEffect(corpus, "method").map((m) => seen(shown(m))), left_out: [], unreviewed: [],
    notes_on_use: ["A record here is in effect whether or not it is reviewed. Retired records are left out. Drafting waits for nothing."],
  };
  const done = (): PlanBundle => ({ ...bundle, unreviewed: [...unreviewed].sort() });

  if (request.chapter === undefined) {
    if ((request.claims ?? []).length > 0) throw new InvalidInput("--claim goes with a chapter. Without one, the bundle already lists every claim in effect.");
    bundle.chapters = outlineCoverage(corpus).chapters.map((c) => ({ ...c, specifications: plansInEffect(corpus, "chapter_spec", c.chapter).map((p) => seen(shownPlan(p))) }));
    bundle.ledger = inEffect(corpus, "claim").map((c) => seen(ledgerLine(corpus, c)));
    bundle.constructs = inEffect(corpus, "construct").map((c) => seen(shown(c)));
    return done();
  }

  const chapter = named(corpus, request.chapter, "chapter");
  if ("why" in chapter) throw new InvalidInput(`No chapter can be drafted as ${request.chapter}: ${chapter.why}. An outline makes the record of a new chapter.`);
  const id = request.chapter;
  const data = chapter.file.data!;
  const path = `manuscript/${id}.md`;
  const written = manuscriptOf(corpus).chapters.find((c) => c.path === path);
  bundle.chapter = { record: id, title: textOf(data.title), order: Number(data.order) || 0, ...(corpus.manuscript.some((f) => f.path === path) ? { manuscript: path } : {}) };
  const specs = plansInEffect(corpus, "chapter_spec", id);
  bundle.specification = specs.map((p) => seen(shownPlan(p)));
  if (specs.length === 0) bundle.notes_on_use.push("This chapter has no specification. Say so to the author; drafting goes on.");
  if (specs.length > 1) bundle.notes_on_use.push("More than one specification is in effect for this chapter. All are given; `plan record` replaces them with one.");
  if (corpus.manuscript.some((f) => f.path === path) && !written) bundle.notes_on_use.push("The chapter file cannot be read, so the claims it already links are not listed. `check` says why.");

  const outlineClaims = [...new Set(request.claims ?? [])];
  for (const claim of outlineClaims) {
    const found = named(corpus, claim, "claim");
    if ("why" in found) bundle.left_out.push({ record: claim, why: found.why });
  }
  const wanted = [...new Set([
    ...specs.flatMap((s) => strings(s.data!.claims)),
    ...(written?.claims.flatMap((span) => span.ids) ?? []),
    ...outlineClaims,
  ])];
  const chosen: LoadedFile[] = [];
  for (const claim of [...wanted, ...theses.map((t) => idOf(t)!)]) {
    const found = named(corpus, claim, "claim");
    if ("file" in found) {
      if (!chosen.includes(found.file)) chosen.push(found.file);
    } else if (!bundle.left_out.some((l) => l.record === claim)) bundle.left_out.push({ record: claim, why: found.why });
  }
  for (const spec of specs) {
    for (const [field, kind] of [["constructs", "construct"], ["methods", "method"]] as const) {
      for (const record of strings(spec.data![field])) {
        const found = named(corpus, record, kind);
        if ("why" in found) bundle.left_out.push({ record, why: found.why });
      }
    }
  }

  const texts = new SourceTexts(corpus);
  const passages = new Map<string, JsonObject>();
  const relations = new Map<string, JsonObject>();
  const premises = new Map<string, JsonObject>();
  const reachedConstructs = new Set<string>(specs.flatMap((s) => strings(s.data!.constructs)));
  const addPassage = (passage: string) => {
    if (!passages.has(passage)) passages.set(passage, seen(shownPassage(corpus, texts, passage)));
  };
  bundle.claims = chosen.map((claim) => {
    const claimId = idOf(claim)!;
    const evidence = activeWhere(corpus, "attestation", "claim", claimId).filter(takesPart).map((attestation): JsonObject => {
      const target = textOf(attestation.data!.evidence);
      const note = corpus.byId.get(target);
      const held = note?.data?.kind === "note" && !isRetired(note.data) && takesPart(note) ? note : undefined;
      const ids = held ? strings(held.data!.passages) : target.startsWith(KINDS.passage!.prefix) ? [target] : [];
      // A retired passage has no effect, so its words are not given to draft from.
      const live = ids.filter((p) => "file" in named(corpus, p, "passage"));
      for (const passage of ids.filter((p) => !live.includes(p))) {
        if (!bundle.left_out.some((l) => l.record === passage)) bundle.left_out.push({ record: passage, why: (named(corpus, passage, "passage") as { why: string }).why });
      }
      live.forEach(addPassage);
      if (target.startsWith(KINDS.note!.prefix) && !held && !bundle.left_out.some((l) => l.record === target)) {
        bundle.left_out.push({ record: target, why: (named(corpus, target, "note") as { why: string }).why });
      }
      return seen({
        record: idOf(attestation)!, review: markOf(attestation), stance: textOf(attestation.data!.stance),
        ...pick(attestation.data!, ["basis"]), passages: live,
        ...(held ? {
          note: seen({ record: idOf(held)!, review: markOf(held), type: textOf(held.data!.type), ...(typeof held.data!.body === "string" ? cut(held.data!.body) : {}) }),
        } : {}),
      });
    });
    for (const record of claimReach(corpus, claim)) {
      const kind = String(record.data!.kind);
      const reached = idOf(record)!;
      if (!takesPart(record)) continue;
      if (kind === "inference") relations.set(reached, seen(shown(record)));
      else if (kind === "claim" && !chosen.includes(record)) premises.set(reached, seen(shown(record)));
      else if (kind === "construct") reachedConstructs.add(reached);
    }
    return { ...seen(shown(claim)), evidence };
  });
  if (!chosen.some((c) => c.data!.role !== "thesis")) {
    bundle.ledger = inEffect(corpus, "claim").map((c) => seen(ledgerLine(corpus, c)));
    bundle.notes_on_use.push("No claim but the thesis is named for this chapter. The ledger is listed without source text: run `plan bundle` again with --claim for each entry to draft from, or record the specification.");
  }
  bundle.passages = [...passages.values()];
  for (const passage of bundle.passages) {
    if (passage.source_admission === "rejected") {
      bundle.notes_on_use.push(`The passage ${String(passage.record)} is from ${String(passage.source)}, a source the author rejected. Do not cite it unless the author says to; tell them the ledger still rests on it.`);
    }
  }
  bundle.relations = [...relations.values()];
  bundle.premises = [...premises.values()];
  const constructs = inEffect(corpus, "construct");
  // A construct belongs to the chapter when something names it for the chapter, or when it names no chapter at all.
  const here = (c: LoadedFile) => reachedConstructs.has(idOf(c)!) || strings(c.data!.chapters).includes(id) || strings(c.data!.chapters).length === 0;
  bundle.constructs = constructs.filter(here).map((c) => seen(shown(c)));
  bundle.other_constructs = constructs.filter((c) => !here(c)).map((c) => ({ record: idOf(c)!, ...pick(c.data!, ["label"]) }));
  return done();
}

// ---------- activity record ----------

export interface ActivityRequest { corpus: Corpus; input: string; actor?: Actor; now: Date; token: () => string }

const ACTIVITY_SHAPE = 'The input is {"mode", "model", "summary"} with any of "model_version", "prompt_version", "role", "chapter", "records" (record IDs), "voice_profile" (a record ID) and "performed" ({"at"}).';
const ACTIVITY_FIELDS = ["mode", "model", "summary", "model_version", "prompt_version", "role", "chapter", "records", "voice_profile", "performed"];

/** An `ai_activity` record of work a record's stamp cannot show, such as drafting prose. Only what is stated is stored. */
export function planActivity(request: ActivityRequest): { id: string; path: string; text: string } {
  const value = inputObject(request.input, ACTIVITY_SHAPE);
  if (Object.keys(value).some((key) => !ACTIVITY_FIELDS.includes(key))) throw new InvalidInput(ACTIVITY_SHAPE);
  refuseUnsafe(value, "The activity");
  for (const name of ["mode", "model", "summary"]) statedText(value[name], name);
  const model: Actor = { kind: "model", name: String(value.model), ...(typeof value.model_version === "string" ? { version: value.model_version } : {}) };
  const created = { at: stampTime(request.now), by: { ...(request.actor ?? model) } as unknown as JsonObject };
  // Who did the work is the model the record names, so the input says only when (BR-606).
  const stated = value.performed ?? {};
  if (!isObject(stated) || Object.keys(stated).some((key) => key !== "at" && key !== "by")) throw new InvalidInput(ACTIVITY_SHAPE);
  if (stated.by !== undefined && !(isObject(stated.by) && stated.by.kind === "model" && stated.by.name === value.model)) {
    throw new InvalidInput("An activity record is of the work of the model it names, so `performed.by` cannot name a person, software or another model. Leave it out, and give only `performed.at`.");
  }
  const record: JsonObject = { ...value, created, performed: { at: stated.at ?? created.at, by: stated.by ?? { ...model } as unknown as JsonObject } };
  const made = prepareRecord({ kind: "ai_activity", input: JSON.stringify(record), now: request.now, token: request.token });
  assertValid("AiActivity", "ai_activity", made.text);
  return made;
}
