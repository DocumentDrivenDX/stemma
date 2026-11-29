// `setup` and `log add` (CONTRACT-002 B6; SD-001): what an author states about a
// project, and its governing records. Only stated values are written, nothing
// recorded is replaced unless the author names it, and what is missing is shown
// as missing. The claim and construct registers are the claim and construct
// records themselves, so no register file is made.
import {
  canonical, type Corpus, idOf, isCalendarDate, isObject, type JsonObject, JsonUnreadable, KINDS, type LoadedFile, parseJson, RECORD_SCHEMA,
  recordPath,
} from "@stemma/records";
import { assertValid, type FileWrite, type RecordWrite } from "./capture.ts";
import { activeRecords } from "./corpus-index.ts";
import { planEdit } from "./edit.ts";
import { PROBLEMS } from "./findings.ts";
import { type Actor, InvalidInput, refuseUnsafe, stampTime } from "./operations.ts";

/** The governing records setup creates, each with the name it gets. Standing rules are `rules.md`. */
export const GOVERNING_RECORDS = [
  { record_type: "changelog", name: "Changelog" },
  { record_type: "errata", name: "Errata" },
  { record_type: "decision_log", name: "Decision log" },
] as const;

/** The one citation style Stemma formats (CONTRACT-006 G), as `setup` names it. */
export const CITATION_STYLE_NAME = "chicago-notes-bibliography";

/** What `citation_style` holds for it: the pinned style file's digest and the locale. */
export interface PinnedStyle { sha256: string; locale: string }

/** `kept` was recorded and not restated; `unchanged` was restated as it is; `differs` was not written. */
export type InputState = "added" | "unchanged" | "kept" | "revised" | "differs" | "missing";

export interface StatedInput {
  /** `thesis`, `audience`, `scope`, `citation_style`, `methodology`, or `construct:<label>`. */
  name: string;
  state: InputState;
  /** What the project holds after this run. */
  value?: string;
  /** The record that holds it, for a thesis, a methodology or a construct. */
  record?: string;
  /** What the input said, where it was not written. */
  stated?: string;
  /** Why it was not written, and what to do. */
  why?: string;
}

export interface SetupPlan {
  /** New files, and files to replace, written together. */
  files: FileWrite[];
  /** Whether the project had no `rules.md`, which the caller then writes. */
  rules_missing: boolean;
  governing: { record_type: string; record: string; state: "created" | "held" }[];
  inputs: StatedInput[];
  /** Record files that cannot be read, any of which may hold what is shown as missing. */
  unreadable: string[];
}

export interface SetupRequest { corpus: Corpus; input: string; actor: Actor; now: Date; token: () => string; style: PinnedStyle }

interface ConstructInput { label: string; definition?: string; ownership?: string; origin_source?: string }
interface Stated {
  thesis?: string; audience?: string; scope?: string; citation_style?: string; methodology?: string;
  constructs: ConstructInput[]; replace: Set<string>;
}

const TEXTS = ["thesis", "audience", "scope", "citation_style", "methodology"] as const;
const CONSTRUCT_FIELDS = ["label", "definition", "ownership", "origin_source"] as const;

export function inputObject(input: string, shape: string): JsonObject {
  let parsed;
  try {
    parsed = parseJson(input);
  } catch (error) {
    if (error instanceof JsonUnreadable) throw new InvalidInput(`The input is not usable JSON (${error.problem}).`);
    throw error;
  }
  const forbidden = parsed.forbidden[0];
  if (forbidden) throw new InvalidInput(`Writing it would change a value: ${PROBLEMS[forbidden.problem]}.`);
  if (!isObject(parsed.value)) throw new InvalidInput(shape);
  return parsed.value;
}

/** A string the author stated. An empty one states nothing, so it is refused rather than stored. */
export function statedText(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new InvalidInput(`${name} is a text that is not empty. Leave out what the author has not stated.`);
  return value;
}

const SETUP_SHAPE = 'The input is one object with any of "thesis", "audience", "scope", "citation_style", "methodology", "constructs" ([{"label", "definition"?, "ownership"?, "origin_source"?}]) and "replace" (names). `{}` creates only the missing governing records.';

function parseSetup(input: string): Stated {
  const value = inputObject(input, SETUP_SHAPE);
  refuseUnsafe(value, "The setup input");
  const stated: Stated = { constructs: [], replace: new Set() };
  for (const [name, item] of Object.entries(value)) {
    if ((TEXTS as readonly string[]).includes(name)) stated[name as (typeof TEXTS)[number]] = statedText(item, name);
    else if (name === "constructs" && Array.isArray(item)) {
      for (const entry of item) {
        if (!isObject(entry) || Object.keys(entry).some((k) => !(CONSTRUCT_FIELDS as readonly string[]).includes(k))) throw new InvalidInput(SETUP_SHAPE);
        const made: ConstructInput = { label: statedText(entry.label, "A construct's label") };
        for (const field of CONSTRUCT_FIELDS.slice(1)) if (entry[field] !== undefined) made[field] = statedText(entry[field], `A construct's ${field}`);
        if (made.ownership !== undefined && made.ownership !== "author" && made.ownership !== "borrowed") throw new InvalidInput("A construct's ownership is author or borrowed.");
        if (stated.constructs.some((c) => c.label === made.label)) throw new InvalidInput("Two constructs in the input have the same label.");
        stated.constructs.push(made);
      }
    } else if (name === "replace" && Array.isArray(item) && item.every((r) => typeof r === "string")) stated.replace = new Set(item as string[]);
    else throw new InvalidInput(SETUP_SHAPE);
  }
  if (stated.citation_style !== undefined && stated.citation_style !== CITATION_STYLE_NAME) {
    throw new InvalidInput(`Stemma formats one citation style, "${CITATION_STYLE_NAME}" (Chicago, notes and bibliography). Leave citation_style out for any other, and keep the style the author uses as a standing rule or a decision-log entry in their words.`);
  }
  // A named choice that names nothing stated would be silently dropped.
  const names = new Set([...TEXTS.filter((n) => stated[n] !== undefined), ...stated.constructs.map((c) => `construct:${c.label}`)]);
  const stray = [...stated.replace].find((name) => !names.has(name));
  if (stray !== undefined) throw new InvalidInput(`\`replace\` names ${stray}, for which the input states no value.`);
  return stated;
}

const SAY_REPLACE = (name: string): string => `To replace what is recorded, the author has to choose it: add "${name}" to \`replace\`.`;

const textOf = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);
const labelOf = (construct: LoadedFile): string | undefined => {
  const label = construct.data!.label;
  return isObject(label) ? textOf(label.value) : undefined;
};

export function planSetup(request: SetupRequest): SetupPlan {
  const { corpus, actor, now, token, style } = request;
  const stated = parseSetup(request.input);
  const created = { at: stampTime(now), by: { ...actor } };
  const plan: SetupPlan = {
    files: [], rules_missing: !corpus.rules, governing: [], inputs: [],
    unreadable: corpus.records.filter((f) => f.state === "unreadable" || f.state === "version_unsupported").map((f) => f.path).sort(),
  };

  const add = (kind: string, fields: JsonObject): string => {
    const id = `${KINDS[kind]!.prefix}${token()}`;
    const text = canonical({ schema: RECORD_SCHEMA, id, kind, created, ...fields });
    assertValid(({ claim: "Claim", method: "Method", construct: "Construct", governing_record: "GoverningRecord" } as Record<string, string>)[kind]!, kind, text);
    plan.files.push({ path: recordPath(kind, id), text });
    return id;
  };
  /** A revision keeps one current statement, and the review mark follows who made it. */
  const edit = (id: string, set: JsonObject): void => {
    const record: RecordWrite | undefined = planEdit({ corpus, id, input: JSON.stringify({ set }), actor, now }).record;
    if (record) plan.files.push({ path: record.path, text: record.text });
  };

  for (const { record_type, name } of GOVERNING_RECORDS) {
    const held = activeRecords(corpus, "governing_record").find((f) => f.data!.record_type === record_type);
    plan.governing.push(held
      ? { record_type, record: idOf(held) ?? held.path, state: "held" }
      : { record_type, record: add("governing_record", { record_type, name }), state: "created" });
  }

  /** A statement that one record holds: the thesis, the methodology, or one construct. */
  const statement = (
    name: string, value: string | undefined, held: LoadedFile[], read: (f: LoadedFile) => string | undefined,
    make: () => string, change: (id: string) => void, same: (f: LoadedFile) => boolean,
  ): void => {
    if (held.length > 1) {
      const ids = held.map((f) => idOf(f) ?? f.path).join(", ");
      plan.inputs.push({
        name, state: value === undefined ? "kept" : held.some(same) ? "unchanged" : "differs", value: held.map((f) => read(f) ?? "").join(" | "),
        ...(value !== undefined && !held.some(same) ? { stated: value, why: `Several records in effect hold this (${ids}), so which to change cannot be told. Change the one the author means with \`record edit\`.` } : {}),
      });
      return;
    }
    const [one] = held;
    if (!one) {
      plan.inputs.push(value === undefined ? { name, state: "missing" } : { name, state: "added", value, record: make() });
      return;
    }
    const entry = { name, ...(read(one) === undefined ? {} : { value: read(one)! }), record: idOf(one)! };
    if (value === undefined) plan.inputs.push({ ...entry, state: "kept" });
    else if (same(one)) plan.inputs.push({ ...entry, state: "unchanged" });
    else if (stated.replace.has(name)) {
      change(idOf(one)!);
      plan.inputs.push({ name, state: "revised", value, record: idOf(one)! });
    } else plan.inputs.push({ ...entry, state: "differs", stated: value, why: SAY_REPLACE(name) });
  };

  const theses = activeRecords(corpus, "claim").filter((f) => f.data!.role === "thesis");
  statement("thesis", stated.thesis, theses, (f) => textOf(f.data!.text),
    () => add("claim", { role: "thesis", text: stated.thesis!, review: { state: "unreviewed" } }),
    (id) => edit(id, { text: stated.thesis! }), (f) => f.data!.text === stated.thesis);

  // Settings: audience, scope and citation style.
  const settings: JsonObject = { ...corpus.settings.data! };
  let settingsChanged = false;
  const setting = (name: "audience" | "scope" | "citation_style", value: string | undefined, stored: unknown, shown: string | undefined, next: string | JsonObject, same: boolean): void => {
    if (value === undefined) plan.inputs.push(stored === undefined ? { name, state: "missing" } : { name, state: "kept", ...(shown === undefined ? {} : { value: shown }) });
    else if (stored !== undefined && same) plan.inputs.push({ name, state: "unchanged", value });
    else if (stored !== undefined && !stated.replace.has(name)) {
      plan.inputs.push({ name, state: "differs", ...(shown === undefined ? {} : { value: shown }), stated: value, why: SAY_REPLACE(name) });
    } else {
      settings[name] = next;
      settingsChanged = true;
      plan.inputs.push({ name, state: stored === undefined ? "added" : "revised", value });
    }
  };
  for (const name of ["audience", "scope"] as const) {
    setting(name, stated[name], settings[name], textOf(settings[name]), stated[name] ?? "", settings[name] === stated[name]);
  }
  const held = isObject(settings.citation_style) ? settings.citation_style : undefined;
  const pinned = { id: CITATION_STYLE_NAME, sha256: style.sha256, locale: style.locale };
  if (stated.citation_style !== undefined && settings.citation_style === stated.citation_style) {
    // Only the style's name is recorded: the same style, so there is nothing for the author to choose, but not yet in the form a project holds.
    settings.citation_style = pinned;
    settingsChanged = true;
    plan.inputs.push({ name: "citation_style", state: "revised", value: stated.citation_style });
  } else {
    setting("citation_style", stated.citation_style, settings.citation_style, textOf(held ? held.id : settings.citation_style), pinned,
      held !== undefined && canonical(held) === canonical(pinned));
  }
  if (settingsChanged) {
    if (!corpus.settings.formattable) throw new InvalidInput("stemma.json holds values that rewriting would change. Correct it first.");
    const text = canonical(settings);
    assertValid("Project", "project", text);
    plan.files.push({ path: corpus.settings.path, text });
  }

  const methods = activeRecords(corpus, "method");
  statement("methodology", stated.methodology, methods, (f) => textOf(f.data!.statement),
    () => add("method", { statement: stated.methodology!, review: { state: "unreviewed" } }),
    (id) => edit(id, { statement: stated.methodology! }), (f) => f.data!.statement === stated.methodology);

  const constructs = activeRecords(corpus, "construct");
  const shownConstruct = (label: string, data: JsonObject): string =>
    [label, textOf(data.definition) ?? "(no definition)", textOf(data.ownership) ?? "(ownership not stated)"].join(" | ");
  for (const given of stated.constructs) {
    const { label, ...rest } = given;
    const set: JsonObject = { ...rest };
    statement(`construct:${label}`, shownConstruct(label, set), constructs.filter((f) => labelOf(f) === label),
      (f) => shownConstruct(label, f.data!),
      () => add("construct", { label: { value: label }, ...set, review: { state: "unreviewed" } }),
      (id) => edit(id, set),
      (f) => Object.entries(set).every(([field, value]) => f.data![field] === value));
  }
  // The rest of the construct register, as it stands.
  for (const construct of constructs) {
    const label = labelOf(construct);
    if (label === undefined || stated.constructs.some((c) => c.label === label)) continue;
    plan.inputs.push({ name: `construct:${label}`, state: "kept", value: shownConstruct(label, construct.data!), record: idOf(construct)! });
  }
  if (!plan.inputs.some((i) => i.name.startsWith("construct:"))) plan.inputs.push({ name: "constructs", state: "missing" });
  return plan;
}

export interface LogRequest { corpus: Corpus; record: string; input: string; actor: Actor; now: Date; token: () => string }

const ENTRY_FIELDS = ["text", "date", "version", "cause", "fix", "chapter"] as const;
const LOG_SHAPE = 'The input is {"text": "…"} with any of "date" (YYYY-MM-DD), "version", "cause", "fix" and "chapter" (a chapter ID).';

/** One new entry in a governing record. Nothing the input does not state is filled, a date included. */
export function planLogEntry(request: LogRequest): RecordWrite & { record_type: string } {
  const { corpus, record, actor } = request;
  const holder = activeRecords(corpus, "governing_record").find((f) => idOf(f) === record);
  if (!holder) {
    const held = activeRecords(corpus, "governing_record").map((f) => `${idOf(f)} (${String(f.data!.record_type)})`).join(", ");
    throw new InvalidInput(`No governing record in effect has the ID ${record}. ${held === "" ? "The project has none: `setup` creates them." : `The project has: ${held}.`}`);
  }
  const value = inputObject(request.input, LOG_SHAPE);
  refuseUnsafe(value, "The log entry");
  if (Object.keys(value).some((key) => !(ENTRY_FIELDS as readonly string[]).includes(key))) throw new InvalidInput(LOG_SHAPE);
  const fields: JsonObject = {};
  for (const name of ENTRY_FIELDS) if (name === "text" || value[name] !== undefined) fields[name] = statedText(value[name], name);
  if (typeof fields.date === "string" && !isCalendarDate(fields.date)) throw new InvalidInput("date is a day that exists, written YYYY-MM-DD.");
  if (typeof fields.chapter === "string" && !activeRecords(corpus, "chapter").some((f) => idOf(f) === fields.chapter)) {
    throw new InvalidInput(`No chapter record in effect has the ID ${fields.chapter}.`);
  }
  const id = `${KINDS.governing_entry!.prefix}${request.token()}`;
  const text = canonical({ schema: RECORD_SCHEMA, id, kind: "governing_entry", created: { at: stampTime(request.now), by: { ...actor } }, record, ...fields });
  assertValid("GoverningEntry", "governing_entry", text);
  return { id, path: recordPath("governing_entry", id), text, record_type: String(holder.data!.record_type) };
}
