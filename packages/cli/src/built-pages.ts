// A build's pages for the served explorer (CONTRACT-005 M, "Typeset pages").
// The only files read are the two a build writes for them, in the build's own
// folder: both names and folders are fixed here, and no request supplies any
// part of a path. No link is followed. The files are a project's, which anything
// may have written, so the map is taken only whole, only for the data being
// served, and only with the PDF whose digest it names.
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  LINKED_PDF, MOST_ORIGINAL_BYTES, type PageKind, type PagesAnswer, pagesAnswer, SENTENCES_FILE, type SentencePages, sentencePagesOf, unavailablePages,
} from "@stemma/core";
import { sha256 } from "@stemma/records";

/** The largest map read. */
const MOST_MAP_BYTES = 64 * 1024 * 1024;

/** The bytes of a plain file reached through plain folders, or nothing. */
function plainFile(root: string, parts: string[], most: number): Buffer | undefined {
  let at = root;
  for (const [i, part] of parts.entries()) {
    at = join(at, part);
    const found = lstatSync(at, { throwIfNoEntry: false });
    if (!found || (i < parts.length - 1 ? !found.isDirectory() : !found.isFile())) return undefined;
  }
  let descriptor: number | undefined;
  try {
    // `O_NOFOLLOW` is not defined on Windows, where the check above stands alone.
    descriptor = openSync(at, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const found = fstatSync(descriptor);
    return found.isFile() && found.size <= most ? readFileSync(descriptor) : undefined;
  } catch {
    return undefined;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

function mapOf(root: string, kind: PageKind): { made: SentencePages } | { reason: string; why: string } {
  const again = `Run \`build ${kind}\`, or ask your assistant to, then open this view again.`;
  const bytes = plainFile(root, ["build", kind, SENTENCES_FILE], MOST_MAP_BYTES);
  if (!bytes) return { reason: "no_build", why: `build/${kind} holds no ${SENTENCES_FILE} that can be read. ${again}` };
  let made: SentencePages | undefined;
  try {
    made = sentencePagesOf(JSON.parse(bytes.toString("utf8")));
  } catch {
    made = undefined;
  }
  return made && made.mode === kind ? { made } : { reason: "damaged", why: `build/${kind}/${SENTENCES_FILE} is not a map that this version reads. ${again}` };
}

const pdfOf = (root: string, kind: PageKind, wanted: string): Buffer | undefined => {
  const bytes = plainFile(root, ["build", kind, LINKED_PDF], MOST_ORIGINAL_BYTES);
  return bytes && sha256(bytes) === wanted ? bytes : undefined;
};

/** The pages of one build, when it was made from the data being served. */
export function builtPages(root: string, kind: PageKind, identity: string, version: string): PagesAnswer {
  const found = mapOf(root, kind);
  if (!("made" in found)) return unavailablePages(kind, found.reason, found.why);
  const { made } = found;
  const again = `Run \`build ${kind}\` again, or ask your assistant to, then open this view again.`;
  if (made.data_identity !== identity) {
    return unavailablePages(kind, "stale", `build/${kind} was typeset from other records or chapter files than the project holds now, so its pages are not shown. ${again}`);
  }
  if (made.stemma !== version) return unavailablePages(kind, "other_version", `build/${kind} was made by Stemma ${made.stemma}, and this is ${version}, so its pages are not shown. ${again}`);
  if (!pdfOf(root, kind, made.linked_pdf.sha256)) {
    return unavailablePages(kind, "damaged", `build/${kind}/${LINKED_PDF} is missing, cannot be read, or is not the PDF its map names. ${again}`);
  }
  return pagesAnswer(kind, made);
}

/** The linked PDF with this digest, which must be the one the build's map names for the data being served. */
export function builtPdf(root: string, kind: PageKind, wanted: string, identity: string): Buffer | undefined {
  const found = mapOf(root, kind);
  return "made" in found && found.made.data_identity === identity && found.made.linked_pdf.sha256 === wanted ? pdfOf(root, kind, wanted) : undefined;
}
