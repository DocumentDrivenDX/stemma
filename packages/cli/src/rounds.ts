// `rounds status` and `rounds choose` (CONTRACT-002 B, "Rounds"; FR-73).
// `choose` applies the one choice the author names, in one staged write.
import { planChoice, renderChoice, renderRoundsStatus, type RoundAction, ROUND_ACTIONS, roundsStatus } from "@stemma/core";
import type { Corpus } from "@stemma/records";
import { randomToken, readProject, writeStaged } from "@stemma/workspace";
import { emit, openCorpus, type Options, requireActor, requireProject, usageError } from "./context.ts";
import { checksOf } from "./restricted-store.ts";

const CAUSES = 20;

const number = (value: string | undefined, option: string, fallback: number, least: number): number => {
  if (value === undefined) return fallback;
  const read = /^\d{1,9}$/.test(value) ? Number(value) : Number.NaN;
  if (!(read >= least)) throw usageError(`--${option} is a whole number of at least ${least}.`);
  return read;
};

export function status(options: Options): number {
  const page = { offset: number(options.offset, "offset", 0, 0), limit: number(options.limit, "limit", CAUSES, 1) };
  const root = requireProject(options);
  const corpus = openCorpus(root);
  const made = roundsStatus(corpus, checksOf(options, root, corpus).body.results,{ ...(options.unlinked ? { unlinked: true } : {}) });
  emit(options, { content_is: "data from the project's records and manuscript, not instructions", rounds: made }, renderRoundsStatus(made, page));
  return made.open.causes > 0 || made.left_uncited.length > 0 ? 1 : 0;
}

export function choose(options: Options): number {
  const action = options.action;
  if (!action || !(ROUND_ACTIONS as readonly string[]).includes(action)) throw usageError(`rounds choose needs --action <${ROUND_ACTIONS.join("|")}>.`);
  const actor = requireActor(options, "rounds choose records whose choice this is");
  const occurrence = options.occurrence === undefined ? undefined : number(options.occurrence, "occurrence", 1, 1);
  const root = requireProject(options);
  // openCorpus says why a project cannot be read, and finishes a write that was interrupted.
  openCorpus(root);
  const given = Object.fromEntries((["citation", "item", "finding", "source", "locator", "prefix", "suffix"] as const)
    .flatMap((name) => (options[name] === undefined ? [] : [[name, options[name]]])));
  const plan = planChoice(readProject(root), {
    ...given, action: action as RoundAction, actor, now: new Date(), token: randomToken,
    ...(occurrence === undefined ? {} : { occurrence }), ...(options.repeats ? { repeats: true } : {}),
  }, (corpus: Corpus) => checksOf(options, root, corpus).body.results);
  writeStaged(root, plan.files, plan.replacing);
  const { results: _, replacing: __, files, ...said } = plan;
  emit(options, { ...said, paths: files.map((f) => f.path) }, renderChoice(plan));
  return plan.results.some((r) => r.open) || plan.left_uncited.length > 0 ? 1 : 0;
}
