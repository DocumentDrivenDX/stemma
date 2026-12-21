// Citations and the research report (CONTRACT-002 B, CONTRACT-006 I): formatted
// by citeproc-js with the pinned Chicago style, and typeset by the pinned Typst.
import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { CITEPROC_VERSION, type CiteItem, formatCitations, LOCALE, problemWords, STYLE, technicalWords } from "@stemma/cite";
import { InvalidInput, runChecks } from "@stemma/core";
import { storeForChecks } from "./restricted-store.ts";
import { buildReport, compileTypst, evidenceLedger, ledgerWords, obtainTypst, ReportError, type ReportSpec, TYPST_VERSION } from "@stemma/publish";
import { typstFailure } from "./chapter-build.ts";
import { isObject, sha256 } from "@stemma/records";
import { projectRelative, safeTarget, UnsafePath } from "@stemma/workspace";
import { CommandError, emit, openCorpus, type Options, requireProject, tools, usageError } from "./context.ts";

/**
 * Writes `content` to a new temporary file in the same folder as `target`,
 * opened with `wx`, then renames it over `target` so an existing hard link or
 * a link planted after `safeTarget` is replaced instead of written through.
 */
function writeByRename(target: string, content: string | Uint8Array): void {
  const temporary = `${target}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    writeFileSync(temporary, content, { flag: "wx" });
    renameSync(temporary, target);
  } finally {
    rmSync(temporary, { force: true });
  }
}

const readJson = (path: string, what: string): unknown => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new InvalidInput(`${what} cannot be read as JSON.`);
  }
};

/** `cite format`: notes in order, then the bibliography, from a list of clusters. */
export function citeFormat(options: Options): number {
  if (!options.input) throw usageError('cite format needs --input <file> (or - for standard input): {"notes": [[{"key": "…", "locator": "…"}], …]}.');
  const root = requireProject(options);
  const input = readJson(options.input === "-" ? "/dev/stdin" : resolve(root, options.input), "The input");
  const notes = isObject(input) && Array.isArray(input.notes) ? input.notes : undefined;
  const clusters = notes?.map((n) => (Array.isArray(n) ? n.filter(isObject).map((i): CiteItem => {
    if (typeof i.key !== "string") throw new InvalidInput("Every item needs a key.");
    return { key: i.key, ...(typeof i.locator === "string" ? { locator: i.locator, label: typeof i.label === "string" ? i.label : "page" } : {}) };
  }) : []));
  if (!clusters) throw new InvalidInput('The input is {"notes": [[{"key": "…", "locator": "…"}], …]}: one list of items for each note.');
  const made = formatCitations(openCorpus(root), clusters.map((items, i) => ({ note: i + 1, items })));
  const text = [
    ...made.citations.map((n, i) => `${i + 1}. ${n}`), "", "Bibliography", ...made.bibliography, "",
    ...made.problems.map((p) => `cite.format: note ${p.note}: ${problemWords(p)}${p.problem === "no_source" ? "; the note shows it marked" : ""}`),
    ...(Object.keys(made.technical).length > 0 ? [technicalWords(Object.keys(made.technical).length)] : []),
    `Formatted by citeproc-js ${CITEPROC_VERSION} with ${STYLE.title} (${STYLE.file}, ${STYLE.commit.slice(0, 12)}) and ${LOCALE.file}.`,
  ].join("\n");
  emit(options, { notes: made.citations, bibliography: made.bibliography, problems: made.problems, citeproc: CITEPROC_VERSION, style: STYLE, locale: LOCALE }, `${text}\n`);
  return made.problems.length > 0 ? 1 : 0;
}

/** `build report [<dir>]`: the report in <dir> (default `report`) rebuilt, checked, or typeset. */
export async function buildReportCommand(options: Options, dir: string | undefined): Promise<number> {
  const root = requireProject(options);
  const rel = projectRelative(root, dir ?? "report");
  const base = join(root, rel);
  // CONTRACT-006 I: every step from the project root down to the report folder
  // is lstat'd before anything below it is read. A linked report folder, or a
  // linked parent of one, would be followed by every read below, and the
  // template named in report.json would then come from outside the project.
  const folder = rel.split("/").filter((segment) => segment !== "" && segment !== ".");
  for (let i = 1; i <= folder.length; i++) {
    const part = folder.slice(0, i).join("/");
    let step;
    try {
      step = lstatSync(join(root, part));
    } catch {
      throw new InvalidInput(`${rel}/report.json does not exist.`);
    }
    if (!step.isDirectory()) {
      throw new InvalidInput(`${part} is not a plain directory inside the project, so the path to ${rel} leaves the project at ${part}; nothing below it is read.`);
    }
  }
  const specPath = join(base, "report.json");
  if (!existsSync(specPath)) throw new InvalidInput(`${rel}/report.json does not exist.`);
  const spec = readJson(specPath, `${rel}/report.json`) as ReportSpec;
  if (!isObject(spec) || typeof spec.manuscript !== "string" || !Array.isArray(spec.quotations)) {
    throw new InvalidInput(`${rel}/report.json needs "manuscript" (a file name) and "quotations" (a list).`);
  }
  const corpus = openCorpus(root);
  const settings = corpus.settings.data!;
  const include = Array.isArray(settings.bibliography_include) ? settings.bibliography_include.map(String) : [];
  // CONTRACT-006 I: "manuscript" is the template's file name. It is read only
  // inside the report folder and never through a link, as readReport applies for
  // the explorer (CONTRACT-005 L): every parent a plain directory, the template
  // itself a plain file.
  const name = spec.manuscript;
  const segments = name.split("/");
  const templatePath = join(base, ...segments);
  const confined = !name.includes("\\") && !name.includes("\0") && !/^[A-Za-z]:/.test(name)
    && !segments.some((segment) => segment === "" || segment === "." || segment === "..");
  const parentsPlain = confined && segments.slice(0, -1).every((_, i) => {
    try {
      return lstatSync(join(base, ...segments.slice(0, i + 1))).isDirectory();
    } catch {
      return false;
    }
  });
  let templateStat;
  try {
    templateStat = lstatSync(templatePath);
  } catch {
    // Missing, or not readable: refused below.
  }
  if (!confined || !parentsPlain || !templateStat?.isFile()) {
    throw new InvalidInput(`The template that ${rel}/report.json names, "${name}", is not a plain file inside ${rel}/, so it is not read.`);
  }
  const template = readFileSync(templatePath, "utf8");
  let built;
  try {
    built = buildReport(corpus, spec, template, include);
  } catch (error) {
    if (error instanceof ReportError) {
      const told = options.check ? " Whether the report's files are current cannot be told." : "";
      throw new CommandError(5, "report_input", `The report was not built: ${error.message}. Nothing was written.${told}`, [rel]);
    }
    throw error;
  }
  const problems = [...built.problems.map((p) => `cite.format: ${p}`), ...built.layout.map((p) => `quotation layout: ${p}`)];
  const restricted = storeForChecks(options, root, corpus);
  const checks = runChecks(corpus, tools(), restricted).body;
  const ledger = evidenceLedger({
    corpus, spec, assembly: built.assembly, quotations: built.quotations,
    outputs: { "report.md": built.files["report.md"]!, "report.typ": built.files["report.typ"]! },
    inputs: { spec_sha256: sha256(readFileSync(specPath)), template_sha256: sha256(template) },
    checks,
  });
  // Said on screen of any output that could give a restricted site away (CONTRACT-002 E).
  const risks = checks.results.filter((r) => r.open && (r.check === "restricted.leak" || r.check === "coordinate.stray"));
  const disclosure = risks.length === 0 ? [] : [`WARNING: ${risks.length} open restricted.leak or coordinate.stray finding(s). This output can disclose a restricted site's position. \`check\` gives each place, and \`scan release\` searches the outputs.`];
  // Without the store, what the ledger counts differs from where the store is.
  const noStore = checks.results.some((r) => r.check === "restricted.leak" && r.reason_code === "store_absent");
  built.files["evidence.json"] = ledger;
  const uncompared = [...built.quotations.values()].filter((q) => q.uncompared).map((q) => q.id);
  const notCompared = uncompared.length === 0 ? [] : [
    `Not compared with source text: ${uncompared.length} of ${built.quotations.size} quotations, from works whose text is not held here, as \`check\` explains. They were copied from their passage records, so a change to one of those records would not be caught here.`,
  ];
  if (options.check) {
    // The ledger records the checks as run on this copy, which differ where text
    // is not held, so it is then not a file this copy can compare.
    const allCompared = uncompared.length === 0 && !noStore;
    const compared = Object.keys(built.files).filter((name) => allCompared || name !== "evidence.json");
    const stale = compared.filter((name) => !existsSync(join(base, name)) || readFileSync(join(base, name), "utf8") !== built.files[name]);
    const ledgerNote = allCompared ? [] : [`Not compared: ${rel}/evidence.json, which records what the checks found where it was built${noStore ? ", and the restricted store is not here" : ""}.`];
    const after = [...notCompared, ...ledgerNote, ...disclosure, ...problems].map((line) => `${line}\n`).join("");
    if (stale.length > 0) {
      emit(options, { stale, uncompared, problems }, `Out of date: ${stale.map((n) => `${rel}/${n}`).join(", ")}. Run build report ${rel} to rebuild.\n${after}`);
      return 1;
    }
    emit(options, { stale, notes: built.notes.length, uncompared, problems }, `${compared.map((n) => `${rel}/${n}`).join(", ")} are current: ${built.notes.length} notes.\n${after}`);
    return problems.length > 0 ? 1 : 0;
  }
  // Wherever this command writes, the path has to stay inside the project, which
  // safeTarget refuses when the report folder is a link out of it. Every target is
  // settled before the first byte goes down, so a refused run writes nothing, and
  // every file is written to a new temporary file in the same folder and renamed
  // over the target so hard links and late links are never written through.
  const written = new Map([...Object.keys(built.files), "build/notes.json", ...(options.pdf ? ["report.pdf"] : [])]
    .map((name) => [name, safeTarget(root, join(rel, name))] as const));
  const notesTarget = written.get("build/notes.json")!;
  const buildDir = dirname(notesTarget);
  const ensureBuildDir = () => {
    try {
      mkdirSync(buildDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    if (!lstatSync(buildDir).isDirectory()) throw new UnsafePath(join(rel, "build/notes.json"));
    safeTarget(root, join(rel, "build/notes.json"));
  };
  ensureBuildDir();
  for (const [name, text] of Object.entries(built.files)) writeByRename(written.get(name)!, text);
  ensureBuildDir();
  writeByRename(notesTarget, `${JSON.stringify({ notes: built.notes }, null, 1)}\n`);
  const unverified = built.technical > 0 ? [`${technicalWords(built.technical)} ${rel}/verification.md lists them.`] : [];
  const lines = [...disclosure, `Wrote${Object.keys(built.files).map((n) => `${rel}/${n}`).join(", ")}: ${built.notes.length} notes, about ${built.words} words before the notes.`, ledgerWords(ledger), ...unverified, ...notCompared, ...problems];
  if (options.pdf) {
    const data = process.env.STEMMA_DATA;
    if (!data) throw new CommandError(4, "no_data_directory", "The plugin's data directory is not known, so the pinned Typst cannot be found or fetched. Run Stemma through its launcher.");
    const staging = mkdtempSync(join(tmpdir(), "stemma-report-pdf-"));
    try {
      const typst = await obtainTypst(data, (line) => process.stderr.write(`${line}\n`));
      const rendered = join(staging, "report.pdf");
      compileTypst(typst, base, written.get("report.typ")!, rendered);
      writeByRename(written.get("report.pdf")!, readFileSync(rendered));
    } catch (error) {
      throw typstFailure(error, "The Markdown and Typst files were written; the PDF was not.", corpus, restricted) ?? error;
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
    lines.push(`Typeset ${rel}/report.pdf with Typst ${TYPST_VERSION}.`);
  }
  emit(options, { written: Object.keys(built.files), notes: built.notes.length, uncompared, problems }, `${lines.join("\n")}\n`);
  return problems.length > 0 ? 1 : 0;
}
