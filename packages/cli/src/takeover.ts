// The `takeover` command (CONTRACT-002 B; CONTRACT-003 F and I). The original
// and any reference library are read and never written. Everything the intake
// makes is written together or not at all.
import { statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { type Actor, PDF_MANUSCRIPT_LIMITS, PdfRefused, renderTakeover, renderTakeoverAgain } from "@stemma/core";
import {
  type AgainReport, type IntakeReport, LEGACY_LIMITS, type LegacyFormat, type LibraryFile, LibraryFailed, NotTakenOver, planTakeover,
  type PdfReading, PdfReadingDefect, readPdfManuscript, RepeatedChapter, TakeoverDefect, TakeoverRefused, WORD_LIMITS, WordError,
} from "@stemma/intake";
import { canonical, sha256 } from "@stemma/records";
import { randomToken, readProject, withWriteLock, writeProjectFile, writeStaged } from "@stemma/workspace";
import { workerCommand } from "./browse.ts";
import { actorOf, CommandError, emit, namedFile, namedPath, openCorpus, type Options, requireProject, usageError, VERSION } from "./context.ts";
import { pdfFactsPort } from "./pdf-reading.ts";

const SOFTWARE: Actor = { kind: "software", name: "stemma takeover" };

/** A library's format, by the end of its name, as reference tools write them. */
const LIBRARY_FORMATS: Record<string, LegacyFormat> = { ".bib": "biblatex", ".biblatex": "biblatex", ".json": "csl_json", ".ris": "ris" };

/** Reads a file the author names, refusing one over its limit by name. */
function readNamed(root: string, file: string, limit: number): Uint8Array {
  try {
    const stat = statSync(namedPath(root, file));
    if (stat.isFile() && stat.size > limit) {
      throw new CommandError(5, "input_limit", `The file ${file} is over the size limit of ${limit / 1048576} MiB. Nothing was written.`, [file]);
    }
  } catch (error) {
    if (error instanceof CommandError) throw error;
    // Reported by the read below.
  }
  return namedFile(root, file, limit)!;
}

function libraryOf(root: string, file: string): LibraryFile {
  const format = LIBRARY_FORMATS[extname(file).toLowerCase()];
  if (!format) throw usageError("--library takes a BibLaTeX (.bib), CSL-JSON (.json), or RIS (.ris) file, told apart by the end of its name. Nothing was done.");
  return { name: basename(file), bytes: readNamed(root, file, LEGACY_LIMITS.fileBytes), format };
}

/** Whether a file is read as a PDF: by what it starts with, or by its name where it is no archive, as a Word file is. */
function isPdf(name: string, bytes: Uint8Array): boolean {
  const start = Buffer.from(bytes.subarray(0, 5)).toString("latin1");
  return start === "%PDF-" || (extname(name).toLowerCase() === ".pdf" && !start.startsWith("PK"));
}

/** The manuscript's PDF read in a process of its own, under its bounds (CONTRACT-003 I, "Limits and damage"). */
async function readPdfFile(name: string, bytes: Uint8Array, file: string): Promise<PdfReading> {
  try {
    return await readPdfManuscript(pdfFactsPort(workerCommand("highlight-worker")), { name, bytes });
  } catch (error) {
    if (error instanceof PdfRefused) {
      throw new CommandError(error.code === "input_limit" ? 5 : 3, error.code, `${error.message} Nothing was written.`, [file]);
    }
    if (error instanceof PdfReadingDefect) {
      throw new CommandError(70, "takeover_defect", `Takeover could not read this PDF soundly, so nothing was written. This is a Stemma defect: ${error.message}`, [file]);
    }
    throw error;
  }
}

export async function takeover(options: Options, named: string[]): Promise<number> {
  const [file] = named;
  if (!file || named.length > 1) throw usageError("takeover needs one Word or PDF file: takeover <file.docx|file.pdf>. Run it once for each file of a manuscript.");
  const root = requireProject(options);
  openCorpus(root);
  const path = namedPath(root, file);
  const limit = Math.max(WORD_LIMITS.file_bytes, PDF_MANUSCRIPT_LIMITS.file_bytes);
  const bytes = readNamed(root, file, limit);
  const libraryFiles = options.library ?? [];
  const libraries = libraryFiles.map((library) => libraryOf(root, library));
  const actor = actorOf(options) ?? SOFTWARE;
  const digests = [[file, sha256(bytes), limit] as const,
    ...libraryFiles.map((library, i) => [library, sha256(libraries[i]!.bytes), LEGACY_LIMITS.fileBytes] as const)];
  const name = basename(path);
  const pdf = isPdf(name, bytes) ? await readPdfFile(name, bytes, file) : undefined;

  const plan = withWriteLock(root, () => {
    const content = readProject(root);
    try {
      const made = planTakeover({
        content, file: { name, bytes }, ...(pdf ? { pdf } : {}), libraries, actor, now: new Date(), token: randomToken, version: VERSION,
        ...(options.separate ? { separate: true } : {}), ...(options.again ? { again: true } : {}),
      });
      if ("files" in made && made.files.length > 0) {
        const settings = content.settings.bytes!;
        writeStaged(root, made.files, new Map(made.files.some((f) => f.path === "stemma.json") ? [["stemma.json", Buffer.from(settings)]] : []));
      }
      return made;
    } catch (error) {
      if (error instanceof WordError) {
        throw new CommandError(error.code === "docx_unreadable" ? 3 : 5, error.code, `${error.message} Nothing was written.`, [file]);
      }
      if (error instanceof LibraryFailed) {
        const faults = error.result.faults.map((f) => `  line ${f.line}${f.entry === undefined ? "" : `, entry ${f.entry}`}: ${f.detail}`);
        throw new CommandError(5, error.result.code,
          `Nothing was written, and ${file} was not taken over: the library ${error.library} cannot be read.\n${faults.join("\n")}${error.result.more ? "\n  There may be more faults." : ""}\nFix the library or leave it out, then run takeover again.`,
          [error.library]);
      }
      if (error instanceof NotTakenOver) {
        throw new CommandError(5, "not_taken_over",
          "Nothing was written. --again reads a file that was taken over before, and these bytes were not. Run takeover without --again to take this file over.", [file]);
      }
      if (error instanceof RepeatedChapter) {
        throw new CommandError(5, "repeated_chapter",
          `Nothing was written. ${Math.round(error.share * 100)}% of this file's runs of 12 words are already in the chapters taken over from ${error.earlier}. Take one file for each chapter. If this is a revision of that file under another name, Stemma does not apply revisions, and --separate would add it as a second chapter. Pass --separate only for a different text.`,
          [file]);
      }
      if (error instanceof TakeoverRefused) throw new CommandError(3, "project_unreadable", `${error.message} Nothing was written.`, error.paths);
      if (error instanceof TakeoverDefect) {
        throw new CommandError(70, "takeover_defect", `Takeover could not make a sound copy of this file, so nothing was written. This is a Stemma defect: ${error.message}`, [file]);
      }
      throw error;
    }
  });

  // The originals are only ever read (INT-03). This says so from the files, not from the code.
  for (const [original, digest, limit] of digests) {
    if (sha256(namedFile(root, original, limit)!) !== digest) {
      throw new CommandError(5, "stale_input", `${original} changed while it was being read. What was written reflects it as it was first read.`, [original]);
    }
  }

  if (plan.status === "already") {
    const library = libraryFiles.length > 0 ? " No library was read." : "";
    emit(options, plan, `${name} was already taken over, as ${plan.name} (${plan.batch}). Nothing was written.${library} Pass --again to read it again, with any libraries, keeping every choice and edit.\n`);
    return 0;
  }
  if (plan.status === "changed" || plan.status === "change_already_reported") {
    const said = plan.status === "changed" ? "Saved one item saying so" : "An earlier run saved an item saying so";
    emit(options, { status: plan.status, batch: plan.batch, item: plan.item },
      `${name} has changed since it was taken over (${plan.batch}). The change is not applied: no chapter or citation was changed. ${said}: ${plan.item}.${libraryFiles.length > 0 ? " No library was read." : ""}\nKeep working in the Stemma copy under manuscript/, or pass --separate if this is a different text with the same name.\n`);
    return 1;
  }
  if (plan.status === "again") return readAgain(options, root, plan.report);
  return report(options, root, plan.report);
}

/** Saves a report, and returns where. */
function save(root: string, name: string, made: IntakeReport | AgainReport): string {
  const path = `.stemma/reports/${name}.json`;
  writeProjectFile(root, path, canonical(made));
  return join(root, path);
}

function readAgain(options: Options, root: string, made: AgainReport): number {
  const path = save(root, `intake-${made.body.batch}-again`, made);
  emit(options, made, `${renderTakeoverAgain(made.body)}\nFull report of this run: ${path}\n`);
  return made.body.added.length > 0 || made.body.libraries.some((l) => l.held + l.similar + l.key_collisions.length > 0 && l.status === "imported") ? 1 : 0;
}

function report(options: Options, root: string, made: IntakeReport): number {
  const path = save(root, `intake-${made.body.batch}`, made);
  emit(options, made, `${renderTakeover(made.body)}\nFull intake report: ${path}\n`);
  return made.body.takeover.groups.length > 0 ? 1 : 0;
}
