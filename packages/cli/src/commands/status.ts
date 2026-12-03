// `status` (CONTRACT-002 B16; FR-110): the status of the passages and sources a
// script names, as versioned JSON. It writes nothing, and it exits 0 whenever it
// answers: what it finds is the answer, never the exit code.
import { InvalidInput, type PassageStatus, printable, type SourceStatus, statusReport } from "@stemma/core";
import { parseJson } from "@stemma/records";
import { emit, openCorpus, type Options, readInput, requireProject, usageError, VERSION } from "../context.ts";
import { type CommandGroup, STRING } from "./command.ts";

const PASSAGE = /^psg-/;

function listed(root: string, input: string): string[] {
  const read = readInput(root, input);
  let value: unknown;
  try {
    value = parseJson(read).value;
  } catch {
    value = undefined;
  }
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) {
    throw new InvalidInput("--input must hold a JSON array of passage IDs, source IDs, and citation keys, such as [\"psg-…\", \"src-…\", \"Key2024\"].");
  }
  return value as string[];
}

const checksLine = (p: Extract<PassageStatus, { found: "passage" }>): string =>
  `${p.outcome}${p.reason ? ` (${p.reason})` : ""}`;

function passageLines(p: PassageStatus): string[] {
  if (p.found !== "passage") return [`${printable(p.asked)}: ${p.found === "not_found" ? "no readable record has this ID" : "not a passage"}`];
  const c = p.capture;
  const review = p.person_review.reviewed === true ? "a person's review accepts it" : p.person_review.reviewed === null ? "whether a person's review accepts it could not be told" : "no person's review accepts it";
  return [
    `${p.id}${p.retired ? " [retired]" : ""}: ${checksLine(p)}`,
    `  source ${p.source?.id ?? "none"}${p.source?.citation_key ? ` (${printable(p.source.citation_key)})` : ""}; file ${c?.text ?? "none"}${c ? `, ${c.state}, captured ${c.captured_at ?? "at no recorded time"}` : ""}${c?.version ? `, version ${printable(c.version)}` : ""}`,
    `  recorded by ${p.recorded.by_kind ?? "?"}${p.recorded.by_name ? ` ${printable(p.recorded.by_name)}` : ""}; ${review}${p.newer_captures.length > 0 ? `; newer capture: ${p.newer_captures.map((n) => n.text).join(", ")}` : ""}`,
  ];
}

function sourceLines(s: SourceStatus): string[] {
  if (s.found === "several") return [`${printable(s.asked)}: held by several sources: ${s.ids.join(", ")}`];
  if (s.found !== "source") return [`${printable(s.asked)}: ${s.found === "not_found" ? "no source has this ID or key" : "not a source"}`];
  return [
    `${s.id}${s.citation_key ? ` (${printable(s.citation_key)})` : ""}${s.retired ? " [retired]" : ""}: ${s.captures.length} source file(s), latest ${s.latest_capture ?? "none"}; ${s.passages.length} passage(s)`,
  ];
}

export function status(options: Options, rest: string[]): number {
  const root = requireProject(options);
  const named = [...rest, ...(options.input === undefined ? [] : listed(root, options.input))];
  if (named.length === 0) throw usageError("status needs passage IDs, source IDs, or citation keys, as arguments or with --input.");
  const report = statusReport(openCorpus(root), {
    passages: named.filter((n) => PASSAGE.test(n)), sources: named.filter((n) => !PASSAGE.test(n)), version: VERSION,
  });
  emit(options, report, `${[
    `What follows is ${report.content_is}. --format json gives the stable form (schema_version ${report.schema_version}).`,
    ...report.passages.flatMap(passageLines),
    ...report.sources.flatMap(sourceLines),
    "A pass says the recorded words still stand at the passage's address in the source file held here, with its locator. It does not say the original is unchanged or that the passage supports a claim.",
  ].join("\n")}\n`);
  return 0;
}

export const group: CommandGroup = {
  name: "status",
  options: { input: STRING },
  usage: [
    "  status <passage id | source id | citation key>... [--input <file|->]",
    "             whether each passage still checks, what it rests on, and who recorded and reviewed it; writes nothing, exits 0",
  ],
  commands: {
    status: { options: ["input"], run: status },
  },
};
