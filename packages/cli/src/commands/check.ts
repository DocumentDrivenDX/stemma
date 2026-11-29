// `check`. `ingest` ends with it too.
import { join } from "node:path";
import { type CheckReport, renderReport } from "@stemma/core";
import { canonical } from "@stemma/records";
import { writeProjectFile } from "@stemma/workspace";
import { CommandError, emit, openCorpus, type Options, requireProject, usageError } from "../context.ts";
import { checksOf } from "../restricted-store.ts";
import { type CommandGroup, FLAG, STRING } from "./command.ts";

const REPORT_PATH = ".stemma/reports/check.json";

/** Past this many lines, nobody reads the findings through, so the summary by check is printed instead. */
const LINES_BEFORE_SUMMARY = 600;

function textOf(body: CheckReport["body"], options: Options): string {
  if (options.only !== undefined) return renderReport(body, { only: options.only });
  if (options.summary) return renderReport(body, { summary: true });
  const whole = renderReport(body);
  const lines = whole.split("\n").length;
  if (options.full || lines <= LINES_BEFORE_SUMMARY) return whole;
  return `${renderReport(body, { summary: true })}Printed in full, this report would run to ${lines} lines.\n`;
}

export function check(options: Options): number {
  if (options.changed && options.all) throw usageError("Use --changed or --all, not both.");
  if ([options.only !== undefined, options.summary, options.full].filter(Boolean).length > 1) throw usageError("Use one of --summary, --full, and --only.");
  const started = new Date();
  const root = requireProject(options);
  // openCorpus says why a project cannot be read, before anything is checked.
  const { body, errors } = checksOf(options, root, openCorpus(root));
  const report: CheckReport = {
    schema: "stemma.check-report/0",
    body,
    run: { started: started.toISOString(), duration_ms: Date.now() - started.getTime(), platform: `${process.platform}-${process.arch}` },
  };
  try {
    writeProjectFile(root, REPORT_PATH, canonical(report));
  } catch {
    throw new CommandError(70, "report_not_written", "The report could not be written, so this run does not count.", [REPORT_PATH]);
  }
  const widened = options.all ? "" : "The whole project is checked each time.\n";
  emit(options, report, `${textOf(body, options)}\n${widened}Full report: ${join(root, REPORT_PATH)}\n`);
  if (errors.length > 0) {
    process.stderr.write(`A check failed to run. This is a Stemma defect and no result may be read as a pass.\n${errors.join("\n")}\n`);
    return 70;
  }
  // The report is written, but part of the manuscript could not be read (CONTRACT-006, Error Semantics).
  if (body.results.some((r) => r.check === "record.valid" && r.outcome === "unverifiable" && r.open && r.reason_code?.startsWith("manuscript_"))) return 3;
  return body.label === "checked_clean" ? 0 : 1;
}

export const group: CommandGroup = {
  name: "check",
  options: { changed: FLAG, all: FLAG, summary: FLAG, full: FLAG, only: STRING },
  usage: [
    "  check [--changed | --all] [--summary | --full | --only <check>]   a very long report is printed as a summary by check",
  ],
  commands: {
    check: { options: ["changed", "all", "summary", "full", "only"], args: 0, run: check },
  },
};
