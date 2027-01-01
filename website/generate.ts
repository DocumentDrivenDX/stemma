// Regenerates website/generated/ from real runs of the built command line: the
// demo, and check runs over the fixtures the tests assert on. Machine-specific
// paths and values are replaced, so the same code gives the same bytes.
//   ./scripts/dev.sh docs         rewrite transcripts, reports, check list, diagrams, screenshots
//   ./scripts/dev.sh docs-check   fail if the committed content is stale
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUILD_CHECKS, IMPLEMENTED_CHECKS, TEMPLATES } from "@stemma/core";
import { bundle } from "../scripts/build.ts";
import { ISOLATION_FLAGS } from "../packages/cli/src/runtime.ts";
import { FIXTURES } from "./lib/fixtures.ts";
import { screenshotPlan, sha } from "./lib/screens.ts";

export const ROOT = join(import.meta.dir, "..");
export const GENERATED = join(ROOT, "website/generated");

/** What each check covers, and what it does not. */
const NOTES: Record<string, { summary: string; limits: string }> = {
  "record.valid": {
    summary: "Reads stemma.json, every record file and the rule headings in rules.md, and reports chapter files it cannot read and citation or claim IDs in them that name no record.",
    limits: "For some record kinds, rules beyond the record shape are not checked. A report says so when such a record is present.",
  },
  "project.binary": {
    summary: "The repository must hold no binary file, such as a Word, PDF or image file. It reads the files git tracks or would add.",
    limits: "A file that git ignores is not read. A file already removed stays in git history, which this does not read.",
  },
  "cite.key": {
    summary: "The key of each citation in the manuscript files, or in a project without them of each citation record, must name exactly one source record.",
    limits: "It reads manuscript files only in Stemma's marked-up Markdown. It does not show that a source supports a sentence.",
  },
  "bib.uncited": {
    summary: "Each source listed in bibliography_include must be cited in the manuscript files, or in a project without them by a citation record.",
    limits: "When a chapter file cannot be read and no other cites the source, it reports that it could not check.",
  },
  "source.held": {
    summary: "Each cited source must have source files in the project that hold text and are not damaged.",
    limits: "It does not show that the text is a faithful reading of the original: Stemma never compares text with page images. It does not show that a source supports a sentence.",
  },
  "source.pages": {
    summary: "Each source file's manifest and its page or section files must agree: none missing, extra, out of order, unreadable or edited without being sealed, and as many pages as the original has.",
    limits: "It shows that the files are complete and unchanged, not that their text is right. The count of pages in the original is the one recorded at conversion.",
  },
  "source.labels": {
    summary: "Printed page labels in a source file must run on sensibly, and must agree with any page number marked on the page.",
    limits: "Pages with no established label are left out. A finding may be a misprint or a missing leaf in the original: look at the page.",
  },
  "source.footnotes": {
    summary: "Where a source file marks footnotes, each marker has its note and each note its marker.",
    limits: "It applies only to notes the conversion could determine. It says nothing about pages whose notes are marked as undetermined.",
  },
  "source.original": {
    summary: "Each source file must be tied to an original that its source's upstream records name, and converting that original again, or a recorded comparison, must have given the same text.",
    limits: "When the original is held on this computer it converts it again, or remembers that it agreed; when it is not held it reads a recorded comparison. With neither, it reports that the text was not compared with its original. Converting again repeats any mistake already in the original's text layer.",
  },
  "quote.present": {
    summary: "Each quotation in the manuscript files, or in a project without them held by a citation record, must be in the text of the cited source's files, apart from six harmless differences: white space and line breaks, soft hyphens, Latin ligatures, two Unicode spellings of the same characters, straight against curly quotation marks of the same level, and a word the text splits with a hyphen at a line end. Captured passages, note extracts and the quoted words of anchored passages are compared too. A close but different passage is shown beside the quotation.",
    limits: "A pass is agreement with the source text, which can be wrong, especially where it comes from character recognition. The cited page is tested by quote.page. Joining a line-end hyphen can pass a quotation that drops a hyphen belonging to the word; the report names each join. In a manuscript it knows only marked quotations, block quotations and double quotation marks; one it cannot give to a single citation is reported as not checked.",
  },
  "quote.page": {
    summary: "Where a citation gives a quotation and a locator, the quoted words must be on that page, or in that chapter, section or paragraph.",
    limits: "It relies on the page labels in the source files. Where a part has no label, it reports that it could not check.",
  },
  "locator.extent": {
    summary: "A citation's page or other locator must fall inside the extent recorded on the source or, for pages, folios, chapters, paragraphs and the sections of a source with no pages, inside what the source files hold. A page range that meets two chapters of the book fails, and so do a chapter's pages that fall in another chapter.",
    limits: "It tests range only, not that anything is on that page. Source files made from part of a work cover only that part. Pages in none of the known chapters are judged as before, and the check reads saved records rather than the network.",
  },
  "number.present": {
    summary: "A figure in a sentence that cites one source must be in that source's text, and where source pages and cited pages are known, on a cited page.",
    limits: "Where locating can show that the figure occurs only on pages not cited, the report says so. Otherwise it finds the figure anywhere in the source, not necessarily where cited or with the same meaning. Figures written as words are not read. Numbers marked as versions, section or standard numbers or other identifiers are not looked for, and the report lists them.",
  },
  "meta.source": {
    summary: "A source record's title, authors, year and venue are compared with what its captured copy states about itself and with the text of its title page, or for a web page with the page's own headings and text.",
    limits: "It applies to sources that have source files. A web page's menus and its site's HTML title corroborate nothing where the page has a heading of its own. A value that recognized text garbles is reported as not found, which a person can confirm by looking. It shows disagreement, not which side is right.",
  },
  "meta.resolver": {
    summary: "A source record's title, authors, year and venue are compared with saved catalogue lookups.",
    limits: "It reads saved responses and does not go to the network. A catalogue can be wrong, or describe another edition or a whole set.",
  },
  "id.resolves": {
    summary: "Each DOI or library identifier on a source record must have a saved lookup that names the same work.",
    limits: "It compares titles. Only identifiers Stemma can look up are tested; others are reported as not checked.",
  },
  "source.changed": {
    summary: "Lists the passages, notes, claims and citations that rest on a source file or source since retired, on page text that has changed since a passage was captured, or on a passage captured before the source's details changed.",
    limits: "A citation that names no passage is taken to rest on its source's files retired after the citation was recorded; a citation written in a manuscript with no record is not compared with retired files, and the report says so. Stemma cannot yet record that you have looked, so a finding stays listed. Damaged source files are reported by source.pages and source.held.",
  },
  "claim.complete": {
    summary: "Each claim record must have a confidence level, a reason, and a note behind it, linked through an attestation.",
    limits: "It counts what is there. It does not show that the note supports the claim, that the reason is good or that the confidence is right, and the note's stance does not matter. It reads claim records only, not manuscript files.",
  },
  "construct.complete": {
    summary: "Each entry in the construct register must say whether the concept is the author's own or borrowed, and define it; a borrowed one must also name the source it is taken from.",
    limits: "It counts what is there. It does not show that the definition is right, that the concept is used consistently, or that the named source is where it comes from.",
  },
  "construct.credit": {
    summary: "Reads a possessive, such as a name followed by 's, and a parenthetical citation directly beside a registered construct's label. One that names a registered originator passes; one that names someone else is listed as not judged.",
    limits: "It never reports a failure: a possessive or a citation beside a term can give a person's own use of it, or cite the claim made, so it cannot tell that credit is wrong. It reads those two forms only. Credit in other wording, such as a verb saying who coined a term, is not judged, nor is a citation that ends a clause or a name the project does not record; those it notices are listed as not judged.",
  },
  "review.listed": {
    summary: "Where stemma.json lists the project's reviewers, each person a record names, as the one who wrote, reviewed, decided or changed something, must be on that list. It reports each record and name that is not; with no list it reports nothing.",
    limits: "It compares names exactly as written. It does not show who really did the work: a name in a record is what the record says. It refuses nothing and does not change which records count as reviewed. It reads records and source files only: who made a correction to a quotation in a research report's report.json is not read.",
  },
  "claim.inactive": {
    summary: "Text in the manuscript files that a claim mark links to a claim must not be linked to a retired one.",
    limits: "It reads the marks. It does not show that the marked words say what the claim says, and a changed sentence under a claim still in effect passes.",
  },
  "cite.unlinked": {
    summary: "Lists, for information, each citation linked to no recorded claim: in the manuscript files, one inside no claim mark, or in a project without them, a citation record that names no claim. It is never a problem or an open finding.",
    limits: "A link shows only what a citation is recorded as cited for, not that the source supports the claim. A citation inside a mark whose claim is retired is left to claim.inactive. A citation with the key ? is left to cite.key.",
  },
  "draft.marked": {
    summary: "A passage in the manuscript files marked as needing a source must have a citation with a source key and a locator in the passage, or in a note marked there. A citation elsewhere in the sentence does not source the passage.",
    limits: "It reads only what is marked: an unmarked assertion that needs a source is not found. It does not show that the cited source says it.",
  },
  "quote.self": {
    summary: "A quotation of eight or more words given a citation must not be the words, or part of the words, of a claim recorded as the work's own argument: one with own set to true, or the thesis where own is not set. Both are compared as quotations are compared with sources, except that the case of the first letter may differ and words the claim itself puts in double quotation marks are left out.",
    limits: "It finds only the same words, not a paraphrase. Shorter quotations give no result, and words are counted between spaces, so text written without spaces is not covered. It reads no claim that is not marked as the work's own.",
  },
  "support.current": {
    summary: "For each cited claim and each passage offered as its support, reports a missing or stale claim-support record, and a recorded verdict of partly supported or unsupported; a cited claim that reaches no source passage is reported as unsupported. A cited claim is one a claim mark with a citation links to the manuscript, or in a project without chapter files one a citation record names.",
    limits: "A support record is a model's judgment, saved when someone had it made: the check calls no model and runs no judgment again. A pass says only that a current support record is present and resolved, never that the source supports the claim. It judges the recorded claim, not your sentence, so a sentence made stronger while its claim is unchanged still passes. A hand-edited record that keeps its rules is not detected.",
  },
  "reference.implicit": {
    summary: "For each claim record that no citation holds, reports when a bare sentence of the manuscript repeats the claim's wording, exactly or nearly. The finding sits on the claim record and names the sentence; no ledger row is made.",
    limits: "It compares words alone, with punctuation and case set aside, so an allusion phrased differently is not found. A sentence carrying any citation never counts, and neither does one of the claim's own marked spans. It cannot tell whether the resemblance was meant, and it says nothing about what a source supports.",
  },
  "document.sentence": {
    summary: "For documents outside the manuscript that stemma.json names in `documents`, such as a host repository's own Markdown files, checks that each recorded sentence is still in its document and that words it quotes are in a passage it cites. The documents are only read, never changed.",
    limits: "Only sentences a citation record names are read, so a quotation in any other sentence is not found. A sentence is found by its words with Markdown marks set aside; one written with marks this leaves in place reads as stale. It cannot tell two identical sentences in one document apart, and front matter is not read.",
  },
  "takeover.removal": {
    summary: "A claim that lost a citation by a remove choice in a round must have another citation, have been reworded, or be retired.",
    limits: "It reads the recorded choices and the claim marks. A citation inside the claim's mark counts, whatever source it names, so it does not show that the new source supports the claim. A claim whose citation was removed by hand is not covered.",
  },
  "restricted.leak": {
    summary: "Searches the project's files for the exact positions of restricted sites that are stored outside the project, and reports a restricted record that still holds geometry. A finding gives the file and position, never the value.",
    limits: "Finds a position written as decimal numbers (a latitude and a longitude near each other, each sharing at least three decimals with the stored one and within one unit of the last they share) or as degrees with N, S, E and W, and strings the author listed. It does not find numbers cut to one or two decimals, written with a decimal comma or in scientific notation. It cannot find a place name, a description, a picture or its location data, other grids, or what git history holds. Where the store is not present, it reports that nothing was compared. A pass is not proof that no file gives a site away.",
  },
  "coordinate.stray": {
    summary: "Warns about written map coordinates in project files, without repeating the value.",
    limits: "Recognizes only geo: addresses, degrees with N, S, E and W, and comma-separated decimal pairs with at least three decimal places. It cannot tell whether a site is restricted.",
  },
  "catalog.incomplete": {
    summary: "Reports missing, unexplained or invalid catalog segments and exact lines lost from committed history.",
    limits: "A project copied without its Git history can verify only the segment bytes and links it holds.",
  },
  "record.clash": {
    summary: "Lists the current versions when more than one head remains for a record.",
    limits: "The check identifies the conflicting versions. The author chooses the content to keep.",
  },
  "catalog.revert_resurrected": {
    summary: "Reports a catalog line an authorized revert introduced when a current head still reaches it through prev, and the walk has not stopped at a save that names the line in after_revert.",
    limits: "It reads the selected commit's catalog and the revert messages in its history. A shallow clone or a missing blob needed by the check makes it unverifiable. A revert message excuses no loss when its target was unreachable from the revert itself. It does not report a line that is simply absent; that is a loss. Pending saves are not part of the walk.",
  },
  "cite.format": {
    summary: "Run by a build of the chapter files. Each citation must be formatted as the records give it, with a source for its key and no difference between the version or number a record states and that of the text quoted, and a note whose citation names a passage must be given that passage's quotation.",
    limits: "It does not judge the forms the citation style prints, which are unverified. It is not run by `check`.",
  },
  "image.placement": {
    summary: "Run by a build of the chapter files. Each figure's image must be placed in the PDF.",
    limits: "It does not show that a placed picture is the right one or looks right. It is not run by `check`.",
  },
  "image.resolution": {
    summary: "A figure's picture made of pixels must have at least the print threshold of pixels for each inch at the size it is placed, 300 unless the project sets another.",
    limits: "It counts pixels only. Drawings, and pictures inside a drawing or a PDF, are not measured. A file that is not here is reported as not read.",
  },
  "image.alt": {
    summary: "Each figure in the chapter files must have alternative text.",
    limits: "It does not read the words, and does not show that a PDF is accessible.",
  },
  "image.credit": {
    summary: "Each figure's picture must have an image record that states a credit.",
    limits: "It does not show that the credit is right.",
  },
  "image.permission": {
    summary: "Each figure's picture must have an image record that states a permission, a note on one, or a licence.",
    limits: "It does not judge whether what is stated covers the use.",
  },
  "image.metadata": {
    summary: "A figure's image file must not hold data that names a place or can name a person or show more than the picture. Kinds are reported, never values. `scan release` runs it on picture files.",
    limits: "It reads Exif, XMP, IPTC, comments, JFIF previews and PNG text of the common formats, and the JPEG pictures stored in a PDF. It does not read colour profiles (ICC, PNG iCCP) or a PNG's suggested palettes (sPLT), which can hold names and are kept in a built PDF's copies. It does not look at what a picture shows, and changes no file.",
  },
  "image.vector": {
    summary: "Run by a build of the chapter files. A vector figure must stay a drawing in the PDF.",
    limits: "It looks for filter effects, foreign content, scripts, animation and embedded pictures in an SVG, a PDF page that paints only pictures, and a conversion that gave pixels. Other losses are not looked for.",
  },
  "image.font": {
    summary: "Run by a build of the chapter files. Text in a drawing must be set in a face the typesetter holds, and a PDF figure must hold its fonts.",
    limits: "It does not compare how the text looks.",
  },
  "build.print_pdf": {
    summary: "Run by a camera-ready build of the chapter files whose settings set a bleed: the print PDF with that bleed must be made.",
    limits: "It reports only a failure. No bleed box or crop marks are written, and nothing shows that a printer accepts the file.",
  },
  "build.archival_pdf": {
    summary: "Run by a camera-ready build of the chapter files: the PDF/A-2b file must be made by the pinned typesetter.",
    limits: "It reports only a failure. A written file was not validated against the standard, and no conformance or accessibility is claimed.",
  },
  "build.missing_character": {
    summary: "Run by a build of the chapter files. Every character set must show in the PDF: each one that no built-in face of the typesetter has is reported with its PDF pages and chapter lines.",
    limits: "It looks for empty glyphs. It does not judge how the characters that do show are set, and a face used beside the book's own is only a build note. It is not run by `check`.",
  },
  "build.unconverted": {
    summary: "Run by a build of the chapter files. Each block marked unconverted, which the PDF prints as written, is reported with its file and line.",
    limits: "It reads only the mark, not whether other blocks were converted correctly. It is not run by `check`.",
  },
  "build.chapter_left_out": {
    summary: "Run by a build of the chapter files. Each chapter file left out because its chapter record is retired is reported.",
    limits: "It compares chapter files with their records only. It is not run by `check`.",
  },
  "package.leak": {
    summary: "Run by a reviewer build. The text of the package's PDF is searched for long runs of source text and for local paths; the parts Stemma writes are searched again after withholding; and a PDF that cannot be read, or source files with no text to compare, are said.",
    limits: "It compares letters and digits only. It does not find a paraphrase, a translation, a changed copy, words in a picture, or most copies shorter than about eight words. A quotation printed on purpose is reported too. It is not run by `check`.",
  },
  "build.uncommitted": {
    summary: "Run by a camera-ready build. The project must have a git commit and no modified, staged or untracked file that git does not ignore.",
    limits: "It asks git only. It shows nothing about files git ignores, source text among them where a project leaves it out. A draft records the same facts in its build record without a finding. It is not run by `check`.",
  },
};

/** Replaces this machine's paths, and fails if any local path is left. */
export function normalise(text: string, places: [string, string][]): string {
  let out = text;
  for (const [path, name] of [...places].sort((a, b) => b[0].length - a[0].length)) out = out.replaceAll(path, name);
  const left = LOCAL_PATH.exec(out);
  if (left) throw new Error(`a local path is left in generated text: ${out.slice(left.index, left.index + 80)}`);
  return out;
}

export const LOCAL_PATH = /\/Users\/|\/home\/[a-z]|\/var\/folders\/|\/private\/(?:tmp|var)\/|\/tmp\/|[A-Z]:\\Users\\/;

const both = (path: string, name: string): [string, string][] => [[realpathSync(path), name], [path, name]];

function run(command: string[], cwd: string, env: Record<string, string | undefined> = process.env) {
  const done = Bun.spawnSync([process.execPath, ...ISOLATION_FLAGS, ...command], { cwd, env });
  return { code: done.exitCode, out: done.stdout.toString(), err: done.stderr.toString() };
}

/** Record IDs Stemma makes at random, renamed in order of appearance so that runs match. */
export function stableIds(text: string): string {
  const seen = new Map<string, string>();
  const counts = new Map<string, number>();
  return text.replace(/\b(src|txt|psg|ups|run|res|rvw)-[0-9a-hjkmnp-tv-z]{20}\b/g, (id, kind: string) => {
    let name = seen.get(id);
    if (!name) {
      counts.set(kind, (counts.get(kind) ?? 0) + 1);
      name = `${kind}-random${String(counts.get(kind)).padStart(4, "0")}`;
      seen.set(id, name);
    }
    return name;
  });
}

/** All generated text files, by path under website/generated/. */
export async function generateText(): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const work = mkdtempSync(join(tmpdir(), "stemma-docs-"));
  try {
    const cli = await bundle(join(work, "plugin/dist"));
    const plugin = join(work, "plugin");

    // The demo runs the command line bundled above, so that nothing here writes dist/,
    // which other checks and tests may be using. It makes its own directory under TMPDIR.
    const demoTmp = join(work, "demo-tmp");
    mkdirSync(demoTmp);
    const demo = run([join(ROOT, "scripts/demo.ts")], ROOT, { ...process.env, TMPDIR: demoTmp, STEMMA_DEMO_PLUGIN: plugin });
    if (demo.code !== 0) throw new Error(`demo failed\n${demo.out}${demo.err}`);
    const made = readdirSync(demoTmp).filter((n) => n.startsWith("stemma-demo-"));
    if (made.length !== 1) throw new Error("the demo directory was not found");
    const demoText = stableIds(normalise(demo.out, [
      ...both(join(demoTmp, made[0]!), "$DEMO"), ...both(plugin, "<plugin root>"),
    ])).replace(/^DEMO=\$DEMO$/m, "DEMO is a fresh temporary directory");
    files.set("transcripts/demo.txt", demoText);

    const help = run([cli, "--help"], plugin);
    files.set("transcripts/help.txt", normalise(help.out, both(plugin, "<plugin root>")));

    for (const name of Object.keys(FIXTURES)) {
      const project = join(work, name);
      cpSync(join(ROOT, "fixtures", name), project, { recursive: true });
      const places = both(project, `$PROJECTS/${name}`);
      const text = run([cli, "check", "--all", "--project", project], plugin);
      const json = run([cli, "check", "--all", "--project", project, "--format", "json"], plugin);
      if (text.code > 1 || json.code !== text.code) throw new Error(`check failed on fixture ${name}: ${text.err}`);
      files.set(`transcripts/check-${name}.txt`,
        normalise(`$ stemma check --all --project $PROJECTS/${name}\n${text.out}[exit ${text.code}]\n`, places));
      const report = JSON.parse(json.out);
      // These differ between runs or machines and say nothing about the project.
      report.run = { started: "(removed)", duration_ms: 0, platform: "(removed)" };
      report.body.tools.sqlite = "(removed)";
      files.set(`reports/check-${name}.json`, normalise(`${JSON.stringify(report, null, 2)}\n`, places));
    }

    const checks = [...Object.keys(IMPLEMENTED_CHECKS), ...BUILD_CHECKS].sort().map((id) => {
      const note = NOTES[id];
      if (!note) throw new Error(`website/generate.ts has no note for the check ${id}`);
      const findings = Object.entries(TEMPLATES)
        .filter(([key]) => key.startsWith(`${id}:`))
        .map(([key, t]) => ({ reason: key.slice(id.length + 1), message: t.message, why: t.why, suggestions: t.suggestions }));
      return { id, ...note, findings };
    });
    files.set("checks.json", `${JSON.stringify(checks, null, 2)}\n`);

    // Imported only here: loading umf-visual takes several seconds, and nothing else needs it.
    const { renderDiagrams } = await import("./lib/render-diagrams.ts");
    for (const [name, svg] of await renderDiagrams()) files.set(`diagrams/${name}`, normalise(svg, []));
    return files;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

export interface Shot { file: string; title: string; alt: string; appearance: "light" | "dark"; width: number; input_sha256: string; png_sha256: string }

const walk = (dir: string, prefix = ""): string[] =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(join(dir, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`])
    : [];

/**
 * What in `directory` differs from what the current code makes; `fresh` is that,
 * if it was made already. PNG bytes differ between machines' font rendering, so a
 * screenshot is current when the page it was captured from is unchanged and the
 * file is the one that capture wrote. No browser is needed.
 */
export async function staleness(directory = GENERATED, fresh?: Map<string, string>): Promise<string[]> {
  fresh ??= await generateText();
  const problems: string[] = [];
  for (const [path, text] of fresh) {
    const file = join(directory, path);
    if (!existsSync(file)) problems.push(`missing: ${path}`);
    else if (readFileSync(file, "utf8") !== text) problems.push(`stale: ${path}`);
  }
  const manifestPath = join(directory, "screenshots/manifest.json");
  const shots: Shot[] = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf8")) : [];
  const plan = screenshotPlan(fresh);
  for (const wanted of plan) {
    const have = shots.find((s) => s.file === wanted.file);
    const png = join(directory, "screenshots", wanted.file);
    if (!have || !existsSync(png)) problems.push(`missing: screenshots/${wanted.file}`);
    else if (have.input_sha256 !== wanted.input_sha256) problems.push(`stale: screenshots/${wanted.file}`);
    else if (have.png_sha256 !== sha(readFileSync(png))) problems.push(`changed by hand: screenshots/${wanted.file}`);
  }
  const expected = new Set([...fresh.keys(), "screenshots/manifest.json", ...plan.map((s) => `screenshots/${s.file}`)]);
  for (const path of walk(directory)) if (!expected.has(path)) problems.push(`not generated by the current code: ${path}`);
  return problems;
}

if (import.meta.main) {
  if (process.argv.includes("--check")) {
    const problems = await staleness();
    if (problems.length > 0) {
      console.error(`Generated website content is out of date. Run ./scripts/dev.sh docs\n  ${problems.join("\n  ")}`);
      process.exit(1);
    }
    console.log("Generated website content is current.");
  } else {
    const fresh = await generateText();
    rmSync(GENERATED, { recursive: true, force: true });
    for (const [path, text] of fresh) {
      mkdirSync(join(GENERATED, path, ".."), { recursive: true });
      writeFileSync(join(GENERATED, path), text);
    }
    const { capture } = await import("./lib/capture.ts");
    await capture(screenshotPlan(fresh), join(GENERATED, "screenshots"));
    console.log(`wrote ${fresh.size} text files and ${screenshotPlan(fresh).length} screenshots to website/generated/`);
  }
}
