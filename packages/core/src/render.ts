// The plain-language text form of a report. One cause is shown once with the
// items it affects (CONTRACT-002 C).
import { compareCodePoints } from "@stemma/records";
import { CHECK_DESCRIPTIONS } from "./checks/not-run.ts";
import { RETIRED_VERDICT } from "./checks/support.ts";
import { LEFT_OUT_WORDS, type LeftOutRule } from "./checks/identifier-numbers.ts";
import { type Coverage, coverageWords } from "./verification.ts";
import type { Result, ReportBody } from "./report.ts";
import { renderOpenTakeover, whereToStart } from "./render-takeover.ts";
export { renderTakeover, renderTakeoverAgain } from "./render-takeover.ts";

export function groupResults(results: Result[]): Result[][] {
  const groups = new Map<string, Result[]>();
  for (const result of results) {
    // Entries listed and never cited share one cause, whichever works they are, apart from those with other advice.
    const advice = result.check === "bib.uncited" ? result.suggestions.join(" ") : "";
    const key = result.check === "bib.uncited" ? undefined : result.evidence.find((e) => e.name === "key" || e.name === "points_at");
    // Findings share a cause when the same check fails for the same reason on the same thing.
    const cause = [result.check, result.reason_code ?? "", key?.value ?? "", advice].join("\u0000");
    groups.set(cause, [...(groups.get(cause) ?? []), result]);
  }
  return [...groups.values()];
}

/** Keeps untrusted text on one line and free of terminal control characters. */
export const printable = (text: string): string =>
  // A line or page break inside quoted text is shown as a mark, and a soft hyphen as one too.
  text.replace(/\r?\n|\f/g, " \u23ce ").replace(/\u00ad/g, "\u00ac").replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, "?");

const noteLines = (result: Result): string[] => result.annotations.map((note) =>
  `       ${note.effect === "dismiss" ? "dismissed" : "explained"} by ${printable(note.by)} (${note.id}): ${printable(note.reason)}`);

export function renderFindings(results: Result[]): string[] {
  const lines: string[] = [];
  groupResults(results.filter((r) => r.open)).forEach((group, i) => {
    const first = group[0]!;
    const verdict = first.outcome === "fail" ? "PROBLEM" : "COULD NOT CHECK";
    const places = group.length === 1 ? "" : `, ${group.length} places`;
    lines.push("", `${i + 1}. ${verdict}: ${first.message}  [${first.check}${places}]`, `   Why it matters: ${first.why}`);
    for (const suggestion of first.suggestions) lines.push(`   What to do: ${suggestion}`);
    for (const item of group) {
      lines.push(`   - ${printable(item.subject)}`);
      for (const e of item.evidence) lines.push(`       ${e.name.replaceAll("_", " ")}: ${printable(e.value)}`);
      // A note explains a finding and leaves it open.
      if (item.annotations.length > 0) lines.push(`       finding key: ${item.finding_key}`, ...noteLines(item));
    }
  });
  return lines;
}

/** What a passing quotation check cannot show: a word joined at a line end can hide a hyphen that belongs to it. */
function quotationNotes(results: Result[]): string[] {
  const joined = results.filter((r) => r.check === "quote.present" && r.outcome === "pass")
    .flatMap((r) => r.evidence.filter((e) => e.name === "joined_at_line_end").map((e) => `   - ${printable(r.subject)}: ${printable(e.value)}`));
  return joined.length === 0 ? [] : [
    "", "For information, not a finding: these quotations matched after joining a word the source text splits at a line end.",
    "If the hyphen belongs to the word, the quotation should keep it: look at the page.", ...joined];
}

/** Review coverage and what comparisons found, with both readings. These are figures, not findings. */
export function renderCoverage(body: { verification: Coverage[] }, most = 3): string[] {
  const lines: string[] = [];
  for (const c of body.verification) {
    lines.push(`   - ${c.directory} (${c.method}): ${coverageWords(c)}`);
    for (const run of c.runs.filter((r) => r.current && r.differing_parts > 0)) {
      lines.push(`       compared with ${printable(run.against)}${run.independent ? "" : " (not independent of the conversion)"}: ${(run.agreement_permille / 10).toFixed(1)}% of words agree`);
      for (const d of run.disagreements.slice(0, most)) {
        lines.push(`         index ${d.index}: here "${printable(d.reading)}" / there "${printable(d.other)}"`);
      }
      if (run.disagreements.length > most) lines.push(`         and more: see \`coverage ${c.text}\``);
    }
  }
  return lines;
}

/**
 * What was corroborated by other means, what was not covered, and what was seen
 * in an original, each line with the sources it is about. None of it is a finding.
 */
function coverageSummary(results: Result[]): string[] {
  const lines = new Map<string, Set<string>>();
  for (const result of results.filter((r) => !r.open && r.confirmed_by === undefined)) {
    const about = result.evidence.find((e) => e.name === "key")?.value ?? result.subject;
    for (const e of result.evidence.filter((x) => x.name === "coverage")) {
      lines.set(e.value, (lines.get(e.value) ?? new Set()).add(about));
    }
  }
  if (lines.size === 0) return [];
  return ["", "Coverage, for information: what was covered by other means or not covered. Nothing here is a problem or needs doing.",
    ...[...lines].sort(([a], [b]) => compareCodePoints(a, b)).map(([line, about]) => `   - ${printable(line)}: ${[...about].sort().map(printable).join(", ")}`)];
}

/**
 * A verdict against a claim that was retired while the claim and passage it
 * judged are unchanged. It no longer counts, so it is said wherever the result
 * came out, a pass included: running a judge again is not a way to hide one.
 */
function retiredVerdicts(results: Result[]): string[] {
  const lines = results.flatMap((r) => r.evidence.filter((e) => e.name === RETIRED_VERDICT).map((e) => `   - ${printable(r.subject)}: ${printable(e.value)}`));
  return lines.length === 0 ? [] : [
    "", "For information, not a finding: these model judgments against a claim were retired, and the claim and passage they judged are unchanged.",
    ...lines];
}

/**
 * What a clean label says nothing about, as far as claim support goes: claims
 * whose support was not looked for, and passes that rest on a model's judgment.
 */
function supportLimits(results: Result[]): string[] {
  const support = results.filter((r) => r.check === "support.current");
  const uncited = support.filter((r) => r.reason_code === "not_cited").length;
  const judged = support.filter((r) => r.outcome === "pass").length;
  return [
    ...(uncited === 0 ? [] : [uncited === 1
      ? "1 claim is linked to no citation, so its support was not looked for."
      : `${uncited} claims are linked to no citation, so their support was not looked for.`]),
    ...(judged === 0 ? [] : [judged === 1
      ? "1 claim and passage pair passes only on a recorded model judgment, not verification."
      : `${judged} claim and passage pairs pass only on a recorded model judgment, not verification.`]),
  ];
}

/** Which manuscript files no check read, said before the findings so that it cannot be missed among them. */
function notRead(results: Result[]): string[] {
  const files = new Map<string, string>();
  for (const r of results) {
    if (r.check !== "record.valid" || !r.reason_code?.startsWith("manuscript_")) continue;
    const said = r.evidence.find((e) => e.name === "problem" || e.name === "coverage")?.value ?? r.reason_code;
    files.set(r.subject, said);
  }
  if (files.size === 0) return [];
  const instead = results.flatMap((r) => r.evidence.filter((e) => e.name === "checked_instead").map((e) => e.value))[0];
  return ["", `MANUSCRIPT FILES NOT READ: ${files.size}. Nothing written in them was checked.`,
    ...[...files].sort(([a], [b]) => compareCodePoints(a, b)).map(([path, why]) => `   - ${printable(path)}: ${printable(why)}`),
    ...(instead ? [`   Instead: ${instead}. These files stop no other check.`] : [])];
}

/** How many works or places a line of the summary names. */
const EXAMPLES = 5;

/**
 * Each check with what is open under it: one entry for each reason, however many
 * works it touches, with the first finding's words as the example.
 */
export function renderByCheck(results: Result[]): string[] {
  const checks = new Map<string, Map<string, Result[]>>();
  for (const result of results.filter((r) => r.open)) {
    const reasons = checks.get(result.check) ?? new Map<string, Result[]>();
    // Listed and never cited takes other advice where takeover left a mention as text, as in `groupResults`.
    const advice = result.check === "bib.uncited" ? result.suggestions.join(" ") : "";
    const reason = `${result.outcome}\u0000${result.reason_code ?? ""}\u0000${advice}`;
    const held = reasons.get(reason);
    if (held) held.push(result);
    else reasons.set(reason, [result]);
    checks.set(result.check, reasons);
  }
  const size = (reasons: Map<string, Result[]>) => [...reasons.values()].reduce((n, list) => n + list.length, 0);
  const lines = ["", "OPEN FINDINGS BY CHECK, the largest first. `check --only <check>` shows each of one check's findings with its evidence."];
  for (const [check, reasons] of [...checks].sort(([a, x], [b, y]) => size(y) - size(x) || compareCodePoints(a, b))) {
    lines.push("", `[${check}] ${size(reasons)} open`);
    for (const list of [...reasons.values()].sort((a, b) => b.length - a.length)) {
      const first = list[0]!;
      const about = [...new Set(list.map((r) => r.evidence.find((e) => e.name === "key")?.value ?? r.subject))];
      const more = about.length - EXAMPLES;
      lines.push(`   ${first.outcome === "fail" ? "PROBLEM" : "COULD NOT CHECK"}, ${list.length} place(s)${first.reason_code ? ` (${first.reason_code})` : ""}: ${first.message}`,
        `     Why it matters: ${first.why}`,
        ...first.suggestions.map((suggestion) => `     What to do: ${suggestion}`),
        `     For: ${about.slice(0, EXAMPLES).map(printable).join(", ")}${more > 0 ? `, and ${more} more` : ""}`);
    }
  }
  return lines;
}

export interface ReportView {
  /** Counts and one entry for each check and reason, in place of every finding and the informational lists. */
  summary?: boolean;
  /** One check's findings alone, each with its evidence. */
  only?: string;
}

export function renderReport(body: ReportBody, view: ReportView = {}): string {
  const { summary } = body;
  const lines: string[] = [];
  if (body.label === "checked_clean") {
    lines.push(
      "CHECKED CLEAN: the checks found nothing open.",
      "This does not mean that the book is correct. It covers only what is in these project files.",
      ...supportLimits(body.results));
  } else {
    // The headline counts what is open; a confirmed result is listed apart.
    const open = (outcome: string) => body.results.filter((r) => r.open && r.outcome === outcome).length;
    const parts = [
      `${open("fail")} problem(s)`,
      `${open("unverifiable")} could not be checked`,
      `${summary.not_implemented} kind(s) of check this version does not run`,
    ];
    lines.push(`OPEN FINDINGS: ${parts.join(", ")}. Nothing is blocked.`);
  }
  lines.push(`Checked the whole project: ${summary.pass} result(s) passed.`);
  if (body.build) {
    lines.push("", "About this PDF, for information. The checked-clean label covers the checks only, not how the pages look.");
    for (const note of body.build.notes) lines.push(`   - ${printable(note)}`);
  }
  lines.push(...notRead(body.results));
  if (view.only !== undefined) {
    const chosen = body.results.filter((r) => r.check === view.only);
    const found = renderFindings(chosen);
    // A mistyped name must not read as a check with nothing open.
    const ran = [...new Set(body.results.map((r) => r.check))].sort(compareCodePoints);
    if (!ran.includes(view.only)) {
      lines.push("", `NO CHECK NAMED ${printable(view.only)} HAS A RESULT HERE, so this says nothing about it. Checks with results: ${ran.join(", ")}.`);
    } else {
      lines.push("", `Only [${view.only}] is shown below; the counts above cover every check.`,
        ...(found.length > 0 ? found : ["", "Nothing is open under this check."]));
    }
    return `${lines.join("\n")}\n`;
  }
  if (view.summary) {
    lines.push(...renderByCheck(body.results), ...retiredVerdicts(body.results));
    // What takeover could not read is in no finding, and some of its advice depends on it.
    if (body.takeover) lines.push(...renderOpenTakeover(body.takeover));
    if (body.not_run.length > 0) {
      lines.push("", `NOT CHECKED: this version does not run these, so the project is not called checked clean: ${body.not_run.map((e) => e.check).join(", ")}.`);
    }
    lines.push("", "This is the summary. `check --full` prints every finding with its evidence, with what is given for information: coverage, reviews, and what was left out.");
    return `${lines.join("\n")}\n`;
  }
  // A taken-over project starts with many findings, so its causes are listed first.
  if (body.takeover) lines.push(...whereToStart(body));
  lines.push(...renderFindings(body.results));
  lines.push(...coverageSummary(body.results));
  lines.push(...quotationNotes(body.results));
  lines.push(...retiredVerdicts(body.results));
  const dismissed = body.results.filter((r) => !r.open && r.annotations.some((a) => a.effect === "dismiss"));
  if (dismissed.length > 0) {
    lines.push("", "For information: a person dismissed these findings. The check still finds what it found.");
    for (const r of dismissed) lines.push(`   - ${printable(r.subject)} [${r.check}] ${r.message}`, ...noteLines(r));
  }
  if (body.takeover) lines.push(...renderOpenTakeover(body.takeover));
  const confirmed = body.results.filter((r) => r.confirmed_by !== undefined);
  if (confirmed.length > 0) {
    lines.push("", "For information: a person recorded what they saw for these details, which nothing else here shows. They are confirmed by the author, not verified.");
    for (const r of confirmed) lines.push(`   - ${r.subject} [${r.check}] review ${r.confirmed_by}`);
  }
  if (body.verification.length > 0) {
    lines.push("", "For information, not findings: what has been compared with and reviewed for each source file.", ...renderCoverage(body));
  }
  const missing = body.not_run;
  if (missing.length > 0) {
    lines.push(
      "", "NOT CHECKED: this version does not run these, so the project is not called checked clean.",
      "Why it matters: a mistake of one of these kinds would go unnoticed. What to do: check them by hand where they matter.");
    for (const entry of missing) lines.push(`   - ${CHECK_DESCRIPTIONS[entry.check]}  [${entry.check}]`);
  }
  const marked = body.not_quotes ?? [];
  if (marked.length > 0) {
    lines.push("", `For information, not a finding: ${marked.length} passage(s) marked .not-quote were not read as quotations, so nothing compared their words with a source.`);
    for (const place of marked) lines.push(`   - ${printable(place.path)}, line ${place.line}, column ${place.column}`);
  }
  const leftOut = body.numbers_left_out ?? [];
  if (leftOut.length > 0) {
    lines.push("", `For information, not a finding: number.present did not look for ${leftOut.length} number(s) in citing sentences, because each is marked as a version, a section or standard number, or another identifier. Check one by hand if it is really a figure.`);
    for (const rule of Object.keys(LEFT_OUT_WORDS) as LeftOutRule[]) {
      const under = leftOut.filter((n) => n.rule === rule);
      if (under.length === 0) continue;
      lines.push(`   Left out because ${LEFT_OUT_WORDS[rule]}:`);
      for (const n of under) lines.push(`   - ${printable(n.number)}  (${printable(n.where)})`);
    }
  }
  if (body.unreviewed.length > 0) {
    lines.push("", `For information, not a finding: ${body.unreviewed.length} cited item(s) are unreviewed or not admitted.`);
    for (const item of body.unreviewed) lines.push(`   - ${item.record} (${item.reason.replace("_", " ")})`);
  }
  return `${lines.join("\n")}\n`;
}
