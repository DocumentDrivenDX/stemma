// review.listed (CONTRACT-001 G, "Reviewers"; CONTRACT-002 C): when stemma.json
// lists the project's reviewers, each person a record in effect names who is
// not on the list. A report only: nothing is refused, and no review mark or
// count of what is unreviewed reads the list.
import { compareCodePoints, type Corpus, idOf, isObject, isRetired, KIND_TYPES, type LoadedFile, TYPES } from "@stemma/records";
import { result } from "../findings.ts";
import type { Result } from "../report.ts";

/** The reviewers stemma.json lists, or undefined when it sets none. */
export function listedReviewers(corpus: Corpus): Set<string> | undefined {
  const list = corpus.settings.data?.reviewers;
  return Array.isArray(list) ? new Set(list.filter((name): name is string => typeof name === "string")) : undefined;
}

/**
 * Where a record names a person actor, by the record schema: each field whose
 * type is Actor, followed through the nested types that lead to one. Data that
 * only looks like an actor, such as preserved legacy data, is not read.
 */
export function personActors(value: unknown, type: string, path = ""): { field: string; name: string }[] {
  const fields = TYPES[type];
  if (!fields || !isObject(value)) return [];
  if (type === "Actor") return value.kind === "person" && typeof value.name === "string" ? [{ field: path, name: value.name }] : [];
  return Object.entries(fields).flatMap(([name, spec]) => {
    if (typeof spec.type === "string" || value[name] === undefined) return [];
    const inner = spec.type.value;
    const at = path === "" ? name : `${path}.${name}`;
    return Array.isArray(value[name])
      ? (value[name] as unknown[]).flatMap((v, i) => personActors(v, inner, `${at}[${i}]`))
      : personActors(value[name], inner, at);
  });
}

/** One result for each record in effect and each person it names: a pass for a listed name. Nothing without a list. */
export function reviewerResults(corpus: Corpus): Result[] {
  const listed = listedReviewers(corpus);
  if (!listed) return [];
  return corpus.records
    .filter((f): f is LoadedFile & { data: NonNullable<LoadedFile["data"]> } => f.state === "ok" && f.data !== undefined && !isRetired(f.data))
    .flatMap((file) => {
      const type = KIND_TYPES[String(file.data.kind)];
      if (!type) return [];
      const byName = new Map<string, string[]>();
      for (const { field, name } of personActors(file.data, type)) byName.set(name, [...(byName.get(name) ?? []), field]);
      return [...byName].sort(([a], [b]) => compareCodePoints(a, b)).map(([name, fields]) => {
        const off = !listed.has(name);
        return result({
          check: "review.listed", outcome: off ? "fail" : "pass", ...(off ? { reason: "not_listed" } : {}),
          subject: file.path, locus: `person:${name}`,
          evidence: [
            { name: "record", class: "location", value: idOf(file) ?? file.path },
            { name: "person", class: "metadata", value: name },
            { name: "fields", class: "location", value: fields.join(", ") },
          ],
        });
      });
    });
}
