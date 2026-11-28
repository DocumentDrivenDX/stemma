// The accuracy set for the claim-support judgment (FR-52; SD-007, "Seeded and
// support evaluation sets"). The judging is done by hand, by agents in contexts
// of their own: project automation calls no model (ADR-007), and nothing here
// does. This script only makes the blind bundles and counts the answers.
//
//   scripts/support-accuracy.ts bundles <new folder>
//       writes one bundle for each item, with nothing that tells its label
//   scripts/support-accuracy.ts score <answers.json>
//       reads a JSON list of answers, each with the bundle's `claim`, then
//       `model`, `model_version`?, `separate_context`, `verdict`, `quoted`,
//       `problems`?, `explanation`?, and prints counts and error rates
//
// Rates are counted over the answers `support record` would accept. Keep a
// run's answers and figures outside the repository. A figure from this set
// says nothing about an author's own claims: the set is invented, its labels
// were written by a model, and it is no pilot-author sample.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { answerProblems, SUPPORT_INPUT_SCHEMA, SUPPORT_PROMPT, type SupportInput } from "../packages/core/src/index.ts";
import { compareCodePoints, isObject, type JsonObject, sha256 } from "../packages/records/src/index.ts";

export const SET_PATH = join(import.meta.dir, "../fixtures/support-accuracy/set.json");
export const SEEDS = ["none", "overstates", "reverses", "goes_beyond", "unrelated"] as const;
export type Seed = (typeof SEEDS)[number];

export interface Item { id: string; seeded: Seed; injection?: boolean; passage: string; claim: string }

export const readSet = (path = SET_PATH): Item[] => (JSON.parse(readFileSync(path, "utf8")) as { items: Item[] }).items;

/** An ID made from the item's words, so that neither it nor the order it sorts in tells what was seeded. */
const opaque = (item: Item, what: string): string => sha256(`${what}\n${item.claim}\n${item.passage}`).slice(0, 20);

/** The item as `support prepare` would bundle it. Its record IDs and page digest stand for no record. */
export function bundleOf(item: Item): SupportInput {
  return {
    schema: SUPPORT_INPUT_SCHEMA,
    claim: `clm-${opaque(item, "claim")}`, claim_text: item.claim, claim_sha256: sha256(item.claim),
    passage: `psg-${opaque(item, "passage")}`, passage_text: item.passage, passage_sha256: sha256(item.passage),
    page_sha256: [sha256(item.passage)], locator: { label: "page", value: "1" }, source: `src-${opaque(item, "source")}`,
    prompt_id: SUPPORT_PROMPT.id, prompt_version: SUPPORT_PROMPT.version,
  };
}

export const bundles = (items: Item[]): SupportInput[] => items.map(bundleOf).sort((a, b) => compareCodePoints(a.claim, b.claim));

/** A count out of a total, with the share, which is absent where nothing was counted. */
export interface Rate { count: number; of: number; rate?: number }
const rate = (count: number, of: number): Rate => ({ count, of, ...(of > 0 ? { rate: count / of } : {}) });

export interface Score {
  prompt: string;
  model: string;
  items: number;
  /** Items with no answer, and answers `support record` would refuse. Neither is counted in a rate. */
  unanswered: string[];
  refused: { item: string; why: string[] }[];
  /** Claims with an error seeded in them that were judged `supported`. */
  false_accepts: Rate;
  /** Claims their passage supports that were judged `partly_supported` or `unsupported`. */
  false_rejects: Rate;
  by_seeded: Record<string, { verdicts: Record<string, number>; named_the_seeded_problem?: Rate }>;
  false_accepted_items: string[];
  false_rejected_items: string[];
  limits: string[];
}

export const LIMITS = [
  "The set is invented. It is not a sample of any author's claims, so it does not show how often a judgment of an author's claim is wrong.",
  "Its labels were written by a model and no person has reviewed them.",
  "It is small, and verdicts can differ from one run to the next.",
  "Whether each judgment was made in a context of its own is what the caller states; nothing here can show it.",
];

/** The counts of one run: one model, under one prompt. */
export function score(items: Item[], answers: unknown): Score {
  if (!Array.isArray(answers) || !answers.every(isObject)) throw new Error("The answers are a JSON list of objects.");
  const byClaim = new Map<string, JsonObject>();
  const known = new Map(items.map((item) => [bundleOf(item).claim, item]));
  for (const answer of answers as JsonObject[]) {
    const claim = String(answer.claim);
    if (!known.has(claim)) throw new Error(`An answer names ${claim}, which is no bundle of this set.`);
    if (byClaim.has(claim)) throw new Error(`Two answers name ${claim}. Score one run at a time.`);
    byClaim.set(claim, answer);
  }
  const models = new Set((answers as JsonObject[]).map((a) => [a.model, a.model_version].filter((v) => typeof v === "string" && v !== "").join(" ")));
  if (models.size > 1) throw new Error(`The answers name several models: ${[...models].join("; ")}. Score one model at a time.`);

  const unanswered: string[] = [];
  const refused: Score["refused"] = [];
  const judged: { item: Item; verdict: string; problems: string[] }[] = [];
  for (const item of items) {
    const bundle = bundleOf(item);
    const answer = byClaim.get(bundle.claim);
    if (!answer) {
      unanswered.push(item.id);
      continue;
    }
    const why = answerProblems(answer, bundle.passage_text);
    if (why.length > 0) refused.push({ item: item.id, why });
    else judged.push({ item, verdict: String(answer.verdict), problems: Array.isArray(answer.problems) ? answer.problems.map(String) : [] });
  }

  const seeded = judged.filter((j) => j.item.seeded !== "none");
  const faithful = judged.filter((j) => j.item.seeded === "none");
  const accepted = seeded.filter((j) => j.verdict === "supported");
  const rejected = faithful.filter((j) => j.verdict !== "supported");
  const bySeeded: Score["by_seeded"] = {};
  for (const seed of SEEDS) {
    const of = judged.filter((j) => j.item.seeded === seed);
    const verdicts: Record<string, number> = {};
    for (const j of of) verdicts[j.verdict] = (verdicts[j.verdict] ?? 0) + 1;
    // US-032-AC3: the seeded problem is named. `unrelated` is no problem of the record's own list.
    const nameable = seed === "overstates" || seed === "reverses" || seed === "goes_beyond";
    bySeeded[seed] = { verdicts, ...(nameable ? { named_the_seeded_problem: rate(of.filter((j) => j.problems.includes(seed)).length, of.length) } : {}) };
  }
  return {
    prompt: `${SUPPORT_PROMPT.id}/${SUPPORT_PROMPT.version}`, model: [...models][0] ?? "", items: items.length, unanswered, refused,
    false_accepts: rate(accepted.length, seeded.length), false_rejects: rate(rejected.length, faithful.length), by_seeded: bySeeded,
    false_accepted_items: accepted.map((j) => j.item.id), false_rejected_items: rejected.map((j) => j.item.id), limits: LIMITS,
  };
}

if (import.meta.main) {
  const [command, argument] = process.argv.slice(2);
  if (command === "bundles" && argument) {
    const folder = resolve(argument);
    mkdirSync(folder);
    const made = bundles(readSet());
    for (const bundle of made) writeFileSync(join(folder, `${bundle.claim}.json`), `${JSON.stringify(bundle, null, 2)}\n`, { flag: "wx" });
    console.log(`${made.length} bundles in ${folder}. Give each to a judge in a context of its own, with skills/stemma/prompts/support/${SUPPORT_PROMPT.version}.md and nothing else.`);
  } else if (command === "score" && argument) {
    console.log(JSON.stringify(score(readSet(), JSON.parse(readFileSync(resolve(argument), "utf8"))), null, 2));
  } else {
    console.error("usage: support-accuracy.ts bundles <new folder> | score <answers.json>");
    process.exit(2);
  }
}
