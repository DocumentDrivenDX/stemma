import { canonical, checkShape, compareCodePoints, type Corpus, hidesGeometry, idOf, isObject, KINDS, parseJson, type Problem, RECORD_SCHEMA, recordPath } from "@stemma/records";
import { type Actor, InvalidInput } from "./operations.ts";
import type { RecordWrite } from "./capture.ts";
import { active } from "./checks/bibliography.ts";
import { sourceBinding } from "./checks/changed.ts";
import { HIDDEN_KEY, type Result } from "./report.ts";
import { grouped } from "./corpus-index.ts";

const NOT_DISMISSIBLE = new Set(["source.held", "record.valid", "build.uncommitted"]);
const dismissible = (found: Result): boolean => !NOT_DISMISSIBLE.has(found.check) && !(found.check === "source.pages" && found.reason_code === "not_held");

function bindingOf(corpus: Corpus, found: Result): Record<string, unknown> {
  if (found.sentence) {
    const source = found.source === undefined ? undefined : corpus.byId.get(found.source)?.data;
    return {
      sentence: { ...found.sentence },
      ...(source ? { source: { source: found.source!, record_sha256: sourceBinding(source) } } : {}),
    };
  }
  return found.item ? { item: { ...found.item } } : {};
}

const valueOf = (found: Result, name: string): string | undefined => found.evidence.find((e) => e.name === name)?.value;

function comparedOf(found: Result): Record<string, string> | undefined {
  const [cited, stored, profile] = [valueOf(found, "cited_text"), valueOf(found, "source_passage"), valueOf(found, "profile")];
  return (found.reason_code === "near_match" || found.reason_code === "layout_differs") && cited !== undefined && stored !== undefined && profile !== undefined
    ? { cited_text: cited, stored_text: stored, profile } : undefined;
}

const same = (a: unknown, b: unknown): boolean => canonical({ value: a ?? false }) === canonical({ value: b ?? false });

export function annotate(corpus: Corpus, results: Result[]): Result[] {
  const notes = [...active(corpus, "annotation")].sort((a, b) => (a.path < b.path ? -1 : 1));
  if (notes.length === 0) return results;
  const byFinding = grouped<unknown, (typeof notes)[number]>(notes, (f) => [f.data!.finding_key]);
  return results.map((found) => {
    if (found.outcome === "pass") return found;
    const named = byFinding.get(found.finding_key);
    if (!named) return found;
    const binding = bindingOf(corpus, found);
    const applying = named.flatMap((file) => {
      const note = file.data!;
      if (note.check !== found.check) return [];
      if (!["sentence", "source", "item"].every((name) => same(note[name], binding[name]))) return [];
      if (note.compared !== undefined) {
        const now = comparedOf(found);
        const then = isObject(note.compared) ? note.compared : {};
        if (!now || Object.entries(now).some(([k, v]) => then[k] !== v)) return [];
      }
      const by = isObject(note.written) && isObject(note.written.by) ? note.written.by : {};
      return [{ id: idOf(file)!, effect: String(note.effect), by: `${String(by.kind)} ${String(by.name)}`, person: by.kind === "person", reason: String(note.reason) }];
    });
    if (applying.length === 0) return found;
    const dismissed = dismissible(found) && applying.some((n) => n.effect === "dismiss" && n.person);
    return { ...found, annotations: applying.map(({ person: _p, ...n }) => n), open: found.open && !dismissed };
  });
}

export interface ListedAnnotation {
  id: string;
  file: string;
  effect: string;
  check: string;
  finding_key: string;
  by: string;
  reason: string;
  applies: boolean;
  not_applying?: "retired" | "no_finding" | "changed";
  finding_open?: boolean;
}

export interface AnnotationListing {
  items: ListedAnnotation[];
  not_listed: string[];
}

export function annotationListing(corpus: Corpus, results: Result[]): AnnotationListing {
  const found = new Map(results.filter((r) => r.outcome !== "pass").flatMap((r) => [r.finding_key, r[HIDDEN_KEY] ?? r.finding_key].map((key) => [key, r] as const)));
  const notListed = corpus.records
    .filter((f) => f.path.startsWith("records/annotations/") && (f.state !== "ok" || idOf(f) === undefined))
    .map((f) => f.path);
  const items = corpus.records.filter((f) => f.state === "ok" && f.data?.kind === "annotation" && idOf(f) !== undefined).map((file): ListedAnnotation => {
    const note = file.data!;
    const id = idOf(file)!;
    const result = found.get(String(note.finding_key));
    const applies = result?.annotations.some((a) => a.id === id) === true;
    const by = isObject(note.written) && isObject(note.written.by) ? note.written.by : {};
    return {
      id, file: file.path, effect: String(note.effect), check: String(note.check),
      finding_key: result?.withheld ? result.finding_key : String(note.finding_key),
      by: `${String(by.kind)} ${String(by.name)}`, reason: String(note.reason), applies,
      ...(applies ? { finding_open: result!.open }
        : { not_applying: note.retired !== undefined ? "retired" as const : result ? "changed" as const : "no_finding" as const }),
    };
  });
  return { items: items.sort((a, b) => compareCodePoints(a.id, b.id)), not_listed: notListed.sort(compareCodePoints) };
}

export interface AnnotationRequest {
  finding: string;
  effect: "explain" | "dismiss";
  reason: string;
  actor: Actor;
  now: Date;
  token: () => string;
}

export function planAnnotation(corpus: Corpus, results: Result[], request: AnnotationRequest): RecordWrite & { finding: Result } {
  const found = results.find((r) => r.finding_key === request.finding);
  if (!found || found.outcome === "pass") throw new InvalidInput("No finding of this project has that finding key. Take it from the report `check` writes.");
  if (request.reason.trim() === "") throw new InvalidInput("The reason is empty.");
  if (request.effect === "dismiss") {
    if (request.actor.kind !== "person") throw new InvalidInput("Only a person can dismiss a finding. A model or script records what it found with --effect explain, and the finding stays open.");
    if (!dismissible(found)) throw new InvalidInput(`${found.reason_code === "not_held" ? "A finding that a source's text is not here" : `A ${found.check} finding`} can be explained, not dismissed.`);
  }
  if (found.withheld) throw new InvalidInput("This finding rests on text that holds part of a restricted value, which is withheld, so no note can be bound to it. Take the value out of the file the restricted.leak finding names, then run `check` again.");
  const bound = found.item? corpus.byId.get(found.item.record)?.data : undefined;
  if (bound && hidesGeometry(bound)) {
    throw new InvalidInput(`This note would store a digest made from a restricted position that ${found.item!.record} holds in its file. Move the value out first with \`restricted mark ${found.item!.record} --class restricted --release withhold\`.`);
  }
  const id = `${KINDS.annotation!.prefix}${request.token()}`;
  const stamp ={ at: request.now.toISOString().replace(/\.\d+Z$/, "Z"), by: { ...request.actor } };
  const compared = comparedOf(found);
  const text = canonical({
    schema: RECORD_SCHEMA, id, kind: "annotation", created: stamp, effect: request.effect, check: found.check,
    finding_key: found.finding_key, ...bindingOf(corpus, found), ...(compared ? { compared } : {}), reason: request.reason, written: stamp,
  });
  const problems: Problem[] = [];
  checkShape("Annotation", parseJson(text).value, "", "annotation", problems, []);
  if (problems.length > 0) throw new InvalidInput(`These values do not make a valid annotation record (${problems.map((p) => `${p.code} at ${p.field}`).join(", ")}).`);
  return { id, path: recordPath("annotation", id), text, finding: found };
}
