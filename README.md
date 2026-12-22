# Stemma

**Create rigorous research reports and books.**

Research technical subjects with Claude: documentation for the version you name,
release notes, papers and engineering write-ups. The Stemma plugin keeps their
text in your project, checks your citations and quotations against it, and
explains what it finds in plain language. Books and articles in any field work
the same way. Ask in plain words; there is nothing else to set up.

A *stemma codicum* is the family tree of a text's manuscripts: it shows which copy
derives from which. Stemma gives your citations a line of descent back to each
original source.

Pre-release. [Read more on the website](https://documentdrivendx.github.io/stemma/),
including [how it works](https://documentdrivendx.github.io/stemma/how.html) and
two worked examples that an AI model made and no person has reviewed:
[PostgreSQL for web applications](https://documentdrivendx.github.io/stemma/postgres.html),
a technical research report, and
[Darwin and coral reefs](https://documentdrivendx.github.io/stemma/darwin.html),
from the history of science.

## Research in rounds

1. **Gather:** record each work, saying where each detail came from.
2. **Capture and read:** convert your copy to Markdown in your project, page by
   page, with a record of where it came from.
3. **Write and cite:** choose a passage and let a script copy its words and
   page, or record a citation you already have.
4. **Check:** scripts compare those records with your source files.
5. **Decide:** look at the page, then fix, replace, or leave it. Nothing is
   blocked.

Then go round again with a new source, a better scan, or a corrected sentence.

## Install

Installing the plugin is the only installation there is. The plugin and Claude
set up everything else themselves.

Install it from the DocumentDrivenDX marketplace with Claude Code. On Windows,
Stemma's tools need Git Bash; without it, Claude runs Stemma's commands through
its PowerShell launcher.

```sh
claude plugin marketplace add DocumentDrivenDX/plugins
claude plugin install stemma@documentdrivendx
```

That also installs [docsync](https://github.com/DocumentDrivenDX/docsync), which
Stemma uses when you want to edit a manuscript with others, in a Claude Doc or in
a Word file in a shared OneDrive, Dropbox or iCloud Drive folder. If an update
leaves Claude saying that docsync is not installed, install it by name:

```sh
claude plugin install docsync@documentdrivendx
```

To update to the latest release, refresh the marketplace, update the plugin, and
restart Claude:

```sh
claude plugin marketplace update documentdrivendx
```

```sh
claude plugin update stemma@documentdrivendx
```

### Antigravity

In the Antigravity desktop app or IDE, paste this prompt into a chat to install
from the same repository without using a terminal:

> Clone `https://github.com/DocumentDrivenDX/plugins` into `~/.gemini/config/ddx-plugins` and register its `plugins/` folder in `~/.gemini/config/plugins.json`.

Run `git -C ~/.gemini/config/ddx-plugins pull` to update, or install Stemma
individually with the `agy` CLI from a local clone:

```sh
agy plugin install ./plugins/stemma
```

On first use Claude fetches a pinned copy of the Bun runtime, checks it against a
digest shipped in the plugin, and keeps it in the plugin's own data directory. It
changes no system or shell setting, and Claude's usual permission prompts apply.

Stemma runs locally on your computer inside a local session (Claude Code, Claude
Desktop's local Code tab, or Antigravity) against a local folder or clone of
your project. It has no hosted website or online URL: when you ask Claude to
browse your evidence or open the explorer (web interface), Claude starts a local
server on your computer and opens your browser directly. Claude chat and web
sessions cannot run Stemma's local tools or start the explorer.

To run `stemma check` in another repository's CI without the plugin, each
release also attaches the command line as one file, `stemma.js`, with its
SHA-256. [docs/release-file.md](docs/release-file.md) gives the download
address, the Bun version it needs and an example step. A service that runs
Stemma on a throwaway clone of a repository, committing the files under review
there and pushing nothing, follows [docs/disposable-clone.md](docs/disposable-clone.md),
which says which checks then differ.

## What to ask Claude

- "Start a Stemma project in this folder."
- "Take over my chapter from this Word file, with my reference library."
- "Go through the references that failed, one at a time."
- "Search for sources on connection pooling, our own sources first."
- "Outline the book from my thesis and claims, then draft chapter 2."
- "Build a draft PDF of my chapters."
- "Make a package for my reviewer."
- "Add a source record for this book, taking the details from its title page."
- "Capture this PDF as my copy of that source. I downloaded it from the library today."
- "Tag these three as arguing against the theory, then list them."
- "Find where that book discusses atolls, and capture the passage I choose."
- "Record the citations in this chapter."
- "Check the project and explain what is open."
- "Check whether the passages support the claims in this chapter."
- "What does that book say on page 89?"
- "Are any of my source files missing or changed?"
- "Let me browse and search my evidence."
- "Open the web interface and remember that my PDFs live in this folder."
- "Show me that citation on my screen."

## Before you add material

Your project holds the full text of your sources, so anyone who can read the
repository can read them, and publishing it publishes them. Anything in a project
may also be sent to the AI model: Stemma is for material that may be sent to a
language model, and it holds back no individual source. Original files such as
PDFs and page images stay out of the repository.

## What it does

- Keeps sources and citations as plain record files in your project.
- Takes over a chapter you have already written, from a Word file or a PDF, with
  your reference library in BibLaTeX, CSL-JSON or RIS. It reads author-date
  citations, Zotero, Mendeley and EndNote fields in Word, and references typed
  in footnotes and endnotes. It records the sources and citations it finds,
  writes a Stemma copy of the chapter, and reports what it could not match; your
  file is only read. A PDF shows less than a Word file, and the report says what
  it could not tell. Claude then goes through the failing references with you,
  one choice of yours at a time, and the checks run again after each.
- Once your sources' text is held, links each quotation in a taken-over chapter
  to the place in its source where the words stand, so that the explorer can
  highlight it, and lists each citation it could not place, with why.
- Searches your project's own sources first and says which it could not search.
  Claude searches elsewhere with its own tools, within the limits you set, and
  Stemma records each search, its candidates, and your decision to admit or
  reject each one, with coverage by language, period and region. Stemma itself
  searches nothing outside your project.
- Records your thesis, audience, scope and citation style, and keeps the outline
  and chapter plans Claude derives from them and your claims. Claude drafts a
  chapter from the notes and claims its plan names, carrying citation keys and
  pages, in a voice profile you choose or adjust from your own writing. It can
  audit a chapter, rival readings first, and state from the records how AI was
  used. What Claude proposes is marked unreviewed until you review it.
- Lets a source start as just its file and gain text, identifiers, catalogue
  details, and tags over time, without changing its text or your passages. It
  lists sources by tag and stage and shows each one's history.
- Converts your sources into Markdown source files in your project: PDF with a
  text layer, EPUB, HTML, DOCX, Markdown, Project Gutenberg and plain text, and
  text that you or your recognition tool supply for paper or page images. Each
  file is tied to its original by a digest, with where and when it came from.
- Records more than one place an original can be had, such as its web address
  and a copy in a web archive. Only a file with the recorded digest counts as
  that original.
- Where a copy of your project has a source's records and not its text, reports
  the text as not held, and what could not be checked. When you ask, it fetches
  the original again, or reads the very file recorded if you have it, and writes
  the text only if it matches what the project recorded. A web page that has
  changed may no longer give it.
- Keeps one file per PDF page, or per chapter or section where there are no
  pages, with the structure marked. What cannot be determined is marked as such.
  Printed page numbers are proposed from the numbers on the pages, for review.
- Checks that each cited source is held and its files are unchanged, that
  quotations are in its text and on the cited page, that cited pages fall inside
  the work, that source details agree with the title page and with saved
  catalogue lookups, that citation keys resolve, that listed bibliography entries
  are cited, that record files are well formed, and that no coordinate text slips
  into the project. It lists what rests on a retired source.
- Captures a passage by its address, so that a script copies the quotation and
  its page, and shows a few pages or one passage, marked as quoted data.
- Has each claim your manuscript cites compared with the passage offered for it,
  when you ask, by Claude in a context that did not draft the claim, and records
  the answer. The checks then report a cited claim with no judgment or a stale
  one, a claim judged to go further than its passage or not to be supported, and
  a claim with no source passage. A judgment is a model's answer, not proof, and
  it judges the claim you recorded, not each sentence of your text. Nothing
  waits for it.
- Tracks comparisons and reviews of the text, such as a check of recognized text
  against another reading of the same page. They are reported as coverage; none
  is required.
- Makes one offline page that opens on your sources read as documents: each
  passage you captured is marked in its text, and choosing one shows every place
  your report, chapters, citations and notes use it, with links to each and back.
  There you also search your records and follow the links
  between them in both directions, with or without diacritics. It marks records
  that are unreviewed, rest on something retired, or have open findings from many
  of the checks, claims with missing or stale support among them. The page holds
  your records' text, passages included, so anyone you give it to can read them.
  It is not a reviewer copy. Your chapters can be read there too: click a
  citation or a bibliography entry to open its source, with the quoted words
  highlighted where the citation's record names a captured passage.
- Makes a package to send a reviewer: your chapters as a PDF, an offline page of
  your claims and what your records link them to, the check report and the AI-use
  disclosure. It holds no source files, and its page, report and disclosure hold
  no source text, not even short excerpts. The PDF is your book as typeset, with
  what it quotes. A reviewer comments on claims in the page and
  sends you one file; importing it adds the comments to your records and changes
  nothing else. The reviewer cannot rerun the checks. Stemma searches the package
  for copied source text and for restricted sites and warns you, but the search
  finds copied wording only, so read the package before you send it.
- Draws, in that page and the served one, a map of your argument and a map of the
  places your evidence names, each also as a list. The argument map shows only
  the links your records state, for the whole project, a chapter or one claim,
  and marks those that are unverified; no mark is proof. The places map shows
  each source’s location apart, with its stated uncertainty. It has no
  background map, only a grid of longitude and latitude, and shows a restricted
  site as the broad area you chose or not at all. A large drawing shows a part
  and says so; its list holds everything.
- Serves the same explorer from your own computer, when you ask to browse: your
  assistant starts it and your browser opens. Every source opens, however large
  the project, with its whole text, and the page follows your edits. Only your computer can reach it,
  through the page it opens. Where you tell it which folder holds your originals,
  it shows the original PDF page or page image beside the highlighted text. On a
  PDF with real text, it also marks the quoted words on the page where it can
  tell exactly where they lie. On a scanned PDF with recognized text hidden in
  it, it shows an approximate place, drawn differently and labelled as an
  estimate; it does not check what the page says. Page images, scans with no
  text, and doubtful places are left unmarked, and the page says why.
- Shows your chapters as typeset pages in that explorer. Select a sentence you
  marked with a claim to see the claim, the notes and passages recorded for it,
  and their sources, and go from any of these back to the sentences that use it.
  A link shows what you recorded, not that it supports the sentence. You see a
  preview of your files as they are now, which Stemma typesets on your computer
  when you open it, or the pages of your last build while your files have not
  changed since. A preview is a marked draft, and the page never says that it
  matches print. The offline page shows no typeset pages.
- Lets Claude search your records, read a citation or passage in its source, and
  open your browser at one when you ask to see it. These tools only read the
  project your session is open in. Excerpts they give go to the model, marked as
  quoted data; text that looks like a coordinate is withheld. They do nothing
  until used.
- Typesets your chapters to a basic PDF, as a marked draft or without a mark,
  with citations and a bibliography in Chicago notes-and-bibliography style,
  whatever the checks find, and says what the PDF leaves out or changes. When you
  ask, it adds contents and running heads; it numbers front matter apart and
  makes an index from the entries you mark. It sets right-to-left quotations
  and other scripts with fonts installed on your computer where the built-in ones
  lack them, names those it used, and reports each character that none of them
  has; it downloads no fonts. It places your figures' pictures without
  resampling them, and reports any under your print resolution, without a
  credit, a permission or alternative text, or whose file tells where it was
  taken or by whom; that data is left out of the PDF where it can be and
  reported where it cannot, as in a PDF figure that holds a JPEG compressed a
  second time. Colour profiles are kept and can hold names. Your files are not
  changed. TIFF and EPS pictures are converted only by a program you name that
  is already installed. A build without the mark also makes a print PDF with
  the bleed your printer asks for, and asks the typesetter for an archival
  PDF/A-2b, saying when it cannot; neither file is checked against a standard,
  and the book is not claimed ready to print. The citation forms are
  unverified, and citations written in the text are set as notes.
- Explains every finding: what is wrong, the evidence, why it matters, and what
  to do. Nothing is blocked. A project is called checked clean only when nothing
  is open, and a report lists any applicable check it could not run.

A quotation passes when it is in the source text apart from white space and line
breaks, soft hyphens, Latin ligatures, two Unicode spellings of the same
characters, straight against curly quotation marks of the same level, and a word
split by a hyphen at a line end. A close but different passage is reported with
both texts. A match shows agreement with the source text, which can be wrong,
above all where it was recognized from a scan: Stemma compares no text with page
images and recognizes no characters. While it reads a PDF, the PDF library warns
that no native drawing module is there; the plugin ships none, and reading text
draws nothing. When the project has manuscript files in Stemma's marked-up
Markdown, citations, quotations, pages and figures are checked as written there,
in footnotes and endnotes alike, and a basic PDF is built from those files.
Otherwise they are checked from citation records. A Word or PDF chapter is
checked through the Stemma copy that takeover writes; the checks never read the
original file.

## Layout

To move an existing project to the catalog format, start with a clean Git
checkout and run `stemma migrate --list`. Read the proposed file changes, then
run `stemma migrate --apply <digest>` with the digest from that list. Commit
the migration together so it can be reverted with Git. Missing or damaged
source text stays in its previous layout until the recorded parts are recovered.

```text
.claude-plugin/   the plugin manifest
skills/stemma/    the single public skill
packages/         the command line inside the plugin, and its libraries
scripts/          the plugin's launcher, and tools for building the plugin
examples/         two worked examples: records and source files; no originals
fixtures/, tests/
website/          microsite sources and generated documentation
docs/stemma/      Stemma's own governed documents
```

[`website/`](website/) is a static microsite whose examples and screenshots are
generated from real runs; recorded runs of the worked examples are kept under
`website/recorded/`. The product requirements and design are under
[`docs/stemma/`](docs/stemma/).

## Developing Stemma

Stemma's own documents are specified and designed with
[HELIX](https://github.com/DocumentDrivenDX/helix). You need it to work on those
documents. Authors who use Stemma do not need it.

To install HELIX in Claude Code, from a terminal:

```sh
claude plugin marketplace add DocumentDrivenDX/plugins
claude plugin install helix@documentdrivendx --scope user
```

If you added that marketplace before it listed HELIX, run
`claude plugin marketplace update documentdrivendx` before installing.

Then, in a session in this repository, use `/helix` to frame, design, evolve, or
align the documents under `docs/stemma/`. For Codex and other hosts, follow
HELIX's [install guide](https://github.com/DocumentDrivenDX/helix/blob/main/docs/install/README.md).
Rules for working in this repository are in [AGENTS.md](AGENTS.md).

## License

MIT
