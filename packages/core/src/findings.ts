import { compareCodePoints, digest, type Problem, type ProblemCode } from "@stemma/records";
import { type Evidence, KEYED_FROM, type Outcome, type Result } from "./report.ts";

export interface Explanation { message: string; why: string; suggestions: string[]; fixes: string[] }

function explain(message: string, why: string, suggestions: string[], fixes: string[] = []): Explanation {
  return { message, why, suggestions, fixes };
}

const RECORD_WHY = "Every other check reads these files. A broken record can hide a citation problem or create a false one.";
const HELD_WHY = "Without the source's text in the project, nobody can compare this citation with the source, so it is unchecked.";
const STRUCTURE_WHY = "Every quotation and page check reads these files. A missing, reordered or changed part can hide or invent what the source says, so this source file is not used until it is sound.";
const LABEL_WHY = "Citations name printed pages. A wrong page label makes a wrong page reference pass, or a right one fail.";
const NOTE_WHY = "A marker without its note, or a note without its marker, suggests text was lost or put in the wrong stream in conversion.";
const ORIGINAL_WHY = "The chain from the original to your citation rests on the source file being what the original gives.";
const META_WHY = "A reference with the wrong author, title or year points readers to the wrong work, and is a common sign of an invented or confused citation.";
const ID_WHY = "An identifier that resolves nowhere, or to another work, sends a reader to the wrong thing.";
const PLACED_WHY = "A reader cannot see what the text says the figure shows.";
const NUMBER_WHY ="A figure attributed to a source that does not hold it misreports the source.";
const CHAPTER_WHY = "The citations, quotations and figures in that file are unchecked, so a mistake in any of them would go unnoticed.";
const FORMAT_WHY = "A note a reader cannot follow, or that gives other details than you mean, is no use as a citation.";
const KEY_WHY ="A reader or a build cannot tell which source this citation means, so it cannot be checked or put in the bibliography.";
const CLAIM_WHY = "Without all three, nobody can see later what the claim rests on, how sure its writer was, or why the sources support it.";
const CHANGED_WHY = "What you read, quoted or relied on may differ in what replaced it, so it needs looking at again.";
const QUOTE_WHY = "Readers take quoted words to be the source's own. Words the source does not hold misreport it.";
const UNCOMPARED_WHY = "Until the quotation can be compared with the source's text, it is unchecked.";
const PAGE_WHY = "A reader who turns to the cited place and does not find the words cannot check them.";
const LOCATOR_WHY = "A page or other locator that is not in the work sends a reader nowhere, and is a common sign of an invented or mistyped citation.";
const UNLOCATED_WHY = "Until the locator can be compared with the work's pages or extent, a wrong one would go unnoticed.";
const CHECK_FAILED = explain("The check itself failed while running, so this was not checked.", "This is a defect in Stemma, not a pass.",
  ["Report the defect together with the Stemma version."]);
const SUPPORT_WHY = "A quotation can be exact and the claim made from it still go further than the source. Without a current judgment of the claim against its passage, nothing in the project has looked for that.";
const COORDINATE_WHY ="This output can disclose a restricted site's position. The scan cannot tell whether a site is restricted, so it warns about every coordinate it recognizes.";
const RESTRICTED_WHY = "This output can disclose a restricted site's position: whoever is given the file, or a copy, build, or export of it, can read where the site is.";


export const ORIGINAL_NOT_HELD_GUIDANCE = "If the source has a recorded address, run `ingest --fetch --actor <kind>:<name>`; it fetches the original into .stemma/originals/, so `check` converts it again. If you have a copy of the original on this computer, run `source verify <text id> --original <file> --actor <kind>:<name>`; it converts the copy again and records a comparison that `check` uses. Without either, obtain the original first; no other command makes `check` compare it.";

export const TEMPLATES = {
  "record.valid:record_unreadable": explain(
    "A file cannot be read as a record, so nothing in it was checked.", RECORD_WHY,
    ["Open the named file and repair it (look for merge-conflict markers, a repeated key or a missing bracket), or restore it from git. Stemma does not guess its content."]),
  "record.valid:version_unsupported": explain(
    "A file was written in a newer record format than this version reads, so it was not checked.", RECORD_WHY,
    ["Update Stemma before changing this file. This version will not rewrite it."]),
  "record.valid:record_noncanonical": explain(
    "A file is not written in the canonical form (key order, indentation or line endings differ).",
    "Digests, review marks and diffs depend on one exact form. No value is wrong because of this alone.",
    ["Run `fmt` on the file. It rewrites the layout and changes no value."], ["format"]),
  "record.valid:record_invalid": explain(
    "A record breaks a rule of the record format.", RECORD_WHY,
    ["Correct the field named in the evidence, then run `check` again."]),
  "record.valid:record_misplaced": explain(
    "A file under records/ or sources/ does not belong there: a name or directory that does not match, or a file such as a binary that a project does not hold.",
    "References and tools find records by ID, directory and file name.",
    ["Rename or move the file as the evidence shows, or move a file that does not belong out of the project. Originals are not kept in the repository."]),
  "record.valid:manuscript_unsupported": explain(
    "A file under manuscript/ ending in .md is not a chapter file Stemma can read, or uses something the manuscript format does not have, so no check read anything in that file.", CHAPTER_WHY,
    ["Change what the evidence names, at its line and column, to a supported form, then run `check` again. A chapter is named manuscript/<chapter ID>.md; a Markdown file that is not one can live outside manuscript/. Until then, citation records that no readable chapter names are checked as recorded; a citation written only in this file, with no record, is not checked. Writing can carry on meanwhile."]),
  "record.valid:manuscript_syntax": explain(
    "A chapter file has a marker that cannot be read, so no check read anything in that file.", CHAPTER_WHY,
    ["Correct the marker at the line and column in the evidence, then run `check` again."]),
  "record.valid:manuscript_duplicate_id": explain(
    "A chapter file uses a citation ID that is already in use, so no check read anything in that file.", CHAPTER_WHY,
    ["Each citation ID belongs to one place. Remove one of the two, or give the copied citation its own record."]),
  "record.valid:manuscript_file_unread": explain(
    "A file under manuscript/ is not a chapter file, so nothing in it was read.",
    "A citation or quotation written only in that file is not checked.",
    ["Nothing needs doing if it is not part of the manuscript. A chapter is a file named manuscript/<chapter ID>.md."]),
  "record.valid:manuscript_text_unread": explain(
    "A file under manuscript/ that may hold manuscript text is not a chapter file, so nothing in it was read.",
    "A citation or quotation written only in that file is not checked, so the project is not called checked clean.",
    ["If it is part of the manuscript, make it a chapter file named manuscript/<chapter ID>.md, or take it over from Word or PDF. If it is not, keep it outside manuscript/."]),
  "record.valid:reference_dangling": explain(
    "A record or a chapter file names a record that is missing or is of the wrong kind.",
    "The link between your evidence and its source is broken, so anything relying on it cannot be traced.",
    ["Point the reference at the right record, or remove it."], ["repoint"]),
  "record.valid:cross_reference_unresolved": explain(
    "A cross-reference names an ID that no heading, figure, table or alternatives section in the chapter files has.",
    "A built book would have no number or page to print there.",
    ["Correct the ID in the cross-reference, or give the place it means that ID, such as `{#sec-harbours}` after a heading. Writing can carry on meanwhile."]),
  "record.valid:cross_reference_unread": explain(
    "A cross-reference names an ID that no readable chapter file has, and some chapter file could not be read.", CHAPTER_WHY,
    ["Repair the chapter file named in the other record.valid finding, then run `check` again."]),
  "record.valid:anchor_repeated": explain(
    "Two places in the chapter files have the same ID.",
    "A cross-reference to that ID cannot say which of the places it means.",
    ["Give each heading, figure, table and alternatives section its own ID, and point each cross-reference at the one it means."]),
  "record.valid:unknown_field": explain(
    "A record has a field the record format does not define. The field is kept as it is.",
    "A misspelled field name means the value you meant to record is not read.",
    ["Check the spelling. Put a field of your own under `x` with a namespaced name such as `myname.note`."]),
  "record.valid:csl_term": explain(
    "A record names a type, variable or locator term that Citation Style Language (CSL 1.0.2) does not have. The record is still used.",
    "Notes and bibliographies are formatted by these names. One the style does not know can be left out of what is printed, or format the work as another kind of thing.",
    ["Use the CSL name for what you mean, such as the type webpage, report, software or dataset, the variable publisher-place, or the locator term page or paragraph. `record edit` changes the field."]),
  "record.valid:admission_disagrees": explain(
    "A source's admission is not what the latest decision record on it says. The record is still used.",
    "The decision records are the history of what the author decided, so one of the two misstates it.",
    ["Record the author's decision again with `source admit` or `source reject`, which writes both, or restore the field or the decision file from git."]),
  "record.valid:rule_heading_invalid": explain(
    "A heading in rules.md is not a rule heading.",
    "Reports and records cite standing rules by ID, so a rule without one cannot be cited.",
    ["Write each rule heading as `## RULE-001 Title`."]),
  "record.valid:rule_id_duplicate": explain(
    "A rule ID in rules.md is used twice.",
    "A report or record citing this ID could mean either rule.",
    ["Give the later rule a number that has never been used."]),
  "record.valid:check_error": explain(
    "The check itself failed while running, so this was not checked.", "This is a defect in Stemma, not a pass.",
    ["Report the defect together with the Stemma version."]),
  "project.binary:binary_file": explain(
    "A binary file is in the repository, or would be added to it. A project holds text; originals and other binary files stay outside.",
    "git cannot show what changed in a binary, keeps every version for good, and nothing in it can be searched, checked or cited.",
    ["Keep the file where the author holds it, outside the repository. To read or cite it, convert it with `source convert`: the Markdown in sources/ is tied to the original by its hash. For a format Stemma does not convert, note what it is, its hash and where it is held.",
      "Moving the file out is the author's decision. A file already committed stays in git history until the history is rewritten."]),
  "cite.format:no_source": explain(
    "A citation could not be formatted: no source record has its key. The PDF shows it marked.", FORMAT_WHY,
    ["Correct the key in the citation, or add a source record with that key, then build again."]),
  "cite.format:unbound": explain(
    "A citation is tied to no source, so the PDF shows the words takeover found, marked, in place of a formatted citation.", FORMAT_WHY,
    ["Bind it to the source it means, then build again."]),
  "cite.format:reserved_text": explain(
    "A record holds characters the citation formatter keeps for its own use, so italics in this citation may come out wrong.", FORMAT_WHY,
    ["Remove the unusual characters from the record the evidence names, then build again."]),
  "cite.format:version_differs": explain(
    "The version a source record states is not the version of the text quoted. The citation shows the version that was read.", FORMAT_WHY,
    ["Correct the record, or quote the version you mean to cite, then build again."]),
  "cite.format:number_differs": explain(
    "The number a source record gives is not that of the text quoted. The citation shows both.", FORMAT_WHY,
    ["Check which document you mean to cite, and correct the record or the passage."]),
  "cite.format:quotation_not_generated": explain(
    "A citation's record names a passage, and the note could not be given that passage's words, so the PDF cites without the quotation.",
    "The note would have let a reader compare the words cited with your sentence. Nothing was typed in their place.",
    ["Do what the evidence says: make the citation and the passage agree, or capture the passage again, then build again."]),
  "build.missing_character:no_glyph": explain(
    "A character does not show in the PDF: no font the build used has it, neither the typesetter's own nor one of this computer's, so an empty box or nothing stands in its place. The chapter files are unchanged.",
    "A reader sees a gap or a box where a word, name or sign should be, and may not notice that anything is gone.",
    ["Look at the PDF pages in the evidence. Install a font that has the character, name its family in book_style.fonts in stemma.json, and build again; Stemma bundles and fetches no fonts. Or use another character or spelling if one says what you mean. Writing can carry on meanwhile."]),
  "build.missing_character:not_identified": explain(
    "The PDF has an empty box or a blank where a character should be, and which character it is could not be told.",
    "A reader sees a gap or a box where a word, name or sign should be, and may not notice that anything is gone.",
    ["Look at the PDF pages in the evidence and compare them with the chapter files. Report this to Stemma, since the build should have named the character."]),
  "build.unconverted:printed_as_written": explain(
    "A block marked as unconverted is in the PDF as it is written in the chapter file, markup and all, in a fixed-width face.",
    "A reader sees the working form of a table, list or other layout instead of the layout, which may be misread or look like part of your text.",
    ["Rewrite the block in the manuscript format and remove its unconverted mark, or leave it as it is on purpose and record why. Writing can carry on meanwhile."]),
  "build.chapter_left_out:record_retired": explain(
    "A chapter file is not in the PDF, because its chapter record is retired. None of its text was typeset.",
    "The PDF may be missing a chapter you expect it to hold.",
    ["If the chapter is gone for good, move its file out of manuscript/. If it belongs in the book, restore the chapter record from git or record the chapter again, then build again."]),
  "image.placement:no_image_record": explain(
    "A figure's image is not in the PDF: no image record says where its file is. A labelled box stands where the figure goes, with its caption.",
    PLACED_WHY,
    ["Add an image record whose file_sha256 is the figure's sha256 and whose file_path is the file's path inside the project, then build again. Writing can carry on meanwhile."]),
  "image.placement:file_not_read": explain(
    "A figure's image is not in the PDF: its file was not read. A labelled box stands where the figure goes.", PLACED_WHY,
    ["Do what the evidence says: put the file at the record's file_path as a plain file inside the project, or correct the path. Stemma reads nothing outside the project and follows no link."]),
  "image.placement:file_differs": explain(
    "A figure's image is not in the PDF: the file at the record's path is not the one the figure names. A labelled box stands where the figure goes.",
    "The picture there may be another version, or another picture altogether, so it was not placed without you.",
    ["Look at the file. If it is the picture you mean, write its SHA-256 in the figure block and in the image record; if not, put the right file back."]),
  "image.placement:format_not_placed": explain(
    "A figure's image is not in the PDF: the file cannot be placed as it is. A labelled box stands where the figure goes.", PLACED_WHY,
    ["Supply the picture as a PNG, JPEG, GIF, WebP, SVG or PDF file that does what the evidence asks. Your file was not changed."]),
  "image.placement:no_converter": explain(
    "A figure's image is not in the PDF: it is a TIFF or EPS file, which the typesetter does not read, and no converter was named. A labelled box stands where the figure goes.",
    "Stemma bundles and fetches no converter, so it runs only one you name.",
    ["Build with --tiff-converter or --eps-converter and the name of a program already installed here, such as sips or ImageMagick (magick) for TIFF and Ghostscript (gs) for EPS. Or supply the picture as PNG, JPEG, SVG or PDF."]),
  "image.placement:conversion_failed": explain(
    "A figure's image is not in the PDF: the converter you named did not give a file that could be placed without changing the picture's size in pixels. A labelled box stands where the figure goes.",
    PLACED_WHY,
    ["Look at what the evidence says. Name another converter, or convert the file yourself and give the result to the figure. Your file was not changed."]),
  "image.placement:typesetter_refused": explain(
    "A figure's image is not in the PDF: the typesetter could not read it. A labelled box stands where the figure goes.", PLACED_WHY,
    ["Look at what the evidence says. Save the picture again in a program that made it, or in another format, and give the new file to the figure."]),
  "image.vector:content_changes": explain(
    "Part of a vector figure does not stay a drawing in the PDF: it becomes pixels or is left out.",
    "Lines and text that become pixels can print soft or jagged, and what is left out is not in your book.",
    ["Look at the figure in the PDF. Change the drawing so that it does not use what the evidence names, and build again."]),
  "image.vector:not_inspected": explain(
    "What a vector figure keeps in the PDF could not be told.", "A part of the drawing may be pixels, or gone, without anyone having looked.",
    ["Look at the figure in the PDF at high magnification and compare it with the file."]),
  "image.font:font_may_differ": explain(
    "A drawing holds text, which the typesetter sets with a font it chooses. Where it lacks the font the drawing names, another face is used or the text does not show, with no warning from the typesetter.",
    "Labels in a figure can move, overlap, lose characters or disappear.",
    ["Compare the figure in the PDF with the drawing. To keep the letters exactly, turn the text into outlines (paths) in your drawing program and build again."]),
  "image.font:font_not_embedded": explain(
    "A PDF figure uses a font it does not hold, so whatever shows or prints the book picks a stand-in.",
    "The figure's text can look different, or lose characters, on another computer or in print.",
    ["Export the figure again with its fonts embedded, or its text turned into outlines, and build again."]),
  "image.font:not_inspected": explain(
    "Whether a PDF figure holds its fonts could not be told.", "A missing font would only show on another computer or in print.",
    ["Check the figure's fonts in a PDF viewer's document properties."]),
  "image.alt:no_alt": explain(
    "A figure has no alternative text.", "A reader who cannot see the figure learns nothing of what it shows.",
    ["Add alt=\"…\" to the figure block, saying what the figure shows."]),
  "image.credit:no_credit": explain(
    "A figure's image record states no credit.", "Readers and rights holders cannot tell whose picture it is, and a publisher usually asks.",
    ["Write the credit in the image record, if one is owed. If none is, record why in an explanation."]),
  "image.credit:no_image_record": explain(
    "A figure has no image record, so no credit is recorded for it.", "Nothing says whose picture it is.",
    ["Add an image record for the figure's file with its file_sha256, file_path, credit and permission."]),
  "image.permission:no_permission": explain(
    "A figure's image record states no permission, permission note or licence.",
    "A picture printed without permission can have to be removed. Stemma does not judge whether a stated permission covers your use.",
    ["Record the permission, a note on it, or the licence in the image record. If none is needed, record why in an explanation."]),
  "image.permission:no_image_record": explain(
    "A figure has no image record, so no permission is recorded for it.", "Nothing says that the picture may be used.",
    ["Add an image record for the figure's file with its file_sha256, file_path, credit and permission."]),
  "image.resolution:below_threshold": explain(
    "A picture has fewer pixels for each inch, at the size it is placed, than the print threshold. It is placed as it is, never enlarged by adding pixels.",
    "It may print soft or blocky.",
    ["Use a file with more pixels, or place it smaller with width=\"…%\". If it looks right in proof, or the book is not printed, you need do nothing. book_style.print_threshold_ppi in stemma.json sets the threshold."]),
  "image.resolution:image_unreadable": explain(
    "A picture's resolution could not be worked out, because its file was not read as a picture with a size.",
    "A picture too small to print well would not be reported.",
    ["Do what the evidence says, then run `check` again. On a copy that does not hold the image files, such as a build server, nothing needs doing; this stays reported."]),
  "image.metadata:location_metadata": explain(
    "A picture's file holds data about a place: a GPS position or place names. The values are not repeated. A build places a copy without it, as far as the build says; your file is not changed and still holds it. The copy keeps colour profiles (ICC, in PNG the iCCP chunk) and a PNG's suggested palettes (sPLT), which Stemma does not read and which can hold names.",
    "Anyone you give the file itself to, in a repository, a package or an upload, gets the place with it. It can give away a home, or a site that should not be located.",
    ["Before the file leaves your hands, make a copy without its metadata and share that. Keep your original. `scan release` looks for this in the files you name."]),
  "image.metadata:personal_metadata": explain(
    "A picture's file holds data that can identify someone or show more than the picture does, of the kinds the evidence names. A build places a copy without it, as far as the build says; your file is not changed. The copy keeps colour profiles (ICC, in PNG the iCCP chunk) and a PNG's suggested palettes (sPLT), which Stemma does not read and which can hold names.",
    "Anyone you give the file itself to gets this data too.",
    ["Look at the file's information in a picture viewer. Before sharing the file, make a copy without the data you do not want to give. Keep your original."]),
  "image.metadata:carried_into_pdf": explain(
    "A picture inside the built PDF still holds metadata, of the kinds the evidence names. Stemma leaves it out where it can, and could not here.",
    "Everyone who gets the PDF gets this data.",
    ["Do not pass this PDF on until you have looked. Replace the figure's file with a copy that has no metadata and build again, and report this to Stemma."]),
  "image.metadata:image_unreadable": explain(
    "A picture's metadata was not looked at, because its file was not read.", "A position or a name inside it would go unnoticed.",
    ["Do what the evidence says, then run `check` again. On a copy that does not hold the image files, nothing needs doing; this stays reported."]),
  "build.archival_pdf:tool_limit": explain(
    "No archival PDF was made: the typesetter could not write this book as PDF/A-2b. This is a limit of the tool, which the evidence quotes. The other PDFs were written. No figure was turned into pixels to get round it.",
    "A library, printer or publisher that asks for PDF/A has no file to take.",
    ["Do what the evidence says: for example, give a figure that is a PDF as an SVG instead, or fix a character no font holds, and build again. Where nobody asks for PDF/A, you need do nothing. Stemma never claims that a file conforms."]),
  "build.archival_pdf:cmyk_picture": explain(
    "No archival PDF was made: a picture may be in CMYK, and an archival PDF is made for black-and-white and RGB books only. The other PDFs were written.",
    "A library, printer or publisher that asks for PDF/A has no file to take.",
    ["Where you need the archival file, give the figures the evidence names in RGB or grey, and build again. Keep your originals."]),
  "build.print_pdf:bleed_not_understood": explain(
    "No print PDF was made: the bleed set in stemma.json is not one Stemma can use. book.pdf, without a bleed area, was written.",
    "A printer that asks for a bleed area has no file with one.",
    ["Write book_style.bleed as a length such as \"0.125in\" or \"3mm\", at most one inch, as your printer states it, and build again."]),
  "build.print_pdf:tool_limit": explain(
    "No print PDF was made: the typesetter could not make the pages with the bleed asked for as it made them without it. book.pdf was written.",
    "A printer that asks for a bleed area has no file with one.",
    ["Report this to Stemma with what the evidence says. Meanwhile ask your printer whether book.pdf will do."]),
  "package.leak:source_text_in_part": explain(
    "The PDF in the reviewer package holds a long run of words that a source also holds. Stemma does not change the PDF.",
    "Whoever is given the package can read those words. You may not mean to send them, or may not be allowed to.",
    ["Look at the pages named. If this is a quotation you print on purpose, record that with `annotate`. If not, cut or reword it in the chapter file, then build the package again. The package was written either way."]),
  "package.leak:local_path_in_part": explain(
    "The PDF in the reviewer package shows text that reads as a path on a computer, or holds a key or password.",
    "A path can name you or your folders, and a key can let someone else in.",
    ["Look at the pages named, take the path or key out of the chapter file, and build the package again."]),
  "package.leak:left_in_generated_part": explain(
    "A part of the reviewer package that Stemma wrote still holds something that should have been withheld. This is a Stemma defect.",
    "Whoever is given the package can read it.",
    ["Do not send the package. Look at the named file, and report the defect without copying what it holds."]),
  "package.leak:part_unreadable": explain(
    "The text of the PDF could not be read, so it was not searched for source text, paths or coordinates.",
    "The package can hold something you do not mean to send, and nothing here would show it.",
    ["Look through book.pdf yourself before you send the package."]),
  "package.leak:source_not_held": explain(
    "Some source files have no usable text in this project, so nothing in the package was compared with them.",
    "The package can copy text from those sources without any finding saying so.",
    ["Put the text of those source files back (`source restore`, or `source verify` for what is wrong), then build again; or look through the package yourself."]),
  "build.uncommitted:uncommitted_changes": explain(
    "The project had changes that git does not yet hold when this was built.",
    "Nobody can later get back the exact files this PDF was built from.",
    ["Commit the files listed in the evidence and build again, if you need to be able to reproduce this PDF."]),
  "build.uncommitted:no_commit": explain(
    "The project has no git commit, so nothing records the files this was built from.",
    "Nobody can later get back the exact files this PDF was built from.",
    ["Commit the project to git and build again, if you need to be able to reproduce this PDF."]),
  "build.uncommitted:git_unavailable": explain(
    "Whether the project had uncommitted changes could not be told, because git could not be asked.",
    "Nobody can later tell which files this PDF was built from.",
    ["Install git, or repair the repository so that `git status` works there, and build again."]),
  "cite.key:key_unknown": explain(
    "A citation uses a key that no source record holds.", KEY_WHY,
    ["Correct the key in the citation, or add a source record with that key. If a source you have should answer to it, `key rename` that source to it and then back, which keeps it as an alias."],
    ["repoint", "add_source", "remove_citation"]),
  "cite.key:key_ambiguous": explain(
    "A citation uses a key that more than one source record holds.", KEY_WHY,
    ["Give each source its own key."], ["rename_key"]),
  "cite.key:key_missing": explain(
    "A citation record names no citation key and no source.", KEY_WHY,
    ["Add the key of the source being cited, or remove the citation."], ["repoint", "remove_citation"]),
  "cite.key:key_unbound": explain(
    "A citation in the manuscript is not tied to any source: its key is `?`.", KEY_WHY,
    ["Add or choose the source it means and write that source's key in place of `?`, or remove the citation."],
    ["repoint", "add_source", "remove_citation"]),
  "cite.key:source_unreadable": explain(
    "A citation's key could not be looked up because at least one source record cannot be read.",
    "The unreadable file may or may not be the source this citation means.",
    ["Repair the unreadable source record first (see the record.valid finding), then run `check` again."]),
  "cite.key:check_error": explain(
    "The check itself failed while running, so this was not checked.", "This is a defect in Stemma, not a pass.",
    ["Report the defect together with the Stemma version."]),
  "bib.uncited:not_cited": explain(
    "A source is listed for the built bibliography but cited nowhere.",
    "The bibliography would list a work the book never cites, or a citation you meant to make is missing.",
    ["Cite it, remove it from bibliography_include in stemma.json, or keep it on purpose and record why."],
    ["add_citation", "remove_from_bibliography"]),
  "bib.uncited:no_manuscript": explain(
    "Whether a listed source is cited could not be checked: there is no manuscript and there are no citation records.",
    "An unused bibliography entry would go unnoticed.",
    ["Add citation records for the citations in your manuscript, or run this again once the manuscript is in the project."]),
  "bib.uncited:manuscript_unreadable": explain(
    "Whether a listed source is cited could not be checked: no chapter read here cites it, and at least one manuscript file was not read.",
    "The unreadable file may be where this source is cited.",
    ["Deal with the file named in the record.valid finding, then run `check` again."]),
  "bib.uncited:citation_unreadable": explain(
    "Whether a listed source is cited could not be checked: at least one citation record cannot be read.",
    "The unreadable file may be the citation of this source.",
    ["Repair the unreadable citation record first (see the record.valid finding), then run `check` again."]),
  "bib.uncited:check_error": explain(
    "The check itself failed while running, so this was not checked.", "This is a defect in Stemma, not a pass.",
    ["Report the defect together with the Stemma version."]),
  "source.held:no_source_file": explain(
    "A cited source has no source file in the project, so this citation is unchecked.", HELD_WHY,
    ["Capture the source: `ingest`, or `source convert <original> --source <id>`. For a book held only on paper, supply a transcription made by a recognition tool or typed. Writing can carry on meanwhile."], ["capture_source", "remove_citation"]),
  "source.held:no_text": explain(
    "A cited source's files hold no text, so this citation is unchecked.", HELD_WHY,
    ["Capture a copy of the source whose text can be read, or supply a transcription."], ["capture_source"]),
  "source.held:record_unreadable": explain(
    "Whether this cited source's text is here could not be checked: a source file's manifest cannot be read.", HELD_WHY,
    ["Repair the unreadable file first (see the record.valid finding), then run `check` again."]),
  "source.held:source_damaged": explain(
    "A cited source has a source file that is damaged, so it is not used and this citation is unchecked.", HELD_WHY,
    ["See the source.pages and record.valid findings on that source file. Restore it from git, or record your own edit with `source seal`."], ["restore_source"]),
  "source.held:text_not_held": explain(
    "The text of this cited source is not in this copy of the project, so this citation could not be checked.", HELD_WHY,
    ["See the source.pages finding for that source file. `ingest --fetch` fetches the original again and writes the text if it converts to exactly what the manifest records; `ingest --originals <dir>` does the same from a copy you have."], ["capture_source"]),
  "source.held:check_error": CHECK_FAILED,
  "source.pages:not_held": explain(
    "The source's text is not held here: its manifest is present and none of its page or section files is. Nothing shows that anything is damaged.",
    "Quotations, pages and anything else that rests on this text cannot be checked in this copy of the project.",
    ["Fetch it again with `ingest --fetch --actor <kind>:<name>`, which asks the recorded addresses, or give a copy of the original with `ingest --originals <dir>`. The text is written only if it is exactly what the manifest records. If you keep the text elsewhere, or it was typed or recognized by another tool, copy it back."], ["capture_source"]),
  "source.pages:part_missing": explain(
    "A page or section file that the manifest lists is missing.", STRUCTURE_WHY,
    ["Restore the file from git."], ["restore_source"]),
  "source.pages:part_edited": explain(
    "A page or section file differs from the digest its manifest records.", STRUCTURE_WHY,
    ["If you meant to edit it, record the edit with `source seal <text id> --actor person:<name>`. Otherwise restore it from git."], ["restore_source"]),
  "source.pages:part_unlisted": explain(
    "A page or section file is in the source directory but not in its manifest.", STRUCTURE_WHY,
    ["Remove the file, or convert the source again."], ["restore_source"]),
  "source.pages:part_unreadable": explain(
    "A page or section file cannot be read.", STRUCTURE_WHY,
    ["Restore the file from git."], ["restore_source"]),
  "source.pages:part_index": explain(
    "A page or section file's place does not agree with its name or its manifest.", STRUCTURE_WHY,
    ["Restore the files from git; their order is part of what is checked."], ["restore_source"]),
  "source.pages:part_sequence": explain(
    "The manifest does not list the pages or sections in sequence.", STRUCTURE_WHY,
    ["Restore the manifest from git."], ["restore_source"]),
  "source.pages:page_count": explain(
    "The pages of the source file do not match the number of pages in the original.", STRUCTURE_WHY,
    ["Restore the missing pages from git, or convert the original again. A source file that holds only some pages must say so."], ["restore_source"]),
  "source.pages:part_invalid": explain(
    "A source file's manifest or a part breaks the source file format, so its completeness could not be checked.", STRUCTURE_WHY,
    ["See the record.valid finding and correct it."], ["restore_source"]),
  "source.pages:check_error": CHECK_FAILED,
  "source.labels:label_repeated": explain(
    "Two pages in sequence carry the same printed label.", LABEL_WHY,
    ["Look at the page images. Correct the page map (`source label`), or leave a page without a label if its number is not established."], ["relabel"]),
  "source.labels:label_backwards": explain(
    "Printed page labels go backwards.", LABEL_WHY,
    ["Look at the page images. A second numbering bound into one file can do this: label only the pages of the work you cite."], ["relabel"]),
  "source.labels:label_jump": explain(
    "Printed page numbers advance by more than the pages do, as when pages are missing from the original or a label is wrong.", LABEL_WHY,
    ["Nothing in the text shows that the pages run on. If leaves are missing from your copy, capture a complete one; if a label is wrong, correct the page map (`source label`)."], ["relabel", "capture_source"]),
  "source.labels:folio_differs": explain(
    "A page number printed on a page differs from the label recorded for that page.", LABEL_WHY,
    ["Look at the page image and correct whichever is wrong."], ["relabel"]),
  "source.labels:check_error": CHECK_FAILED,
  "source.footnotes:marker_without_note": explain(
    "A note marker in the text has no note on its page or section.", NOTE_WHY,
    ["Compare the page with the original. The note may continue from or onto another page, or the conversion may have lost it."]),
  "source.footnotes:note_without_marker": explain(
    "A note has no marker in the text of its page or section.", NOTE_WHY,
    ["Compare the page with the original. If the note continues from an earlier page, mark its block continued."]),
  "source.footnotes:check_error": CHECK_FAILED,
  "source.original:original_not_upstream": explain(
    "A source file was converted from an original that none of the source's upstream records names.", ORIGINAL_WHY,
    ["Check which original is right. Record its upstream (`ingest --plan`), or retire this source file."]),
  "source.original:conversion_differs": explain(
    "A fresh conversion of the original does not give the committed text, after a person's corrections are undone.", ORIGINAL_WHY,
    ["Look at the differing readings. If a person edited the words, mark the change as a correction; otherwise restore the file, or convert the original again and retire this one."]),
  "source.original:comparison_stale": explain(
    "The text or the tools changed after the last fresh conversion was compared, so it no longer says anything.", ORIGINAL_WHY,
    ["Run `source verify <text id> --original <file>`, or `ingest` with the originals."], ["verify_original"]),
  "source.original:text_not_held": explain(
    "A source file's text is not here, so it was not compared with its original.", ORIGINAL_WHY,
    ["See the source.pages finding for this source file."]),
  "source.original:original_not_held": explain(
    "No copy of a source file's original is held on this computer, and no comparison of it is recorded, so the text was not compared with its original.", ORIGINAL_WHY,
    [ORIGINAL_NOT_HELD_GUIDANCE], ["verify_original"]),
  "source.original:check_error": CHECK_FAILED,
  "claim.complete:claim_incomplete": explain(
    "A claim in the ledger is incomplete: the evidence names what is missing of a note behind it, a confidence level and a reason.", CLAIM_WHY,
    ["For a missing note, record a note on the source passage and link it to the claim with an attestation; a passage linked directly is not a note, and a retired note or attestation no longer counts, nor does one that breaks a rule (see the record.valid findings). For a missing confidence level (low, medium or high) or reason, add them to the claim. Stemma has no command that edits a record: change the claim's file and run `fmt` on it. If you no longer hold the claim, retire it. Writing can carry on meanwhile, and a claim that is rightly left as it is, such as your own thesis, can be explained or dismissed."]),
  "claim.complete:record_unreadable": explain(
    "Whether a note lies behind this claim could not be checked: a record that could link it to one cannot be read. Any other missing part is named in the evidence.", CLAIM_WHY,
    ["Repair the files named in the evidence (see the record.valid findings), then run `check` again. Add whatever else the evidence names as missing."]),
  "claim.complete:check_error": CHECK_FAILED,
  "construct.complete:construct_incomplete": explain(
    "An entry in the construct register is incomplete: the evidence names what is missing of ownership (the author's own, or borrowed), a definition and, for a borrowed one, the source it is taken from.",
    "Without them nobody can tell later what the concept means in this work, whose it is, or where it came from, and its meaning can drift or its credit move without notice.",
    ["Add what is missing with `record edit`: `ownership` is author or borrowed, which only the author can say (a construct a model suggested never states it, so it stays incomplete until they do), `definition` says what the term means in this work, and a borrowed construct names its source in `origin_source`. Never write a definition, an owner or a source nobody has given you: ask the author, or leave the finding open. If you no longer use the concept, retire the entry. Writing can carry on meanwhile."]),
  "construct.complete:record_unreadable": explain(
    "Whether a borrowed construct names its source could not be checked: that source's record cannot be read.",
    "The link from the concept to where it came from cannot be followed.",
    ["Repair the file named in the evidence (see the record.valid findings), then run `check` again."]),
  "construct.complete:check_error": CHECK_FAILED,
  "construct.credit:record_unreadable": explain(
    "Whom the text credits a construct to could not be checked: a registered originator's record cannot be read.",
    "The person named may be that originator.",
    ["Repair or point at the originator's agent record named in the evidence (see the record.valid findings), then run `check` again."]),
  "construct.credit:attribution_not_read": explain(
    "A registered construct stands beside a name or a citation in a way this check does not judge. It is listed for information.",
    "Credit given in these words was not compared with the register, so a wrong one would not be reported.",
    ["Nothing needs doing. The check reads only a possessive or a parenthetical citation directly beside a construct's label, against the people the project records, and never reports a failure: one that names someone other than a registered originator may give that person's own use of the concept, or cite the claim made. To look at those, read the words and whom they name in the evidence."]),
  "construct.credit:check_error": CHECK_FAILED,
  "claim.inactive:claim_retired": explain(
    "A passage in the manuscript is marked as asserting a claim that has been retired. The mark now links the text to nothing.",
    "A retired claim is one that is no longer held. Text still marked with it may argue something you gave up, and nothing now records what that text rests on.",
    ["Reread the passage. If it still says something you hold, put the ID of a claim in effect in its mark (the evidence names a replacement where one is recorded). If not, revise or remove the words. If they assert no recorded claim, remove the claim mark and keep the text. Writing can carry on meanwhile."]),
  "claim.inactive:check_error": CHECK_FAILED,
  "review.listed:not_listed": explain(
    "A record names a person who is not on the project's list of reviewers in stemma.json.",
    "The project counts only the people on that list as human review. A name off it may be someone the list leaves out, a name spelled another way, or a name nobody on the project gave, so what the record says this person wrote, reviewed or decided is not what the project counts as a person's review. Nothing was refused, and the record and its review mark are unchanged.",
    ["Look at the record and at who the evidence names. If the person should count, a person on the project adds the name, written exactly as the record has it, to reviewers in stemma.json; an assistant never adds a name to it. If the name is a listed reviewer's written another way, or nobody on the project gave it, a person can review the record again under their listed name. A person may also explain or dismiss this finding. Writing can carry on meanwhile."]),
  "review.listed:check_error": CHECK_FAILED,
  "cite.unlinked:no_claim": explain(
    "A citation is linked to no recorded claim, so nothing says what it is cited for. It is listed for information.",
    "Without that link, nothing records which assertion this source is meant to bear on, so whether the source supports it cannot be followed or judged.",
    ["Nothing needs doing. To link it to a claim you hold: in a manuscript, enclose the words and the citation in a claim mark naming that claim, as in [the words [@key page=\"3\"]]{.claim ids=\"clm-…\"}; without a manuscript, the citation record names it in `claims`. Many citations, such as pointers to further reading, are rightly linked to none."],
    ["link_claim"]),
  "cite.unlinked:check_error": CHECK_FAILED,
  "takeover.removal:claim_uncited": explain(
    "You removed a citation from this claim in a round, and the claim has no other citation.",
    "The claim now stands in your text with no source. Nothing shows that it is supported, and removing the citation did not make it so.",
    ["Cite a source for it inside its claim mark in the chapter file, reword the claim (`record edit`), or retire it. If it needs no citation, dismiss this finding and say why (`annotate`). Never add a source you have not read to clear this. Writing and builds can carry on meanwhile."],
    ["add_citation"]),
  "takeover.removal:manuscript_unreadable": explain(
    "Whether a claim you removed a citation from is cited again could not be checked: a manuscript file was not read.",
    "The unreadable file may be where the claim stands, with or without a citation.",
    ["Repair the chapter file named in the record.valid finding, then run `check` again."]),
  "takeover.removal:check_error": CHECK_FAILED,
  "document.sentence:sentence_stale": explain(
    "A citation record says a sentence of a document outside the manuscript cites a passage, and the document no longer holds that sentence.",
    "The document's words have changed since the citation was recorded, so the record may no longer say what the document cites, and a reader cannot see which passage stands behind what it says now.",
    ["Find the sentence in the document named in the evidence. If its new words still rest on the same passage, record them again (`report record` with the sentence's `document`) and retire this record. If the sentence is gone, retire this record. Stemma never changes the document itself: edit it through the tool that governs it, if at all."]),
  "document.sentence:quotation_not_cited": explain(
    "A sentence of a document outside the manuscript quotes words that none of the passages its citations name holds.",
    QUOTE_WHY,
    ["Compare the quoted words in the evidence with the passages the sentence cites. If the words are right, capture the passage that holds them and record the sentence again with it. If the document misquotes, correct it through the tool that governs it, then record the sentence again; Stemma never changes the document."]),
  "document.sentence:root_matches_nothing": explain(
    "A pattern in `documents` in stemma.json matches no file, so nothing under it was read.",
    "Citations recorded for documents under this pattern cannot be compared with them, so they are unchecked.",
    ["Check the pattern against where the documents are: it is relative to the folder that holds stemma.json, as in ../docs/**/*.md. Correct it with a text editor, or remove it if the documents have moved away for good."]),
  "document.sentence:root_matches_nothing_yet": explain(
    "A pattern in `documents` in stemma.json matches no file yet, and no citation names a document, so there was nothing under it to check.",
    "Nothing is unchecked yet. Once citations are recorded for documents under this pattern, they can be compared with them only if the pattern matches the files.",
    ["If the documents are still to be written, nothing needs doing: this goes once a file matches. Otherwise check the pattern against where the documents are: it is relative to the folder that holds stemma.json, as in ../docs/**/*.md."]),
  "document.sentence:document_not_in_roots": explain(
    "A citation record names a document that no pattern in `documents` in stemma.json matches, so the document was not read.",
    "Stemma reads only the documents the project names, so this citation's sentence is unchecked.",
    ["If the document belongs to the project, add a pattern that matches it to `documents` in stemma.json. If the record names the wrong path, retire it and record the sentence again with the right `document`."]),
  "document.sentence:document_unread": explain(
    "A citation record names a document under a document root that is missing or cannot be read as UTF-8 text, so its sentence was not compared.",
    "Until the document can be read, nothing shows whether it still holds the recorded sentence.",
    ["Check that the document is where the record says, relative to the folder that holds stemma.json, and that it is a UTF-8 Markdown file. If it was renamed, record its sentences again under the new path and retire the old records."]),
  "document.sentence:check_error": CHECK_FAILED,
  "draft.marked:no_key_and_locator": explain(
    "A passage is marked as needing a source, and neither the passage itself nor a note marked on it holds a citation with both a source key and a locator, such as a page.",
    "A reader cannot tell where this assertion comes from or where to look, and it may rest on nothing that anyone has read.",
    ["If you have a source for it, cite it inside the marked passage, or in a note whose marker lies in the passage or its sentence, with a key and a locator, ideally from a captured passage so that both are copied. If you have none yet, leave the mark: it keeps the gap in view. If the assertion needs no source, remove the mark. Never add a source you have not read to clear this."],
    ["add_citation"]),
  "draft.marked:check_error": CHECK_FAILED,
  "quote.self:own_claim": explain(
    "Words quoted and attributed to a source are the words, or part of the words, of a claim recorded as your own argument.",
    "A reader would take your argument to be what the source says, so that it appears to have support it may not have.",
    ["Look at the source's page. If the words are yours, remove the quotation marks and cite the source only for what it says. If they are the source's, the claim repeats them: reword the claim as your own argument, or record that it is not your own (`own`: false). The quote.present result says whether the source's text holds the words. Writing can carry on meanwhile."]),
  "quote.self:record_unreadable": explain(
    "Whether your quotations repeat your own argument could not be fully checked: a claim record cannot be read.",
    "The unreadable file may be the claim of yours whose words are quoted.",
    ["Repair the files named in the evidence (see the record.valid findings), then run `check` again."]),
  "quote.self:check_error": CHECK_FAILED,
  "source.changed:depends_on_retired": explain(
    "This rests on a source file or source that has since been replaced or retired.", CHANGED_WHY,
    ["Compare what you took from it with what replaced it, then correct or retire this item if it no longer holds. Stemma cannot yet record that you have looked, so the finding stays listed."]),
  "source.changed:text_changed": explain(
    "The text of a page or section changed after a passage this rests on was captured from it.", CHANGED_WHY,
    ["Look at the page, capture the passage again, and retire the old passage and anything copied from it that no longer holds."]),
  "source.changed:source_details_changed": explain(
    "The source's details changed after a passage this rests on was captured.", CHANGED_WHY,
    ["Check that the passage still belongs to the source as it is now recorded, and capture it again if it does."]),
  "source.changed:record_unreadable": explain(
    "Whether what this rests on has changed could not be checked: something it depends on cannot be read.", CHANGED_WHY,
    ["See the record.valid and source.pages findings: repair the file, or fetch text that is not held here, then run `check` again."]),
  "source.changed:retired_text_not_followed": explain(
    "A source file of this source was retired, and a citation with no record does not say whether it was written before or after.",
    CHANGED_WHY,
    ["Nothing needs doing: this is a limit of what was covered. Quotations, pages and locators are compared with the current text. What the sentence says in your own words is not."]),
  "source.changed:check_error": CHECK_FAILED,
  "quote.present:near_match": explain(
    "A quotation is not in the source's text as written. A passage close to it is; both are shown.", QUOTE_WHY,
    ["Compare the two texts, and look at the page itself, since converted or recognized text can be wrong. If your quotation is wrong, capture the passage by its address so the words are copied. An omission, an added word, a change of capitals or punctuation, an ellipsis or a bracketed edit all count as differences."], ["capture_passage"]),
  "quote.present:absent": explain(
    "A quotation was not found in the source's text.", QUOTE_WHY,
    ["Find the words (`passage find`) and capture them, or remove the quotation marks if these are your words or a paraphrase. If the page does hold these words, the source text is wrong there, or it is a different edition: record that, or capture the copy you quoted."], ["capture_passage", "capture_source"]),
  "quote.present:layout_differs": explain(
    "A quotation of preformatted text, such as code or command output, has the source's words but not its line breaks, indentation, or spacing; both are shown.", QUOTE_WHY,
    ["Capture the lines by their address so that they are copied with their layout, and for a citation record add it again from the passage and retire this one. A chapter file has no code block yet: quote one line within a sentence, exactly as it is spaced."], ["capture_passage"]),
  "quote.present:passage_differs": explain(
    "A passage record no longer matches the words at its address.", QUOTE_WHY,
    ["Do not edit the record's words. Capture the passage again from the source text and retire this one."], ["capture_passage"]),
  "quote.present:citation_differs": explain(
    "A citation made from a passage no longer says what the passage says: its quotation or locator was changed.", QUOTE_WHY,
    ["Add the citation again from the passage, so that both are copied, and retire this one."], ["capture_passage"]),
  "quote.present:text_unavailable": explain(
    "A quotation could not be compared: the text of its source cannot be used here.", UNCOMPARED_WHY,
    ["See the source.held and source.pages findings, then capture or repair the source's text."], ["capture_source"]),
  "quote.present:poor_quality": explain(
    "A quotation was not found, but the only text is marked poor, so this does not show that the source lacks it.", UNCOMPARED_WHY,
    ["Look at the page itself, or capture a better text."], ["capture_source"]),
  "quote.present:anchor_not_found": explain(
    "A note extract could not be compared: none of the passages it is anchored to can be found in the source text.", UNCOMPARED_WHY,
    ["See the findings on its passages, and anchor the note to a passage that is in the text."]),
  "quote.present:unattributed_quotation": explain(
    "Words in quotation marks, or in a block quotation, could not be tied to one citation, so they were not compared with any source.", UNCOMPARED_WHY,
    ["Cite the source in the same sentence. Where the sentence has more than one citation, name the one quoted, as in [the words]{.quote cite=\"2\"}. If the words are not a quotation from a source, mark them [the words]{.not-quote}."],
    ["add_citation"]),
  "quote.present:unpaired_quote_mark": explain(
    "A double quotation mark has no partner, so the words it was meant to enclose were not read as a quotation.", UNCOMPARED_WHY,
    ["Add the missing mark in the same paragraph. For a sign that is not a quotation mark, such as inches, use the prime sign \u2033."]),
  "quote.present:check_error": CHECK_FAILED,
  "quote.page:wrong_page": explain(
    "The quoted words are in the source, but not where the citation says.", PAGE_WHY,
    ["Look at the place found, and correct the citation's locator, ideally by citing a captured passage so that the locator is copied."], ["repoint", "capture_passage"]),
  "quote.page:partly_on_page": explain(
    "The quotation runs beyond what the citation names, for example over a page break.", PAGE_WHY,
    ["Cite every page the words lie on, as a captured passage does."], ["repoint", "capture_passage"]),
  "quote.page:place_unknown": explain(
    "Where the quoted words lie could not be compared with the locator: that part of the text has no such page label, chapter, section or paragraph.", PAGE_WHY,
    ["Establish the page labels (`source pages`, `source label`) from what shows them, or cite a locator the source's text has."], ["relabel"]),
  "quote.page:check_error": CHECK_FAILED,
  "locator.extent:outside_extent": explain(
    "A citation's locator is outside the extent recorded for the work.", LOCATOR_WHY,
    ["Check the locator against the work and correct it. If the recorded extent is wrong, correct the source record."], ["repoint"]),
  "locator.extent:crosses_chapter": explain(
    "A cited page range runs across more than one chapter of the book.", LOCATOR_WHY,
    ["Check the page range against the book's chapters and cite the chapter the words come from, or cite each chapter's pages on its own."], ["repoint"]),
  "locator.extent:wrong_chapter": explain(
    "A citation's pages fall in a different chapter of the same book.", LOCATOR_WHY,
    ["Check the page range against that chapter and correct the citation, or cite the chapter the pages belong to."], ["repoint"]),
  "locator.extent:outside_page_map": explain(
    "A cited page, chapter or paragraph is outside those in your source files.", LOCATOR_WHY,
    ["Check the number against the source and correct it. If it is right, your source file holds only part of the work or leaves that page without a label."], ["repoint", "capture_source"]),
  "locator.extent:section_not_found": explain(
    "A citation names a section, or a paragraph within one, that is not among the headings and paragraphs in your source files.", LOCATOR_WHY,
    ["Find the words with `passage find`, capture them, and cite the passage, so that the section and paragraph are copied. If the locator is right, your source file may hold only part of the work."], ["repoint", "capture_passage"]),
  "locator.extent:page_not_mapped": explain(
    "A cited page falls between labelled pages, on a page with no established label, so it could not be checked.", UNLOCATED_WHY,
    ["Look at the page. If its number can be established, add it to the page map and run `source label`."], ["relabel"]),
  "locator.extent:no_extent": explain(
    "A locator could not be checked: no extent is recorded for it, and no source file has its numbering.", UNLOCATED_WHY,
    ["For pages, label your source file's pages; a source with no pages cannot check a page number. For another kind of locator, record the work's extent on the source, taken from the work itself."], ["relabel"]),
  "locator.extent:unparsable_locator": explain(
    "A locator is not written in a form that can be compared with the work's pages or extent.", UNLOCATED_WHY,
    ["Write it as the printed label, or as a range with both ends in full, such as 41-43. Otherwise check it by hand."]),
  "locator.extent:record_unreadable": explain(
    "A locator could not be checked: a source file of this source cannot be read or is damaged.", UNLOCATED_WHY,
    ["See the record.valid and source.pages findings, repair the source file, then run `check` again."]),
  "locator.extent:text_not_held": explain(
    "A locator could not be checked: the text of this source is not in this copy of the project.", UNLOCATED_WHY,
    ["See the source.pages finding for that source file, and fetch its text again."]),
  "locator.extent:check_error": CHECK_FAILED,
  "meta.source:mismatch": explain(
    "The source record disagrees with what the captured copy states about itself.", META_WHY,
    ["Compare both values with the title page of the work. Correct the record if it is wrong; if the copy is a different edition or a misdescribed file, capture the right one."], ["correct_record", "capture_source"]),
  "meta.source:source_damaged": explain(
    "The source's details could not be compared with a copy: its source file is damaged.", META_WHY,
    ["See the source.pages finding and repair the source file."], ["restore_source"]),
  "meta.source:text_not_held": explain(
    "The source's details could not be compared with a copy: its text is not in this copy of the project.", META_WHY,
    ["See the source.pages finding for that source file, and fetch its text again."], ["capture_source"]),
  "meta.source:not_found_in_copy": explain(
    "Some of the source's details are shown neither by the copy's title page text nor by a saved catalogue record, and nothing contradicts them.", META_WHY,
    ["Nothing needs doing: this is a limit of what was covered. A saved lookup or a copy with a clearer text would corroborate more. The author may also record what the title page shows (`review add --scope source_details`)."]),
  "meta.source:nothing_to_compare": explain(
    "The source record has no title yet, so its details could not be compared with the copy.", META_WHY,
    ["Nothing needs doing. Once a title is recorded, it is compared."]),
  "meta.source:check_error": CHECK_FAILED,
  "meta.resolver:mismatch": explain(
    "The source record disagrees with a saved catalogue lookup.", META_WHY,
    ["Compare both with the work itself. Correct the record if it is wrong. A catalogue can be wrong or describe another edition: if so, keep the record and the finding shows the difference."], ["correct_record"]),
  "meta.resolver:no_lookup": explain(
    "The source's details have not been compared with any catalogue: no lookup that found the work is saved.", META_WHY,
    ["Nothing needs doing. `resolve` compares the source once an identifier is known; some works are in no catalogue it reads."], ["resolve"]),
  "meta.resolver:lookup_silent": explain(
    "A saved lookup states no title, so no title could be compared with it.", META_WHY,
    ["Nothing needs doing. A lookup by another identifier may state one."], ["resolve"]),
  "meta.resolver:set_date": explain(
    "A saved lookup is for one volume of a set and gives the set's date, and nothing else here shows the volume's year or contradicts it.", META_WHY,
    ["Nothing needs doing. A catalogue record that dates the volume, or a copy with a clearer title page text, would corroborate the year."]),
  "meta.resolver:check_error": CHECK_FAILED,
  "id.resolves:no_lookup": explain(
    "An identifier on the source record has not been looked up.", ID_WHY,
    ["Nothing needs doing. `resolve` looks up DOIs at Crossref and Internet Archive items; other identifiers cannot yet be looked up."], ["resolve"]),
  "id.resolves:not_found": explain(
    "A catalogue did not find the work this identifier should name.", ID_WHY,
    ["Check the identifier against the work and correct or remove it."], ["correct_record"]),
  "id.resolves:other_work": explain(
    "An identifier resolves to a work with a different title.", ID_WHY,
    ["Check which is wrong: the identifier or the record's title."], ["correct_record"]),
  "id.resolves:lookup_silent": explain(
    "The saved lookup states no title, or the record has none, so the identifier could not be compared.", ID_WHY,
    ["Nothing needs doing. It is compared once both state a title."]),
  "id.resolves:lookup_error": explain(
    "The saved lookup is a response that could not be read.", ID_WHY,
    ["Nothing needs doing. Running `resolve` again replaces it."], ["resolve"]),
  "id.resolves:check_error": CHECK_FAILED,
  "number.present:figure_absent": explain(
    "A figure in a sentence that cites this source was not found in the source's text.", NUMBER_WHY,
    ["Find the figure in the source and correct the sentence, or move the figure to a sentence that does not attribute it to this source. A converted or recognized text can also be wrong: look at the page."]),
  "number.present:figure_on_wrong_page": explain(
    "A figure in a sentence that cites this source was found in the source's text, but on none of the pages the citation names.", NUMBER_WHY,
    ["Look at the pages the figure was found on and at the page the citation names: correct the page it cites, or move the figure to a sentence that cites the page holding it. A converted or recognized text can also be wrong: look at the page."]),
  "number.present:several_citations": explain(
    "A sentence with a figure cites more than one source, so which one holds the figure could not be judged.", NUMBER_WHY,
    ["Nothing needs doing. A sentence that cites one source has its figures looked for there."]),
  "number.present:text_unavailable": explain(
    "A figure could not be compared: the source has no usable text.", NUMBER_WHY,
    ["Capture or repair the source's text."], ["capture_source"]),
  "number.present:check_error": CHECK_FAILED,
  "support.current:not_cited": explain(
    "No citation is linked to this claim, so no claim-support judgment of it is looked for.",
    "A checked-clean label says nothing about whether any source supports this claim.",
    ["Nothing needs doing. A claim is cited when a claim mark in a chapter file puts it around a citation, or without chapter files when a citation record names it in `claims`; its support is then looked at."]),
  "support.current:missing": explain(
    "No claim-support judgment is recorded for this cited claim and passage.", SUPPORT_WHY,
    ["Have the passage compared with the claim in a context that did not draft the claim: `support prepare <claim id> --passage <passage id>`, then `support record`. In the agent, ask for support checks. Writing can carry on meanwhile."], ["support_prepare"]),
  "support.current:stale": explain(
    "The claim-support judgment for this claim and passage is stale: what it judged has changed since.", SUPPORT_WHY,
    ["See what changed in the evidence. If the claim and the passage are as you want them, have the pair judged again (`support prepare`, `support record`). If the passage or its source was replaced, capture the passage again and point the claim's note at it first."], ["support_prepare"]),
  "support.current:partly_supported": explain(
    "A model judged that the passage supports this cited claim only in part. That is its judgment, not an established fact.", SUPPORT_WHY,
    ["Read the passage against the claim. If the model is right, narrow the claim or cite a passage that carries the rest; a changed claim or passage is judged afresh. If you judge the model wrong, you need change nothing: this stays reported while the claim and passage are unchanged, and you may explain or dismiss it. A later run that answers supported does not replace it."]),
  "support.current:unsupported": explain(
    "A model judged that the passage does not support this cited claim. That is its judgment, not an established fact.", SUPPORT_WHY,
    ["Read the passage against the claim. If the model is right, change the claim, or cite a passage that does support it; a changed claim or passage is judged afresh. If you judge the model wrong, you need change nothing: this stays reported while the claim and passage are unchanged, and you may explain or dismiss it. A later run that answers supported does not replace it."]),
  "support.current:no_source_passage": explain(
    "This cited claim reaches no source passage, so it is reported as unsupported. No model judged it.", SUPPORT_WHY,
    ["Capture the passage that supports the claim, name it in a note, and link the note to the claim with an attestation whose stance is supports or partly_supports. If nothing supports it, change the claim or take the citation out of its claim mark."], ["capture_passage"]),
  "support.current:passage_changed": explain(
    "The passage offered as this claim's support has changed or been retired, so it cannot be judged as it stands.", SUPPORT_WHY,
    ["See why in the evidence. Capture the passage again from the text now in the project, and point the claim's note or attestation at it."], ["capture_passage"]),
  "support.current:passage_unavailable": explain(
    "A passage offered as this claim's support cannot be read, so its support could not be checked.", SUPPORT_WHY,
    ["See the record.valid finding for that passage or for the record that names it, and repair or replace it."]),
  "support.current:text_unavailable": explain(
    "The text of the passage's source file cannot be read here, so whether a support judgment is still current could not be told.", SUPPORT_WHY,
    ["See the source.pages finding for that source file. Fetch or repair its text, then run `check` again."], ["restore_source"]),
  "support.current:record_unreadable": explain(
    "Whether this cited claim has support could not be checked: a record that could hold the answer cannot be read.", SUPPORT_WHY,
    ["See the record.valid finding on the file named in the evidence and repair it, then run `check` again."]),
  "support.current:check_error": CHECK_FAILED,
  "reference.implicit:allusion": explain(
    "No citation in the manuscript holds this claim, and one sentence of the manuscript stands bare while repeating its wording.",
    "A reader meets the claim's words with no source behind them, so nothing shows what the claim rests on; the repetition may be an allusion meant to carry a citation.",
    ["Look at the sentence named in the evidence. If it restates this claim, give that sentence its citation or link it to the claim; if the two only resemble each other, reword one of them. Writing can carry on meanwhile."],
    ["add_citation"]),
  "reference.implicit:check_error": CHECK_FAILED,
  "restricted.leak:value_found": explain(
    "A stored value of a restricted location is written in a file. The value is not repeated here.", RESTRICTED_WHY,
    ["Open the file at the position in the evidence and take the value out. Git history, earlier exports and builds, and anything already sent to a model may still hold it. Writing can carry on meanwhile."]),
  "restricted.leak:record_holds_value": explain(
    "A location record marked restricted holds geometry that only the store outside the project may hold. No output includes it.", RESTRICTED_WHY,
    ["Run `restricted mark <location id> --class restricted --release withhold`, with the record's ID from the file name: it moves the geometry to the restricted store. Git history may still hold it."]),
  "restricted.leak:store_absent": explain(
    "The project has restricted locations and the restricted store is not here, so no file was compared with their values.",
    "A restricted value written in a file or an output would go unnoticed here, and this output can disclose a restricted site's position.",
    ["On the computer that holds the store, run `check` or `scan release` again, or name it with --restricted-dir. Where the store is not meant to be, as on a build server, nothing needs doing; this stays reported. A site restricted with no exact value recorded anywhere has nothing to store."]),
  "restricted.leak:store_unreadable": explain(
    "An entry of the restricted store cannot be read, so its value was not looked for.", RESTRICTED_WHY,
    ["Repair the entry, or write it again with `restricted set <location id> --input -`."]),
  "restricted.leak:file_unreadable": explain(
    "A project file could not be read, so it was not compared with restricted values.", RESTRICTED_WHY,
    ["Make the file a readable UTF-8 file inside the project, then run `check` again."]),
  "restricted.leak:check_error": CHECK_FAILED,
  "coordinate.stray:coordinate_text": explain(
    "Text in a project file looks like a map coordinate. The value is not repeated here.", COORDINATE_WHY,
    ["Look at the position in the evidence. If it is a sensitive site, remove the value from the file (git history may still hold it). If it is public or not a coordinate, you need do nothing."]),
  "coordinate.stray:file_unreadable": explain(
    "A project file could not be read, so it was not scanned for coordinates.", COORDINATE_WHY,
    ["Make the file a readable UTF-8 file inside the project, then run `check` again."]),
  "coordinate.stray:check_error": explain(
    "The check itself failed while running, so this was not checked.", "This is a defect in Stemma, not a pass.",
    ["Report the defect together with the Stemma version."]),
  "catalog.incomplete:missing_or_invalid": explain(
    "The catalog is incomplete.", "Stemma cannot account for every record version in this checkout.",
    ["Compare the named path with Git. Recover missing bytes, or commit or move aside an unexplained segment."]),
  "catalog.incomplete:ignored_segment": explain(
    "A Git ignore rule matches this catalog segment.", "New catalog files that match the rule may be left out of commits.",
    ["Change the named ignore rule and add the affected segment to Git."]),
  "catalog.incomplete:pending_save": explain(
    "A pending catalog save is incomplete.", "Its expected bytes could not be found or read in this checkout.",
    ["Recover the segment, or run `catalog discard-pending <save-id>` with the save ID if you intentionally discarded the save."]),
  "catalog.incomplete:history_unavailable": explain(
    "Catalog completeness could not be verified.", "The files can be read locally, but the committed history is unavailable.",
    ["Use a complete Git checkout to verify the catalog against its history."]),
  "catalog.incomplete:check_error": CHECK_FAILED,
  "record.clash:multiple_heads": explain(
    "This record has more than one current version.", "No version can be used as the current record until a save supersedes the conflicting versions.",
    ["Inspect the named versions and use `record edit --keep <digest>` to save the version you intend."]),
  "record.clash:check_error": CHECK_FAILED,
  "catalog.revert_resurrected:reverted_line": explain(
    "A current head still reaches a line an authorized revert introduced.",
    "A later merge or copy can put that line back without anyone choosing it. Citations that use it stay unchecked until a later save supersedes it.",
    ["Inspect the reverted version and the current head, named in the evidence. Correct the record, or save the version you mean with `record edit --keep` and `--after-revert` for each reverted digest."]),
  "catalog.revert_resurrected:history_unavailable": explain(
    "The history this check needs is not available, so a reverted line could not be looked for.",
    "A shallow clone or a missing blob needed by the check leaves the question open.",
    ["Fetch the missing history, or check the project from a complete clone."]),
  "catalog.revert_resurrected:check_error": CHECK_FAILED,
} satisfies Record<string, Explanation>;

export type TemplateId = keyof typeof TEMPLATES;

export const LINK_ID_WORDS = 'each entry of this list needs its own `lid`: a short ID, 1 to 32 lowercase letters or digits, unique in this record and never changed or reused, such as {"lid": "a1", "role": "author", …}';

export const problemWords = (code: ProblemCode, field?: string): string =>
  (code === "missing_field" || code === "bad_link_id") && field?.endsWith("/lid") ? `${PROBLEMS[code]}: ${LINK_ID_WORDS}` : PROBLEMS[code];

export const PROBLEMS: Record<ProblemCode, string> = {
  not_an_object: "expected a JSON object",
  missing_field: "a required field is missing",
  wrong_type: "the value has the wrong type",
  not_a_list: "expected a list",
  value_not_allowed: "the value is not one of the allowed values",
  bad_time: "expected a time with an offset, such as 2026-01-05T09:58:00Z",
  bad_digest: "expected 64 lowercase hexadecimal characters",
  bad_id: "the ID does not have this kind's prefix followed by 8 to 40 lowercase letters or digits",
  unknown_kind: "the kind is missing or unknown",
  bad_citation_key: "the citation key uses characters or an ending that keys may not have",
  duplicate_citation_key: "another source holds the same citation key (keys differ by more than letter case)",
  duplicate_id: "another record has the same ID",
  bad_link_id: "expected 1 to 32 lowercase letters or digits",
  bad_figure_id: "a figure's ID begins `fig-`, as its figure block in the manuscript writes it",
  duplicate_name: "the same name appears twice in this list",
  sentence_digest_mismatch: "the sentence digest does not match the sentence text",
  text_digest_mismatch: "the text digest does not match the text",
  sentence_not_normalized: "the sentence text has extra or unusual white space",
  unknown_field: "the field is not part of the record format",
  wrong_location: "the file name or directory does not match the record",
  stray_file: "the file is not a .json record, a source manifest, or one of its page or section files",
  reference_missing: "no record has this ID",
  reference_wrong_kind: "the record with this ID is of a kind that is not allowed here",
  null_value: "null is not allowed; leave the field out",
  number_not_integer: "numbers must be whole and within the safe range; write others as strings",
  bad_size: "a size cannot be below zero",
  bad_page_range: "a page-map segment has an impossible or overlapping range of pages",
  bad_page_labels: "a page-map segment's labels do not fit its numbering style or its number of pages",
  label_evidence_missing: "a page-map segment gives printed labels without saying what evidence they come from",
  bad_original: "a digital original is tied by digest and size, and a physical one by a description and where it is held",
  bad_page_label: "a page's label, its status, and how it was determined do not agree",
  bad_part: "the part is not in the source file format",
  bad_scope: "a comparison's scope is one or more ranges of part indexes, sorted, each from no more than through, none overlapping and adjacent ones joined; it lists only parts inside it, and gives `part_set_sha256`, `words` and `agreed_words`, with no more agreed words than words",
  model_verification: "a model's review can only flag; it is never a person's verification",
  response_digest_mismatch: "the saved response does not match its digest",
  bad_repository_file: "a repository file names the repository by an http or https address with no user name, password or query, the full 40-digit commit, the file's path inside the repository, and its git blob id",
  untraceable_version:"how a version was learned is recorded with no version, or it says a rule read the version from the address and the rule does not read that version from the address recorded; give `version_basis` as author for a version you state yourself",
  bad_location: "a location is an http or https address with no user name or password, or, for a private copy, a name that is no path or address; none is listed twice",
  bad_address: "a passage address needs, for each part, a start before its end",
  bad_binding: "an annotation binds a sentence and its source, or one record, never both",
  unknown_csl_type: "not a CSL item type",
  unknown_csl_variable: "not a CSL variable name; names of people go in `contributions` and dates in `issued` or `dates`",
  unknown_csl_date: "not a CSL date variable",
  unknown_locator_term: "not a CSL locator term",
  origin_not_candidate: "where a candidate was found is recorded for a source the search does not list in `candidates`",
  bad_site: "a site limit is a host name alone, such as docs.example.org, with no scheme, path or port",
  bad_limit_date: "a date limit is a year, written YYYY, or a day that exists, written YYYY-MM-DD",
  limit_dates_reversed: "the date limit ends before it starts",
  decision_not_by_person: "a decision to admit or reject a source names a person who made it, not a model or software",
  bad_comment: "a reviewer comment keeps the limits of a comment file: a `comment_id` of 16 to 40 letters and digits, plain text of at most 5000 characters, and a one-line name of at most 200",
  choice_not_by_person: "a round choice is the author's, so it names a person who made it, not a model or software",
  choice_digests_differ: "a round choice that gives claim digests gives one for each claim it names",
  support_not_separate: "a claim-support judgment is saved only when it was made in a context separate from the one that drafted the claim",
  support_quote_not_in_passage: "the words a claim-support judgment quotes are not in the passage it judged, character for character apart from white space and the Unicode spelling of the same characters",
  support_problem_on_supported: "a verdict of supported names no problem; a claim that goes beyond, overstates or reverses its passage is partly supported or unsupported",
  support_not_by_model: "a claim-support verdict is a model's judgment, so the stamp of who checked names a model",
  empty_value: "the value is empty",
  repeated_entry: "the same record is listed twice",
  concludes_on_premise: "a relation between claims cannot conclude on one of its own premises, or on or from itself",
  wrong_conclusion_kind: "a relation that undercuts concludes on another relation (an inference record), and one that supports or attacks concludes on a claim",
  relates_to_itself: "a construct cannot be related to itself",
  bad_date: "a date is a day that exists, written YYYY-MM-DD; leave it out where the day is not known",
  bad_path: "a path is inside the project, written with `/`, and is no path on someone's computer; an image's file is not under `sources/` or `records/`",
  secret_in_address: "an address carries a parameter that commonly holds a key, token, signature or password; record the address without it, and replace the secret if the project was shared",
  activity_not_by_model: "a record of AI work says the model it names did the work; `performed.by` is that model, and a person's own work is recorded elsewhere",
  finding_not_by_model: "an audit finding is a model's, so `found.by` names a model",
  confirmed_without_result: "an audit finding is confirmed only by a failing result of a scripted check, named in `result`, at the citation stage; otherwise it is suspected, whatever passages it names",
  bad_guidance_id: "a voice guidance entry is named by at most 40 lowercase letters, digits and single hyphens",
  bad_position: "a position is a longitude from -180 to 180 and a latitude from -90 to 90, each a decimal written as text",
  bad_geometry: "a Point has one position; a Polygon is one closed ring, its last position the same as its first, with at least three different corners",
  public_not_by_person: "only a person marks a location public; a model or script that records an unmarked location leaves `sensitivity` out",
  public_release_not_exact: "a public location is shown as recorded, so its release is exact; to hide or generalize it, mark it restricted",
  restricted_release_exact: "a restricted location is never released exactly; its release is withhold, or area with a broad polygon",
  release_not_by_person: "showing a broad area for a restricted location is a person's choice, so `sensitivity.decided` names a person",
  admission_differs: "differs from the outcome of the latest decision record on this source",
  note_without_passage: "an extract or paraphrase note names no passage, so nothing shows where in its source it comes from; capture the passage (`passage capture`) and name it in `passages`, or make the note a comment if it is a remark of your own",
  front_matter_missing: "the file does not begin with a front matter block",
  front_matter_unreadable: "the front matter is not one readable JSON object",
  text_outside_block: "there is text before the first block line",
  unknown_annotation: "an annotation is not one the source file format defines, or is not closed",
  unknown_role: "a block's role is not one the source file format defines",
  raw_angle: "a < in source text must be written as an entity, so that source text cannot form an annotation",
  correction_not_by_person: "a correction names a person; source text is not corrected by a model or script",
};

export const problemTemplate = (problem: Problem): TemplateId => `record.valid:${problem.reason}`;

interface FindingParts {
  check: string;
  outcome: Outcome;
  reason?: string;
  subject: string;
  locus: string;
  source?: string;
  sentence?: Result["sentence"];
  item?: Result["item"];
  evidence?: Evidence[];
  coverage?: boolean;
  keyedFrom?: string[];
}

export function result(parts: FindingParts): Result {
  const { check, outcome, reason, subject, locus, source, sentence, item, keyedFrom } = parts;
  const explanation = outcome === "pass" ? undefined : TEMPLATES[`${check}:${reason}` as TemplateId];
  if (outcome !== "pass" && !explanation) throw new Error(`no explanation for ${check}:${reason}`);
  return {
    ...(keyedFrom ? { [KEYED_FROM]: keyedFrom } : {}),
    finding_key: digest({ check, subject, source, locus }),
    check,
    outcome,
    ...(reason ? { reason_code: reason } : {}),
    subject,
    ...(sentence ? { sentence } : {}),
    ...(source ? { source } : {}),
    ...(item ? { item } : {}),
    evidence: parts.evidence ?? [],
    fixes: [...(explanation?.fixes ?? [])],
    rules: [],
    message: explanation?.message ?? "Nothing was found by this check here.",
    why: explanation?.why ?? "",
    suggestions: [...(explanation?.suggestions ?? [])],
    annotations: [],
    ...(parts.coverage && outcome === "unverifiable" ? { coverage_only: true } : {}),
    open: outcome === "fail" || (outcome === "unverifiable" && !parts.coverage),
  };
}

export function sortResults(results: Result[]): Result[] {
  return results.sort((a, b) =>
    compareCodePoints(a.check, b.check) || compareCodePoints(a.subject, b.subject) || compareCodePoints(a.finding_key, b.finding_key));
}
