// The process that typesets one preview for the served explorer (CONTRACT-005 M,
// "Preview"). It reads the project, typesets it as `build draft` would with no
// image converter named, into the temporary folder the command made, with the
// pinned Typst where it is already installed, and links its sentences. It
// fetches nothing, runs nothing but that Typst, writes nothing in the project,
// opens no listener and gets no secret. It leads its own process group, so that
// the command ends it and the typesetter together.
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { manuscriptOf, type Parity } from "@stemma/core";
import { dataIdentity, exportBlockers } from "@stemma/graph";
import { buildBook, installedTypst, TypesettingFailed, TYPST_VERSION } from "@stemma/publish";
import type { Corpus } from "@stemma/records";
import type { PreviewMade, PreviewWork } from "@stemma/server";
import { ASSETS, reasonGiven, typesetBook } from "./chapter-build.ts";
import { openCorpus, VERSION } from "./context.ts";
import { imageNotes, planImages } from "./figure-images.ts";
import { blockedMessage } from "./graph.ts";
import { linkedPages } from "./linked-pages.ts";
import { guard } from "./memory-guard.ts";
import { previewWords } from "./preview-words.ts";

const none = (reason: string, why: string): PreviewMade => ({ unavailable: { reason, why } });

async function preview({ root, identity, data, directory }: PreviewWork): Promise<PreviewMade> {
  const corpus = openCorpus(root);
  const shown = previewWords(corpus, placesOf(root, data, directory));
  try {
    return await typesetPreview(corpus, shown, { root, identity, data, directory });
  } catch (error) {
    if (error instanceof TypesettingFailed) return none("typesetting_failed", `Typst ran and could not typeset the preview, which said: ${shown(reasonGiven(error, directory))}`);
    return none("failed", `The preview could not be made: ${shown(error instanceof Error ? error.message : String(error))}`);
  }
}

async function typesetPreview(corpus: Corpus, shown: (text: string) => string, { root, identity, data, directory }: Omit<PreviewWork, "memory">): Promise<PreviewMade> {
  const blockers = exportBlockers(corpus);
  if (blockers.length > 0) return none("project_unreadable", shown(blockedMessage(blockers)));
  if (dataIdentity(corpus).data_identity !== identity) return none("stale", "The project's files changed while the preview began. Open the preview again.");
  const manuscript = manuscriptOf(corpus);
  if (manuscript.problems.length > 0) {
    return none("manuscript_unreadable", `A chapter file cannot be read, so no preview is made: ${manuscript.problems.map((p) => shown(`${p.path}, line ${p.line}, column ${p.column}: ${p.detail}`)).join("; ")}`);
  }
  if (manuscript.chapters.length === 0) return none("no_chapters", "There is no chapter file under manuscript/.");
  const typst = data === undefined ? undefined : installedTypst(data);
  if (typst === undefined) {
    return none("typst_not_installed", `The pinned Typst ${TYPST_VERSION} is not installed on this computer, and a preview downloads nothing. Run \`build draft\` once, or ask your assistant to: it fetches and checks it. Then open the preview again.`);
  }
  // No converter is named, so no program of the author's is ever run for a request.
  const planned = await planImages(corpus, root);
  mkdirSync(directory, { recursive: true });
  const typeset = await typesetBook(corpus, planned, "draft", typst, directory);
  const { book, images, added, glyphs } = typeset;
  const linked = buildBook(corpus, "draft", added, new Map(images.placed.map((p) => [p.key, p])), { linked: true });
  const pages = await linkedPages(corpus, linked, "draft", { dataIdentity: identity, version: VERSION }, typst, directory);
  rmSync(join(directory, ASSETS), { recursive: true, force: true });

  const unconverted = images.unplaced.filter((u) => u.reason === "no_converter").map((u) => u.figure.id);
  const reasons = [
    ...(unconverted.length > 0 ? [`The figure(s) ${unconverted.join(", ")} need a converter, which a preview never runs, so a box stands for each. A build that names the converter places the picture.`] : []),
    ...(pages.comparison.state === "differs" ? [`Linking the sentences moved text on page(s) ${pages.comparison.pages_differing.slice(0, 20).join(", ")}.`] : []),
  ];
  const parity: Parity = { state: reasons.length > 0 ? "differs" : "cannot_tell", reasons: reasons.map(shown) };
  const problems = [
    ...glyphs.notes, ...imageNotes(images),
    ...book.citationProblems.map((p) => `Citation, ${p.key}${p.at ? ` in ${p.at.path}` : ""}: ${p.problem}.`),
    ...book.notes,
  ];
  return { made: { pages, parity, problems: problems.map(shown) } };
}

/** The folders of this run, none of which the page is told. */
const placesOf = (...places: (string | undefined)[]): string[] => places.filter((place): place is string => place !== undefined);

process.on("disconnect", () => process.exit(0));
process.once("message", (work: PreviewWork) => {
  void guard(work.memory)
    .then(() => preview(work))
    // Reached only where the project could not be read at all.
    .catch((error: unknown) => none("failed", `The preview could not be made: ${previewWords(undefined, placesOf(work.root, work.data, work.directory))(error instanceof Error ? error.message : String(error))}`))
    .then((answer) => process.send!(answer));
});
