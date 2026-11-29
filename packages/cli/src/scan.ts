// `scan release` (CONTRACT-002 B12; FR-68): the project's files and the outputs
// named, searched for stored restricted values and for text written as a
// coordinate. It reads and never writes. A finding gives a file and a position
// and never a value, and no result is proof that nothing gives a site away.
import { lstatSync, readFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import {
  findCoordinates, guardedEntries, InvalidInput, lineColumns, printable, renderFindings, type RestrictedMatcher, restrictedMatcher, restrictedResults,
  result, type Result, sortResults,
} from "@stemma/core";
import { digest } from "@stemma/records";
import { assetDirectory, openPdf } from "@stemma/extract";
import { projectFiles, walkFiles } from "@stemma/workspace";
import { emit, openCorpus, type Options, requireProject } from "./context.ts";
import { storeForChecks } from "./restricted-store.ts";

const MOST_BYTES = 200 * 1024 * 1024;
const MOST_POSITIONS = 20;

export const SCAN_CHECKED = [
  "UTF-8 text files, whatever their name, and the text layer of PDF files.",
  "Written forms: `geo:` addresses; degrees with hemisphere letters, latitude then longitude; two decimal degrees with at least three decimals each and a comma between.",
  "Stored restricted values: a latitude and a longitude within 200 characters of each other, each sharing at least three decimals with the stored one and within one unit of the last they share; either one alone where it is written to all of five or more stored decimals; degrees with hemisphere letters that agree to about 100 metres, or as closely as they are written; and each string the author listed, in any letter case and spacing.",
];

export const SCAN_NOT_CHECKED = [
  "Pictures: no text in them and no location data inside image files is read. A picture can show a site or carry its coordinates.",
  "Archives and Word, EPUB and other zipped files; any other binary file; text that is encoded or compressed.",
  "Git history; files git ignores, and anything outside the project, unless named here.",
  "Numbers written with a decimal comma or in scientific notation; stored positions written with only one or two decimals; UTM, MGRS, plus codes, grid references and other grids; a number broken across lines or by the layout of a PDF.",
  "Place names, directions, landmarks, gazetteer identifiers and relations, which can give a site away with no coordinate.",
  "In a PDF: pictures of text, annotations, attachments and the file's own metadata.",
  "Source text beyond short excerpts in outputs, which this version does not look for.",
];

const IMAGE = /\.(png|jpe?g|gif|tiff?|webp|heic|heif|bmp|avif|jp2|psd)$/i;

interface Text { page?: number; text: string }

const startsWith = (bytes: Uint8Array, ...head: number[]): boolean => head.every((b, i) => bytes[i] === b);

async function pdfText(bytes: Uint8Array): Promise<Text[]> {
  const { task } = await openPdf(bytes, assetDirectory(), true);
  try {
    const document = await task.promise;
    const pages: Text[] = [];
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      pages.push({ page: number, text: content.items.map((item) => ("str" in item ? `${item.str}${item.hasEOL ? "\n" : ""}` : "")).join("") });
      page.cleanup();
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

type Read = { texts: Text[] } | { not_read: string; failed?: true };

async function readTexts(path: string): Promise<Read> {
  let bytes: Uint8Array;
  try {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) return { not_read: "a symbolic link, which is not followed" };
    if (!stat.isFile()) return { not_read: "not a plain file" };
    if (stat.size > MOST_BYTES) return { not_read: "over the size limit", failed: true };
    bytes = new Uint8Array(readFileSync(path));
  } catch {
    return { not_read: "it cannot be opened", failed: true };
  }
  if (startsWith(bytes, 0x25, 0x50, 0x44, 0x46)) {
    try {
      const texts = await pdfText(bytes);
      return texts.some((t) => t.text.trim() !== "") ? { texts } : { not_read: "a PDF with no text layer" };
    } catch {
      return { not_read: "a PDF whose text could not be extracted", failed: true };
    }
  }
  if (IMAGE.test(path)) return { not_read: "a picture: neither what it shows nor its location data is read" };
  if (startsWith(bytes, 0x50, 0x4b, 0x03, 0x04) || startsWith(bytes, 0x1f, 0x8b)) return { not_read: "an archive, or a Word, EPUB or other zipped file" };
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (!text.includes("\u0000")) return { texts: [{ text }] };
  } catch {
    // Reported below.
  }
  return { not_read: "not UTF-8 text" };
}

const posix = (path: string): string => path.split(sep).join("/");

/** A path as it may be printed: one that itself holds a coordinate or a stored value is not repeated. */
export function shownPath(path: string, number: number, matcher: RestrictedMatcher): string {
  if (findCoordinates(path).length === 0 && !matcher.touches(path)) return path;
  const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  // A folder with a decimal number in it could hold one half of the pair, so it is not named either.
  const clean = folder !== "" && !/\d\.\d/.test(folder) && findCoordinates(folder).length === 0 && !matcher.touches(folder);
  return `(file ${number}${clean ? ` in ${folder}` : ""}, whose name holds a coordinate or a stored value)`;
}

/**
 * Results of `restrictedResults` as they may be printed. One whose paths hold a
 * value shows them as `shownPath` does, and loses the finding key made from them.
 */
export function shownResults(results: Result[], matcher: RestrictedMatcher): Result[] {
  return results.map((found, i) => {
    let changed = false;
    const shown = (path: string): string => {
      const out = shownPath(path, i + 1, matcher);
      changed ||= out !== path;
      return out;
    };
    const subject = shown(found.subject);
    const evidence = found.evidence.map((e) => {
      if (e.name === "file") return { ...e, value: shown(e.value) };
      // The files of one group are named beside their positions.
      if (e.name !== "positions" || (findCoordinates(e.value).length === 0 && !matcher.touches(e.value))) return e;
      changed = true;
      return { ...e, value: "(not repeated: a file's name holds a coordinate or a stored value)" };
    });
    return changed ? { ...found, subject, evidence, finding_key: digest({ check: found.check, subject, withheld: i }), withheld: true } : found;
  });
}

export interface ReleaseScan {
  files_read: number;
  not_read: { file: string; why: string }[];
  /** Whether git said which files the project holds. */
  listed_by_git: boolean;
  results: Result[];
}

export async function scanRelease(options: Options, root: string, named: string[]): Promise<ReleaseScan> {
  const corpus = openCorpus(root);
  const store = storeForChecks(options, root, corpus);
  const matcher = restrictedMatcher(guardedEntries(corpus, store));

  const listed = projectFiles(root);
  const paths = new Map<string, string>(listed.paths.map((p) => [resolve(root, p), p]));
  const notRead: { path: string; why: string }[] = [];
  for (const name of named) {
    const full = resolve(root, name);
    const stat = lstatSync(full, { throwIfNoEntry: false });
    if (!stat) throw new InvalidInput(`There is nothing at ${printable(name)}, so nothing was scanned.`);
    const walked = stat.isDirectory() ? walkFiles(full) : { files: [full], links: [], unlisted: [] };
    for (const path of [...walked.files, ...walked.links]) {
      const inside = posix(relative(root, path));
      if (!paths.has(path)) paths.set(path, inside.startsWith("../") ? posix(path) : inside);
    }
    notRead.push(...walked.unlisted.map((path, i) => ({ path: shownPath(posix(path), i + 1, matcher), why: "a folder that cannot be listed" })));
  }

  // What the project's records say: a restricted record holding geometry, and a store that is not here or cannot be read.
  const fromRecords = restrictedResults(corpus, store).filter((r) => r.reason_code === "record_holds_value" || r.reason_code?.startsWith("store_"));
  const holding = new Set(fromRecords.filter((r) => r.reason_code === "record_holds_value").map((r) => r.subject));
  const results: Result[] = shownResults(fromRecords, matcher);
  let read = 0;
  let number = 0;
  for (const [full, path] of [...paths].sort(([, a], [, b]) => (a < b ? -1 : 1))) {
    number++;
    const shown = shownPath(path, number, matcher);
    const found = await readTexts(full);
    const evidence = [{ name: "file", class: "location" as const, value: shown }];
    if ("not_read" in found) {
      notRead.push({ path: shown, why: found.not_read });
      if (found.failed) {
        results.push(result({ check: "coordinate.stray", outcome: "unverifiable", reason: "file_unreadable", subject: shown, locus: `scan#${shown}`, evidence }));
      }
      continue;
    }
    read++;
    const positions = (find: (text: string) => number[]) => found.texts.flatMap(({ page, text }) =>
      lineColumns(text, find(text)).map((p) => `${page === undefined ? "" : `PDF page ${page}, `}line ${p.line}, column ${p.column}`));
    const sets = [
      { check: "restricted.leak", reason: "value_found", at: holding.has(path) || matcher.empty ? [] : positions(matcher.find) },
      { check: "coordinate.stray", reason: "coordinate_text", at: positions(findCoordinates) },
    ];
    for (const { check, reason, at } of sets) {
      if (at.length === 0) continue;
      results.push(result({
        check, outcome: "fail", reason, subject: shown, locus: `scan#${shown}`,
        evidence: [...evidence, { name: "positions", class: "location", value: `${at.slice(0, MOST_POSITIONS).join("; ")}${at.length > MOST_POSITIONS ? `; and ${at.length - MOST_POSITIONS} more` : ""}` }],
      }));
    }
  }
  return {
    files_read: read, listed_by_git: listed.by_git,
    not_read: notRead.map(({ path, why }) => ({ file: path, why })),
    results: sortResults(results),
  };
}

export async function scanReleaseCommand(options: Options, named: string[]): Promise<number> {
  const root = requireProject(options);
  const scan = await scanRelease(options, root, named);
  const open = scan.results.filter((r) => r.open);
  const lines = [
    open.length === 0
      ? "No stored value and no written coordinate form was found in what was read. THIS IS NOT PROOF that no output or file gives a site away: see what is not checked."
      : `${open.length} finding(s). Nothing is blocked. What was scanned, or an output made from the project, can disclose a restricted site's position.`,
    `Read ${scan.files_read} file(s): ${scan.listed_by_git ? "what git holds of the project and would take in" : "every file of the project but .git, .stemma and node_modules (git did not say what it holds)"}${named.length > 0 ? ", and what was named" : ""}.`,
    ...renderFindings(open),
    "", "Checked:", ...SCAN_CHECKED.map((s) => `   - ${s}`),
    "Not checked:", ...SCAN_NOT_CHECKED.map((s) => `   - ${s}`),
    ...(scan.not_read.length > 0 ? ["", `Not read, ${scan.not_read.length} file(s):`, ...scan.not_read.map((f) => `   - ${printable(f.file)}: ${f.why}`)] : []),
  ];
  emit(options, { schema: "stemma.release-scan/0", ...scan, checked: SCAN_CHECKED, not_checked: SCAN_NOT_CHECKED }, `${lines.join("\n")}\n`);
  return open.length > 0 ? 1 : 0;
}
